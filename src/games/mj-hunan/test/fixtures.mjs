/**
 * 湖南麻将（岳阳红中转转）确定性金标测试夹具。
 *
 * 所有夹具均严格满足物理牌集守恒（112 张含 4 红中或 108 张纯数牌），
 * 且按 `mahjong-core` 发牌顺序构造 `wallSpec` 供内部单元测试复现。
 */

import { buildTileDeck } from '../../mahjong-core/index.mjs';

/**
 * 构造严格守恒的 `wallSpec` 数组（对齐 `mahjong-core/engine.mjs` 发牌顺序：
 * 每席 3×4 + 1 张，庄家第 14 张，随后 `nextDraws`、剩余牌池、`tailDraws`）。
 */
export function buildHunanWallSpec({
  tileSet = '112_red_dragon',
  dealer = 0,
  hands,
  dealerDraw,
  nextDraws = [],
  tailDraws = [],
}) {
  if (!Array.isArray(hands) || hands.length !== 4) {
    throw new Error('hands must be an array of 4 seats');
  }
  for (let s = 0; s < 4; s += 1) {
    if (hands[s].length !== 13) {
      throw new Error(`Seat ${s} hand must contain 13 tiles, got ${hands[s].length}`);
    }
  }

  const deck = buildTileDeck(tileSet);
  const pool = deck.map((t) => ({ code: t.code, red: t.red }));

  function take(code) {
    const idx = pool.findIndex((t) => t.code === code);
    if (idx < 0) {
      throw new Error(`buildHunanWallSpec: tile "${code}" exhausted from "${tileSet}" deck`);
    }
    return pool.splice(idx, 1)[0];
  }

  const takenHands = hands.map((h) => h.map(take));
  const takenDealerDraw = take(dealerDraw);
  const takenNextDraws = nextDraws.map(take);
  const takenTailDraws = tailDraws.map(take);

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

  const wallSpec = [
    ...dealPrefix,
    ...takenNextDraws,
    ...pool,
    ...takenTailDraws,
  ];

  if (wallSpec.length !== deck.length) {
    throw new Error(
      `buildHunanWallSpec size mismatch: got ${wallSpec.length}, expected ${deck.length}`,
    );
  }
  return wallSpec;
}

/**
 * 仅指定庄家（0 号位）手牌、首摸、后续摸牌/鸟牌与杠尾补牌的便捷构造器，
 * 其余三席从剩余牌池按确定顺序填充。
 */
export function buildSeat0WallSpec({
  tileSet = '112_red_dragon',
  seat0Hand,
  dealerDraw,
  nextDraws = [],
  tailDraws = [],
}) {
  const deck = buildTileDeck(tileSet);
  const pool = deck.map((t) => ({ code: t.code, red: t.red }));
  const take = (code) => {
    const idx = pool.findIndex((t) => t.code === code);
    if (idx < 0) {
      throw new Error(`buildSeat0WallSpec: tile "${code}" exhausted from "${tileSet}"`);
    }
    return pool.splice(idx, 1)[0].code;
  };

  const s0 = seat0Hand.map(take);
  const dDraw = take(dealerDraw);
  const nDraws = nextDraws.map(take);
  const tDraws = tailDraws.map(take);

  const s1 = pool.splice(0, 13).map((t) => t.code);
  const s2 = pool.splice(0, 13).map((t) => t.code);
  const s3 = pool.splice(0, 13).map((t) => t.code);

  return buildHunanWallSpec({
    tileSet,
    dealer: 0,
    hands: [s0, s1, s2, s3],
    dealerDraw: dDraw,
    nextDraws: nDraws,
    tailDraws: tDraws,
  });
}

/**
 * 夹具 1：岳阳乱将非 258 将牌（1m1m 做将）+ 无红中硬胡 + 159 中鸟（4 鸟中 3：1m/5s/7z）。
 * 与长沙麻将 258 平胡限制形成直接正反对照。
 */
export const FIXTURE_LUANJIANG_NON258_HARD_WIN = Object.freeze({
  tileSet: '112_red_dragon',
  seat0Hand: ['1m', '1m', '2m', '3m', '4m', '4p', '5p', '6p', '7s', '8s', '9s', '3s', '4s'],
  dealerDraw: '5s',
  nextDraws: ['1m', '2p', '5s', '7z'],
});

/**
 * 夹具 2A：红中赖子鬼牌凑组（7z 补齐 789m 顺子并配对非 258 将牌 1s）。
 */
export const FIXTURE_WILD_CHOW_TSUMO = Object.freeze({
  tileSet: '112_red_dragon',
  seat0Hand: ['8m', '9m', '7z', '1p', '2p', '3p', '4p', '5p', '6p', '7s', '8s', '9s', '1s'],
  dealerDraw: '7z',
  nextDraws: ['2m', '3m', '4m', '6m'],
});

/**
 * 夹具 2B：红中赖子补齐豪华七对 + 清一色（全万字 + 1 张红中，3 张 3m + 7z 成豪华根）。
 */
export const FIXTURE_WILD_LUXURY_SEVEN_PAIRS_PURE_SUIT = Object.freeze({
  tileSet: '112_red_dragon',
  seat0Hand: ['1m', '1m', '2m', '2m', '3m', '3m', '3m', '4m', '4m', '6m', '6m', '8m', '8m'],
  dealerDraw: '7z',
  nextDraws: ['1p', '2p', '3p', '4p'],
});

/**
 * 夹具 2C：不可胡反例 — 虽含 1 张红中赖子，但其余 13 张散牌无法成胡。
 */
export const FIXTURE_INVALID_DISCONNECTED_WITH_WILD = Object.freeze({
  tileSet: '112_red_dragon',
  seat0Hand: ['1m', '4m', '7m', '9m', '1p', '4p', '7p', '9p', '1s', '4s', '7s', '9s', '2m'],
  dealerDraw: '7z',
});

/**
 * 夹具 3：四红中特例自摸胡（10 张完全孤立散牌 + 4 张不同物理实体红中）。
 * - allowFourRedDragons: true  -> 可直接自摸（6 分 + 4 鸟中 2 得 4 分 = 10 分/家，+30）
 * - allowFourRedDragons: false -> 不可胡（10 孤张 + 4 赖子仍凑不成 4 面子 1 将或七对）
 */
export const FIXTURE_FOUR_RED_DRAGONS = Object.freeze({
  tileSet: '112_red_dragon',
  seat0Hand: ['7z', '7z', '7z', '1m', '4m', '7m', '9m', '1p', '4p', '7p', '9p', '1s', '4s'],
  dealerDraw: '7z',
  nextDraws: ['5m', '9p', '2s', '3s'],
});

/**
 * 夹具 4A：禁吃 + 默认禁点炮 vs 开启点炮优先权（Seat 0 打 5m，Seat 1 有 4m6m 禁吃，
 * Seat 2 有 5m5m 可碰，Seat 3 乱将听 5m）。
 */
export const FIXTURE_CLAIM_RESTRICTIONS = Object.freeze({
  tileSet: '112_red_dragon',
  dealer: 0,
  hands: [
    ['1p', '2p', '4p', '7p', '8p', '9p', '2s', '3s', '4s', '7s', '8s', '9s', '7z'],
    ['4m', '6m', '1m', '9m', '4p', '5p', '6p', '5s', '6s', '7s', '2p', '3p', '7z'],
    ['5m', '5m', '1m', '2m', '8m', '9m', '1p', '4p', '6p', '8s', '9s', '3s', '7z'],
    ['1m', '2m', '3m', '4m', '6m', '7m', '8m', '9m', '2p', '3p', '4p', '1s', '1s'],
  ],
  dealerDraw: '5m',
  nextDraws: ['2m', '3m', '8p', '6p'],
});

/**
 * 夹具 4B：红中不可被碰、杠或点炮荣和（即便 allowDianPao: true）。
 */
export const FIXTURE_NO_CLAIM_RED_DRAGON = Object.freeze({
  tileSet: '112_red_dragon',
  dealer: 0,
  hands: [
    ['1m', '4m', '7m', '9m', '1p', '4p', '7p', '9p', '1s', '4s', '7s', '9s', '2m'],
    ['7z', '7z', '7z', '2m', '5m', '8m', '2p', '5p', '8p', '2s', '5s', '8s', '3m'],
    ['1m', '2m', '3m', '4p', '5p', '6p', '7s', '8s', '9s', '2s', '3s', '4s', '5m'],
    ['3p', '3p', '6p', '6p', '8p', '8p', '1s', '1s', '6s', '6s', '9s', '9s', '6m'],
  ],
  dealerDraw: '7z',
});

/**
 * 夹具 5：抢补杠胡 + 包三家结算（默认 allowDianPao: false 下仍可抢杠胡）。
 * S0 打 8s -> S1 碰 8s 打 9m -> S2 摸 7s 打 9p（单听 8s）-> S3 摸打 1m -> S0 摸打 1m -> S1 摸 8s 补杠 -> S2 抢杠胡！
 */
export const FIXTURE_ROB_KONG_COVER_ALL = Object.freeze({
  tileSet: '112_red_dragon',
  dealer: 0,
  hands: [
    ['2m', '3m', '4m', '6m', '7m', '8m', '1p', '2p', '3p', '7p', '8p', '9p', '3s'],
    ['8s', '8s', '9m', '2p', '3p', '4p', '5p', '6p', '7p', '1s', '2s', '3s', '6m'],
    ['9s', '9p', '1m', '2m', '3m', '4s', '5s', '6s', '4p', '5p', '6p', '5m', '5m'],
    ['1p', '4p', '7p', '2s', '5s', '8p', '1s', '4s', '7s', '3m', '6m', '9m', '3p'],
  ],
  dealerDraw: '8s',
  nextDraws: ['7s', '1m', '1m', '8s', '1s', '2s', '3s', '4s'],
});

/**
 * 夹具 6：暗杠即时计分（+6/-2/-2/-2）+ 杠上开花自摸（平胡2 + 硬胡2 + 杠开2 = 6/家）。
 */
export const FIXTURE_KONG_AND_BLOOM = Object.freeze({
  tileSet: '112_red_dragon',
  seat0Hand: ['3m', '3m', '3m', '4p', '5p', '6p', '7s', '8s', '9s', '2s', '3s', '1m', '1m'],
  dealerDraw: '3m',
  nextDraws: ['2m', '3p', '4p', '6s'],
  tailDraws: ['4s'],
});

/**
 * 夹具 7A：可选点炮（allowDianPao: true）下的一炮多响（S0 打 5m，S1/S2 同时荣和）。
 */
export const FIXTURE_DOUBLE_RON = Object.freeze({
  tileSet: '112_red_dragon',
  dealer: 0,
  hands: [
    ['1p', '2p', '3p', '7p', '8p', '9p', '1s', '2s', '3s', '7s', '8s', '9s', '2m'],
    ['1m', '2m', '3m', '4m', '6m', '7m', '8m', '9m', '4p', '5p', '6p', '1s', '1s'],
    ['4m', '6m', '1p', '2p', '3p', '4p', '5p', '6p', '4s', '5s', '6s', '9s', '9s'],
    ['1m', '4m', '7m', '9m', '1p', '4p', '7p', '9p', '2s', '5s', '8s', '3m', '3p'],
  ],
  dealerDraw: '5m',
  nextDraws: ['2p', '3p', '4s', '6s'],
});

/**
 * 夹具 7B：同巡过水不胡（allowDianPao: true 下，S2 放弃 S0 的 5m 后，同巡不可荣和 S1 打出的 5m，
 * 但轮到自己摸进 5m 后解除过水并可自摸）。
 */
export const FIXTURE_PASSED_WIN_LOCK = Object.freeze({
  tileSet: '112_red_dragon',
  dealer: 0,
  hands: [
    ['1p', '2p', '3p', '7p', '8p', '9p', '1s', '2s', '3s', '7s', '8s', '9s', '2m'],
    ['1m', '4m', '7m', '9m', '1p', '4p', '7p', '9p', '2s', '5s', '8s', '3m', '3p'],
    ['4m', '6m', '1p', '2p', '3p', '4p', '5p', '6p', '4s', '5s', '6s', '9s', '9s'],
    ['1m', '4m', '7m', '9m', '2p', '5p', '8p', '1s', '4s', '7s', '9s', '2m', '6m'],
  ],
  dealerDraw: '5m',
  nextDraws: ['5m', '5m', '2p', '3p', '4p', '6p'],
});

/**
 * 夹具 8：非庄家（1 号位）自摸胡牌，用于直接对比 birdMode '159'（中 1 鸟）与 'seat_mod4'（中 3 鸟）。
 */
export const FIXTURE_SEAT1_BIRD_MODE_COMPARE = Object.freeze({
  tileSet: '112_red_dragon',
  dealer: 0,
  hands: [
    ['1m', '4m', '7m', '9m', '1p', '4p', '7p', '9p', '1s', '4s', '7s', '9s', '8m'],
    ['2m', '3m', '4m', '4p', '5p', '6p', '7s', '8s', '9s', '2s', '3s', '3p', '3p'],
    ['1m', '3m', '5m', '7m', '9m', '1p', '3p', '5p', '7p', '9p', '1s', '5s', '8s'],
    ['1m', '3m', '5m', '7m', '9m', '1p', '4p', '5p', '7p', '9p', '3s', '5s', '8s'],
  ],
  dealerDraw: '8m',
  nextDraws: ['4s', '2m', '6p', '2s', '1s'],
});

/**
 * 夹具 9：暗杠后荒牌流局（验证牌墙耗尽、无胡家、不查叫、保留已落暗杠分 [6,-2,-2,-2]）。
 */
export const FIXTURE_EXHAUSTIVE_DRAW_WITH_KONG = Object.freeze({
  tileSet: '112_red_dragon',
  dealer: 0,
  hands: [
    ['3m', '3m', '3m', '1m', '4m', '7m', '9m', '1p', '4p', '7p', '9p', '1s', '4s'],
    ['1m', '4m', '7m', '9m', '1p', '4p', '7p', '9p', '1s', '4s', '7s', '9s', '2p'],
    ['1m', '4m', '7m', '9m', '1p', '4p', '7p', '9p', '1s', '4s', '7s', '9s', '2p'],
    ['1m', '4m', '7m', '9m', '1p', '4p', '7p', '9p', '1s', '4s', '7s', '9s', '2p'],
  ],
  dealerDraw: '3m',
  tailDraws: ['5m'],
});

/**
 * 夹具 10：平台 1..10 智能档位 Bot 行为分化夹具（死听 5m vs 活听 9p）。
 * 1..3 号位各打出 1 张 5m（桌面可见 3 张 + 己手 1 张 = 绝张死听），0 号位摸进 9p 后：
 * - 低档位（如 1 / { intelligence: 1 }）忽视可见牌余量，打出边张 9p 留中张死听 5m
 * - 高档位（如 10 / { intelligence: 10 }）计算公开活张，打出 5m 留 3 张活听 9p
 */
export const FIXTURE_BOT_INTELLIGENCE_DEAD_VS_LIVE = Object.freeze({
  tileSet: '112_red_dragon',
  dealer: 0,
  hands: [
    ['1m', '2m', '3m', '4p', '5p', '6p', '2s', '3s', '4s', '7s', '8s', '9s', '5m'],
    ['5m', '1m', '4m', '7m', '9m', '1p', '3p', '7p', '1s', '5s', '9s', '2p', '8p'],
    ['5m', '1m', '4m', '7m', '9m', '1p', '3p', '7p', '1s', '5s', '9s', '2p', '8p'],
    ['5m', '1m', '4m', '7m', '9m', '1p', '3p', '7p', '1s', '5s', '9s', '2p', '8p'],
  ],
  dealerDraw: '8m',
  nextDraws: ['6m', '6m', '6m', '9p'],
});
