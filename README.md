# StudyVault PWA

StudyVault 的手机工作台：黑白像素 + 亮橙点缀，手机优先、桌面响应式。

## 功能

- 看板：今日/明日/没把握 + AI 工作台状态 + Token 用量
- 笔记：分类、搜索、Markdown 编辑（本地草稿）
- 任务：AI 工作台任务状态
- 日志：手机上写三段日志，存本地；番茄钟 25/5，完成一次 +25 分钟
- 我的：统计、技能树、Token 用量、今日/本周学习、每月学习时间表、主题切换
- PWA：可加到主屏幕，离线打开

## 本地运行

```bash
cd D:/QTT/StudyVault-PWA
python tools/export-data.py      # 导出真实笔记/看板/任务
python -m http.server 8849
# 打开 http://localhost:8849
```

手机与电脑同一 WiFi 时，用 `http://电脑局域网IP:8849` 访问。

## 数据

`tools/export-data.py` 从本机导出：

- `data/notes.json` ← `C:/桌面图标/宝哥学习仓`
- `data/daily.json` ← `D:/QTT/StudyVault/每日看板`
- `data/tasks.json` ← `~/.claude/workbench`
- `data/token-usage.json` ← `~/.claude/scripts/export-token-usage.py`

读不到数据时自动回退 `js/mock.js`。

## 技术

纯 HTML/CSS/原生 JS，无构建、无外部依赖；Service Worker 离线缓存；Ark Pixel 字体（MIT）。

## 隐私

`data/notes.json`、`data/daily.json`、`data/tasks.json` 含个人笔记与本机路径，默认不提交 git，只在本机生成和访问。

## 手机 / 远程访问

- 在线地址：https://zjbnp6666.github.io/StudyVault-PWA/
- 手机 Safari 打开后「分享 → 添加到主屏幕」
- 在线版不含个人数据；在「我的 → GitHub 同步」填 fine-grained PAT（只读 `zjbnp6666/studyvault-data` 的 Contents 权限）和数据仓名，保存并同步
- PAT 只存本机 localStorage，不写回仓库

## 写回与自检

- 日志提交 → 私有仓 `data/logs/<YYYY-MM-DD>.md`
- 笔记推送 → 笔记仓（默认 `zjbnp6666/bao-study`，可在设置改）
- 写回需要 PAT 对「数据仓 + 笔记仓」都有 Contents 读写权限
- 冒烟测试：`python tools/smoke-test.py`（需本地 8849 已启动）
- 学习目标/连续天数/14 天趋势在「我的」页

## 发布与同步（维护者用）

```bash
python tools/smoke-test.py        # 5 条冒烟检查（需本地 8849 已启动）
python tools/sync-pwa.py          # 导出 notes/daily/tasks/token/study 并推私有仓
bash tools/publish-public.sh      # 生成无个人数据的 public-main 并发布 GitHub Pages
```

- 公开代码仓：`zjbnp6666/StudyVault-PWA`（GitHub Pages）
- 私有数据仓：`zjbnp6666/studyvault-data`
- 个人数据（notes/daily/tasks/study/sessions/token）全部 gitignore，**绝不入库**
- PAT 需要「数据仓 + 笔记仓」的 Contents 读写；手机建议只读
