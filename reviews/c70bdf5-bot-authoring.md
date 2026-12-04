# Bot 文本草案初稿 · 退回

审查人 GPT‑6.2 Astra Max，2026-12-02。`platform/bot-authoring` 候选 `c70bdf5511671c8b3d5fe681fc997978c2f83200`，父提交 `49a425e13f1f79843dec07b22dc6ee765c6661a7`。该父提交与当时的 integration `9f412d1` 有相同父项和相同文件树。结论为 **退回该版本**。

**P1 · 草案可以被标成错误游戏。** `src/bot-authoring/index.mjs` 第 63 行把调用者提供的 `input.game` 写入传给文件解析器的合同，覆盖了目录中已有的权威 `contract.game`。给定带 `game:'tanks'` 的坦克目录及一段可执行的坦克文本，传 `input.game='chess'` 时错误地得到 `ready=true` 和 `profile.game='chess'`。相同 JSON 经同一坦克目录导入立即得到 `Mismatched game.`。编译结果应给出诊断并保留空草案。兼容未提供目录游戏字段的已有调用。

```powershell
node --test
node reviews/probes/bot-authoring.mjs ../review-c70bdf5
```

独立候选目录的全套测试 13/13，其中本次新增 4/4。从监工分支运行第二条，正确游戏的可序列化草案依次选择转向、发射、巡逻，未声明信号能定位到第 2 行。跨游戏判例复现上述问题。`git diff --check` 通过。

此处使用明确句法及玩法暴露的合成可见信号。工具生成的草案还要接通编辑、预演、用户确认、策略文件与版本管理；真实坦克轨迹差异由坦克匹配和界面复验。
