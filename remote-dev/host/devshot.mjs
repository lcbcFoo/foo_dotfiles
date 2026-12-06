#!/usr/bin/env node
// devshot: capture one page as a PNG, or record it as a short video, with headless
// Chromium (the dev PC's system browser, driven by playwright-core). Ported from
// guild-screenshot.mjs.
//
//   devshot URL OUT.png [--viewport 1280x800] [--full-page] [--wait-for CSS]
//           [--wait-ms N] [--timeout-ms N] [--color-scheme dark|light]
//           [--scale N] [--reduced-motion] [--css FILE]
//   devshot --video URL OUT.webm|OUT.mp4 [--seconds N] [--viewport WxH] [--wait-for CSS]
//           [--wait-ms N] [--timeout-ms N] [--color-scheme dark|light]
//           [--scale N] [--reduced-motion] [--css FILE]
//
// Prints exactly one JSON object on stdout. Exit 0 on success; on failure exit 1
// (2 for usage / missing dependency) with a one-line error on stderr and a JSON
// object with an "error" field on stdout. Chromium's own sandbox stays ON.
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync,
  statSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { homedir, tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const USAGE = "usage: devshot URL OUT.png [--viewport WxH] [--full-page] [--selector CSS] [--wait-for CSS] " +
  "[--wait-ms N] [--timeout-ms N] [--color-scheme dark|light] [--scale N] [--reduced-motion] [--css FILE]\n" +
  "       devshot --video URL OUT.webm|OUT.mp4 [--seconds N] [--viewport WxH] [--wait-for CSS] " +
  "[--wait-ms N] [--color-scheme dark|light] [--scale N] [--reduced-motion] [--css FILE]";

const HELP = `${USAGE}

Headless screenshot of one page; prints one JSON object on stdout.

  URL                  http, https or file URL
  OUT.png              output file (parent dirs are created)
  --viewport WxH       viewport size (default 1280x800), e.g. 390x844 for mobile
  --full-page          capture the whole scrollable page, not just the viewport
  --selector CSS       capture only the first element matching CSS (e.g. a phone mock); with
                       --video the recording is cropped to it (needs ffmpeg)
  --wait-for CSS       wait until this selector is visible (fails on timeout)
  --wait-ms N          extra settle time after load (default 500)
  --timeout-ms N       navigation / wait-for / launch timeout (default 30000)
  --color-scheme S     dark or light (prefers-color-scheme)
  --scale N            device scale factor, 1..3 (default 1)
  --reduced-motion     emulate prefers-reduced-motion: reduce
  --css FILE           inject this stylesheet into the page before its first paint (an init
                       script adds a <style> as soon as the document exists, so videos never
                       show the un-styled page); the JSON gets "css" with its absolute path.
                       The file is read once; a missing file is an error (exit 2).

Video mode: devshot --video URL OUT.webm [--seconds N] ...
  --video              record the page instead of taking a screenshot (OUT.webm, or
                       OUT.mp4 when ffmpeg is installed; --full-page does not apply)
  --seconds N          recording length after the page is ready, 1..20 (default 6)
  The clock starts once the page has loaded and --wait-for / --wait-ms have passed.
  The video is rendered at the viewport size. With ffmpeg the loading lead-in is cut
  off (lead_in_ms 0); without it the whole video is kept and lead_in_ms says how many
  ms to skip at the start. JSON fields: path, bytes, width, height, seconds,
  lead_in_ms, title, errors, error_count, failed_requests, failed_request_count, ms.

JSON fields: path, bytes, sha256, width, height, url, status, title, text_chars,
errors (first 10 page/console errors), error_count, failed_requests (first 10),
failed_request_count, browser, ms. On failure: error, plus the same error lists.
Exit: 0 ok, 1 capture failed, 2 bad usage or devshot dependency missing.

Setup: devshot-install.sh installs the pinned playwright-core into
~/.local/share/devshot. The browser is /usr/bin/chromium (override with
DEVSHOT_CHROMIUM=/path), falling back to ~/.cache/ms-playwright.`;

export const SHARE_DIR = process.env.DEVSHOT_HOME || join(homedir(), ".local/share/devshot");
export const INSTALL_CMD = "sh ~/.config/foodotfiles/remote-dev/host/devshot-install.sh " +
  "(or: npm install --prefix ~/.local/share/devshot playwright-core@1.65.2)";
// No --no-sandbox / --no-zygote: Chromium's sandbox stays on (see chromiumSandbox below).
export const CHROMIUM_ARGS = ["--disable-dev-shm-usage", "--disable-gpu"];

export function parseArgs(argv) {
  const opts = { viewport: { width: 1280, height: 800 }, fullPage: false, waitFor: null, waitMs: 500,
    timeoutMs: 30_000, colorScheme: null, scale: 1, reducedMotion: false, video: false, seconds: null, css: null };
  const positional = [];
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    const value = () => {
      if (i + 1 >= argv.length) throw new Error(`${arg} needs a value`);
      return argv[++i];
    };
    const int = (text, lo, hi) => {
      const n = Number(text);
      if (!Number.isInteger(n) || n < lo || n > hi) throw new Error(`${arg} must be an integer from ${lo} to ${hi}`);
      return n;
    };
    if (arg === "--viewport") {
      const m = /^(\d{2,5})x(\d{2,5})$/.exec(value());
      if (!m) throw new Error("--viewport must look like 1280x800");
      opts.viewport = { width: int(m[1], 64, 7680), height: int(m[2], 64, 7680) };
    } else if (arg === "--video") opts.video = true;
    else if (arg === "--seconds") opts.seconds = int(value(), 1, 20);
    else if (arg === "--full-page") opts.fullPage = true;
    else if (arg === "--wait-for") opts.waitFor = value();
    else if (arg === "--selector") opts.selector = value();
    else if (arg === "--wait-ms") opts.waitMs = int(value(), 0, 120_000);
    else if (arg === "--timeout-ms") opts.timeoutMs = int(value(), 1_000, 300_000);
    else if (arg === "--color-scheme") {
      opts.colorScheme = value();
      if (!["dark", "light"].includes(opts.colorScheme)) throw new Error("--color-scheme must be dark or light");
    } else if (arg === "--scale") opts.scale = int(value(), 1, 3);
    else if (arg === "--reduced-motion") opts.reducedMotion = true;
    else if (arg === "--css") opts.css = resolve(value());
    else if (arg === "-h" || arg === "--help") opts.help = true;
    else if (arg.startsWith("--")) throw new Error(`unknown option ${arg}`);
    else positional.push(arg);
  }
  if (opts.help) return opts;
  if (positional.length !== 2) throw new Error(opts.video ? "expected URL and OUT.webm" : "expected URL and OUT.png");
  const [url, out] = positional;
  let parsed;
  try { parsed = new URL(url); } catch { throw new Error(`not a URL: ${url}`); }
  if (!["http:", "https:", "file:"].includes(parsed.protocol)) throw new Error("URL must be http, https or file");
  if (opts.video) {
    if (opts.fullPage) throw new Error("--full-page does not apply to --video");
    if (!/\.(webm|mp4)$/i.test(out)) throw new Error("OUT must end in .webm or .mp4 with --video");
    opts.seconds ??= 6;
  } else {
    if (opts.seconds !== null) throw new Error("--seconds needs --video");
    if (!out.toLowerCase().endsWith(".png")) throw new Error("OUT must end in .png");
  }
  return { ...opts, url: parsed.href, out: resolve(out) };
}

// Runs in the page before any of its scripts (top frame only). The <style> goes on documentElement
// because <head> may not exist yet; it is re-attached if the page's own code wipes the document.
export function injectCss(css) {
  if (window.top !== window) return;
  const style = document.createElement("style");
  style.setAttribute("data-devshot-css", "");
  style.textContent = css;
  const attach = () => {
    const root = document.documentElement;
    if (!root) return false;
    if (!style.isConnected) root.append(style);
    return true;
  };
  if (!attach()) {
    const mo = new MutationObserver(() => { if (attach()) mo.disconnect(); });
    mo.observe(document, { childList: true });
  }
  document.addEventListener("DOMContentLoaded", attach);
}

export function pngSize(buffer) {
  // IHDR is the first chunk: 8-byte signature, 4 length, 4 type, then width/height.
  if (buffer.length < 24 || buffer.toString("ascii", 12, 16) !== "IHDR") return null;
  return { width: buffer.readUInt32BE(16), height: buffer.readUInt32BE(20) };
}

function explain(error, url) {
  const text = String((error && error.message) || error);
  if (/ERR_CONNECTION_REFUSED|ECONNREFUSED/.test(text))
    return `nothing is listening at ${url}: start the dev server first and wait for its port`;
  if (/ERR_NAME_NOT_RESOLVED/.test(text)) return `cannot resolve the host in ${url}`;
  if (/Timeout \d+ms exceeded/.test(text) && /waitForSelector|waiting for locator/.test(text))
    return `--wait-for selector never became visible: ${text.split("\n")[0]}`;
  if (/Timeout \d+ms exceeded/.test(text)) return `timed out: ${text.split("\n")[0]}`;
  if (/Executable doesn't exist|browserType\.launch/.test(text))
    return `headless Chromium did not start: ${text.split("\n")[0]}`;
  return text.split("\n")[0];
}

function findChromium() {
  if (process.env.DEVSHOT_CHROMIUM) return process.env.DEVSHOT_CHROMIUM;
  if (existsSync("/usr/bin/chromium")) return "/usr/bin/chromium";
  // Fallback: newest full Chromium downloaded by playwright (not the headless shell).
  const root = process.env.PLAYWRIGHT_BROWSERS_PATH || join(homedir(), ".cache/ms-playwright");
  try {
    const dirs = readdirSync(root).filter((d) => /^chromium-\d+$/.test(d))
      .sort((a, b) => Number(b.slice(9)) - Number(a.slice(9)));
    for (const d of dirs) {
      const exe = join(root, d, "chrome-linux64", "chrome");
      if (existsSync(exe)) return exe;
      const old = join(root, d, "chrome-linux", "chrome");
      if (existsSync(old)) return old;
    }
  } catch { /* none */ }
  return null;
}

function hasFfmpeg() {
  const r = spawnSync("ffmpeg", ["-version"], { stdio: "ignore" });
  return !r.error && r.status === 0;
}

// Cut `lead` ms off the front, keep `seconds`; re-encode (a stream copy can only cut on keyframes).
// crop: {x, y, w, h} in video pixels, or null.
function ffmpegCut(input, output, lead, seconds, mp4, crop = null) {
  const args = ["-v", "error", "-y", "-ss", (lead / 1000).toFixed(3), "-i", input, "-t", String(seconds), "-an"];
  const vf = [crop && `crop=${crop.w}:${crop.h}:${crop.x}:${crop.y}`, mp4 && "scale=trunc(iw/2)*2:trunc(ih/2)*2"].filter(Boolean);
  if (vf.length) args.push("-vf", vf.join(","));
  if (mp4) args.push("-c:v", "libx264", "-preset", "veryfast", "-crf", "23", "-pix_fmt", "yuv420p", "-movflags", "+faststart");
  else args.push("-c:v", "libvpx", "-crf", "10", "-b:v", "2M", "-auto-alt-ref", "0");
  args.push(output);
  const r = spawnSync("ffmpeg", args, { encoding: "utf8", timeout: 120_000 });
  if (r.error || r.status !== 0) throw new Error(`ffmpeg failed: ${String(r.error?.message || r.stderr).trim().split("\n").pop()}`);
}

function fail(message, extra = {}) {
  process.stderr.write(`devshot: ${message}\n`);
  process.stdout.write(JSON.stringify({ error: message, ...extra }) + "\n");
}

async function main(argv) {
  let opts;
  try { opts = parseArgs(argv); } catch (error) {
    process.stderr.write(`devshot: ${error.message}\n${USAGE}\n`);
    return 2;
  }
  if (opts.help) { process.stdout.write(`${HELP}\n`); return 0; }
  let chromium;
  try {
    ({ chromium } = createRequire(join(SHARE_DIR, "/"))("playwright-core"));
  } catch {
    process.stderr.write(`devshot: playwright-core is not installed in ${SHARE_DIR}; run: ${INSTALL_CMD}\n`);
    return 2;
  }
  const executablePath = findChromium();
  if (!executablePath) {
    process.stderr.write("devshot: no Chromium found; install the chromium package (/usr/bin/chromium) or set DEVSHOT_CHROMIUM\n");
    return 2;
  }
  const mp4 = opts.video && opts.out.toLowerCase().endsWith(".mp4");
  const ffmpeg = opts.video ? hasFfmpeg() : false;
  if (mp4 && !ffmpeg) {
    process.stderr.write("devshot: .mp4 output needs ffmpeg, which is not installed here; use OUT.webm\n");
    return 2;
  }
  let css = null;
  if (opts.css) {
    try { css = readFileSync(opts.css, "utf8"); } catch (error) {
      fail(`cannot read --css file ${opts.css}: ${error.code === "ENOENT" ? "no such file" : error.message}`, { url: opts.url });
      return 2;
    }
  }
  const started = Date.now();
  let videoDir = null;
  const errors = [];
  const failed = [];
  let browser;
  try {
    // chromiumSandbox: true is required: playwright adds --no-sandbox unless it is set.
    browser = await chromium.launch({ headless: true, executablePath, chromiumSandbox: true,
      args: CHROMIUM_ARGS, timeout: opts.timeoutMs });
    if (opts.video) videoDir = mkdtempSync(join(tmpdir(), "devshot-video-"));
    const context = await browser.newContext({ viewport: opts.viewport, deviceScaleFactor: opts.scale,
      colorScheme: opts.colorScheme ?? undefined, reducedMotion: opts.reducedMotion ? "reduce" : undefined,
      // Playwright scales the video down to fit 800x800 unless size is given.
      recordVideo: opts.video ? { dir: videoDir, size: opts.viewport } : undefined });
    if (css !== null) await context.addInitScript(injectCss, css);
    const page = await context.newPage();
    const recordStart = Date.now();
    page.on("pageerror", (error) => errors.push(`pageerror: ${String(error.message).slice(0, 300)}`));
    // Browsers ask every page for /favicon.ico; a missing one is noise, not a page error.
    const favicon = (url) => /\/favicon\.ico(?:[?#]|$)/.test(url || "");
    page.on("console", (message) => {
      if (message.type() === "error" && !favicon(message.location()?.url))
        errors.push(`console: ${message.text().slice(0, 300)}`);
    });
    page.on("requestfailed", (request) => {
      failed.push(`${request.method()} ${request.url().slice(0, 200)}: ${request.failure()?.errorText ?? "failed"}`);
    });
    page.on("response", (response) => {
      if (response.status() >= 400 && !favicon(response.url())) failed.push(`${response.request().method()} ${response.url().slice(0, 200)}: HTTP ${response.status()}`);
    });
    const lists = () => ({ errors: errors.slice(0, 10), error_count: errors.length,
      failed_requests: failed.slice(0, 10), failed_request_count: failed.length });
    try {
      const response = await page.goto(opts.url, { waitUntil: "load", timeout: opts.timeoutMs });
      if (opts.waitFor) await page.waitForSelector(opts.waitFor, { state: "visible", timeout: opts.timeoutMs });
      if (opts.waitMs) await page.waitForTimeout(opts.waitMs);
      const target = opts.selector ? page.locator(opts.selector).first() : null;
      if (target) await target.waitFor({ state: "visible", timeout: opts.timeoutMs });
      if (opts.video) {
        let crop = null;
        if (target) {
          if (!ffmpeg) throw new Error("--selector with --video needs ffmpeg to crop the recording");
          const b = await target.boundingBox();
          const x = Math.max(0, Math.floor(b.x)), y = Math.max(0, Math.floor(b.y));
          const w = Math.min(opts.viewport.width - x, Math.ceil(b.width)) & ~1, h = Math.min(opts.viewport.height - y, Math.ceil(b.height)) & ~1;
          if (w < 16 || h < 16) throw new Error(`--selector ${opts.selector} is not inside the viewport`);
          crop = { x, y, w, h };
        }
        const leadIn = Date.now() - recordStart;
        const title = await page.title();
        await page.waitForTimeout(opts.seconds * 1000);
        await context.close(); // flushes the video file
        const recorded = await page.video().path();
        mkdirSync(dirname(opts.out), { recursive: true });
        let leadOut = leadIn;
        if (ffmpeg) {
          try { ffmpegCut(recorded, opts.out, leadIn, opts.seconds, mp4, crop); leadOut = 0; } catch (error) {
            if (mp4 || crop) throw error;
            copyFileSync(recorded, opts.out); // keep the whole webm; lead_in_ms tells the page what to skip
          }
        } else copyFileSync(recorded, opts.out);
        const vw = crop ? crop.w : opts.viewport.width, vh = crop ? crop.h : opts.viewport.height;
        const width = mp4 ? vw - (vw % 2) : vw, height = mp4 ? vh - (vh % 2) : vh;
        process.stdout.write(JSON.stringify({
          path: opts.out, bytes: statSync(opts.out).size, width, height, seconds: opts.seconds,
          lead_in_ms: leadOut, url: opts.url, status: response ? response.status() : null, title,
          ...(opts.css ? { css: opts.css } : {}), ...lists(), browser: browser.version(), ms: Date.now() - started,
        }) + "\n");
        return 0;
      }
      const title = await page.title();
      const textChars = await page.evaluate(() => (document.body ? document.body.innerText.trim().length : 0));
      mkdirSync(dirname(opts.out), { recursive: true });
      const png = target ? await target.screenshot({ type: "png", animations: "disabled", timeout: opts.timeoutMs })
        : await page.screenshot({ fullPage: opts.fullPage, type: "png", animations: "disabled" });
      writeFileSync(opts.out, png);
      const bytes = readFileSync(opts.out);
      process.stdout.write(JSON.stringify({
        path: opts.out, bytes: bytes.length, sha256: createHash("sha256").update(bytes).digest("hex"),
        ...pngSize(bytes), url: opts.url, status: response ? response.status() : null, title,
        text_chars: textChars, ...(opts.css ? { css: opts.css } : {}), ...lists(), browser: browser.version(), ms: Date.now() - started,
      }) + "\n");
      return 0;
    } catch (error) {
      fail(explain(error, opts.url), { url: opts.url, ...lists() });
      return 1;
    }
  } catch (error) {
    fail(explain(error, opts.url), { url: opts.url });
    return 1;
  } finally {
    if (browser) await browser.close().catch(() => {});
    if (videoDir) rmSync(videoDir, { recursive: true, force: true });
  }
}

// argv[1] may be a symlink (~/.local/bin/devshot); import.meta.url is the real path.
const isMain = (() => {
  try { return process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href; } catch { return false; }
})();
if (isMain) {
  main(process.argv.slice(2)).then((code) => process.exit(code));
}
