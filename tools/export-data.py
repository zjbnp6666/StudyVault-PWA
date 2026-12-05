#!/usr/bin/env python3
"""Export local StudyVault data as UTF-8 JSON files for the PWA."""

from __future__ import annotations

import csv
import html
import json
import os
import re
import sys
from datetime import datetime
from pathlib import Path
from typing import Any


ROOT = Path(__file__).resolve().parent.parent
DEFAULT_VAULT_DIR = Path("C:/\u684c\u9762\u56fe\u6807/\u5b9d\u54e5\u5b66\u4e60\u4ed3")
DEFAULT_DAILY_DIR = Path("D:/QTT/StudyVault/\u6bcf\u65e5\u770b\u677f")
DEFAULT_WORKBENCH_DIR = Path("C:/Users/19184/.claude/workbench")
DEFAULT_OUT_DIR = ROOT / "data"

NOTES_LIMIT = 300
DAILY_LIMIT = 7
TASK_FIELDS = ("id", "status", "created", "updated", "repo", "script", "patch", "title")
FRONTMATTER_LINE_LIMIT = 40
HEADING_RE = re.compile(r"^(#{1,3})[ \t]+(.+?)[ \t]*$")
DATE_FILE_RE = re.compile(r"^(\d{4}-\d{2}-\d{2})\.md$")


def env_path(name: str, default: Path) -> Path:
    value = os.environ.get(name)
    return Path(value).expanduser() if value else default


def read_text(path: Path) -> str:
    for encoding in ("utf-8-sig", "gb18030"):
        try:
            return path.read_text(encoding=encoding)
        except UnicodeDecodeError:
            continue
    return path.read_text(encoding="utf-8", errors="replace")


def remove_frontmatter(text: str) -> str:
    lines = text.split("\n")
    if not lines or lines[0].rstrip("\r") != "---":
        return text

    search_end = min(len(lines), FRONTMATTER_LINE_LIMIT)
    for index in range(1, search_end):
        if lines[index].strip() == "---":
            return "\n".join(lines[index + 1 :])
    return text


def strip_markdown(text: str) -> str:
    text = text.replace("\r\n", "\n").replace("\r", "\n")
    text = remove_frontmatter(text)

    lines: list[str] = []
    in_fence = False
    for line in text.split("\n"):
        stripped = line.lstrip()
        if stripped.startswith("```") or stripped.startswith("~~~"):
            in_fence = not in_fence
            continue
        if in_fence:
            lines.append(line)
            continue
        if "---" in line and re.fullmatch(r"\s*\|?[\s:|-]+\|?\s*", line):
            continue
        line = re.sub(r"^\s{0,3}#{1,6}\s*", "", line)
        line = re.sub(r"^\s*>+\s?", "", line)
        line = re.sub(r"^\s*(?:[-+*]|\d+[.)])\s+(?:\[[ xX]\]\s+)?", "", line)
        line = re.sub(r"^\s*([-*_])(?:\s*\1){2,}\s*$", "", line)
        lines.append(line)

    text = "\n".join(lines)
    text = re.sub(r"!\[([^\]]*)\]\([^)]+\)", r"\1", text)
    text = re.sub(r"\[([^\]]+)\]\([^)]+\)", r"\1", text)
    text = re.sub(r"`+([^`]*)`+", r"\1", text)
    text = re.sub(r"(\*\*|__)(.*?)\1", r"\2", text)
    text = re.sub(r"(?<!\w)(\*|_)([^*_]+)\1(?!\w)", r"\2", text)
    text = re.sub(r"~~(.*?)~~", r"\1", text)
    text = re.sub(r"<[^>]+>", "", text)
    text = html.unescape(text)
    text = re.sub(r"\s+", " ", text).strip()
    return text[:120]


def export_notes(vault_dir: Path) -> list[dict[str, Any]]:
    if not vault_dir.is_dir():
        print(f"warning: vault directory not found: {vault_dir}")
        return []

    candidates: list[tuple[float, str, Path]] = []
    for path in vault_dir.rglob("*.md"):
        try:
            relative = path.relative_to(vault_dir)
        except ValueError:
            continue
        if any(part.lower() == ".git" for part in relative.parts):
            continue
        if not path.is_file():
            continue
        try:
            modified = path.stat().st_mtime
        except OSError:
            continue
        candidates.append((modified, relative.as_posix(), path))

    candidates.sort(key=lambda item: (-item[0], item[1].lower()))
    notes: list[dict[str, Any]] = []
    for modified, relative, path in candidates[:NOTES_LIMIT]:
        parts = Path(relative).parts
        category = parts[0] if len(parts) > 1 else "\u672a\u5206\u7c7b"
        try:
            content = read_text(path)
            snippet = strip_markdown(content)
        except OSError:
            content = ""
            snippet = ""
        mtime = datetime.fromtimestamp(modified).astimezone().isoformat(timespec="seconds")
        notes.append(
            {
                "name": path.stem,
                "path": relative,
                "cat": category,
                "mtime": mtime,
                "snippet": snippet,
                "content": content,
            }
        )
    return notes


def parse_daily_document(text: str, fallback_title: str) -> tuple[str, list[dict[str, str]]]:
    sections: list[dict[str, str]] = []
    current_heading: str | None = None
    current_body: list[str] = []
    title: str | None = None
    in_fence = False

    def append_section() -> None:
        if current_heading is not None:
            sections.append(
                {
                    "heading": current_heading,
                    "body": "\n".join(current_body).strip(),
                }
            )

    for line in text.replace("\r\n", "\n").replace("\r", "\n").split("\n"):
        stripped = line.lstrip()
        if stripped.startswith("```") or stripped.startswith("~~~"):
            if current_heading is not None:
                current_body.append(line)
            in_fence = not in_fence
            continue

        match = None if in_fence else HEADING_RE.match(line)
        if match:
            append_section()
            level, heading = match.groups()
            heading = re.sub(r"\s+#+\s*$", "", heading.strip())
            current_heading = heading
            current_body = []
            if level == "#" and title is None:
                title = heading
            continue

        if current_heading is not None:
            current_body.append(line)

    append_section()
    return title or fallback_title, sections


def export_daily(daily_dir: Path) -> list[dict[str, Any]]:
    if not daily_dir.is_dir():
        print(f"warning: daily directory not found: {daily_dir}")
        return []

    candidates: list[tuple[str, Path]] = []
    for path in daily_dir.iterdir():
        match = DATE_FILE_RE.match(path.name)
        if match and path.is_file():
            candidates.append((match.group(1), path))
    candidates.sort(key=lambda item: item[0], reverse=True)

    daily: list[dict[str, Any]] = []
    for date, path in candidates[:DAILY_LIMIT]:
        try:
            text = read_text(path)
        except OSError:
            continue
        title, sections = parse_daily_document(text, date)
        daily.append({"date": date, "title": title, "sections": sections})
    return daily


def last_path_segment(value: str) -> str:
    normalized = value.replace("\\", "/").rstrip("/")
    return normalized.rsplit("/", 1)[-1] if normalized else ""


def public_script_path(value: str) -> str:
    normalized = value.replace("\\", "/")
    if normalized.startswith("/") or re.match(r"^[A-Za-z]:/", normalized):
        return last_path_segment(normalized)
    return normalized


def export_tasks(workbench_dir: Path) -> list[dict[str, Any]]:
    index_path = workbench_dir if workbench_dir.is_file() else workbench_dir / "index.tsv"
    if not index_path.is_file():
        print(f"warning: workbench index not found: {index_path}")
        return []

    tasks: list[dict[str, Any]] = []
    with index_path.open("r", encoding="utf-8-sig", newline="") as handle:
        reader = csv.DictReader(handle, delimiter="\t")
        for row in reader:
            if not row or not any((row.get(field) or "").strip() for field in TASK_FIELDS):
                continue
            task: dict[str, Any] = {}
            for field in ("id", "status", "created", "updated"):
                value = (row.get(field) or "").strip()
                task[field] = value
            task["repo"] = last_path_segment((row.get("repo") or "").strip())
            task["script"] = public_script_path((row.get("script") or "").strip())
            task["hasPatch"] = bool((row.get("patch") or "").strip())
            task["title"] = (row.get("title") or "").strip()
            if task["id"]:
                tasks.append(task)

    tasks.sort(key=lambda task: (task["updated"], task["id"]), reverse=True)
    return tasks


def write_json(path: Path, payload: dict[str, Any]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    temporary = path.with_name(path.name + ".tmp")
    with temporary.open("w", encoding="utf-8", newline="\n") as handle:
        json.dump(payload, handle, ensure_ascii=False, indent=2)
        handle.write("\n")
    os.replace(temporary, path)


def main() -> int:
    vault_dir = env_path("VAULT_DIR", DEFAULT_VAULT_DIR)
    daily_dir = env_path("DAILY_DIR", DEFAULT_DAILY_DIR)
    workbench_dir = env_path("WORKBENCH_DIR", DEFAULT_WORKBENCH_DIR)
    out_dir = env_path("OUT_DIR", DEFAULT_OUT_DIR)

    missing_sources: list[Path] = []
    if not vault_dir.is_dir():
        missing_sources.append(vault_dir)
    if not daily_dir.is_dir():
        missing_sources.append(daily_dir)
    if not (workbench_dir.is_dir() or workbench_dir.is_file()):
        missing_sources.append(workbench_dir)
    if missing_sources:
        for path in missing_sources:
            print(f"error: source directory not found: {path}", file=sys.stderr)
        return 2

    notes = export_notes(vault_dir)
    daily = export_daily(daily_dir)
    tasks = export_tasks(workbench_dir)
    generated_at = datetime.now().astimezone().isoformat(timespec="seconds")

    write_json(out_dir / "notes.json", {"generatedAt": generated_at, "notes": notes})
    write_json(out_dir / "daily.json", {"generatedAt": generated_at, "daily": daily})
    write_json(out_dir / "tasks.json", {"generatedAt": generated_at, "tasks": tasks})
    print(f"Exported notes={len(notes)} daily={len(daily)} tasks={len(tasks)} to {out_dir}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
