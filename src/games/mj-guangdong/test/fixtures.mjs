/**
 * 广东麻将 · 广州鸡平胡（mj-guangdong）确定性金标测试夹具与发牌构造器。
 *
 * 所有夹具严格遵守 136 张无花物理牌集守恒（每张牌面最多 4 张，独立物理 ID 0..135）。
 */

import { buildTileDeck } from '../../mahjong-core/index.mjs';

/**
 * 构造严格守恒的 136 张无花牌墙规格，对齐 `mahjong-core/engine.mjs` 的发牌与摸牌顺序：
 * - 发牌：从 `dealer` 起 3 轮×4 张 + 1 轮×1 张，再给 `dealer` 第 14 张 (`dealerDraw`)
 * - 正常摸牌：`liveWall.shift()` 依次消费 `nextDraws[0], nextDraws[1], ...`
 * - 开杠补牌：`liveWall.pop()` 依次消费 `kongDraws[0], kongDraws[1], ...`（倒序置于牌墙尾部）
 */
export function buildGuangdongWallSpec({
  dealer = 0,
  hands,
  dealerDraw,
  nextDraws = [],
  kongDraws = [],
}) {
  if (!Array.isArray(hands) || hands.length !== 4) {
    throw new Error('hands must be an array of 4 seats');
  }
  for (let s = 0; s < 4; s += 1) {
    if (hands[s].length !== 13) {
      throw new Error(`Seat ${s} hand must contain 13 tiles, got ${hands[s].length}`);
    }
  }

  const deck = buildTileDeck('136');
  const pool = deck.map((t) => ({ code: t.code, red: false }));

  function take(code) {
    const idx = pool.findIndex((t) => t.code === code);
    if (idx < 0) {
      throw new Error(`buildGuangdongWallSpec: tile "${code}" exhausted from 136-tile deck`);
    }
    return pool.splice(idx, 1)[0];
  }

  const takenHands = hands.map((h) => h.map(take));
  const takenDealerDraw = take(dealerDraw);
  const takenNextDraws = nextDraws.map(take);
  const takenKongDraws = kongDraws.map(take);

  const dealPrefix = [];
  for (let round = 0; round < 3; round += 1) {
    for (let step = 0; step < 4; step += 1) {
      const s = (dealer + step) % 4;
      for (let k = 0; k < 4; k += 1) {
        dealPrefix.push(takenHands[s][round * 4 + k]);
      }
    }
  }
  for (let step = 0; step < 4; step += 1) {
    const s = (dealer + step) % 4;
    dealPrefix.push(takenHands[s][12]);
  }
  dealPrefix.push(takenDealerDraw);

  // kongDraws[0] 位于末尾，确保第一次 liveWall.pop() 恰好摸到 kongDraws[0]
  const wallSpec = [
    ...dealPrefix,
    ...takenNextDraws,
    ...pool,
    ...[...takenKongDraws].reverse(),
  ];

  if (wallSpec.length !== 136) {
    throw new Error(`Expected 136 tiles in wallSpec, got ${wallSpec.length}`);
  }
  return wallSpec;
}

/**
 * 仅关注 0 号位起手/摸牌与补杠的简化构造器（其余三席确定性从余牌填充）。
 */
export function buildSeat0WallSpec({
  seat0Hand,
  dealerDraw,
  nextDraws = [],
  kongDraws = [],
}) {
  const deck = buildTileDeck('136');
  const pool = deck.map((t) => t.code);

  function take(code) {
    const idx = pool.findIndex((c) => c === code);
    if (idx < 0) {
      throw new Error(`buildSeat0WallSpec: tile "${code}" exhausted`);
    }
    return pool.splice(idx, 1)[0];
  }

  const s0 = seat0Hand.map(take);
  const dDraw = take(dealerDraw);
  const nDraws = nextDraws.map(take);
  const kDraws = kongDraws.map(take);

  const s1 = pool.splice(0, 13);
  const s2 = pool.splice(0, 13);
  const s3 = pool.splice(0, 13);

  return buildGuangdongWallSpec({
    dealer: 0,
    hands: [s0, s1, s2, s3],
    dealerDraw: dDraw,
    nextDraws: nDraws,
    kongDraws: kDraws,
  });
}

// 通用不干扰陪打手牌（不含 1m..5m、4p..6p、7s..9s、1z..4z、7z，避免误吃碰胡）
const FILLER_SEAT_0 = Object.freeze([
  '1p', '1p', '9p', '9p', '1s', '1s', '3s', '3s', '5s', '5s', '6s', '5z', '6z',
]);
const FILLER_SEAT_2 = Object.freeze([
  '1p', '1p', '9p', '9p', '1s', '1s', '3s', '3s', '5s', '5s', '6s', '5z', '6z',
]);
const FILLER_SEAT_3 = Object.freeze([
  '6m', '6m', '8m', '8m', '9m', '9m', '2p', '2p', '8p', '8p', '2s', '2s', '5z',
]);

/**
 * 构造 1 号位（南位，东风圈）中盘第 2 巡荣和或第 5 巡自摸场景，
 * 避开首巡天胡/地胡/人胡，精准检验纯牌型番数、起胡门槛与封顶赔付。
 */
export function buildSeat1MidgameScenario(seat1Hand, winTile, mode = 'ron') {
  if (mode === 'tsumo') {
    return buildGuangdongWallSpec({
      dealer: 0,
      hands: [[...FILLER_SEAT_0], [...seat1Hand], [...FILLER_SEAT_2], [...FILLER_SEAT_3]],
      dealerDraw: '4z',
      nextDraws: ['4z', '4z', '4z', '6z', winTile],
    });
  }
  return buildGuangdongWallSpec({
    dealer: 0,
    hands: [[...FILLER_SEAT_0], [...seat1Hand], [...FILLER_SEAT_2], [...FILLER_SEAT_3]],
    dealerDraw: '4z',
    nextDraws: ['4z', winTile],
  });
}

// ============================================================================
// 相邻起胡阈值与典型番种手牌（1 号位，听 5p 或 5m）
// ============================================================================

/** 0 番鸡胡（3 顺子 + 1 普通数牌刻 222m，缺番；默认 1 番起胡下不可胡） */
export const HAND_CHICKEN_ZERO_FAN = Object.freeze([
  '1m', '2m', '3m', '2m', '2m', '2m', '4p', '5p', '6p', '7s', '8s', '9s', '5p',
]);

/** 相邻上边界 A：1 番平胡（仅将 222m 改为 234m，全顺子无字） */
export const HAND_PINGHU_ONE_FAN = Object.freeze([
  '1m', '2m', '3m', '2m', '3m', '4m', '4p', '5p', '6p', '7s', '8s', '9s', '5p',
]);

/** 相邻上边界 B：1 番红中刻（仅将 222m 改为红中刻 777z） */
export const HAND_RED_DRAGON_ONE_FAN = Object.freeze([
  '1m', '2m', '3m', '7z', '7z', '7z', '4p', '5p', '6p', '7s', '8s', '9s', '5p',
]);

/** 客风刻反例：1 号位南位东风圈持西风刻 333z -> 0 番鸡胡不可胡 */
export const HAND_GUEST_WIND_ZERO_FAN = Object.freeze([
  '1m', '2m', '3m', '3z', '3z', '3z', '4p', '5p', '6p', '7s', '8s', '9s', '5p',
]);

/** 门风刻正例：1 号位南位持南风刻 222z -> 1 番可胡 */
export const HAND_SEAT_WIND_ONE_FAN = Object.freeze([
  '1m', '2m', '3m', '2z', '2z', '2z', '4p', '5p', '6p', '7s', '8s', '9s', '5p',
]);

/** 2 番碰碰胡（四刻加将，无役牌无花色） */
export const HAND_ALL_PONGS_TWO_FAN = Object.freeze([
  '1m', '1m', '1m', '3m', '3m', '3m', '4p', '4p', '4p', '7s', '7s', '7s', '5p',
]);

/** 2 番混一色（万字 + 客风西风刻 333z，听 5m） */
export const HAND_HALF_FLUSH_TWO_FAN = Object.freeze([
  '1m', '2m', '3m', '2m', '3m', '4m', '3m', '4m', '5m', '3z', '3z', '3z', '5m',
]);

/** 3 番恰好爆胡边界：混一色(2) + 红中刻(1) = 3 番（rawFan=3, capped=false，听 5m） */
export const HAND_EXACT_CAP_THREE_FAN = Object.freeze([
  '1m', '2m', '3m', '2m', '3m', '4m', '3m', '4m', '5m', '7z', '7z', '7z', '5m',
]);

/** 5 番超封顶边界：清一色(4) + 平胡(1) = 5 番（默认 3 番封顶 capped=true，听 5m） */
export const HAND_OVER_CAP_PURE_FLUSH = Object.freeze([
  '1m', '2m', '3m', '1m', '2m', '3m', '2m', '3m', '4m', '3m', '4m', '5m', '5m',
]);

/** 2 番普通七小对（听 5p） */
export const HAND_SEVEN_PAIRS_TWO_FAN = Object.freeze([
  '1m', '1m', '3m', '3m', '5m', '5m', '4p', '4p', '6p', '6p', '7s', '7s', '5p',
]);

/** 3 番豪华七对（含 4 张一万，七小对 2 + 豪华加番 1 = 3 番，听 5p） */
export const HAND_LUXURY_SEVEN_PAIRS_THREE_FAN = Object.freeze([
  '1m', '1m', '1m', '1m', '3m', '3m', '4p', '4p', '6p', '6p', '7s', '7s', '5p',
]);

/** 8 番十三幺（1 号位听 1m，中盘第 2 巡荣和） */
export function buildThirteenOrphansScenario() {
  return buildGuangdongWallSpec({
    dealer: 0,
    hands: [
      ['4m', '4m', '6m', '6m', '8m', '8m', '3p', '3p', '5p', '5p', '7p', '7p', '2s'],
      ['1m', '9m', '1p', '9p', '1s', '9s', '1z', '2z', '3z', '4z', '5z', '6z', '7z'],
      ['4m', '4m', '6m', '6m', '8m', '8m', '3p', '3p', '5p', '5p', '7p', '7p', '2s'],
      ['5m', '5m', '7m', '7m', '2p', '2p', '4p', '4p', '6p', '6p', '8p', '8p', '4s'],
    ],
    dealerDraw: '2m',
    nextDraws: ['2m', '1m'],
  });
}

/** 0 号位庄家东风圈持东风刻：连风刻 = 圈风(1) + 门风(1) = 2 番（第 4 巡自摸，非天胡） */
export function buildDoubleWindScenario() {
  return buildGuangdongWallSpec({
    dealer: 0,
    hands: [
      ['1z', '1z', '1z', '1m', '2m', '3m', '4p', '5p', '6p', '7s', '8s', '9s', '5p'],
      ['1p', '1p', '9p', '9p', '1s', '1s', '3s', '3s', '5s', '5s', '6s', '5z', '6z'],
      ['1p', '1p', '9p', '9p', '1s', '1s', '3s', '3s', '5s', '5s', '6s', '5z', '6z'],
      ['6m', '6m', '8m', '8m', '9m', '9m', '2p', '2p', '8p', '8p', '2s', '2s', '5z'],
    ],
    dealerDraw: '4z',
    nextDraws: ['4z', '4z', '4z', '5p'],
  });
}

/** 明杠点杠(-3/+3) + 杠上开花自摸（混一色 2 + 红中刻 1 + 杠上开花 1 = 4 番 -> 3 番封顶，点杠者 0 号位包三家 -24，合计 -27/+27） */
export function buildOpenKongBloomBaoPaiScenario() {
  return buildGuangdongWallSpec({
    dealer: 0,
    hands: [
      [...FILLER_SEAT_0],
      ['7z', '7z', '7z', '1m', '2m', '3m', '2m', '3m', '4m', '3m', '4m', '5m', '5m'],
      [...FILLER_SEAT_2],
      [...FILLER_SEAT_3],
    ],
    dealerDraw: '7z',
    kongDraws: ['5m'],
  });
}

/** 暗杠(三家各 -2/+6) + 杠上开花自摸（红中刻 1 + 杠上开花 1 = 2 番，三家各 -4/+12，合计 +18/-6/-6/-6） */
export function buildConcealedKongBloomScenario() {
  return buildSeat0WallSpec({
    seat0Hand: ['7z', '7z', '7z', '1m', '2m', '3m', '4p', '5p', '6p', '7s', '8s', '9s', '2p'],
    dealerDraw: '7z',
    kongDraws: ['2p'],
  });
}

/** 补杠被抢杠胡（抢杠胡 +1 番令原本 0 番鸡胡跨过 1 番起胡门槛，被抢杠者 1 号位包三家 -6/+6 且补杠分不计） */
export function buildRobKongBaoPaiScenario() {
  return buildGuangdongWallSpec({
    dealer: 0,
    hands: [
      ['4m', '4m', '6m', '6m', '8m', '8m', '9m', '9m', '1p', '1p', '9p', '9p', '5z'],
      ['8s', '8s', '4z', '1p', '2p', '3p', '4p', '5p', '6p', '1s', '2s', '3s', '6z'],
      ['1m', '2m', '3m', '2m', '2m', '2m', '4s', '5s', '6s', '9s', '7p', '7p', '3z'],
      ['5m', '5m', '7m', '7m', '2p', '2p', '8p', '8p', '1s', '1s', '3s', '3s', '5z'],
    ],
    dealerDraw: '8s',
    nextDraws: ['7s', '4z', '4z', '8s'],
  });
}

/**
 * 同巡过水不胡 + 无日麻舍牌振听联合夹具：
 * - Turn 3：3 号位摸 2s 打出 5m（形成早先舍牌 5m，验证无日麻舍牌振听）
 * - Turn 4：0 号位打出 5m -> 3 号位可荣和（1 番平胡）；若选 pass 则触发同巡过水不胡
 * - Turn 5：1 号位再打 5m -> 3 号位被过水锁禁止荣和
 * - Turn 7：3 号位摸牌解除过水锁
 * - Turn 8：0 号位再打 5m -> 3 号位恢复荣和并胡牌
 */
export function buildGuoshuiAndNoDiscardFuritenScenario() {
  return buildGuangdongWallSpec({
    dealer: 0,
    hands: [
      ['1p', '1p', '9p', '9p', '1s', '1s', '3s', '3s', '5s', '5s', '7s', '5z', '6z'],
      ['1p', '1p', '9p', '9p', '1s', '1s', '3s', '3s', '5s', '5s', '7s', '5z', '6z'],
      ['2p', '2p', '3p', '3p', '7p', '7p', '8p', '8p', '4s', '4s', '6s', '6s', '7z'],
      ['1m', '2m', '3m', '4m', '6m', '7m', '8m', '9m', '4p', '5p', '6p', '2s', '5m'],
    ],
    dealerDraw: '4z',
    nextDraws: ['4z', '3z', '2s', '5m', '5m', '4z', '4z', '5m'],
  });
}

/**
 * 一炮多响 vs 截胡夹具（第 4 巡 0 号位打出 5m）：
 * - 1 号位（下家）：1 番平胡（点炮 +4）
 * - 3 号位（上家）：2 番混一色（点炮 +8）
 */
export function buildMultiRonScenario() {
  return buildGuangdongWallSpec({
    dealer: 0,
    hands: [
      ['1p', '1p', '9p', '9p', '1s', '1s', '3s', '3s', '5s', '5s', '7s', '5z', '6z'],
      ['1m', '2m', '3m', '4m', '6m', '7m', '8m', '9m', '4p', '5p', '6p', '2s', '2s'],
      ['2p', '2p', '3p', '3p', '7p', '7p', '8p', '8p', '4s', '4s', '6s', '6s', '5z'],
      ['1m', '2m', '3m', '4m', '6m', '7m', '8m', '9m', '2z', '2z', '2z', '1z', '1z'],
    ],
    dealerDraw: '4z',
    nextDraws: ['4z', '4z', '4z', '5m'],
  });
}

/**
 * 权威 1..10 Bot intelligence 行为分化固定场景：
 * - Turn 0：0 号位打 1m -> 1 号位吃 123m 并打 4z
 * - Turn 2：2 号位打 2m -> 1 号位面对 [碰 2m, 过]
 *   - 低档 Bot（1..3，尤其最低档 intelligence=1）仅看基础降向听 (1->0)，盲碰 2m 陷入 0 番鸡胡死胡同
 *   - 中高档 Bot（4..10，尤其最高档 intelligence=10）识别碰 2m 毁平胡且无役牌/清混一色出路，果断选过保 1 番平胡
 */
export function buildBotIntelligenceDivergenceScenario() {
  return buildGuangdongWallSpec({
    dealer: 0,
    hands: [
      [...FILLER_SEAT_0],
      ['2m', '3m', '2m', '2m', '4p', '5p', '6p', '5p', '6p', '7s', '7s', '9s', '4z'],
      [...FILLER_SEAT_2],
      ['6m', '6m', '8m', '8m', '9m', '9m', '2p', '2p', '8p', '8p', '2s', '2s', '7z'],
    ],
    dealerDraw: '1m',
    nextDraws: ['2m'],
  });
}

/** 庄家首巡天胡（6 番 -> 默认 3 番封顶 / maxFan=6 时 6 番全额） */
export function buildHeavenlyHandScenario() {
  return buildSeat0WallSpec({
    seat0Hand: ['1m', '2m', '3m', '4p', '5p', '6p', '7s', '8s', '9s', '2m', '2m', '2m', '5p'],
    dealerDraw: '5p',
  });
}

/**
 * 荒牌流局（黄庄不黄杠）夹具：4 席均为高散牌结构且 0 号位开一次暗杠，
 * 全程无人胡牌直至牌墙摸空，验证 winners=[] 且 0 号位暗杠分 [+6,-2,-2,-2] 保留。
 */
export function buildExhaustiveDrawWithKongScenario() {
  return buildSeat0WallSpec({
    seat0Hand: ['7z', '7z', '7z', '1m', '4m', '7m', '2p', '5p', '8p', '3s', '6s', '9s', '1z'],
    dealerDraw: '7z',
    kongDraws: ['2z'],
  });
}
