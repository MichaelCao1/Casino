# 平台洗牌与 Bot 初稿 · 退回

审查人 GPT‑6.2 Astra Max，2026-12-02。`platform/core` 候选 `90ad864ca01ee4b17d1421ec5b178390a6af5598`，父提交 `3649c6172bb37f7564596a192c5e50e64c4268fa`。对照立项 SHA `9ad1958`。结论为 **退回该版本**。修订的独立决议见[后续审查](21933b6-platform-core.md)。

|问题|输入与实际结果|预期与影响|
|---|---|---|
|P1 · 动作对象导致选错策略，`src/platform/bot.mjs` 第 69–80 行|合法列表为 `[{id:'wait',label:'等待'},{id:'fire',label:'发射'}]`；命中 `fire` 规则时返回第一个完整对象 `{id:'wait',label:'等待'}`。反转顺序并走默认分支，同样返回第一个完整对象|命中规则返回字符串 `fire`。默认分支优先配置中的合法 ID，再回退到合法列表首项的 ID。错误值无法按合同传给 `apply`|
|P1 · 实体牌 ID 可重复，`src/platform/shuffle.mjs` 第 9–18 行|以 `['S:A','S:A']` 开局成功，两次抽牌都得到 `S:A`，两次记录无法关联到不同实体|同牌面副本各有独立实体 ID，或在开局时拒绝重复 ID。多副牌、麻将牌墙和重放均依赖此约束|

在独立 detached worktree 运行 `git diff --check HEAD^ HEAD` 和以下命令。第一条在候选目录运行，第二条从监工分支运行。环境为 Windows x64、Node v24.14.1。

```powershell
node --test test/platform/bot.test.mjs test/platform/shuffle.test.mjs
node reviews/probes/platform-contract.mjs ../review-90ad864
```

候选自测 8/8。监工合同夹具 2/5，命中与回退各失败一次，实体 ID 判例失败一次。旧字符串调用及 104 张唯一实体牌的守恒和重放通过。复核了 HMAC 承诺与抽样的用途区分、无模偏差索引和 Fisher–Yates。发牌/座位/模拟/决策四类私有 RNG 的接线、策略快照版本以及事务日志脱敏须在服务端接入时复验。
