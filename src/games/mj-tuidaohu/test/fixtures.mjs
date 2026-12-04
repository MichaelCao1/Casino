/**
 * 山西太原推倒胡（`mj-tuidaohu`）确定性黄金测试牌例库。
 *
 * 所有牌例均通过 `buildRiggedWallSpec` 生成严格守恒（物理实体 ID 0..N-1 无缺失无重复）的牌墙。
 */

import { buildTileDeck } from '../../mahjong-core/index.mjs';
import {
  buildRiggedWallSpec,
  SCENARIO_ROB_KONG,
  SCENARIO_TRIPLE_RON,
} from '../../mahjong-core/test/fixtures.mjs';

export { buildRiggedWallSpec, SCENARIO_ROB_KONG, SCENARIO_TRIPLE_RON };

/**
 * 仅指定 0 号位起手 13 张与庄家首摸（及可选后续摸牌/牌尾杠补牌），自动从剩余牌堆填满 1..3 号位。
 */
export function buildSeat0WallSpec({
  tileSet = '136',
  seat0Hand,
  dealerDraw,
  nextDraws = [],
  tailDraws = [],
}) {
  const deck = buildTileDeck(tileSet);
  const pool = deck.map((t) => ({ code: t.code, red: t.red }));

  const take = (spec) => {
    const code = typeof spec === 'string' ? spec : spec.code;
    const idx = pool.findIndex((t) => t.code === code);
    if (idx < 0) {
      throw new Error(`buildSeat0WallSpec: tile "${code}" exhausted from "${tileSet}" deck`);
    }
    return pool.splice(idx, 1)[0];
  };

  const s0 = seat0Hand.map(take);
  const dDraw = take(dealerDraw);
  const nDraws = nextDraws.map(take);
  const tDraws = tailDraws.map(take);

  const s1 = pool.splice(0, 13);
  const s2 = pool.splice(0, 13);
  const s3 = pool.splice(0, 13);

  return buildRiggedWallSpec({
    tileSet,
    dealer: 0,
    deadWallSize: 0,
    hands: [s0, s1, s2, s3],
    dealerDraw: dDraw,
    nextDraws: nDraws,
    tailDraws: tDraws,
  });
}

/**
 * 冲突判例 1（跨地区核心差异 + 禁吃 + 自摸/点炮边界）：
 * - 纯数牌构造（同时兼容 136 / 136_aka3 / 108 牌集）。
 * - Seat 0 打出 `5m`：
 *   - Seat 1（下家）手握 `4m 6m`：山西推倒胡严禁吃牌（无 chow），而日麻/长沙可吃；
 *   - Seat 3 手握 `1m1m1m 2m3m 4m6m 2p3p4p 7s8s9s`，接 `5m` 成唯一拆解 `1m1m + 123m + 456m + 234p + 789s`：
 *     - 无 258 将（长沙平胡禁胡）
 *     - 三门俱全（川麻定缺禁胡）
 *     - 无立直/无役牌/含幺九坎张（日麻无役禁荣和；广东 3 番起胡禁胡）
 *     - 山西太原推倒胡默认桌规（`zimo_and_dianpao`）：推倒即胡，平胡点炮成立！
 *     - 山西推倒胡仅自摸桌规（`zimo_only`）或大牌点炮桌规（`big_hand_dianpao`）：禁止平胡点炮！
 */
export const SCENARIO_PINGHU_CROSS_VARIANT = Object.freeze({
  dealer: 0,
  hands: [
    ['1p', '2p', '3p', '7p', '8p', '9p', '1s', '2s', '3s', '7m', '8m', '9m', '9s'],
    ['4m', '6m', '9m', '1p', '5p', '6p', '8p', '1s', '2s', '4s', '5s', '6s', '8s'],
    ['2m', '7m', '8m', '9m', '1p', '5p', '7p', '9p', '1s', '3s', '4s', '6s', '8s'],
    ['1m', '1m', '1m', '2m', '3m', '4m', '6m', '2p', '3p', '4p', '7s', '8s', '9s'],
  ],
  dealerDraw: '5m',
});

/**
 * 冲突判例 2（大牌点炮边界 + 纯清一色 ×3 + 点炮单出 vs 点炮包三家）：
 * - Seat 0 打出 `5m`，Seat 3 接炮成纯清一色（不含一条龙）：`234m 234m 456m 777m 99m`（×3）。
 * - 在 `big_hand_dianpao` 桌规下，平胡不可点炮，但本手清一色大牌允许点炮胡！
 */
export const SCENARIO_BIG_HAND_QINGYISE_RON = Object.freeze({
  tileSet: '136',
  dealer: 0,
  hands: [
    ['1p', '2p', '3p', '7p', '8p', '9p', '1s', '2s', '3s', '1z', '2z', '3z', '4z'],
    ['1p', '4p', '6p', '9p', '1s', '4s', '6s', '9s', '1z', '2z', '5z', '6z', '7z'],
    ['2p', '4p', '5p', '8p', '2s', '5s', '7s', '9s', '3z', '4z', '5z', '6z', '7z'],
    ['2m', '2m', '3m', '3m', '4m', '4m', '4m', '6m', '7m', '7m', '7m', '9m', '9m'],
  ],
  dealerDraw: '5m',
});

/**
 * 牌例 3（直杠点杠 + 杠上炮 ×2）：
 * - Seat 0 打出 `7z`，Seat 1 直杠（Seat 0 立即付 3 底分给 Seat 1）；
 * - Seat 1 从牌尾补摸 `5m` 后打出 `5m`，Seat 2 平胡荣和触发杠上炮（×2）。
 */
export const SCENARIO_DIRECT_KONG_AND_GANGSHANGPAO = Object.freeze({
  tileSet: '136',
  dealer: 0,
  hands: [
    ['1p', '2p', '3p', '7p', '8p', '9p', '1s', '2s', '3s', '8m', '9m', '1z', '2z'],
    ['7z', '7z', '7z', '1m', '3m', '7m', '9m', '1p', '4p', '6p', '9p', '4s', '6s'],
    ['1m', '2m', '3m', '4m', '6m', '7m', '8m', '9m', '2p', '3p', '4p', '3z', '3z'],
    ['1p', '4p', '5p', '8p', '1s', '2s', '4s', '5s', '7s', '8s', '9s', '5z', '6z'],
  ],
  dealerDraw: '7z',
  tailDraws: ['5m'],
});

/**
 * 牌例 4（暗杠禁抢负例 vs 日麻国士抢暗杠）：
 * - Seat 0 持 4 张 `7z` 声明暗杠 `ankan:7z`；
 * - Seat 1 持十三幺听 `7z`：
 *   - 山西太原推倒胡严禁抢暗杠，Seat 0 直接暗杠得 6 底分并补摸 `2s`；
 *   - 日麻允许国士无双抢暗杠，触发 `ROB_KONG_WINDOW`！
 */
export const SCENARIO_FORBID_ROB_CONCEALED_KONG = Object.freeze({
  tileSet: '136',
  dealer: 0,
  hands: [
    ['7z', '7z', '7z', '2m', '3m', '4m', '2p', '3p', '4p', '5s', '6s', '7s', '8s'],
    ['1m', '1m', '9m', '1p', '9p', '1s', '9s', '1z', '2z', '3z', '4z', '5z', '6z'],
    ['2m', '3m', '5m', '6m', '7m', '8m', '3p', '4p', '5p', '6p', '7p', '8p', '2s'],
    ['4m', '5m', '6m', '7m', '8m', '2p', '5p', '6p', '7p', '8p', '3s', '4s', '5s'],
  ],
  dealerDraw: '7z',
  tailDraws: ['2s'],
});

/**
 * 牌例 5（同巡过水不胡锁定与自摸解封）：
 * - Seat 0 打 `5m` → Seat 3 弃胡（pass）触发过水锁定；
 * - Seat 1 摸 `5m` 打 `5m` → Seat 3 被锁定不可点炮，直接进入 Seat 2；
 * - Seat 2 摸 `1z` 打 `1z` → Seat 3 自己摸到 `5m`，过水解除且自摸不受限，成功自摸胡！
 */
export const SCENARIO_GUOSHUI_PASS_LOCK = Object.freeze({
  tileSet: '136',
  dealer: 0,
  hands: [
    ['1p', '2p', '3p', '7p', '8p', '9p', '1s', '2s', '3s', '8m', '9m', '2z', '3z'],
    ['1p', '4p', '6p', '8p', '1s', '4s', '6s', '8s', '7m', '9m', '2z', '4z', '6z'],
    ['2p', '4p', '5p', '9p', '2s', '5s', '7s', '9s', '7m', '8m', '3z', '4z', '5z'],
    ['1m', '2m', '3m', '4m', '6m', '7m', '8m', '9m', '2p', '3p', '4p', '7z', '7z'],
  ],
  dealerDraw: '5m',
  nextDraws: ['5m', '1z', '5m'],
});

/**
 * 牌例 6（整数 1..10 档位 Bot 行为分歧固定桌面）：
 * - 经过第 0 巡后，S1/S2/S3 依次在公开弃牌河打出 3 张 `4s`，S0 摸到 `3s` 成 14 张手牌：
 *   `234m 456p 789s 55m 235s`（0 向听分岔）：
 *   - 弃 `5s` 留 `23s`：0 向听两面听 `1s/4s`，本席可见牌有效进张 = `1s`(4) + `4s`(1) = **5 张**；
 *   - 弃 `2s` 留 `35s`：0 向听嵌张听 `4s`，本席可见牌有效进张 = `4s`(1) = **1 张**；
 *   - 弃 `3s` 留 `25s`：退回 1 向听（0 张直接胡牌进张），严禁因 1 向听进张数偏大而误弃 `3s`。
 * - 低档位（整数 `1..3`）因浅层“丢边留中”直觉占优而弃 `2s`；
 * - 中高档位（整数 `4..10`）结合本席可见牌有效进张，果断弃 `5s` 维持 5 进张两面听！
 */
export const SCENARIO_BOT_INTELLIGENCE_SPLIT = Object.freeze({
  tileSet: '136',
  dealer: 0,
  hands: [
    ['2m', '3m', '4m', '4p', '5p', '6p', '7s', '8s', '9s', '5m', '5m', '2s', '5s'],
    ['4s', '1m', '9m', '1p', '9p', '1s', '6s', '2z', '3z', '4z', '5z', '6z', '7z'],
    ['4s', '1m', '8m', '1p', '8p', '1s', '6s', '2z', '3z', '4z', '5z', '6z', '7z'],
    ['4s', '1m', '7m', '2p', '8p', '1s', '6s', '2z', '3z', '4z', '5z', '6z', '7z'],
  ],
  dealerDraw: '1z',
  nextDraws: ['7p', '7p', '7p', '3s'],
});

/**
 * 牌例 7（荒庄流局 + 荒庄退杠测试起手）：
 * - Seat 0 起手持 4 张 `1z` 可直接暗杠，其余牌散乱，配合纯摸切走到牌墙耗尽荒庄。
 */
export const SCENARIO_DRAW_KONG_REFUND = Object.freeze({
  tileSet: '136',
  seat0Hand: ['1z', '1z', '1z', '1m', '4m', '8m', '1p', '5p', '9p', '2s', '6s', '3z', '6z'],
  dealerDraw: '1z',
  tailDraws: ['7z'],
});
