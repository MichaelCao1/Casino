# 麻将公共工厂 · 退回估值器版本

`fa3ecfe89b2654cefc87251a32aeb82992da1aee`。14/14 原测包含牌墙、反应优先、抢杠、多人和、立直、换三张收据隐私、流局与完整 Bot 对局。监工用独立解法比较 2,500 个四面子一将的手牌、随机变牌和 500 份单百搭手，其中 1,361 份可和，结果全数一致。六个变体仍各需自己的可运行规则、胡牌和流局证据。

`src/games/mahjong-core/bot.mjs` 的 `evaluateMahjongActions` 正常及空输入都缺估值版本。通过真实 `assessDecision` 得到的 `estimator` 为 null。补稳定版本后诸变体才能把这类未校准效用与对应估值器绑定。

还有一项归于权威服务的接口问题。两个场景的公共 `claim_window` 投影逐字相等，仅其余三个席位持有的暗牌排列不同。工厂内部依次需要响应的第一席分别为 1、2。权威 `snapshot.turn` 原样取该内部席位，而普通 `history` 和回放事件携带其他席位的私下回应者编号。这使公共响应窗口显露了应当只向对应席位投影的选择机会。已单独交给权威平台修订。

`node reviews/probes/mahjong-core.mjs ../review-fa3ecfe ../review-9478e76`
