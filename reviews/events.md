# 赛事与决策分析审查

GPT‑6.2 Astra Max 于 2026-12-02 在每个候选的独立 detached 检出执行复验。自动用例和下述独立夹具均使用 Node v24.14.1。公共入口为 `node --test test/events/*.test.mjs`。

## f075aae

`f075aae2c5987de832c9d5e0cd99dacca619a2a4`，父提交 `9ad1958`，**退回**。原测 11/11。`node reviews/probes/events.mjs ../review-f075aae` 得到 2/5。牌桌 2–7 席的整数筹码守恒、重复终局提交和同一场景比较通过，旁观者未收到私有动作或候选估值。

|位置|独立复现及影响|
|---|---|
|`src/events/analysis.mjs` 第 43–85、108 行|强制超时或 Bot 兜底被评为 14 个百分点的策略损失，并进入高风险榜。系统选择不应归咎于玩家或策略|
|`src/events/tournaments.mjs` 第 206 行|三人十三水中，1 号退出后由替补 Bot 赢局，退出者的个人胜场却增加为 1|
|`src/events/analysis.mjs` 第 129–133 行|窗口内一条有效记录、一个无效时间和一个缺失时间被记为三条样本。时间未知的对局不能计入该窗口|

## bd7d5fa

`bd7d5fab730bed3bd705f3ac21a97e2a701e54b5`，父提交 `f075aae`，**退回整个候选**。其增量只增加真实 HTTP 赛事脚本与运行说明。复核了脚本中的重复结算、子局回放、数据库重开和冠军校验。上述三个实现问题仍存在。

## f36204c

`f36204c5d9d342099f38d56a0a55ddda0625c682`，父提交 `bd7d5fa`，**准入 integration**，实际集成 `82614297dc5fffbf20fe8a4bd028628685d416cd`。原测 15/15，独立夹具 5/5。旧记录也会在展示时剔除代选的策略损失。抽样对所有候选共享，未校准估值保留不确定性。揭牌归因以同一行动席、估值器、对手集合及行动前底池计算，只把新公共牌带入第二次估值。

```powershell
node reviews/probes/events.mjs ../review-f36204c
node src/events/verify-live.mjs gomoku ../review-527c535/src/server ../review-2148cac/src/games
node src/events/verify-live.mjs holdem ../review-527c535/src/server ../review-4087276/src/games
```

首条从监工分支运行，余下两条在赛事 SHA 检出运行。五子棋从 HTTP 真人操作到冠军共 9 手、9 个估值；德州一场短筹码赛事 1 次行动、1 个估值和 1 条独立揭牌记录。两场均通过重复结算和重启恢复。德州用真实秘密种子开局，重跑的具体手数与冠军可变化。这个签字覆盖赛事服务；完整棋牌模板和界面需随各玩法补证。

## 0ebcbe2 · 德州淘汰转单挑准入

`0ebcbe25ffed6b5cecf193ab78198aad43a84733` 的 16/16 原测通过。TDA 34B 要求从多席进入单挑时避免同一人连续下大盲。原版 `f36204c` 在三人桌庄位离场后仍派上手大盲继续下大盲。修订版按 v1 已存的旧席位、庄位和两名幸存者恢复。监工在 3–7 席、每个旧庄位、每组幸存者的 320 种组合重开 JSON 存档，并逐组比对下一大盲。全部通过。真实德州 HTTP 赛事另复验终局、揭牌归因和恢复。集成 `625018f8c0a059a999ff10b48764d2f56fa9e56c`。[2024 年 TDA 规则发布](https://www.pokertda.com/forum/index.php?topic=1731.0)

`node reviews/probes/heads-up.mjs events ../review-0ebcbe2`

## 78a50bd 与 9478e76 · 二十一点赛事

`78a50bdccbac0207d7654778178fa2dcd9db6e3d` 原测 18/18，修正新赛事。冻结真实二十一点 `2d1006f` 搭配旧赛事时，从报名 120 擅自变为每人 1000 并打了 10 手，末额 1030/960 被重复加到起始值，显示成 1150/1080。修订后同样输入只打 1 手，每人从 120 到 110，下一轮按选手换座后携带 110。**退回兼容补丁**。进行中的旧 v1 子局没有 `outcome.startingStacks` 时，读取了 `table.players`，实际插件使用 `table.seats`。

`9478e768895f8456eaaf3d437d860576d9dd0071` **准入 integration**。旧格式从权威桌面按座号恢复起始筹码，回归结果 150/80。原测 19/19，搭配权威服务 `ecab572` 与真实引擎 `2d1006f` 的 HTTP 赛事完成 2 轮、11 次行动、11 条决策估值，结算重试和重启均通过。真实服务新种子每次不同。

`node reviews/probes/card-fixtures.mjs blackjack ../review-2d1006f ../review-9478e76 ../review-ecab572`
