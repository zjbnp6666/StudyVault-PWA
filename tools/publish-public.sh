#!/usr/bin/env bash
# 重新生成无个人数据的 public-main 快照并发布到 GitHub Pages。
set -euo pipefail
cd "$(dirname "$0")/.."

git checkout main
if ! git diff --quiet || ! git diff --cached --quiet || [ -n "$(git ls-files --others --exclude-standard)" ]; then
  echo "refusing: commit or clean working tree before publishing" >&2
  exit 1
fi
git branch -D public-main 2>/dev/null || true
git checkout --orphan public-main
git add -A
git commit -m "StudyVault PWA public snapshot $(date +%F)"
if git ls-tree -r --name-only HEAD | grep -qE '^(data/|\.tmp-|verify-|font-sample-)'; then
  echo "refusing: personal data or temp artifacts present in snapshot" >&2
  git checkout main
  exit 1
fi
git checkout main
python tools/publish-public.py
