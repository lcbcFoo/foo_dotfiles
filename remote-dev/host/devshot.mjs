#!/usr/bin/env node
// devshot: capture one page as a PNG with headless Chromium (the dev PC's system
// browser, driven by playwright-core). Ported from guild-screenshot.mjs.
//
//   devshot URL OUT.png [--viewport 1280x800] [--full-page] [--wait-for CSS]
//           [--wait-ms N] [--timeout-ms N] [--color-scheme dark|light]
//           [--scale N] [--reduced-motion]
//
// Prints exactly one JSON object on stdout. Exit 0 on success; on failure exit 1
// (2 for usage / missing dependency) with a one-line error on stderr and a JSON
// object with an "error" field on stdout. Chromium's own sandbox stays ON.
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const USAGE = "usage: devshot URL OUT.png [--viewport WxH] [--full-page] [--wait-for CSS] " +
  "[--wait-ms N] [--timeout-ms N] [--color-scheme dark|light] [--scale N] [--reduced-motion]";

const HELP = `${USAGE}

Headless screenshot of one page; prints one JSON object on stdout.

  URL                  http, https or file URL
  OUT.png              output file (parent dirs are created)
  --viewport WxH       viewport size (default 1280x800), e.g. 390x844 for mobile
  --full-page          capture the whole scrollable page, not just the viewport
  --wait-for CSS       wait until this selector is visible (fails on timeout)
  --wait-ms N          extra settle time after load (default 500)
  --timeout-ms N       navigation / wait-for / launch timeout (default 30000)
  --color-scheme S     dark or light (prefers-color-scheme)
  --scale N            device scale factor, 1..3 (default 1)
  --reduced-motion     emulate prefers-reduced-motion: reduce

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
    timeoutMs: 30_000, colorScheme: null, scale: 1, reducedMotion: false };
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
    } else if (arg === "--full-page") opts.fullPage = true;
    else if (arg === "--wait-for") opts.waitFor = value();
    else if (arg === "--wait-ms") opts.waitMs = int(value(), 0, 120_000);
    else if (arg === "--timeout-ms") opts.timeoutMs = int(value(), 1_000, 300_000);
    else if (arg === "--color-scheme") {
      opts.colorScheme = value();
      if (!["dark", "light"].includes(opts.colorScheme)) throw new Error("--color-scheme must be dark or light");
    } else if (arg === "--scale") opts.scale = int(value(), 1, 3);
    else if (arg === "--reduced-motion") opts.reducedMotion = true;
    else if (arg === "-h" || arg === "--help") opts.help = true;
    else if (arg.startsWith("--")) throw new Error(`unknown option ${arg}`);
    else positional.push(arg);
  }
  if (opts.help) return opts;
  if (positional.length !== 2) throw new Error("expected URL and OUT.png");
  const [url, out] = positional;
  let parsed;
  try { parsed = new URL(url); } catch { throw new Error(`not a URL: ${url}`); }
  if (!["http:", "https:", "file:"].includes(parsed.protocol)) throw new Error("URL must be http, https or file");
  if (!out.toLowerCase().endsWith(".png")) throw new Error("OUT must end in .png");
  return { ...opts, url: parsed.href, out: resolve(out) };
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
  const started = Date.now();
  const errors = [];
  const failed = [];
  let browser;
  try {
    // chromiumSandbox: true is required: playwright adds --no-sandbox unless it is set.
    browser = await chromium.launch({ headless: true, executablePath, chromiumSandbox: true,
      args: CHROMIUM_ARGS, timeout: opts.timeoutMs });
    const context = await browser.newContext({ viewport: opts.viewport, deviceScaleFactor: opts.scale,
      colorScheme: opts.colorScheme ?? undefined, reducedMotion: opts.reducedMotion ? "reduce" : undefined });
    const page = await context.newPage();
    page.on("pageerror", (error) => errors.push(`pageerror: ${String(error.message).slice(0, 300)}`));
    page.on("console", (message) => {
      if (message.type() === "error") errors.push(`console: ${message.text().slice(0, 300)}`);
    });
    page.on("requestfailed", (request) => {
      failed.push(`${request.method()} ${request.url().slice(0, 200)}: ${request.failure()?.errorText ?? "failed"}`);
    });
    page.on("response", (response) => {
      if (response.status() >= 400) failed.push(`${response.request().method()} ${response.url().slice(0, 200)}: HTTP ${response.status()}`);
    });
    const lists = () => ({ errors: errors.slice(0, 10), error_count: errors.length,
      failed_requests: failed.slice(0, 10), failed_request_count: failed.length });
    try {
      const response = await page.goto(opts.url, { waitUntil: "load", timeout: opts.timeoutMs });
      if (opts.waitFor) await page.waitForSelector(opts.waitFor, { state: "visible", timeout: opts.timeoutMs });
      if (opts.waitMs) await page.waitForTimeout(opts.waitMs);
      const title = await page.title();
      const textChars = await page.evaluate(() => (document.body ? document.body.innerText.trim().length : 0));
      mkdirSync(dirname(opts.out), { recursive: true });
      const png = await page.screenshot({ fullPage: opts.fullPage, type: "png", animations: "disabled" });
      writeFileSync(opts.out, png);
      const bytes = readFileSync(opts.out);
      process.stdout.write(JSON.stringify({
        path: opts.out, bytes: bytes.length, sha256: createHash("sha256").update(bytes).digest("hex"),
        ...pngSize(bytes), url: opts.url, status: response ? response.status() : null, title,
        text_chars: textChars, ...lists(), browser: browser.version(), ms: Date.now() - started,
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
  }
}

// argv[1] may be a symlink (~/.local/bin/devshot); import.meta.url is the real path.
const isMain = (() => {
  try { return process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href; } catch { return false; }
})();
if (isMain) {
  main(process.argv.slice(2)).then((code) => process.exit(code));
}
