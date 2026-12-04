# 开发接口 v1

各分支以 Node 24 原生 ESM 起步，前端使用可直接由浏览器加载的模块。第一版无打包依赖；需要引入成熟规则库时将固定版本和许可证放进该插件独占目录，或请集成者统一更新根依赖。所有任务共同遵循 MASTER_PROMPT.md。

## 游戏插件

`src/games/<id>/index.mjs` 默认导出下列对象。引擎保留完整状态，公开视图不含 RNG、其他玩家手牌、未来信息。状态和动作必须可 JSON 序列化。每个游戏在自己目录放规则文档、可复现测试和固定样本。默认由本地权威服务器调用，0 起始座位编号。适配器实际处理所有席位、真实对局和终局。

```js
export default {
  id, title, minSeats, maxSeats, // 二十一点仅统计玩家席
  create({ seats, rng, options }), // rng.int(n) 无偏 [0,n)，rng.shuffle(array) 返回新数组
  observe(state, seat), // seat 为 null 表示旁观；返回 { kind, board?, hand?, table?, message?, ... }
  actors(state), // 可提交输入的座位数组；无输入时须已终局
  legal(state, seat), // [{ id:"唯一动作", label:"中文", ...展示元数据 }]
  apply(state, seat, actionId), // 返回下一状态。非法输入抛错；不得读取真实时间或环境随机源
  outcome(state), // 未结束 null，否则 { winners:[seat,...], scores:[number,...], reason:"中文" }
  bot(stateView, legalActions, level), // 返回合法动作 id；只接收该席可见投影
  // 可选 signals(view, actionList) 提供声明式 Bot 用的标量字典
  // 可选 evaluate(view, actionList, budget) 返回 { metric, calibrated, samples, values:{[id]:number}, ... }
};
```

固定 tick 游戏将同 tick 各席输入保存到状态，收齐或权威服务补上超时动作后推进一帧。长时间游戏允许分段自动运行。十三水摆墩、牌额等参数动作可通过规范化动作 ID 表达；需要开放参数域时，插件可实现 `resolveAction(state,seat,input)` 并返回经过规则验证的动作描述，再调用 apply。前端按游戏提供相应输入。围棋双停/死活、麻将反应窗口等须显式入状态。随机性在 create 生成足够的初始随机材料，后续如需续牌靴可在状态里保存私有、可重放的随机流。

## 本地 Web 与 API

- 前端独占 `public/`，根入口 `public/index.html`，每款游戏视图可使用独立模块，真实截图保存在 `public/covers/`。服务端只提供此目录内静态文件。默认监听 `127.0.0.1:4317`。
- `GET /api/catalog` → `{games:[{id,title,category,minSeats,maxSeats,ready}]}`。ID 顺序为 go, gomoku, mj-riichi, mj-sichuan, mj-guangdong, mj-tuidaohu, mj-hunan, mj-changsha, tanks, xiangqi, chess, holdem, blackjack, chinese-poker, tetris。就绪性取决于权威端已加载的引擎。
- `POST /api/matches`，body 为 `{game,seats,mode:"pve"|"bots",level?,profiles?,options?}`。profiles 可按座位字符串给出策略 JSON。返回 `{id,token,...snapshot}`；PVE 默认真人在 0 号位，bots 模式供本地开发者观察。后续用 `Authorization: Bearer <token>`，客户端不自行指定观察席位。
- `GET /api/matches/:id` 返回 snapshot；`POST /api/matches/:id/actions` 传 `{action,sequence,key}`。全 Bot 或非真人行动时 `POST /api/matches/:id/step` 传 `{sequence,key}`，一次推进一手/一步/一帧的一席输入。PVE UI 自动推进到轮到玩家或终局。冲突返回 HTTP 409，非法参数 400，未认证 401/403，不暴露其他席位。重试相同 key 与相同输入返回原结果。
- snapshot 为 `{id,game,seats,mode,sequence,view,legal,turn,outcome,history,commitment}`。turn 为行动席号或 null；legal 永远是自己的合法动作；history 是脱敏事件摘要。玩家端操作直接消费 snapshot，开发者按授权读取审计与赛后回放。
- `GET /api/matches/:id/analysis`（授权）→ `{decisions,ranking,...}`；`GET /api/matches/:id/replay`（授权）→ `{events,...}`。赛事服务以游戏配置启动单局，通过终态记分并验证重复提交与恢复。
- 运行 `npm start`，复验 `npm test`。分支只提交自己目录。开发者没有签字权；出具运行证据后交监工。
