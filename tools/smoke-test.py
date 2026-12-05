#!/usr/bin/env python3
"""StudyVault PWA 冒烟测试。

前置条件：http://localhost:8849 已经由 `python -m http.server 8849` 启动。
依赖：websockets（使用 Chrome DevTools Protocol 驱动无头 Chrome）。
"""

from __future__ import annotations

import asyncio
import json
import os
import shutil
import subprocess
import sys
import tempfile
import time
import urllib.error
import urllib.request
from pathlib import Path
from typing import Awaitable, Callable

import websockets


if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8")


BASE_URL = "http://localhost:8849"
DEBUG_URL = "http://127.0.0.1:9333"
CHROME_CANDIDATES = (
    Path(r"C:\Program Files\Google\Chrome\Application\chrome.exe"),
    Path(r"C:\Program Files (x86)\Google\Chrome\Application\chrome.exe"),
    Path(os.environ.get("LOCALAPPDATA", "")) / "Google" / "Chrome" / "Application" / "chrome.exe",
)
CHECKS = {
    1: "HTTP 资源",
    2: "笔记列表",
    3: "打开编辑器",
    4: "番茄钟",
    5: "主题切换",
}
RESULTS: dict[int, bool] = {}
OPENER = urllib.request.build_opener(urllib.request.ProxyHandler({}))


def report(index: int, ok: bool, detail: str = "") -> None:
    if index in RESULTS:
        return
    RESULTS[index] = ok
    suffix = f" - {detail}" if detail else ""
    print(f"{'PASS' if ok else 'FAIL'} {index}/5 {CHECKS[index]}{suffix}", flush=True)


def http_status(url: str) -> int | str:
    request = urllib.request.Request(url, headers={"Cache-Control": "no-cache"})
    try:
        with OPENER.open(request, timeout=10) as response:
            return response.status
    except urllib.error.HTTPError as exc:
        return exc.code
    except Exception as exc:  # noqa: BLE001 - 结果需要汇总成 FAIL，而不是中断测试
        return f"ERR:{exc}"


def check_http() -> None:
    paths = (
        "/",
        "/data/notes.json",
        "/data/daily.json",
        "/data/tasks.json",
        "/data/token-usage.json",
    )
    statuses = [(path, http_status(BASE_URL + path)) for path in paths]
    ok = all(status == 200 for _, status in statuses)
    detail = ", ".join(f"{path}={status}" for path, status in statuses)
    report(1, ok, detail)


def find_chrome() -> Path | None:
    for candidate in CHROME_CANDIDATES:
        if candidate.is_file():
            return candidate
    return None



def kill_port(port: int = 9333) -> None:
    """Free the debug port from a leftover headless Chrome on Windows."""
    try:
        out = subprocess.run(["netstat", "-ano"], capture_output=True, text=True).stdout
    except Exception:
        return
    for line in out.splitlines():
        if f":{port}" in line and "LISTENING" in line:
            pid = line.split()[-1]
            subprocess.run(["taskkill", "/PID", pid, "/F"], capture_output=True)


def launch_chrome(chrome: Path, profile_dir: str) -> subprocess.Popen[bytes]:
    command = [
        str(chrome),
        "--headless=new",
        "--remote-debugging-port=9333",
        "--remote-allow-origins=*",
        f"--user-data-dir={profile_dir}",
        "--no-first-run",
        "--no-default-browser-check",
        "--disable-gpu",
        "--no-sandbox",
        "--disable-crash-reporter",
        "--disable-breakpad",
        "--disable-extensions",
        "--disable-sync",
        "--window-size=390,844",
        f"{BASE_URL}/#notes",
    ]
    return subprocess.Popen(
        command,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
        creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
    )


def debug_json(path: str) -> object:
    with OPENER.open(DEBUG_URL + path, timeout=1) as response:
        return json.loads(response.read().decode("utf-8"))


def wait_for_page_target(process: subprocess.Popen[bytes], timeout: float = 20.0) -> dict:
    deadline = time.monotonic() + timeout
    last_error: Exception | None = None
    while time.monotonic() < deadline:
        try:
            targets = debug_json("/json/list")
            pages = [
                target for target in targets
                if isinstance(target, dict)
                and target.get("type") == "page"
                and target.get("webSocketDebuggerUrl")
            ]
            preferred = [target for target in pages if str(target.get("url", "")).startswith(BASE_URL)]
            if preferred:
                return preferred[0]
            if pages:
                return pages[0]
        except Exception as exc:  # Chrome 调试端口尚未就绪
            last_error = exc
        time.sleep(0.1)
    raise RuntimeError(f"等待 Chrome 调试端口超时: {last_error} (chrome exit={process.poll()})")


def stop_chrome(process: subprocess.Popen[bytes] | None) -> None:
    if process is None or process.poll() is not None:
        return
    try:
        process.terminate()
        process.wait(timeout=8)
    except subprocess.TimeoutExpired:
        process.kill()
        try:
            process.wait(timeout=5)
        except subprocess.TimeoutExpired:
            pass


class CDP:
    def __init__(self, websocket) -> None:
        self.websocket = websocket
        self.next_id = 0

    async def send(self, method: str, params: dict | None = None) -> dict:
        self.next_id += 1
        message_id = self.next_id
        await self.websocket.send(json.dumps(
            {"id": message_id, "method": method, "params": params or {}},
            ensure_ascii=False,
        ))
        while True:
            raw = await asyncio.wait_for(self.websocket.recv(), timeout=30)
            if isinstance(raw, bytes):
                raw = raw.decode("utf-8")
            message = json.loads(raw)
            if message.get("id") != message_id:
                continue
            error = message.get("error")
            if error:
                raise RuntimeError(f"{method} 失败: {error.get('message')} ({error.get('code')})")
            return message.get("result", {})

    async def evaluate(
        self,
        expression: str,
        *,
        await_promise: bool = False,
        user_gesture: bool = False,
    ):
        result = await self.send("Runtime.evaluate", {
            "expression": expression,
            "awaitPromise": await_promise,
            "returnByValue": True,
            "userGesture": user_gesture,
        })
        exception = result.get("exceptionDetails")
        if exception:
            remote = exception.get("exception") or {}
            description = remote.get("description") or exception.get("text") or "JavaScript 异常"
            raise RuntimeError(description)
        remote = result.get("result") or {}
        if remote.get("subtype") == "null":
            return None
        return remote.get("value")


async def wait_until(
    cdp: CDP,
    expression: str,
    message: str,
    timeout: float = 15.0,
) -> object:
    deadline = time.monotonic() + timeout
    last_error: Exception | None = None
    while time.monotonic() < deadline:
        try:
            value = await cdp.evaluate(expression)
            if value:
                return value
        except Exception as exc:  # 导航过程中执行上下文可能短暂失效，继续轮询
            last_error = exc
        await asyncio.sleep(0.1)
    if last_error:
        raise RuntimeError(f"{message}（最后错误: {last_error}）")
    raise RuntimeError(message)


async def navigate(cdp: CDP, page: str) -> None:
    result = await cdp.send("Page.navigate", {"url": f"{BASE_URL}/#{page}"})
    if result.get("errorText"):
        raise RuntimeError(f"打开 #{page} 失败: {result['errorText']}")
    await wait_until(
        cdp,
        "document.readyState === 'complete'",
        f"#{page} 页面加载超时",
        timeout=20.0,
    )


async def check_notes(cdp: CDP) -> tuple[bool, str]:
    await navigate(cdp, "notes")
    await wait_until(
        cdp,
        "document.querySelectorAll('.note-row').length > 0",
        "笔记列表没有出现 .note-row",
    )
    snapshot = await cdp.evaluate(
        "({hash: location.hash, count: document.querySelectorAll('.note-row').length})"
    )
    ok = snapshot.get("hash") == "#notes" and snapshot.get("count", 0) > 0
    return ok, f"hash={snapshot.get('hash')}, note-row={snapshot.get('count')}"


async def check_editor(cdp: CDP) -> tuple[bool, str]:
    await navigate(cdp, "notes")
    await wait_until(
        cdp,
        "document.querySelectorAll('.note-row').length > 0",
        "没有可点击的笔记",
    )
    clicked = await cdp.evaluate(
        "(() => { const row = document.querySelector('.note-row');"
        " if (!row) return false; row.click(); return true; })()",
        user_gesture=True,
    )
    if not clicked:
        return False, "第一条笔记点击失败"
    await wait_until(
        cdp,
        "location.hash === '#editor' && "
        "Boolean(document.querySelector('#editor-body')?.value.length > 0)",
        "未进入编辑器或正文为空",
    )
    snapshot = await cdp.evaluate(
        "({hash: location.hash, length: document.querySelector('#editor-body')?.value.length || 0})"
    )
    ok = snapshot.get("hash") == "#editor" and snapshot.get("length", 0) > 0
    return ok, f"hash={snapshot.get('hash')}, body.length={snapshot.get('length')}"


async def check_pomodoro(cdp: CDP) -> tuple[bool, str]:
    await navigate(cdp, "logs")
    await wait_until(
        cdp,
        "Boolean(document.querySelector('#pomodoro-toggle'))",
        "找不到 #pomodoro-toggle",
    )
    clicked = await cdp.evaluate(
        "(() => { const button = document.querySelector('#pomodoro-toggle');"
        " if (!button) return false; button.click(); return true; })()",
        user_gesture=True,
    )
    running = False
    try:
        await wait_until(
            cdp,
            "(() => { try { return JSON.parse(localStorage.getItem('sv.pomodoro') || '{}').running === true; }"
            " catch (_) { return false; } })()",
            "sv.pomodoro 未记录 running=true",
            timeout=5.0,
        )
        running = True
    finally:
        reset_clicked = await cdp.evaluate(
            "(() => { const button = document.querySelector('#pomodoro-reset');"
            " if (!button) return false; button.click(); return true; })()",
            user_gesture=True,
        )
    ok = bool(clicked) and running and bool(reset_clicked)
    return ok, f"toggle_clicked={bool(clicked)}, running={running}, reset_clicked={bool(reset_clicked)}"


async def check_theme(cdp: CDP) -> tuple[bool, str]:
    before = await cdp.evaluate("document.documentElement.dataset.theme || null")
    clicked = await cdp.evaluate(
        "(() => { const button = document.querySelector('#theme-toggle');"
        " if (!button) return false; button.click(); return true; })()",
        user_gesture=True,
    )
    if not clicked:
        return False, "找不到 #theme-toggle"
    after = await cdp.evaluate("document.documentElement.dataset.theme || null")
    ok = after != before
    return ok, f"{before!r} -> {after!r}"


async def run_check(
    cdp: CDP,
    index: int,
    checker: Callable[[CDP], Awaitable[tuple[bool, str]]],
) -> None:
    try:
        ok, detail = await checker(cdp)
        report(index, ok, detail)
    except Exception as exc:  # noqa: BLE001 - 单条失败后继续执行剩余检查
        report(index, False, str(exc))


async def run_browser_checks(websocket_url: str) -> None:
    async with websockets.connect(
        websocket_url,
        max_size=8 * 1024 * 1024,
        open_timeout=10,
        close_timeout=5,
    ) as websocket:
        cdp = CDP(websocket)
        try:
            await run_check(cdp, 2, check_notes)
            await run_check(cdp, 3, check_editor)
            await run_check(cdp, 4, check_pomodoro)
            await run_check(cdp, 5, check_theme)
        finally:
            try:
                await asyncio.wait_for(cdp.send("Browser.close"), timeout=5)
            except Exception:
                pass


def finish() -> int:
    for index in range(1, 6):
        if index not in RESULTS:
            report(index, False, "未执行")
    passed = sum(1 for index in range(1, 6) if RESULTS.get(index))
    ok = passed == 5
    print(f"总结果: {'PASS' if ok else 'FAIL'} ({passed}/5)", flush=True)
    return 0 if ok else 1


def main() -> int:
    check_http()

    chrome = find_chrome()
    if chrome is None:
        for index in range(2, 6):
            report(index, False, "未找到 Chrome")
        return finish()

    profile_dir = tempfile.mkdtemp(prefix="studyvault-smoke-")
    process: subprocess.Popen[bytes] | None = None
    try:
        kill_port()
        process = launch_chrome(chrome, profile_dir)
        target = wait_for_page_target(process)
        asyncio.run(run_browser_checks(target["webSocketDebuggerUrl"]))
    except Exception as exc:  # noqa: BLE001 - 汇总成 FAIL，保证每条都有输出
        for index in range(2, 6):
            report(index, False, f"浏览器检查未完成: {exc}")
    finally:
        stop_chrome(process)
        kill_port()
        shutil.rmtree(profile_dir, ignore_errors=True)

    return finish()


if __name__ == "__main__":
    sys.exit(main())
