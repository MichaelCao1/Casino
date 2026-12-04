# 实机封面来源与验收文件摘要

封面截自普通旁观者的真实对局。文件摘要使用 SHA-256，源 UI 和引擎的完整版本记录在 [封面清单](../../public/covers/manifest.json)。

| 游戏 | 对局编号 | 帧 | 源 UI 提交 | PNG SHA-256 |
| --- | --- | ---: | --- | --- |
| [blackjack](../../public/covers/blackjack.png) | 02a8719c-a5e9-400c-8e7a-2596ce38a02e | 3 | 1f607852fef4de3aa9c73e0cbe7999a13223393c | 90fdc87f4d9345090718e22df485696509af1c8d27f3b257a60f284f6c88c8d8 |
| [chess](../../public/covers/chess.png) | 60fa3399-159b-405b-92c6-3f765bcc4d20 | 12 | 1f607852fef4de3aa9c73e0cbe7999a13223393c | b170258c8c5355e553ee3e445a72270f93c954ce895a06b5fb9af3df5fb82920 |
| [chinese-poker](../../public/covers/chinese-poker.png) | 0d162a1f-3d6e-488e-9f1f-7afc9e4a3c6e | 2 | 1f607852fef4de3aa9c73e0cbe7999a13223393c | 2078ceb978be79fadfea0bafb8eedbb3e86c6ae1af11afc710a62571045e7022 |
| [go](../../public/covers/go.png) | 4edbd8c8-43c9-4e14-a548-96cef5aa1ea3 | 28 | 1f607852fef4de3aa9c73e0cbe7999a13223393c | 25256de9f18d13f9e1b096b42fa2c71b80470a9038d0ea39b73c31d92967a2b8 |
| [gomoku](../../public/covers/gomoku.png) | 82b14543-93f1-4cd8-8ead-0f5c13a7981e | 12 | 1f607852fef4de3aa9c73e0cbe7999a13223393c | f08a6c8976c28e70555553dbb50a17d3509ea1f6042955ed587d5b488ad94e8b |
| [holdem](../../public/covers/holdem.png) | b1450815-d15a-48be-adc1-da328098a597 | 6 | 1f607852fef4de3aa9c73e0cbe7999a13223393c | 1662a5bae30331952629191a05b89b09ed404d7148e3d8ad56c10fd716016a7a |
| [mj-changsha](../../public/covers/mj-changsha.png) | 6176b245-60ed-43d1-81ae-06848dfaac9d | 20 | 1f607852fef4de3aa9c73e0cbe7999a13223393c | 5be9e6e94115e883eab111072600e5e5dc6da7b9896a0c8dede1ebd7e9e95744 |
| [mj-guangdong](../../public/covers/mj-guangdong.png) | addc166f-236b-49d3-b870-4cc7ab1860f1 | 20 | 1f607852fef4de3aa9c73e0cbe7999a13223393c | 0361c6f791041e10db154bbe78f98d07adbfc4ba848bb84be7a48af2a3782b7d |
| [mj-hunan](../../public/covers/mj-hunan.png) | 0b37f0a0-e557-49aa-bf8f-c8f5a584811f | 20 | 1f607852fef4de3aa9c73e0cbe7999a13223393c | 82faee04cd7b84afa5887cc96d7e895dbfafeac367a2824dbd932ee99f4ad1db |
| [mj-riichi](../../public/covers/mj-riichi.png) | 09489e32-384f-41b4-ac23-aa2a423e789f | 20 | 1f607852fef4de3aa9c73e0cbe7999a13223393c | 24c882b026ab200f9aa7a8cb907aee0dcbfae63124df4c7eccf4fb8cd4f7db6c |
| [mj-sichuan](../../public/covers/mj-sichuan.png) | d9b78e79-b5a3-4867-8f6a-b2acda51f0ee | 20 | 1f607852fef4de3aa9c73e0cbe7999a13223393c | 798b0d665c587350d25b6e11b268893d0621e147eae0c29f317c4b5b6ee9daaa |
| [mj-tuidaohu](../../public/covers/mj-tuidaohu.png) | 1df29d3e-5a58-494a-b37f-6c791b27b9dd | 20 | 1f607852fef4de3aa9c73e0cbe7999a13223393c | de7d9390db1e8c139e29e3f27c7f3b32b2e0a61726c7ecaae754b06adeded1b2 |
| [tanks](../../public/covers/tanks.png) | b92fb6fe-f992-4562-b579-162a5a6d67ec | 42 | 1f607852fef4de3aa9c73e0cbe7999a13223393c | 4fb4f640c281d573011c21dac6a163120daff6f2545f02bfef0741115cbbeed0 |
| [tetris](../../public/covers/tetris.png) | 9945e972-0d12-47d6-abac-8e844d307084 | 8 | 1f607852fef4de3aa9c73e0cbe7999a13223393c | 88596df4e33b450d44e9937898b3c8881c28006ba463e66d350b2a531c247920 |
| [xiangqi](../../public/covers/xiangqi.png) | d191b102-cf45-4354-aabe-b236fd1067d4 | 10 | 1f607852fef4de3aa9c73e0cbe7999a13223393c | 9e909afabdcb1cf51894af8c97e34d9e48132bfdf402274e938da74e873fcd65 |

## 验收结果与 SHA-256

JSON 按 UTF-8 与 LF 计算摘要，以便在 Windows 和 Linux 检出后复核。PNG 按原始字节计算。

| 检查 | 通过 / 总数 | 结果文件 SHA-256 |
| --- | ---: | --- |
| [terminal.json](./terminal.json) | 15 / 15 | 452fe6f21e1ecbfd5033a0d39840e1de9ae58707ea390811a10e6ababf17c128 |
| [match-flows.json](./match-flows.json) | 15 / 15 | 84b966fc6c1935c3c1acca6ca809d521b78b28800843bff6c39c8e1af986c1e7 |
| [responsive.json](./responsive.json) | 60 / 60 | acaa1bac49be9e767df2413baf318312221df7194f4602f51127526cbe8c2bb2 |
| [workspace.json](./workspace.json) | 16 / 16 | b2975b9d3a76bd4203d55fd52731997f83ae2c76419319e35135ab83b27692d8 |
| [templates.json](./templates.json) | 15 / 15 | bde0eb9cb571d6af4348bb4c076adbde3170e088783048462bf52b83b6cd6ca1 |
| [mobile-captures.json](./mobile-captures.json) | 5 / 5 | 08e7ce0ebcca43ae03c32c424b12ddef885592807272b6437c0bb39836053525 |

逐步审计共核对 475 次文件策略操作。其中 358 次与内置 Bot 在相同可见局面下的选择不同，涉及 15 款游戏。

运行 `node scripts/browser/evidence.mjs` 可重新计算这些摘要。
