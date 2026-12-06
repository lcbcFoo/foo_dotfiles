#!/usr/bin/env python3
"""devfiles — serve this machine's files and a small dev dashboard on localhost.

The URL path is the absolute file path:
    /home/foo/proj/report.html -> http://localhost:7777/home/foo/proj/report.html
Only $HOME and /tmp are served. http://localhost:7777/ lists listening dev
servers and recently changed HTML/PDF files, and the newest reviews. A directory that holds a
review.json is shown as a review page (see remote-dev/review-spec.md). Served HTML pages reload when the
page or a file next to it changes (add ?noreload to turn that off).

Binds 127.0.0.1 only; it is meant to be reached from the laptop's remote-dev
browser through the SSH tunnel. Usage: devfiles [port]
"""

from __future__ import annotations

import html
import json
import mimetypes
import os
import re
import socket
import subprocess
import sys
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, quote, unquote, urlsplit

PORT = int(sys.argv[1]) if len(sys.argv) > 1 else 7777
HOME = Path.home()
ROOTS = (HOME, Path("/tmp"))
ALLOWED_HOSTS = {f"localhost:{PORT}", f"127.0.0.1:{PORT}", f"[::1]:{PORT}"}

# Defence in depth for a server that exposes $HOME: never hand these out.
SECRET_DIRS = {".ssh", ".gnupg", ".password-store", ".aws", ".kube", ".docker"}
SECRET_FILE = re.compile(
    r"^\.?(credentials?|secrets?|tokens?)(\.|$)|_token$|^\.netrc$|^\.env(\.|$)|^auth\.json$"
    r"|^id_(rsa|ecdsa|ed25519|dsa)$", re.I)

# The review page (devreview) lives beside this script; devfiles itself runs via a symlink.
REVIEW_DIR = Path(__file__).resolve().parent / "review"
REVIEW_ROOT = Path("/tmp/devreview")
REVIEW_MAX = 15

RECENT_EXT = (".html", ".htm", ".pdf")
RECENT_DAYS = 7
RECENT_MAX = 40
SKIP_DIRS = {"node_modules", "target", "venv", "__pycache__", "site-packages", "vendor", "bower_components"}

RELOAD_SNIPPET = b"""
<script>/* devfiles live reload */(() => {
  const url = "/__devfiles/mtime?p=" + encodeURIComponent(location.pathname);
  let last = null;
  setInterval(async () => {
    if (document.hidden) return;
    try {
      const t = await (await fetch(url, { cache: "no-store" })).text();
      if (last !== null && t !== last) location.reload();
      last = t;
    } catch {}
  }, 1000);
})();</script>
"""


def short(path: str) -> str:
    return "~" + path[len(str(HOME)):] if path == str(HOME) or path.startswith(f"{HOME}/") else path


def allowed(path: Path) -> bool:
    real = path.resolve()
    if not any(real == root or root in real.parents for root in ROOTS):
        return False
    return not any(p in SECRET_DIRS for p in real.parts) and not SECRET_FILE.search(real.name)


def dir_mtime(path: Path) -> str:
    """Newest mtime of a page and the files beside it, so CSS/JS edits reload too."""
    newest = 0
    try:
        with os.scandir(path.parent) as it:
            for entry in it:
                if entry.is_file():
                    newest = max(newest, entry.stat().st_mtime_ns)
    except OSError:
        pass
    return str(newest)


# --- dashboard -------------------------------------------------------------

def is_http(addr: str, port: int) -> bool:
    try:
        with socket.create_connection((addr, port), timeout=0.4) as s:
            s.settimeout(0.6)
            s.sendall(b"HEAD / HTTP/1.0\r\nHost: localhost\r\n\r\n")
            return s.recv(5) == b"HTTP/"
    except OSError:
        return False


def listening() -> list[dict]:
    out = subprocess.run(["ss", "-Hltnp"], capture_output=True, text=True).stdout
    ports: dict[int, dict] = {}
    for line in out.splitlines():
        cols = line.split()
        if len(cols) < 4:
            continue
        addr, _, port_s = cols[3].rpartition(":")
        port = int(port_s)
        if port == PORT:
            continue
        info = ports.setdefault(port, {"port": port, "addrs": set(), "proc": "", "pid": None})
        info["addrs"].add(addr.split("%")[0])
        m = re.search(r'\(\("([^"]+)",pid=(\d+)', line)
        if m and not info["pid"]:
            info["proc"], info["pid"] = m.group(1), int(m.group(2))
    for info in ports.values():
        info["cwd"] = ""
        if info["pid"]:
            try:
                info["cwd"] = short(os.readlink(f"/proc/{info['pid']}/cwd"))
                # "node-MainThread" says nothing; "node vite --port 4400" does.
                args = Path(f"/proc/{info['pid']}/cmdline").read_bytes().split(b"\0")
                cmd = " ".join(os.path.basename(a.decode(errors="replace")) for a in args[:4] if a)
                info["proc"] = cmd[:60] or info["proc"]
            except OSError:
                pass
        loopback = {"127.0.0.1", "[::1]", "[::ffff:127.0.0.1]"}
        info["probe"] = "::1" if info["addrs"] == {"[::1]"} else "127.0.0.1"
        info["local_only"] = info["addrs"] <= loopback
    # Only probe our own processes: system daemons (postgres, redis, ...) are not
    # web apps and some log a "security attack" when they receive HTTP.
    mine = [i for i in ports.values() if i["pid"]]
    with ThreadPoolExecutor(16) as pool:
        for info, ok in zip(mine, pool.map(lambda i: is_http(i["probe"], i["port"]), mine)):
            info["http"] = ok
    return sorted(ports.values(), key=lambda i: (not i.get("http"), not i["pid"], i["port"]))


_recent: tuple[float, list[tuple[float, str]]] = (0.0, [])
_recent_lock = threading.Lock()


def recent_files() -> list[tuple[float, str]]:
    global _recent
    with _recent_lock:
        if time.monotonic() - _recent[0] < 30:
            return _recent[1]
        cutoff, deadline = time.time() - RECENT_DAYS * 86400, time.monotonic() + 3
        found: list[tuple[float, str]] = []
        for root in ROOTS:
            base_depth = len(root.parts)
            for dirpath, dirnames, filenames in os.walk(root, onerror=lambda e: None):
                if time.monotonic() > deadline:
                    break
                depth = len(Path(dirpath).parts) - base_depth
                dirnames[:] = [] if depth >= 8 else [
                    d for d in dirnames if not d.startswith(".") and d not in SKIP_DIRS]
                for name in filenames:
                    if name.lower().endswith(RECENT_EXT):
                        path = os.path.join(dirpath, name)
                        try:
                            mtime = os.stat(path).st_mtime
                        except OSError:
                            continue
                        if mtime >= cutoff:
                            found.append((mtime, path))
        found.sort(reverse=True)
        _recent = (time.monotonic(), found[:RECENT_MAX])
        return _recent[1]


def ago(ts: float) -> str:
    s = int(time.time() - ts)
    for unit, n in (("d", 86400), ("h", 3600), ("m", 60)):
        if s >= n:
            return f"{s // n}{unit} ago"
    return "just now"


def recent_reviews() -> list[tuple[float, str, str]]:
    """Newest /tmp/devreview/<id>/review.json files as (mtime, id, title)."""
    found = []
    try:
        with os.scandir(REVIEW_ROOT) as it:
            for entry in it:
                f = Path(entry.path) / "review.json"
                try:
                    found.append((f.stat().st_mtime, entry.name, f))
                except OSError:
                    pass
    except OSError:
        return []
    out = []
    for mtime, rid, f in sorted(found, reverse=True)[:REVIEW_MAX]:
        try:
            title = str(json.loads(f.read_text(encoding="utf-8")).get("title") or rid)
        except (OSError, ValueError, AttributeError):
            title = rid
        out.append((mtime, rid, title))
    return out


def dashboard() -> bytes:
    e = html.escape
    reviews = "".join(
        f"<li><a href='{quote(f'{REVIEW_ROOT}/{rid}/')}'>{e(title)}</a> <code>{e(rid)}</code> <span>{ago(t)}</span></li>"
        for t, rid, title in recent_reviews()) or "<li><span>none yet (agents create them with devreview)</span></li>"
    rows = []
    for i in listening():
        url = f"http://localhost:{i['port']}/"
        name = f'<a href="{url}">{i["port"]}</a>' if i.get("http") else str(i["port"])
        kind = "web" if i.get("http") else ("" if i["pid"] else "system")
        scope = "localhost" if i["local_only"] else "all interfaces"
        rows.append(f"<tr class='{kind or 'other'}'><td>{name}</td><td>{e(i['proc'])}</td>"
                    f"<td>{e(i['cwd'])}</td><td class='bound'>{scope}</td><td class='bound'>{kind}</td></tr>")
    files = "".join(
        f"<li><a href='{quote(p)}'>{e(short(p))}</a> <span>{ago(t)}</span></li>"
        for t, p in recent_files()) or "<li><span>none in the last week</span></li>"
    host = e(socket.gethostname())
    page = f"""<!doctype html><html><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="refresh" content="20"><title>{host} · dev</title><style>
:root {{ color-scheme: light dark; --dim: #888; }}
body {{ font: 14px/1.5 system-ui, sans-serif; max-width: 70rem; margin: 2rem auto; padding: 0 1rem; }}
h1 {{ font-size: 1.3rem; }} h2 {{ font-size: 1rem; margin-top: 2rem; }}
table {{ border-collapse: collapse; width: 100%; }}
td, th {{ text-align: left; padding: .25rem .75rem .25rem 0; border-bottom: 1px solid #8883; }}
tr.other, tr.system {{ color: var(--dim); }} span, th, small {{ color: var(--dim); }}
ul {{ padding-left: 1.2rem; }} code {{ font-size: .9em; }}
td, li, small {{ overflow-wrap: anywhere; }}
@media (max-width: 600px) {{ .bound {{ display: none; }} body {{ margin: 1rem auto; }} td, th {{ padding-right: .5rem; }} }}
</style></head><body>
<h1>{host}</h1>
<small>Any http://localhost:PORT URL opens on {host} in this browser. Files: <code>devpreview FILE</code>, or <a href="{quote(str(HOME))}/">browse ~</a>, <a href="/tmp/">/tmp</a>. Refreshes every 20s.</small>
<h2>Listening ports</h2>
<table><tr><th>port</th><th>process</th><th>directory</th><th class="bound">bound to</th><th class="bound"></th></tr>{''.join(rows)}</table>
<h2>Reviews</h2><ul>{reviews}</ul>
<h2>Recent HTML / PDF (last {RECENT_DAYS} days)</h2><ul>{files}</ul>
</body></html>"""
    return page.encode()


# --- server ----------------------------------------------------------------

class Handler(SimpleHTTPRequestHandler):
    server_version = "devfiles"

    def end_headers(self):
        self.send_header("Cache-Control", "no-store")
        super().end_headers()

    def send_bytes(self, body: bytes, ctype: str, code: int = 200):
        self.send_response(code)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(body)

    def translate_path(self, path: str) -> str:
        return os.path.normpath(unquote(urlsplit(path).path)) or "/"

    def send_review_asset(self, name: str):
        target = (REVIEW_DIR / name).resolve()
        if REVIEW_DIR not in target.parents or not target.is_file():
            return self.send_error(404)
        try:
            body = target.read_bytes()
        except OSError:
            return self.send_error(404)
        ctype = mimetypes.guess_type(target.name)[0] or "application/octet-stream"
        if ctype.startswith("text/") or ctype in ("application/javascript", "text/javascript"):
            ctype += "; charset=utf-8"
        self.send_bytes(body, ctype)

    def do_HEAD(self):
        self.do_GET()

    def do_GET(self):
        # Reject DNS-rebinding: a web page must not be able to read local files.
        if self.headers.get("Host", "") not in ALLOWED_HOSTS:
            return self.send_error(403, "bad Host header")
        url = urlsplit(self.path)
        if url.path == "/":
            return self.send_bytes(dashboard(), "text/html; charset=utf-8")
        if url.path == "/__devfiles/mtime":
            p = Path(self.translate_path(parse_qs(url.query).get("p", ["/"])[0]))
            return self.send_bytes(dir_mtime(p).encode() if allowed(p) else b"0", "text/plain")
        if url.path.startswith("/__devfiles/review/"):
            return self.send_review_asset(unquote(url.path[len("/__devfiles/review/"):]))
        path = Path(self.translate_path(self.path))
        if not allowed(path):
            return self.send_error(403, "outside ~ and /tmp, or looks like a secret")
        if path.is_file() and path.suffix.lower() in (".html", ".htm") and "noreload" not in url.query:
            try:
                body = path.read_bytes()
            except OSError:
                return self.send_error(404)
            return self.send_bytes(body + RELOAD_SNIPPET, "text/html; charset=utf-8")
        if url.path.endswith("/") and path.is_dir() and (path / "review.json").is_file():
            return self.send_review_asset("index.html")   # no live reload: it would wipe unsent answers
        return super().do_GET() if self.command == "GET" else super().do_HEAD()

    def log_message(self, fmt, *args):
        pass


def main() -> None:
    server = ThreadingHTTPServer(("127.0.0.1", PORT), Handler)
    server.daemon_threads = True
    print(f"devfiles on http://localhost:{PORT}/", flush=True)
    server.serve_forever()


if __name__ == "__main__":
    main()
