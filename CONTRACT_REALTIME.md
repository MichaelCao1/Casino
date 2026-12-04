# CONTRACT_REALTIME.md — 百局会所 V2 实时竞技协议规范

## 1. 传输与端点

- **创建房间**: `POST /api/realtime/rooms`
  - 请求体: `{ game: "tanks" | "tetris", mode: "pve" | "bots" | "solo", seats?: number, seed?: number, options?: object, botLevel?: number, agents?: Array }`
  - 响应 `201`: `{ id, game, mode, seats, seatTokens, spectatorToken, mySeat, token, state, wsPath }`
- **读取状态**: `GET /api/realtime/rooms/:id` (携带 `Authorization: Bearer <token>`)
- **读取回放**: `GET /api/realtime/rooms/:id/replay` (返回 `{ id, game, seed, options, seats, keyframes, finalTick, replayHash, outcome }`)
- **控制指令**: `POST /api/realtime/rooms/:id/control` (`{ action: "pause" | "resume" | "restart" | "stop" }`)
- **实时 WebSocket**: `ws://<host>/ws/realtime/:roomId?token=<seatOrSpectatorToken>`
  - 原生 RFC 6455 实现（零第三方依赖），仅限本机 `Host` / `Origin`。

## 2. 确定性双时钟模型

1. **实时模式 (`clock: "realtime"`)**
   - 权威仿真以固定步长 `FIXED_DT = 1 / 60` 秒（60 Hz）推进。
   - **非阻塞 AI 调度 (Non-Blocking Real-Time Compute)**: AI 决策在异步回调/独立调度中执行，默认每 `3` 帧（20 Hz）触发一次；若某席位 AI 耗时超过帧预算（例如 150ms），仿真主循环**绝不等待或卡顿**，该席位自动保持上一帧有效输入（Zero-Order Hold），并累计 `metrics.lateFrames[seat]` 与 `metrics.avgLatencyMs[seat]`。
   - 状态广播频率 `30 Hz`（每 2 帧推送一帧权威快照 + 事件增量），客户端通过 `requestAnimationFrame` 插值渲染 60 FPS。
2. **预算离线模式 (`clock: "budgeted-headless"`)**
   - 同源 60 Hz 物理步长，同步/带硬超时预算（默认 `5ms`/决策帧）运行 AI，用于联赛批量对战、回归测试与确定性回放校验。

## 3. 消息格式

### 3.1 坦克大战 V2 (`game: "tanks"`)
- **客户端 → 服务端 (`input`)**:
  ```json
  { "type": "input", "seq": 42, "moveX": 0.707, "moveY": -0.707, "turretAngle": 1.24, "fire": true, "dash": false }
  ```
- **服务端 → 客户端 (`state`)**:
  ```json
  { "type": "state", "tick": 180, "time": 3.0, "arena": { "width": 1200, "height": 900, "cellSize": 60 }, "zone": { "cx": 600, "cy": 450, "radius": 750, "shrinking": false }, "tanks": [], "bullets": [], "bricks": [], "events": [], "killFeed": [], "metrics": {}, "outcome": null }
  ```
- **视野公平性**: 草丛 (`bush`) 隐身在权威 `observe(state, seat)` 层过滤，人类与 AI 均无法读取草丛内未开火且距离大于 `110` 的敌方坐标。

### 3.2 俄罗斯方块 V2 (`game: "tetris"`)
- **客户端 → 服务端 (`input`)**:
  ```json
  { "type": "input", "action": "left" | "right" | "rotate_cw" | "rotate_ccw" | "soft_drop" | "hard_drop" | "hold" | "pause" | "resume" }
  ```
- **服务端 → 客户端 (`state`)**:
  ```json
  { "type": "state", "tick": 240, "time": 4.0, "mode": "vs" | "marathon" | "sprint", "boards": [], "events": [], "outcome": null }
  ```

## 4. 稀疏关键帧回放与确定性哈希

- 服务端仅记录输入状态发生变化时的 `{ tick, seat, input }` 关键帧，结合 `{ seed, options, seats }` 可在任意端 100% 复现完全相同的终局状态与 SHA-256 `replayHash`。
