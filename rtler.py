#!/usr/bin/env python3
"""rtler — a tiny local viewer for mixed Persian/English (RTL/LTR) text and Markdown.

Usage:
  rtler.py [serve] [--port N] [--no-open] [--app]   start the server and open the UI
  rtler.py push [-t TITLE] [-f md|text] [FILE]       send FILE (or stdin) to a new tab
  rtler.py claude-hook install|uninstall [--all]     show Claude Code replies in rtler

No third-party dependencies; only the Python standard library.
"""

import argparse
import json
import os
import re
import shlex
import shutil
import subprocess
import sys
import threading
import urllib.error
import urllib.request
import webbrowser
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

ROOT = Path(__file__).resolve().parent
STATIC = ROOT / "static"
DATA_DIR = Path(os.environ.get("RTLER_DATA", ROOT / "data"))
STATE_FILE = DATA_DIR / "state.json"
DEFAULT_PORT = int(os.environ.get("RTLER_PORT", "8765"))
MAX_BODY = 50 * 1024 * 1024
RTL_RE = re.compile(r"[\u0590-\u08FF\uFB1D-\uFDFF\uFE70-\uFEFF]")
CLAUDE_SETTINGS = Path.home() / ".claude" / "settings.json"

# Talk to our own local server directly, never through http_proxy.
_local = urllib.request.build_opener(urllib.request.ProxyHandler({}))

_inbox = []
_lock = threading.Lock()


class Handler(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(STATIC), **kwargs)

    def log_message(self, fmt, *args):
        pass

    # Reject requests whose Host is not local (guards against DNS rebinding).
    def _host_ok(self):
        host = (self.headers.get("Host") or "").rsplit(":", 1)[0].strip("[]")
        return host in ("127.0.0.1", "localhost", "::1")

    def _json(self, code, obj):
        body = json.dumps(obj, ensure_ascii=False).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def _body(self):
        n = int(self.headers.get("Content-Length") or 0)
        if n > MAX_BODY:
            raise ValueError("body too large")
        return self.rfile.read(n)

    def end_headers(self):
        if not self.path.startswith("/api/"):
            self.send_header("Cache-Control", "no-cache")
        super().end_headers()

    def do_GET(self):
        if not self._host_ok():
            return self.send_error(403)
        if self.path == "/api/state":
            try:
                return self._json(200, json.loads(STATE_FILE.read_text("utf-8")))
            except FileNotFoundError:
                return self._json(200, {})
            except (OSError, ValueError) as e:
                return self._json(500, {"error": str(e)})
        if self.path == "/api/inbox":
            with _lock:
                items = _inbox[:]
                _inbox.clear()
            return self._json(200, items)
        if self.path == "/api/ping":
            return self._json(200, {"app": "rtler"})
        return super().do_GET()

    def do_PUT(self):
        if not self._host_ok() or self.path != "/api/state":
            return self.send_error(403)
        try:
            state = json.loads(self._body().decode("utf-8"))
            if not isinstance(state, dict):
                raise ValueError("state must be an object")
            DATA_DIR.mkdir(parents=True, exist_ok=True)
            tmp = STATE_FILE.with_suffix(".tmp")
            tmp.write_text(json.dumps(state, ensure_ascii=False), "utf-8")
            os.replace(tmp, STATE_FILE)
            return self._json(200, {"ok": True})
        except (OSError, ValueError) as e:
            return self._json(400, {"error": str(e)})

    def do_POST(self):
        # The custom header forces a CORS preflight, so other websites can't push.
        if (not self._host_ok() or self.path != "/api/push"
                or self.headers.get("X-Rtler") != "1"):
            return self.send_error(403)
        try:
            item = json.loads(self._body().decode("utf-8"))
            with _lock:
                _inbox.append({
                    "content": str(item.get("content", "")),
                    "title": str(item.get("title") or ""),
                    "format": item.get("format") if item.get("format") in ("md", "text") else "",
                    # pushes with the same key go to the same tab; append adds instead of replacing
                    "key": str(item.get("key") or ""),
                    "append": bool(item.get("append")),
                })
            return self._json(200, {"ok": True})
        except (OSError, ValueError, AttributeError) as e:
            return self._json(400, {"error": str(e)})


def server_running(port, timeout=1):
    try:
        with _local.open(f"http://127.0.0.1:{port}/api/ping", timeout=timeout) as r:
            return json.load(r).get("app") == "rtler"
    except (OSError, ValueError):
        return False


def open_ui(url, app_mode):
    if app_mode:
        for exe in ("google-chrome", "chromium-browser", "chromium", "brave-browser", "microsoft-edge"):
            path = shutil.which(exe)
            if path:
                subprocess.Popen([path, f"--app={url}"], stdout=subprocess.DEVNULL,
                                 stderr=subprocess.DEVNULL, start_new_session=True)
                return
    webbrowser.open(url)


def cmd_serve(args):
    url = f"http://127.0.0.1:{args.port}/"
    if server_running(args.port):
        print(f"rtler is already running at {url}")
        if not args.no_open:
            open_ui(url, args.app)
        return
    httpd = ThreadingHTTPServer(("127.0.0.1", args.port), Handler)
    print(f"rtler running at {url}")
    print(f"data file: {STATE_FILE}")
    print("Ctrl+C to stop")
    if not args.no_open:
        threading.Timer(0.3, open_ui, (url, args.app)).start()
    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        print("\nbye")


def cmd_push(args):
    if args.file and args.file != "-":
        text = Path(args.file).read_text("utf-8", errors="replace")
        title = args.title or Path(args.file).name
    else:
        if sys.stdin.isatty():
            print("reading from stdin… (Ctrl+D to finish)", file=sys.stderr)
        text = sys.stdin.read()
        title = args.title or ""
    if not server_running(args.port):
        sys.exit(f"rtler is not running on port {args.port}. Start it first: rtler.py")
    try:
        push(args.port, {"content": text, "title": title, "format": args.format or "",
                         "key": args.key or "", "append": args.append})
    except urllib.error.URLError as e:
        sys.exit(f"push failed: {e}")
    print("sent ✓")


def push(port, item):
    req = urllib.request.Request(
        f"http://127.0.0.1:{port}/api/push",
        data=json.dumps(item).encode("utf-8"),
        headers={"Content-Type": "application/json", "X-Rtler": "1"},
        method="POST",
    )
    _local.open(req, timeout=5).read()


def last_reply_from_transcript(path):
    """Text of the final assistant message in a Claude Code transcript (JSONL)."""
    try:
        with open(path, "rb") as f:
            f.seek(0, os.SEEK_END)
            f.seek(max(0, f.tell() - 4 * 1024 * 1024))
            lines = f.read().decode("utf-8", errors="replace").splitlines()
    except (OSError, TypeError):
        return ""
    parts = []
    for line in reversed(lines):
        try:
            entry = json.loads(line)
        except ValueError:
            continue
        if entry.get("isSidechain"):
            continue
        if entry.get("type") == "user":
            break
        if entry.get("type") != "assistant":
            continue
        content = (entry.get("message") or {}).get("content") or []
        if isinstance(content, str):
            parts.append(content)
            continue
        blocks = [b for b in content if isinstance(b, dict)]
        if any(b.get("type") == "tool_use" for b in blocks):
            break
        parts.extend(reversed([b.get("text", "") for b in blocks if b.get("type") == "text"]))
    return "\n\n".join(reversed(parts)).strip()


def cmd_hook(args):
    """Claude Code `Stop` hook: send the reply to rtler. Never fails loudly, so Claude is never blocked."""
    try:
        payload = json.load(sys.stdin)
        if not server_running(args.port, timeout=0.5):
            return
        text = payload.get("last_assistant_message")
        if not isinstance(text, str) or not text.strip():
            text = last_reply_from_transcript(payload.get("transcript_path"))
        if not text or (not args.all and not RTL_RE.search(text)):
            return
        project = Path(payload.get("cwd") or "").name or "session"
        push(args.port, {
            "content": text, "title": f"Claude · {project}", "format": "md",
            "key": "claude:" + str(payload.get("session_id") or project), "append": True,
        })
    except Exception:  # noqa: BLE001 - a hook must never break the agent
        pass


def _is_our_hook(h):
    return re.search(r"rtler\.py'?\s+hook\b", h.get("command", "")) is not None


def cmd_claude_hook(args):
    try:
        settings = json.loads(CLAUDE_SETTINGS.read_text("utf-8")) if CLAUDE_SETTINGS.exists() else {}
    except ValueError:
        sys.exit(f"{CLAUDE_SETTINGS} is not valid JSON; not touching it.")
    hooks = settings.setdefault("hooks", {})
    groups = []
    for group in hooks.get("Stop", []):
        kept = [h for h in group.get("hooks", []) if not _is_our_hook(h)]
        if kept:
            groups.append({**group, "hooks": kept})
    if args.action == "install":
        command = f"{shlex.quote(str(ROOT / 'rtler.py'))} hook" + (" --all" if args.all else "")
        groups.append({"hooks": [{"type": "command", "command": command, "timeout": 10}]})
    if groups:
        hooks["Stop"] = groups
    else:
        hooks.pop("Stop", None)
    if not hooks:
        settings.pop("hooks")
    CLAUDE_SETTINGS.parent.mkdir(parents=True, exist_ok=True)
    if CLAUDE_SETTINGS.exists():
        shutil.copy2(CLAUDE_SETTINGS, CLAUDE_SETTINGS.with_name("settings.json.rtler-backup"))
    CLAUDE_SETTINGS.write_text(json.dumps(settings, indent=2, ensure_ascii=False) + "\n", "utf-8")
    if args.action == "install":
        which = "every reply" if args.all else "replies that contain Persian"
        print(f"✓ Claude Code hook installed in {CLAUDE_SETTINGS}: {which} will show up in rtler.")
        print("  It does nothing while rtler isn't running. New Claude sessions pick it up.")
    else:
        print(f"✓ Claude Code hook removed from {CLAUDE_SETTINGS}")


def main():
    p = argparse.ArgumentParser(prog="rtler", description="Mixed RTL/LTR text & Markdown viewer")
    sub = p.add_subparsers(dest="cmd")

    s = sub.add_parser("serve", help="start the server (default)")
    s.add_argument("--port", type=int, default=DEFAULT_PORT)
    s.add_argument("--no-open", action="store_true", help="don't open a browser")
    s.add_argument("--app", action="store_true", help="open as a standalone app window (Chrome/Chromium)")

    u = sub.add_parser("push", help="send text from a file or stdin into a new tab")
    u.add_argument("file", nargs="?", help="file to send (default: stdin)")
    u.add_argument("-t", "--title")
    u.add_argument("-f", "--format", choices=["md", "text"])
    u.add_argument("-k", "--key", help="send to the tab with this key (created if missing)")
    u.add_argument("-a", "--append", action="store_true", help="append to that tab instead of replacing")
    u.add_argument("--port", type=int, default=DEFAULT_PORT)

    h = sub.add_parser("hook", help="(used by Claude Code) read a Stop-hook payload from stdin")
    h.add_argument("--all", action="store_true", help="send English-only replies too")
    h.add_argument("--port", type=int, default=DEFAULT_PORT)

    c = sub.add_parser("claude-hook", help="install or remove the Claude Code hook")
    c.add_argument("action", choices=["install", "uninstall"])
    c.add_argument("--all", action="store_true", help="send English-only replies too")

    argv = sys.argv[1:]
    if not argv or argv[0] not in ("serve", "push", "hook", "claude-hook", "-h", "--help"):
        argv = ["serve", *argv]
    args = p.parse_args(argv)
    {"push": cmd_push, "hook": cmd_hook, "claude-hook": cmd_claude_hook}.get(args.cmd, cmd_serve)(args)


if __name__ == "__main__":
    main()
