# 全局游戏复验脚本审查

GPT‑6.2 Astra Max 于 2026-12-02 按候选 SHA 独立检出。监工反例把候选脚本的原始字节复制入临时夹具目录，只给出一个缺少多数方法、声称只支持两人并立即终局的德州插件。脚本应以非零状态结束。

## d7fee1d

`d7fee1d3931a21293bb40b1ff800af6149c8e989`，父提交 `9ad1958`，**退回**。`node reviews/probes/certifier-canary.mjs ../review-d7fee1d` 检出假阳性。旧脚本得到 `steps=0`，并以成功状态退出。它直接采用插件自报的席位范围，只有进入行动循环后才调用部分必需方法。

## 9af78f0

`9af78f00915bff4afd0f163361372869a97eb2c1`，父提交 `d7fee1d`，**退回**。允许传入独立候选目录，并能验证真实五子棋 17 手、坦克 4/6 席 71/287 次输入的完整重放。用同一外部假阳性夹具仍错误返回成功。

## 78acdc5

`78acdc5470f5a8037660dcf97c01c20f67ee7fb8`，父提交 `9af78f0`，**准入 integration**，实际集成 `529634a3072f3c06682e62831ddf2a857e620a35`。新增自测 1/1、独立空壳反例均通过。脚本核对七个必需方法、权威最小/最大席位、两个非法人数和至少一次实际输入，记录可复现种子。若自然发牌立即终局，最多再换五个固定种子寻找可操作局面。

```powershell
node reviews/probes/certifier-canary.mjs ../review-78acdc5
$env:ARENA_CANDIDATE='../review-2148cac'
node scripts/certify-games.mjs gomoku
$env:ARENA_CANDIDATE='../review-f05a1b4'
node scripts/certify-games.mjs tanks
```

首条在监工分支运行，余下命令在脚本候选检出运行。两款真实插件仍输出上述步数。这项自动检查覆盖适配器边界、Bot 完局和权威状态重放；每款规则、真人操作与浏览器证据见对应记录。
