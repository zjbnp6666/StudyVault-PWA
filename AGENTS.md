# StudyVault PWA — 项目说明（Codex 开工前必读）

## 目标
把 StudyVault 学习仓做成手机可用的 PWA 工作台：手机优先，桌面响应式。
数据源最终是 GitHub 仓库（笔记 = 宝哥学习仓；看板/日志 = StudyVault 仓）。
**第一阶段只做静态骨架 + mock 数据**，不接网络。

## 技术约束
- 纯 HTML / CSS / 原生 JS；无框架、无构建、无 CDN、无外部请求
- 必须能 `python -m http.server` 直接跑起来
- 字体用 `mockups/fonts/ark-pixel-12px-latin.woff2` 和 `ark-pixel-12px-zh_hans.woff2`（MIT），`@font-face` 本地引用
- PWA：`manifest.webmanifest` + `sw.js` 缓存壳
- 手机 390px：底部 5 Tab；≥1024px：左侧栏 + 三栏看板
- 默认亮色；`<html data-theme="dark">` 可切深色

## 设计令牌（亮色）
```
--page:#e9e4d7; --bg:#f5f2e9; --card:#fffdf6;
--fg:#111111;  --muted:#6d675c;
--line2:#d8d2c3; --panel:#efeadd;
--accent:#ff5a00; --accent-ink:#111111;
```
规则：零圆角；1px 分割线或不用线，卡片靠底色区分；橙色只用于活动 Tab、主按钮、大数字、待审状态。

## 页面结构
1. 看板：今天干了啥 / 明天能干啥 / 我没把握的 / AI 工作台状态 / 最近更新
2. 笔记：搜索框、分类 chips、笔记列表
3. 编辑：标题 + Markdown 文本域 + 工具栏 + 推送按钮（第一阶段仅 UI）
4. 任务：状态筛选 + 任务卡片（合并/看补丁按钮仅 UI）
5. 日志：今天干了啥 / 明天能干啥 / 我没把握的 三段输入 + 提交按钮（第一阶段存 localStorage）

## 文件范围（T0001 只允许改这些）
`index.html`、`css/tokens.css`、`css/app.css`、`js/app.js`、`js/mock.js`、
`manifest.webmanifest`、`sw.js`、`icons/`（可选）。
不要改 `mockups/`、`AGENTS.md`，不要提交 git。

## 验收
- 无 console 报错
- 390px（手机）和 1440px（桌面）两档布局正确
- 五个 Tab 可切换；桌面侧栏同步高亮
- 亮/深色切换按钮可用
- 刷新后离线仍能打开壳

## v2 改造规范（2026-12-02）
目标是"像一个像素工作台"，不是普通笔记网页。

### 导航
- 底部/侧栏 5 项改为：**看板 / 笔记 / 任务 / 日志 / 我的**
- 编辑不再是 Tab：从笔记页的「+」或笔记条目进入全屏编辑，返回笔记页
- 「我的」页包含：统计、技能树进度、Token 用量、主题切换、GitHub 连接状态（mock）

### 像素质感（必须做）
- 所有图标改成 **12×12 像素网格内联 SVG**（粗块矩形，禁止细线条图标）
- 卡片/主按钮加硬阴影：`box-shadow: 3px 3px 0 #111`（暗色主题用 `#000`），按下时位移 1px、阴影缩短
- 顶部栏或区块标题加 2×2 点阵纹理（`repeating-linear-gradient`）
- 零圆角不变；橙色只用于活动 Tab、主按钮、大数字、待审状态

### 版面密度
- 桌面：`max-width:1600px`，三栏填满高度；左栏看板、中栏任务、右栏最近更新+本周概览+Token
- 手机：卡片 padding 10–12px，间距收紧；AI 工作台下方加一条 Token 用量条
- 不允许出现大片空白或内容断在半截

### Token 用量
- 主对比条只算**真实输入+输出**；缓存读单独用灰条/小标签显示，不参与主条
- 看板和「我的」页统一为 3 行：模型名 | bar | 数值；数值右对齐
- GLM 数据条允许用橙色（作为最小值的视觉锚点），其余保持黑/灰
- 数据从 `data/token-usage.json` 读取（由 `~/.claude/scripts/export-token-usage.py` 从 `token_usage.cache.json` 导出），读不到时回退 `js/mock.js`
- 刷新数据：`python C:/Users/19184/.claude/scripts/export-token-usage.py [YYYY-MM-DD]`，然后刷新页面
- 文案注明：真实 20.3M · 缓存 187.8M 这类拆分

## v2 文件范围
`index.html`、`css/tokens.css`、`css/app.css`、`js/app.js`、`js/mock.js`、`sw.js`（仅资源清单需要时）、`icons/`。
不改 `mockups/`、`AGENTS.md`，不提交 git。

## v2 验收
- 390px iframe：5 个 Tab 正常，无横向溢出
- 1440px：三栏无大片空白，Token 卡可见
- 五个页面可切换；主题切换、日志保存正常
- 无 console 报错

## 数据层（v3，2026-12-03）
本地数据由 `tools/export-data.py` 导出到 `data/`，PWA 只 fetch 静态 JSON，读不到时回退 `js/mock.js`。

- `data/notes.json`：`{generatedAt, notes:[{name,path,cat,mtime,snippet}]}`
- `data/daily.json`：`{generatedAt, daily:[{date,title,sections:[{heading,body}]}]}`，最近 7 天
- `data/tasks.json`：`{generatedAt, tasks:[{id,status,created,updated,repo,script,patch,title}]}`
- 看板取 `daily[0]`；标题含「今天干了什么/今天干了啥」「明天能干什么/明天能干啥」「我没把握的」映射到三栏
- 笔记页用 notes.json 的 cat 生成分类 chips，按 mtime 倒序；搜索在 name+path+snippet 上做
- 任务页用 tasks.json 渲染状态
- 三个 JSON 不进 SW 预缓存清单（本地文件可能不存在，会导致 install 失败）；`/data/` 请求网络优先，成功后写入运行时缓存
- 刷新：`python tools/export-data.py`（默认读本机路径，可用环境变量覆盖）
- 本阶段不做 GitHub 写回；设置页只展示数据源、generatedAt 和「未连接」状态

## v3 验收
- 断网后仍能打开壳并显示上次缓存的数据
- 有真实 JSON 时不再显示 mock 文案；无 JSON 时回退 mock 并在设置页标明
- 390/1440 两档无横向溢出

## v4 番茄钟 + 每日学习时长（2026-12-03）
- 番茄钟：25 分钟专注 / 5 分钟休息，开始 / 暂停 / 重置
- 完成一个专注：今日学习时长 +25 分钟，toast「专注完成 +25 分钟」
- **日期纪律：每次记录和渲染都重新取 `new Date()` 的本地日期，禁止 init 时缓存日期**（之前日志踩过跨午夜写错日期的坑）
- 跨午夜：按番茄钟完成的时刻记到当天
- 计时用绝对结束时间戳（`Date.now() + 剩余毫秒`）计算，不依赖 `setInterval` 精度；切 Tab 不丢
- localStorage：`sv.study.minutes.<YYYY-MM-DD>` = 分钟数
- 展示：日志页番茄钟卡片 + 「今日学习 X 分钟 / 本周 Y 小时」；我的-统计同步显示，最近 7 天用 CSS 小条形图
- **每月学习时间表**：我的页加月历网格（7 列），每天一格显示日期 + 当天分钟数；今天高亮；可切上/下月；顶部显示本月合计
  - 月份每次渲染重新取当前年月，不缓存；跨年（12 月→1 月）正确
  - 手机 7 列紧凑；桌面可放大；无数据的日子显示 0 或空
- 验收：完成一次即 +25；刷新后仍在；跨天后记到新日期；月表能切上/下月且数字正确；390/1440 不溢出

## v5 GitHub 同步（2026-12-03）
- 公开代码仓：`zjbnp6666/StudyVault-PWA`（GitHub Pages）；私有数据仓：`zjbnp6666/studyvault-data`
- 私有数据仓内含 `data/notes.json`、`daily.json`、`tasks.json`、`study.json`、`token-usage.json`
- `js/github.js`：配置存 localStorage `sv.github` = `{token, repo}`；用 Contents API（`Accept: application/vnd.github.raw`，Bearer token）读文件；成功写 `sv.gh.cache.<path>`；失败回退缓存
- 数据加载顺序：本地 `data/*.json`（开发机）→ GitHub 私有仓（配置了 token 时）→ `js/mock.js`
- 设置页（我的）加：PAT（password 输入）、数据仓（默认 `zjbnp6666/studyvault-data`）、保存并同步、状态行（来源 + 时间）
- 番茄钟种子与 Token 卡也从 GitHub 的 study.json / token-usage.json 取
- 本阶段只读，不写回 GitHub
- 验收：未配置 token 时 mock/本地数据正常；配置后能读到私有仓数据；断网回退缓存

## v6 学习时长自动写回（2026-12-03）
- 设置页加开关「自动发布学习时长」；开启时同一个 PAT 必须对私有数据仓有 **Contents 读写** 权限
- 番茄钟完成 / study-updated 后 debounce 2 秒：读取远端 `data/study.json` → 按日期取 max 合并本地 → PUT 回私有仓（message: "study: update from desktop"）
- 冲突（409/sha 不匹配）重新拉取合并后重试 1 次
- 只写 `study.json`，其他数据保持只读
- 手机上仍可只给只读 PAT（不开启自动发布）
- 设置页状态行显示最近发布时间/错误
