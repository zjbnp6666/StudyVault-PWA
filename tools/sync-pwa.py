#!/usr/bin/env python
# 导出本地数据并发布到私有数据仓（供 PWA / 手机同步）。
# 由工作台 BOARD 更新后自动后台调用；也可手动运行。
import base64
import hashlib
import json
import os
import subprocess
import sys
import time

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
REPO = "zjbnp6666/studyvault-data"
FILES = [
    "data/notes.json",
    "data/daily.json",
    "data/tasks.json",
    "data/study.json",
    "data/token-usage.json",
]
LOCK = os.path.join(ROOT, "data", ".sync.lock")
HASH_FILE = os.path.join(ROOT, "data", ".sync-hash")
TOKEN_EXPORT = r"C:/Users/19184/.claude/scripts/export-token-usage.py"


def log(msg):
    print(time.strftime("%H:%M:%S"), msg, flush=True)


NO_WINDOW = getattr(subprocess, "CREATE_NO_WINDOW", 0)


def run(cmd, cwd=None):
    return subprocess.run(
        cmd, cwd=cwd or ROOT, capture_output=True, text=True,
        creationflags=NO_WINDOW,
    )


def gh(args, payload=None):
    out = subprocess.run(
        ["gh", "api"] + args,
        input=json.dumps(payload).encode("utf-8") if payload is not None else None,
        capture_output=True,
        creationflags=NO_WINDOW,
    )
    if out.returncode != 0:
        raise RuntimeError(out.stderr.decode("utf-8", "replace")[:300])
    return json.loads(out.stdout.decode("utf-8") or "{}")


def acquire_lock():
    if os.path.exists(LOCK):
        age = time.time() - os.path.getmtime(LOCK)
        if age < 300:
            return False
        try:
            os.remove(LOCK)
        except OSError:
            return False
    with open(LOCK, "w", encoding="utf-8") as f:
        f.write(str(os.getpid()))
    return True


def release_lock():
    try:
        os.remove(LOCK)
    except OSError:
        pass


def digest():
    h = hashlib.sha256()
    for rel in FILES:
        path = os.path.join(ROOT, rel)
        if os.path.exists(path):
            h.update(rel.encode())
            with open(path, "rb") as f:
                h.update(f.read())
    return h.hexdigest()


def export_data():
    r = run([sys.executable, os.path.join(ROOT, "tools", "export-data.py")])
    if r.returncode != 0:
        log("export-data failed: " + (r.stderr or r.stdout)[:200])
        return False
    if os.path.exists(TOKEN_EXPORT):
        today = time.strftime("%Y-%m-%d")
        r = run([sys.executable, TOKEN_EXPORT, today])
        if r.returncode != 0:
            log("token export failed (ignored): " + (r.stderr or r.stdout)[:200])
    return True


def publish():
    ref = gh(["repos/%s/git/ref/heads/main" % REPO])
    parent = ref.get("object", {}).get("sha")
    entries = []
    for rel in FILES:
        path = os.path.join(ROOT, rel)
        if not os.path.exists(path):
            continue
        with open(path, "rb") as f:
            raw = f.read()
        blob = gh(
            ["--method", "POST", "repos/%s/git/blobs" % REPO, "--input", "-"],
            {"content": base64.b64encode(raw).decode("ascii"), "encoding": "base64"},
        )
        entries.append({"path": rel, "mode": "100644", "type": "blob", "sha": blob["sha"]})
    tree = gh(
        ["--method", "POST", "repos/%s/git/trees" % REPO, "--input", "-"],
        {"tree": entries},
    )
    commit = gh(
        ["--method", "POST", "repos/%s/git/commits" % REPO, "--input", "-"],
        {
            "message": "chore: sync data from desktop " + time.strftime("%Y-%m-%d %H:%M"),
            "tree": tree["sha"],
            "parents": [parent] if parent else [],
        },
    )
    gh(
        ["--method", "PATCH", "repos/%s/git/refs/heads/main" % REPO, "--input", "-"],
        {"sha": commit["sha"], "force": True},
    )
    log("published %d files -> %s" % (len(entries), commit["sha"][:10]))


def main():
    if not acquire_lock():
        return 0
    try:
        if not export_data():
            return 1
        new_hash = digest()
        if os.path.exists(HASH_FILE):
            with open(HASH_FILE, encoding="utf-8") as f:
                if f.read().strip() == new_hash:
                    log("no data change, skip")
                    return 0
        publish()
        with open(HASH_FILE, "w", encoding="utf-8") as f:
            f.write(new_hash)
        return 0
    except Exception as exc:
        log("sync failed: " + str(exc)[:300])
        return 1
    finally:
        release_lock()


if __name__ == "__main__":
    sys.exit(main())
