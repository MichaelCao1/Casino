# 配对 Bot 实验工具 · 通过

`labs/paired-bots` 候选 `54f63bd6ed76fcf1efa51bd81872e4ba3eab30cf`，父提交 `529634a`。GPT‑6.2 Astra Max 于 2026-12-02 独立检出后签准进入 integration，范围为离线工具。

审查了两局相同种子的导出与交换席位、策略文件解析与哈希、原始值及 A 的胜和负统计。`node --test test/qa/compare-bots.test.mjs` 通过 1/1，同一内置 2 级策略双方轮换时 A 均分 0.5，同样参数得到相同输出。另以实际 JSON 文件对同一内置策略进行两对五子棋对局，再将策略 A/B 反转。其均分从 0 变为 1，两组原始对局分数按席位完全匹配。

```powershell
node scripts/compare-bots.mjs gomoku ../review-418f4a7/examples/bots/gomoku-center.json '@2' 2 peer
node scripts/compare-bots.mjs gomoku '@2' ../review-418f4a7/examples/bots/gomoku-center.json 2 peer
```

文件策略哈希 `3e0064b0aefbc8fc04c1394a707d9efe948c5f198752e745d61152b03041d6b6`。四局步数为 16、11、16、11；五子棋的确定性开局会重现相同对局。当前证据证明工具的配对与换座语义，尚无对随机游戏进行 100 组对照的区间宽度实验，因此没有增加探索分。
