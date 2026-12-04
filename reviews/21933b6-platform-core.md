# 平台洗牌与 Bot 修订 · 通过

审查人 GPT‑6.2 Astra Max，2026-12-02。`platform/core` 候选 `21933b685f2816057f68cb14846180dfc0ec1204`，父提交 `90ad864ca01ee4b17d1421ec5b178390a6af5598`。结论为 **准入 integration，范围为洗牌和策略执行原语**。集成 SHA 为 `9f412d1d2b05f21e75af5d753d578032eef1d3bc`。

独立检出候选，逐行核对两个源文件与两个测试文件的修订。`chooseBotAction` 现在将合同动作对象及原有字符串调用都归一为 ID，命中、配置回退和首项回退均返回字符串。洗牌在承诺前检查每个实体 ID 的唯一性，允许不同 ID 表示相同牌面。

```powershell
node --test test/platform/bot.test.mjs test/platform/shuffle.test.mjs
node reviews/probes/platform-contract.mjs ../review-21933b6
```

第一条在独立候选目录执行，9/9 通过。第二条从监工分支执行，同一组外部夹具从前版 2/5 变为 5/5。104 张牌全部守恒，完整重放逐项一致，现场公开承诺只有规定的四个字段。`git diff --check 90ad864 HEAD` 通过。`git merge-tree` 检查无冲突，预测树 `c7f8919ddb1d398f3f6e794a5e794831d19b32f2`，与实际集成树一致。

版本保护继续由服务端与 UI 承接。玩家只收到自己可见的牌与动作描述，日志按读取者权限过滤，牌靴仍在使用时保留种子。合法动作校验、跨重启重放、真人 PVE 终局及 15 项上线门槛另行签分。
