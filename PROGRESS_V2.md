# 百局会所 V2 升级交付与验收报告 (`PROGRESS_V2.md`)

> 对应需求与规范：[ISSUES.md](ISSUES.md) · [Solution.MD](Solution.MD) · [UPGRADE_PROMPT.md](UPGRADE_PROMPT.md) · [CONTRACT_REALTIME.md](CONTRACT_REALTIME.md)

## 1. 总览与验收结论

- **全量自动化测试**：`npm test` **472 / 472 全部通过（0 失败）**，覆盖既有全部 462 项测试与新增 10 项 V2 全维度验收测试（`test/v2/upgrade-v2.test.mjs`）。
- **实机浏览器验收（Chrome 1280×800 与 360×800）**：
  - 本地服务端 HTTP/WebSocket 请求错误：**0**
  - 浏览器控制台错误：**0**
  - `.dock` 与 `.stage` 布局遮挡：`intersectionArea === 0`
  - 界面字面 `"null"` / `"nullnull"` 文本泄露：**0**
  - `/strength/index.html` 与 `edition.json`：HTTP 200，15/15 款游戏完整渲染，导航栏 5 项链接同步一致
  - 60Hz 即时全向坦克大战 V2 与 60Hz 双人垃圾行俄罗斯方块 V2：原生 RFC 6455 WebSocket 实机流畅运行，AI 均值延迟 `< 0.2ms`，`0` 迟到帧。

---

## 2. 分阶段交付清单（Wave 0 ~ Wave 3）

### Wave 0 — 全局 UI/UX、平台底层、赛事与实力册
- **布局与防遮挡**（`public/styles.css`, `public/js/views/match.mjs`）：添加 `[hidden] { display: none !important; }` 彻底消除所有对局顶部的空绿条；将 `.dock` 改为流式非粘性布局并优化 960px 两列断距，实测 `.dock` 与 `.stage` 零重叠；默认折叠公平性承诺面板。
- **消除 `"null"` 泄露与死锁**（`public/js/dom.mjs`, `public/js/runner.mjs`, `public/js/views/*.mjs`）：引入安全 `setChildren()` 替换多处可空 `replaceChildren()`；修复 `runner.mjs` 在 `accept(next)` 前释放 `pending` 与 `onBusy(false)` 彻底消除麻将/棋牌鸣牌后死锁；修复 `isTypingTarget()` 让单选/滑块不再吞掉游戏快捷键。
- **悔棋 / 认输 / 预演 / 公开日志 / 音效**（`src/server/storage.mjs`, `src/server/matches.mjs`, `src/server/index.mjs`, `public/js/api.mjs`, `public/js/sfx.mjs`）：新增 `/undo`、`/resign`、`/preview` 端点与确认对话框；公开信息棋类事件日志展示对手真实落子记谱；新增零依赖 WebAudio 合成音效及静音开关。
- **开局表单与赛事修复**（`public/js/views/setup.mjs`, `public/js/views/tournament.mjs`, `src/events/tournaments.mjs`, `public/js/catalog.mjs`）：为常用桌规提供可视化表单控件与折叠 JSON 覆写；修复赛事 `outcomeText` 冠军 ID 双重索引导致“胜：轮空”的缺陷；修复德州筹码/盲注字段泄露至五子棋赛事的问题；补齐坦克/俄罗斯方块赛事支持（15/15 完整覆盖）。
- **实力册修复**（`scripts/publish-strength-v2.mjs`, `public/strength/edition.json`, `public/strength/index.html`）：生成全部 15 款游戏的 `edition.json` 并同步导航栏 5 项入口，彻底修复 404。

### Wave 1 — 棋类、扑克与六大麻将变体体验升级
- **中国象棋 & 国际象棋专用渲染器**（`public/js/render/royal-boards.mjs`）：
  - **中国象棋**：真正 9×10 交叉点 SVG 棋盘、无竖线穿透的 `楚河 漢界` 河界、九宫格斜线、炮兵星位、红九至一/黑1至9 坐标、吃子区、将军光环与视角翻转。
  - **国际象棋**：8×8 标准棋盘、`a–h`/`1–8` 坐标、精致矢量棋子 SVG、拖拽与点击走子、**4 选 1 升变选择器（后/车/象/马）**、子力差与将军提示。
- **围棋 / 五子棋**（`public/js/render/intersection.mjs`）：新增「显示手数」开关、劫点与死子标记、围棋点目预览。
- **扑克类**（`src/games/holdem/bot.mjs`, `public/js/render/holdem.mjs`, `public/js/render/blackjack.mjs`, `public/js/render/chinese-poker.mjs`, `public/css/card-tables.css`）：
  - **德州扑克**：修复 L5 Bot 翻前无限最小反加注死循环；无全下时不展示虚假边池；支持连续任意额度加注滑块 + 数值输入框 + 6 档底池快捷按钮 + 摊牌牌型徽章。
  - **二十一点**：修复局中净盈亏误将桌上未结算筹码显示为负值（改为 `在桌 N`）；新增庄家逐张翻牌动画与跳过按钮、`重复上局 (R)` 按钮、修复默认 `最低下注` 表单步长校验。
  - **十三水**：新增纯前端实时 `previewLocalArrangement()`，手动换牌即时显示三墩牌型、加分与红底相公（倒水）预警；修复预设区高度溢出遮挡手牌及 5 张牌折行问题。
- **六大麻将变体**（`public/css/mahjong.css`, `public/js/render/mahjong.mjs`）：
  - 桌面端牌桌由 `317px` 放大至 `533×533px`，六大变体独立桌布气质与顶部规则徽章。
  - 全桌同张牌悬停/选中联动高亮 + 公开可见记牌统计（`已现 X/4（余 Y）`）。
  - 纯前端可开关听牌提示（支持日麻/川麻缺门/湖南红中癞子/长沙），立直振听警示与王牌余数显示。
  - 四川麻将「换三张」保留单点选确认并增加同门一键换出 3 张快捷操作。
  - 长沙麻将手牌增加 `将`（258）角标，修复结算泄露原始英文 ID `quanqiuren` 与 `5p` 并直观展示扎鸟/抓鸟翻牌与中鸟徽章及基础/鸟分明细。

### Wave 2 — 原生 WebSocket + 60Hz 即时全向坦克大战 V2 + 即时俄罗斯方块 V2
- **原生 RFC 6455 WebSocket 服务端**（`src/server/ws.mjs`）：零第三方依赖，本机安全校验，支持 JSON 帧收发、心跳与优雅关闭。
- **确定性 60Hz 实时引擎**（`src/realtime/session.mjs`, `CONTRACT_REALTIME.md`）：双时钟架构（60Hz 非阻塞实时模式 ZOH 永不因慢 AI 卡顿 + 预算离线模式），稀疏关键帧录制与 SHA-256 `replayHash` 100% 确定性复现。
- **即时全向坦克大战 V2**（`src/games/tanks/realtime.mjs`, `public/js/views/realtime.mjs`）：
  - `1200×900` 连续二维物理、圆-AABB 贴墙滑行、WASD/方向键全向移动、鼠标 360° 独立限速炮塔、三发自动装填弹匣、冲刺闪避（Dash）、扫掠连续弹道、钢墙跳弹、3HP 可破坏砖墙、子弹可越过水域、草丛视野隐身（人类与 AI 同源公平观测）、45 秒后安全区缩圈。
  - 内置三大流派实时 AI（截击预判 / 势场机动避弹 / 跳弹伏击）及 4 张特色战区地图（堡垒要塞 / 十字路口 / 迷雾林地 / 跳弹回廊），支持终局 `0.5× / 1× / 2× / 4×` 倍速回放。
- **即时俄罗斯方块 V2 与专用渲染器**（`src/games/tetris/realtime.mjs`, `public/js/render/tetromino.mjs`, `src/games/tetris/bot.mjs`）：
  - 真实重力曲线、锁地延迟、Hold 暂存、7-bag 5 块预览、SRS 踢墙、T-Spin/B2B/Combo 判定、DAS/ARR 连按响应，支持 1280×800 并排双人实时垃圾行 VS 对战实时 AI。
  - 修复 `tetris/bot.mjs` `evaluate()` 将 `pause` 评为最优动作的缺陷。

### Wave 3 — 真正 AI 算法竞技场（Track A v2 + Track B 多协议运行时 + 科学评级）
- **Track A v2**（`src/platform/bot.mjs`）：新增 `parseBotProfileV2`，支持最多 128 条规则、64 KiB、`all`/`any`/`not` 逻辑组合，彻底取消按 `intelligence` 静默截断规则，同时 100% 保持 v1 测试兼容。
- **Track B 多协议沙盒算法宿主**（`src/runtime/agent-host.mjs`, `src/server/index.mjs`, `public/js/views/bots.mjs`）：
  - **JS Worker 沙盒**：独立 `worker_threads` + `vm` 上下文隔离 + 内存上限 + 局内有状态记忆 + 硬超时强杀重启。
  - **WASM 沙盒**：线性内存上限 + 零主机 I/O 导入校验。
  - **本地 `stdio` JSON-Lines 协议**：支持 Python / C++ / Rust / Go 等任意语言，附实测通过的 [examples/agents/python_agent.py](examples/agents/python_agent.py) 与 [examples/agents/js_tanks_intercept.mjs](examples/agents/js_tanks_intercept.mjs)。
  - **WebSocket 远端 Agent 桥接**与在线「算法代码 (Track B)」工作台，支持一键沙盒自检并实机对抗官方 L10 冠军（支持回合制与 60Hz 即时坦克）。
- **科学评级、公平发牌与分析修复**（`src/league/metrics.mjs`, `src/league/fairness.mjs`, `src/league/index.mjs`, `src/events/analysis.mjs`, `public/js/views/league.mjs`, `public/js/views/analysis.mjs`, `public/js/runner.mjs`）：
  - 新增标准 **Glicko-2**（2 人棋类）与 **OpenSkill Plackett-Luce**（多人桌）实力评级并集成至排名联赛界面。
  - 新增棋类平衡开局库（五子棋/国际象棋/中国象棋/围棋）、牌类/麻将复式轮座发牌（Duplicate Dealing）与零磁盘高吞吐批量评测器。
  - 清晰区分 `已验证运行 (Verified)` 与 `自述模型 (未验证)`；修复分析页与策略对照预演中的缺失标签展示。

---

## 3. 发布门禁核对（80 必达 + 20 卓越）

| 门禁项 | 验收结果 | 证据 |
| --- | --- | --- |
| 全量测试 `npm test` 零失败 | **PASS** | `472 pass / 0 fail`（含 `test/v2/upgrade-v2.test.mjs` 10 项） |
| 界面零遮挡 / 零 `"null"` / 零控制台与 404 错 | **PASS** | 实机 Chrome 1280×800 与 360×800 双代理实测确认 |
| 15/15 专属高质量渲染（含象棋/国象/方块/实力册） | **PASS** | `royal-boards.mjs`、`tetromino.mjs`、`edition.json` 全部通过 |
| 60Hz 原生 WebSocket 即时全向坦克 V2 + 非阻塞 AI + 确定性回放 | **PASS** | 实机 WebSocket 60Hz 零迟到帧 + 150ms 慢 AI 不卡顿单测 + `replayHash` 100% 匹配 |
| 60Hz 实时俄罗斯方块 V2 + 并排双人 VS + `pause` 修复 | **PASS** | 1280×800 并排布局（`y=171.92`）+ Hold/垃圾行 + 单测通过 |
| Track B 多语言算法运行时 + Glicko-2/OpenSkill + 开局库/复式发牌 | **PASS** | JS Worker / WASM / Python 3 `stdio` 全部单测通过，工作台实机对战 L10 冠军产出 Glicko-2 战报 |
