#!/usr/bin/env python
# 把 public-main 快照（无个人数据）发布到公开代码仓，触发 GitHub Pages。
# 用法: python tools/publish-public.py [owner/repo]
import base64
import json
import os
import subprocess
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
REPO = sys.argv[1] if len(sys.argv) > 1 else "zjbnp6666/StudyVault-PWA"


def gh(args, payload=None):
    out = subprocess.run(
        ["gh", "api"] + args,
        input=json.dumps(payload).encode("utf-8") if payload is not None else None,
        capture_output=True,
    )
    if out.returncode != 0:
        raise RuntimeError(out.stderr.decode("utf-8", "replace")[:400])
    return json.loads(out.stdout.decode("utf-8") or "{}")


def main():
    files = subprocess.check_output(["git", "-C", ROOT, "ls-tree", "-r", "-z", "public-main"])
    entries = []
    leaked = []
    for rec in files.split(b"\0"):
        if not rec:
            continue
        meta, path = rec.split(b"\t", 1)
        mode, typ, sha = meta.split()
        if typ != b"blob":
            continue
        name = path.decode("utf-8")
        if name.startswith("data/"):
            leaked.append(name)
        blob = gh(
            ["--method", "POST", "repos/%s/git/blobs" % REPO, "--input", "-"],
            {
                "content": base64.b64encode(
                    subprocess.check_output(["git", "-C", ROOT, "cat-file", "blob", sha.decode()])
                ).decode("ascii"),
                "encoding": "base64",
            },
        )
        entries.append({"path": name, "mode": mode.decode(), "type": "blob", "sha": blob["sha"]})
    if leaked:
        raise SystemExit("refusing to publish personal data: " + ", ".join(leaked))

    tree = gh(["--method", "POST", "repos/%s/git/trees" % REPO, "--input", "-"], {"tree": entries})
    commit = gh(
        ["--method", "POST", "repos/%s/git/commits" % REPO, "--input", "-"],
        {"message": "StudyVault PWA public snapshot", "tree": tree["sha"], "parents": []},
    )
    gh(
        ["--method", "PATCH", "repos/%s/git/refs/heads/main" % REPO, "--input", "-"],
        {"sha": commit["sha"], "force": True},
    )
    print("published %d files, commit %s" % (len(entries), commit["sha"][:10]))


if __name__ == "__main__":
    main()
