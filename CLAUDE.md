# StudyVault PWA — 项目规则

开工前先完整读 `AGENTS.md`：设计令牌、文件范围、v2 改造规范、验收标准都在里面。

- 只改当前任务允许的文件
- 不要提交 git
- 不要动 `mockups/` 和 `AGENTS.md`
- 完成后用一句话总结改了什么

## 维护摘要（给后续会话）

- 公开代码仓 `zjbnp6666/StudyVault-PWA`（GitHub Pages）；私有数据仓 `zjbnp6666/studyvault-data`
- 在线 `https://zjbnp6666.github.io/StudyVault-PWA/`；本地桌面快捷方式起 8849
- **个人数据绝不入库**：`data/notes|daily|tasks|study|sessions|token-usage.json` 全部 gitignore；公开快照不能含 `data/`
- 发布流程：`python tools/smoke-test.py` → `python tools/sync-pwa.py` → `bash tools/publish-public.sh`
- 工作台看板变更会自动触发 `tools/sync-pwa.py`
- PAT 需要数据仓+笔记仓 Contents 读写；手机建议只读；写 token 只放桌面
- 番茄钟默认 45 分、无休息、循环铃只由「重置」停；日期每次现取，禁止缓存
- 用户偏好：亮白橙、系统无衬线字体（v39 起）、不要粗分割线、Token 只显示总量纯数字（千分位）、学习记录按时间段

## 维护详情（2026-12-04）

- **全局定位**：学习看板 + AI 工作台 + Token 日志的核心入口；在线 Pages，本地 8849
- **看板兜底**：当天 md 没写「今天干了啥」时，自动用其它小节内容，避免空白
- **Token**：`export-token-usage.py` 先刷新 `token_collector.py`，日期固定 GMT+8 当天；输出 14 天历史，PWA 显示近 7 天（日期+总量+Claude/Codex/GLM）
- **番茄钟**：默认 45 分、无休息；循环铃只由「重置」停；日期每次 `new Date()` 现取，禁止缓存
- **同步**：工作台看板变更自动触发 `tools/sync-pwa.py`；Windows 计划任务 `StudyVaultTokenSync` 每 30 分钟直跑 `pythonw sync-pwa.py`
- **发布红线**：先 commit 干净工作树；`publish-public.sh` 拒绝 `data/`、`.tmp-*`、`verify-*`、`font-sample-*`
- **手机**：更新后删主屏图标重加（SW 缓存）；写 token 只放桌面，手机建议只读显示
