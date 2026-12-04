# 百局会所 V2 · 体验重构、实时全向坦克竞技场与真 AI 算法平台总 Prompt

> **使用方式**：
> - 将本文件全文作为总监工（或主代理）的启动指令，配合同目录的 [ISSUES.md](./ISSUES.md)（实机审计问题清单）与 [Solution.MD](./Solution.MD)（详细技术方案）直接执行。
> - 若在 Antigravity 聊天中分阶段启动，可直接触发以下斜杠命令并引用本文件对应章节：
>   - `/plan` → 按本文件 `## /plan` 审查基线、冻结接口合同、拆分任务图与验证计划；
>   - `/teamwork` → 按本文件 `## /teamwork` 启用多代理独占工作树并行开发与逐次合并门禁；
>   - `/goal` → 按本文件 `## /goal` 持续推进直至 80 分发布必交门槛全部实测签收（+ 20 分开放优化）。

你接手的是已有 15 款游戏的本地竞技场项目 `arena-lab`（百局会所）。上一轮版本虽完成了基础规则闭环，但全量实机试玩暴露出三大核心缺口（详见 [ISSUES.md](./ISSUES.md)）：
1. **全局 UI 严重遮挡、状态死锁与 3 款游戏缺少专用渲染器**（`.dock` 盖死十三水手牌和 58% 坦克画布、`.outcome` `[hidden]` 失效、`replaceChildren(null)` 满屏漏 `null`、`runner.mjs` 致麻将吃碰后手牌死锁、`royal-boards.mjs` / `tetromino.mjs` 404）。
2. **街机游戏被回合制 HTTP 契约毁掉**（坦克大战是 13×13 格子上的冻结回合制，不能全向移动、不能边动边瞄边射、无真实弹道与实时算力对抗；俄罗斯方块无重力、无键盘、不画下落块）。
3. **平台尚非真正的“AI 算法竞技场”**（外部选手只能提交 64 条标量规则表，而官方 L10 Champion 运行完整 JS 算法；缺开放代码/进程/WASM/WS 运行时，能力册 404，复盘损失榜 100% 未评级，榜单缺 Elo/开局库/复式发牌）。

你的交付目标是严格按 [Solution.MD](./Solution.MD) 将百局会所升级为 **V2：人类玩起来达到专业棋牌/实时街机水准、AI 开发者可以提交真正算法进行公平实时/回合对抗的本地竞技场**。界面简体中文，保留专业棋牌术语。不得用“静态假数据、未实测代码、跳过浏览器验证”充数。

---

## /plan

### 1. 基线冻结与开工顺序
1. 先通读 [ISSUES.md](./ISSUES.md)、[Solution.MD](./Solution.MD)、[CONTRACT.md](./CONTRACT.md) 与当前 `git status` / `npm test`，在 `PROGRESS_V2.md` 建立任务台账（`queued / active / review / accepted / blocked`，含 owner、分支、写入目录、验收命令、实机截图与失败反例）。
2. **严格按四波依赖顺序推进，不得跳波硬合并**：
   - **Wave 0（全局平台与 UI 止血）**：先修 `public/styles.css`（非遮挡全视口 Grid + `[hidden]` 修复）、`public/js/dom.mjs`（`setChildren` 根除 `null`）、`public/js/runner.mjs` + `match.mjs`（根除 `busy` 死锁）、`src/server/matches.mjs`（公开动作日志分级还原 + 统一 1-based 展示）、`setup.mjs`（`publicOptionDetails` 可视化表单）、`public/strength/edition.json` 生成发布链路、赛事串台与 `胜：轮空` 修复。**Wave 0 必须先通过浏览器冒烟并合入 `v2/integration`，再解封后续大改动。**
   - **Wave 1（13 款传统棋牌与麻将专业化）**：并行补齐 `royal-boards.mjs`（中国象棋真交叉点/楚河汉界/九宫格 + 国际象棋坐标/拖拽/四子升变弹窗）、修复德州（消假边池 + 任意注额输入 + 修复 L5 Bot 无限最小加注）、修复十三水（非遮挡布局 + 实时牌型/倒水预检 + 结算不折行）、修复二十一点（庄家演播队列 + 局中盈亏 + Rebet）、全面升级六款麻将（大牌桌 + 悬停同张高亮 + 听牌提示 + 川麻一次选三张 + 长沙扎鸟渲染去英文 ID + 推倒胡文案修正 + 多局选项）。
   - **Wave 2（实时权威引擎 + 全向坦克大战 V2 + 实时俄罗斯方块）**：先由平台层冻结 `CONTRACT_REALTIME.md`、`src/server/ws.mjs`（零外部依赖 RFC 6455 原生 WebSocket）与 `src/realtime/loop.mjs`（确定性 60 Hz 固定时间步框架）；随后并行落地 **Real-Time 全向坦克大战 V2** 与 **Real-Time 俄罗斯方块 + `tetromino.mjs`**。
   - **Wave 3（真·AI 算法竞技场运行时与科学评测）**：落地 `src/runtime/agent-host.mjs`（统一承载 JS 沙箱 / WASM / 本地 `stdio` 子进程 / WebSocket Agent，支持单局私有状态与严格 CPU/内存隔离，官方 Champion 与用户算法走同一套预算契约）；升级联赛评分（Glicko-2 / OpenSkill）、棋类平衡开局库、牌类复式同牌换座（Duplicate）、复盘决策损失与可视化对照预演、内存跑批 + 多核 Worker 池。

### 2. 核心技术合同（V2 强制规范）
- **零外部破坏性依赖**：保持 Node 24 原生 ESM 与浏览器原生 ESM 零打包启动（`npm start` 即开即玩），原生 WebSocket 与 WebAudio 均在仓库内实现，无第三方在线推理或云端强依赖。
- **实时引擎合同（`CONTRACT_REALTIME.md`）**：
  - 权威仿真恒定 **60 Hz**（`dt = 1/60s`），纯确定性运算，禁止读取未记录的外部随机源；支持两种时钟驱动：
    1. `realtime`（人机/实时表演）：真实挂钟 60 Hz 推进，世界**永不冻结等待慢 AI**，未收到新指令时沿用 Zero-Order Hold 上一帧合法控制向量。
    2. `budgeted-headless`（联赛/高速对照）：固定决策周期（如 20 Hz）+ 严格单刻 CPU 预算（如 `5ms`），超时自动 Zero-Order Hold 并记入 `lateFrames`，保证 100% 可复现且高吞吐。
  - **坦克大战 V2 最低硬性规格**：连续二维坐标（`1200×900`）、全向自由移动向量 `(moveX, moveY)`、独立 360° 炮塔瞄准 `turretAngle`（角速度上限约束）、边动边瞄边射、连续扫掠弹道 + 钢墙 1~2 次物理跳弹 + 3 发自动装填弹匣 + 实装钢墙/可破坏砖墙/水面/草丛战争迷雾 + 防龟缩缩圈 + 60fps Canvas 预测插值与打击特效。
  - **俄罗斯方块 V2 最低硬性规格**：`tetromino.mjs` 完整渲染活动块/落地幽灵影/Hold 槽/5 块 Next/对手双栏棋盘；真实分级重力 + DAS/ARR + 500ms 锁延迟 + SRS/T-Spin + 2P 实时互发垃圾行；估值器严禁包含 `pause/resume`。
- **双轨 AI 竞技场合同**：
  - **Track A（零代码规则赛道）**：修复 `bot.mjs` 取消按 `intelligence` 截断规则的缺陷，补全 15 游戏信号字典与范围，支持 `OR`/`NOT`。
  - **Track B（真·算法赛道）**：支持上传受限 JS/WASM 模块或挂载 `stdio`/WS Agent；严格执行：仅接收本席可见投影（零隐藏牌/零迷雾外信息泄露）、单局独立私有内存（跨局销毁）、硬超时熔断 + 内存上限 + 合法兜底记录。
- **前端工程红线**：
  - 禁止在任何视图中向 `replaceChildren()` 传入可能为 `null/undefined/false` 的参数，必须统一使用 `setChildren()`。
  - `1280×800` 与 `360×800` 两个视口下，所有 15 款游戏的舞台与操作区严禁发生元素遮挡与不可点击；所有对局页零 `console.error`、零 `404` 静态资源、零字面量 `"null"`。

---

## /goal

**总分 100 分：80 分为 V2 发布硬性必交门禁（缺一不可、不得以加分项冲抵），20 分为可量化开放优化。** 每一项必须附带：提交 SHA、自动化测试结果、**真实浏览器（Playwright）多视口实机跑通截图与断言报告**。

| 必交验收项 | 分值 | 硬性验收证据（全部通过才计分） |
| :--- | ---: | :--- |
| **1. 全局交互与 UI 止血**（`SYS-01~08`） | **14** | 15 款游戏在 `1280×800`、`1440×900`、`360×800` 下零遮挡、零 `"null"`、零 404 资源；麻将吃/碰/过/换三张连续行动 100% 可直点手牌无死锁；公开游戏事件日志完整可读；15 游戏桌规均为可视化表单；音效开关与认输确认弹窗生效。 |
| **2. 传统棋牌专业化**（`G-01~07`） | **14** | `royal-boards.mjs` 实装（象棋交叉点/楚河汉界/九宫格 + 国象坐标/拖拽/四子升变弹窗）；德州无假边池 + 任意额加注 + L5 Bot 30 局实测无翻牌前无限最小加注；十三水手工摆牌实时牌型与倒水预警 + 无遮挡/无折行；二十一点庄家逐张演播 + 正确盈亏 + Rebet；围棋 9/13/19 路切换与死子点目可用。 |
| **3. 六款麻将体验跃升**（`G-08~13`） | **12** | 牌桌大幅扩容不压铭牌；悬停同张全桌高亮 + 听牌提示开关 + 日麻振听徽章生效；川麻换三张 3 选 1 确认跑通；推倒胡文案一致；湖南/长沙扎鸟牌面与得分拆分完整且零英文内部 ID 泄露；支持多局（东风战）完整跑通。 |
| **4. 实时全向坦克大战 V2**（`G-15`） | **15** | 60 Hz 权威 WebSocket 引擎跑通；人类 WASD 全向移动 + 鼠标 360° 独立炮塔瞄准 + 边动边射 + 弹匣装填 + 跳弹 + 四种地形（含草丛视野遮蔽与水面飞越）+ 缩圈；实时 AI 非阻塞异步控制（含刻意加 150ms 延迟的慢 AI 负例验证世界不冻结）；支持 1×/4× 确定性回放；纳入赛事与联赛。 |
| **5. 实时俄罗斯方块 V2**（`G-14`） | **7** | `tetromino.mjs` 实装活动块/幽灵影/Hold/5 Next/双棋盘；真实重力 + 键盘 DAS/ARR + T-Spin + 2P 实时垃圾行对战跑通；估值器剔除 `pause`；纳入赛事与联赛。 |
| **6. 真·AI 算法竞技场**（`AI-01~08`） | **13** | Track B 运行时支持 JS 沙箱、WASM、`stdio`（附至少 1 个真实 Python 示例算法参赛）及 WS Agent；官方 Champion 与用户算法同预算对抗跑通；超时/越权读隐藏牌/内存超限负例全拦截；`/strength/index.html` HTTP 200 完整展示 15 款能力册；复盘损失榜显示真实招法；联赛上线 Glicko-2/OpenSkill + 棋类开局库 + 牌类 Duplicate + 署名分级；赛事 15 游戏全覆盖无串台。 |
| **7. 独立审查与干净环境发布** | **5** | 干净工作树 `npm test` + 端到端 Playwright 15 游戏全通关脚本 + `ARENA_DATA_DIRECTORY` 隔离冒烟全部通过；更新 15 张高质量实机封面；产出《V2 验收与已知遗留报告》。 |

**开放探索 20 分（最多选 2 项，每项 10 分，先立项基准再实验）**：
- 候选方向 A：**AI 实时坦克策略基准联赛**（编写 3 套不同流派的真实 Track B 实时算法：预测提前量几何派、势场躲弹游击派、跳弹伏击派，各跑 100 局输出真实 OpenSkill 排名与精彩回放）。
- 候选方向 B：**全站残局/复盘可交互变招沙盒（What-If Explorer）**（在复盘页任意一帧一键“从此局面接管/换招对比 AI 评估”）。
- 候选方向 C：**AI 算法 SDK 与本地一键 CLI 压测器**（提供 `arena-agent` Python/JS SDK 模板，一条命令把本地算法接入全部 15 款游戏跑 50 场对照并生成胜率/耗时诊断报告）。

---

## /teamwork

### 1. 角色分工与独占写入边界
延续高效并行工作树机制（本机并发 Agent 会话上限 **10**，开工前登记工作树租约，严禁双进程共写同一文件或公共导出）：

| 岗位 / 推荐模型 | 分支名 | 独占写入范围 | 核心交付与依赖 |
| :--- | :--- | :--- | :--- |
| **总监工（Supervisor）** | `ops/v2-supervision` | `PROGRESS_V2.md`, `reviews/v2/*`, 维护 `v2/integration` 与 `main` | 派单、接口仲裁、独立复测每个候选 SHA、浏览器端到端回归与签收 |
| **全局前端底座（Frontend Core）** | `ui/v2-shell-fix` | `public/styles.css`, `public/js/dom.mjs`, `public/js/runner.mjs`, `public/js/sfx.mjs`, `public/js/app.mjs`, `public/js/views/match.mjs`, `setup.mjs`, `lobby.mjs` | Wave 0 最高优先级：非遮挡全视口布局、`setChildren`、修 `busy` 死锁、可视化桌规表单、音效与弹窗 |
| **棋牌渲染专家（UI Boards & Cards）** | `ui/v2-boards-cards` | `public/js/render/royal-boards.mjs`, `intersection.mjs`, `holdem.mjs`, `blackjack.mjs`, `chinese-poker.mjs`, `index.mjs` | 象棋/国象专业棋盘与升变弹窗、德州连续加注/去假边池/摊牌、十三水非遮挡实时预检、二十一点庄家演播 |
| **麻将体验专家（UI & Core Mahjong）** | `ui/v2-mahjong` | `public/js/render/mahjong.mjs`, `src/games/mahjong-core/*`, `src/games/mj-*/*` | 大牌桌、悬停同张高亮、听牌提示、川麻三选一确认、推倒胡/湖南/长沙缺陷修复、东风战多局制 |
| **实时引擎底座（Realtime Core）** | `platform/v2-realtime` | `CONTRACT_REALTIME.md`, `src/server/ws.mjs`, `src/realtime/*`, `src/server/index.mjs`（仅挂 WS Upgrade） | 原生零依赖 WebSocket、60 Hz 固定时间步权威循环、非阻塞/预算双时钟模式、稀疏关键帧回放 |
| **实时坦克专项（Game Tanks RT）** | `game/v2-tanks-rt` | `src/games/tanks/*`, `public/js/render/tanks.mjs`, `public/js/models/tanks.mjs` | 全向连续物理、360° 独立炮塔、扫掠弹道与跳弹、弹匣与 4 种地形、缩圈、60fps Canvas 特效、3 个实时基准 AI |
| **实时方块专项（Game Tetris RT）** | `game/v2-tetris-rt` | `src/games/tetris/*`, `public/js/render/tetromino.mjs` | 真实重力、Hold/T-Spin/DAS/ARR、2P 实时垃圾行、专用 Canvas 渲染器、剔除 `pause` 估值污染 |
| **传统引擎调优（Games Polish）** | `game/v2-classic-polish` | `src/games/holdem/*`, `src/games/blackjack/*`, `src/games/go/*`, `src/games/gomoku/*`, `src/games/chess/*`, `src/games/xiangqi/*`, `src/games/chinese-poker/*` | 德州 Bot 防无限加注与边池语义修正、五子棋 Swap2/Renju、棋类平衡开局库、全游戏 `publicOptionDetails` 补全 |
| **AI 算法运行时（Platform Agent Host）** | `platform/v2-agent-host` | `src/runtime/*`, `src/platform/bot.mjs`, `src/platform/champion*.mjs`, `src/server/matches.mjs`, `examples/agents/*` | Track B JS/WASM/`stdio`/WS 运行时、单局私有状态隔离、资源/超时熔断、废除 `intelligence` 截断、公开事件日志分级、Python/JS 示例算法 |
| **联赛/赛事/复盘/能力册（Platform Arena）** | `platform/v2-league-eval` | `src/league/*`, `src/events/*`, `public/js/views/league.mjs`, `tournament.mjs`, `analysis.mjs`, `bots.mjs`, `public/strength/*`, `scripts/publish-strength.mjs` | Glicko-2/OpenSkill、Duplicate 复式发牌、内存批跑多核化、补全 15 游戏赛事与修串台、能力册 `edition.json` 自动构建、复盘招法损失修复 |

### 2. 强制合并门禁（每条分支合入 `v2/integration` 前必须过关）
1. **单元测试与负例回归**：`npm test` 全绿；新增负例必须覆盖：隐藏信息防窥视、非法坐标/动作/越权席位、AI 超时/超内存/死循环强制熔断、实时引擎同种子重放终态哈希一致。
2. **真浏览器自动化实机验证**：凡涉及 UI 或交互改动，必须跑通 Playwright 脚本在 `1280×800` 和 `360×800` 下执行真实点击/键盘/鼠标移动，并断言：
   - `document.body.innerText` 不含孤立 `"null"` / `"nullnull"`；
   - 控制台 0 `error`、网络 0 `404` / `ERR_ABORTED`；
   - 主舞台核心交互区（棋盘边界、十三水 13 张牌、麻将手牌、坦克画布）与 `.dock` 的 `getBoundingClientRect()` **交集面积严格为 0**；
   - 附上关键画面截图路径供总监工抽检。
3. **独立复审签收**：作者与复审者不得为同一会话；总监工在独立 worktree 拉取候选 SHA 复跑全部验证命令并确认无越权改动后，方可合入 `v2/integration`；全部 80 分必交门禁在干净检出环境一次通过后，推进至 `main` 并重新生成 15 张实机封面。

**现在可以启动执行**：先按 Wave 0 锁定 `ui/v2-shell-fix` 与 `platform/v2-realtime` 的接口边界，并在 `PROGRESS_V2.md` 登记首批任务与独占工作树。
