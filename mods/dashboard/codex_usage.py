#!/usr/bin/env python3
"""Read Codex rate-limit usage through the official app-server JSON-RPC."""
import glob
import json
import os
import select
import shutil
import subprocess
import sys
import time


def find_codex():
    found = shutil.which("codex")
    if found:
        return found
    candidates = []
    candidates += sorted(glob.glob(os.path.expanduser("~/.nvm/versions/node/*/bin/codex")), reverse=True)
    candidates += sorted(glob.glob(os.path.expanduser("~/.local/share/fnm/node-versions/*/installation/bin/codex")), reverse=True)
    candidates += [os.path.expanduser("~/.local/bin/codex")]
    for path in candidates:
        if os.path.isfile(path) and os.access(path, os.X_OK):
            return path
    shell = subprocess.run(["bash", "-lc", "command -v codex"], capture_output=True, text=True, timeout=4)
    path = (shell.stdout or "").strip().splitlines()[-1:] or [""]
    if path and os.path.isfile(path[0]):
        return path[0]
    raise RuntimeError("codex tidak ditemukan di PATH")


def send(proc, payload):
    proc.stdin.write(json.dumps(payload) + "\n")
    proc.stdin.flush()


def wait_response(proc, want_id, deadline):
    while time.time() < deadline:
        remaining = deadline - time.time()
        if remaining <= 0:
            break
        ready, _, _ = select.select([proc.stdout], [], [], min(remaining, 0.5))
        if not ready:
            continue
        line = proc.stdout.readline()
        if not line:
            raise RuntimeError("codex app-server tertutup")
        try:
            msg = json.loads(line)
        except Exception:
            continue
        if msg.get("id") != want_id:
            continue
        if "error" in msg:
            err = msg.get("error") or {}
            raise RuntimeError(str(err.get("message") or "codex error"))
        return msg.get("result") or {}
    raise TimeoutError("codex app-server timeout")


def window(raw):
    if not isinstance(raw, dict):
        return None
    return {
        "pct": max(0, min(100, int(round(float(raw.get("usedPercent") or 0))))),
        "mins": int(raw.get("windowDurationMins") or 0),
        "resetsAt": int(raw.get("resetsAt") or 0),
    }


def main():
    binary = find_codex()
    proc = subprocess.Popen(
        [binary, "app-server", "--listen", "stdio://"],
        stdin=subprocess.PIPE,
        stdout=subprocess.PIPE,
        stderr=subprocess.DEVNULL,
        text=True,
        bufsize=1,
        env={**os.environ, "NO_COLOR": "1"},
    )
    deadline = time.time() + 8
    try:
        send(proc, {
            "id": 1,
            "method": "initialize",
            "params": {"clientInfo": {"name": "herdr-inbox-usage", "version": "1.0"}},
        })
        wait_response(proc, 1, deadline)
        send(proc, {"method": "initialized"})
        send(proc, {"id": 2, "method": "account/rateLimits/read", "params": {}})
        result = wait_response(proc, 2, deadline)
    finally:
        try:
            proc.terminate()
            proc.wait(timeout=1.5)
        except Exception:
            proc.kill()
        try:
            proc.stdin.close()
            proc.stdout.close()
        except Exception:
            pass

    limits = result.get("rateLimits") or {}
    if not limits:
        by_id = result.get("rateLimitsByLimitId") or {}
        limits = by_id.get("codex") or next(iter(by_id.values()), {})
    primary = window(limits.get("primary"))
    secondary = window(limits.get("secondary"))
    if not primary:
        raise RuntimeError("rate limit codex kosong")
    print(json.dumps({
        "plan": limits.get("planType") or "",
        "primary": primary,
        "secondary": secondary,
    }, separators=(",", ":")))


if __name__ == "__main__":
    try:
        main()
    except Exception as exc:
        print(str(exc), file=sys.stderr)
        sys.exit(1)
