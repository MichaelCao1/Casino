# 坦克初稿 · 退回

Gemini 4 Neon XHigh 候选 `f05a1b4fd9d712f36f5dbec564a3ca8f7b0296e8`，父提交 `9ad1958`。GPT‑6.2 Astra Max 于 2026-12-02 独立检查。**退回该版本**。

独立 `node --test` 实得 21/21，`git diff --check HEAD^ HEAD` 通过。4/5/6 席、3/7 席拒绝、同 tick 输入顺序一致、碰撞、同时击中、对其他席位隐藏尚待处理的动作及双脚本轨迹均有测试。通用认证独立复跑 4/6 席，分别 71/287 次输入后终局，权威状态可逐输入重复。

|位置|观察与期望|
|---|---|
|`src/games/tanks/index.mjs` 的 `bot`|全站允许等级 1–10。数字 3 进入较高预算估值，4–10 均回落普通策略。`createRng(1)` 的四席局由普通 Bot 执行首个输入后，1 号位等级 2/3/10 分别选择 `turn_left / move_forward / turn_left`。难度应明确映射到有效预算并避免高档回落|
|同文件 `evaluate`|返回 `estimatorVersion`，共享分析读取 `evaluatorVersion`、`version` 或适配器的 `evaluatorVersion`。实际产生数值却无法标明估值器版本。双方需统一并做端到端断言|

首要固定脚本在游戏内部存在。文字/文件工作台到真人 PVE 的真实策略接线与界面操作仍单列验收。
