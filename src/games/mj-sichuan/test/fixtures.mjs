/**
 * Deterministic 108-tile golden fixtures for `mj-sichuan` (四川成都血战到底).
 * Every fixture preserves exact physical tile conservation across all 108 unique IDs
 * and drives real pre-play phases (`swap_three` and `ding_que`) via normal actions.
 */

import { buildTileDeck } from '../../mahjong-core/index.mjs';

/**
 * Builds an exact 108-tile deck-conserving `wallSpec` aligned with `engine.mjs`'s
 * canonical 4-seat deal order (3x4 + 1 per seat from dealer, then dealerDraw,
 * followed by `nextDraws`, remaining deck, and reversed `tailDraws` so `tailDraws[0]`
 * is the first tile popped by a Kong replacement draw).
 */
export function buildSichuanWallSpec({
  dealer = 0,
  hands,
  dealerDraw,
  nextDraws = [],
  tailDraws = [],
}) {
  if (!Array.isArray(hands) || hands.length !== 4) {
    throw new Error('hands must be an array of 4 seat hands');
  }
  for (let s = 0; s < 4; s += 1) {
    if (hands[s].length !== 13) {
      throw new Error(`Seat ${s} hand must contain 13 tiles, got ${hands[s].length}`);
    }
  }

  const deck = buildTileDeck('108');
  const pool = deck.map((t) => t.code);

  function take(code) {
    const idx = pool.indexOf(code);
    if (idx < 0) {
      throw new Error(`buildSichuanWallSpec: tile "${code}" exhausted from 108-tile deck`);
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

  // Reverse tailDraws so liveWall.pop() yields tailDraws[0] first.
  const tailSlice = [...takenTailDraws].reverse();
  const wallSpec = [...dealPrefix, ...takenNextDraws, ...pool, ...tailSlice];

  if (wallSpec.length !== 108) {
    throw new Error(`Expected 108 tiles in wallSpec, got ${wallSpec.length}`);
  }
  return wallSpec;
}

/**
 * Convenience builder when only Seat 0's starting hand and draw matter.
 */
export function buildSeat0SichuanWall({ seat0Hand, dealerDraw, nextDraws = [], tailDraws = [] }) {
  const deck = buildTileDeck('108');
  const pool = deck.map((t) => t.code);
  const take = (code) => {
    const idx = pool.indexOf(code);
    if (idx < 0) throw new Error(`Tile "${code}" exhausted`);
    return pool.splice(idx, 1)[0];
  };

  const s0 = seat0Hand.map(take);
  const dDraw = take(dealerDraw);
  const nDraws = nextDraws.map(take);
  const tDraws = tailDraws.map(take);

  const s1 = pool.splice(0, 13);
  const s2 = pool.splice(0, 13);
  const s3 = pool.splice(0, 13);

  return buildSichuanWallSpec({
    dealer: 0,
    hands: [s0, s1, s2, s3],
    dealerDraw: dDraw,
    nextDraws: nDraws,
    tailDraws: tDraws,
  });
}

/**
 * Golden Fixture 1: Full end-to-end Bloody Battle + 查花猪 + 查大叫 + 退税.
 * - Starts with simultaneous `swap_three` (counterclockwise: 0->1->2->3->0):
 *     S0 gives 7s,8s,9s; S1 gives 1m,2m,3m; S2 gives 1p,2p,3p; S3 gives 4p,5p,6p.
 * - Followed by simultaneous secret `ding_que`: S0:s, S1:m, S2:p, S3:p.
 * - Turn 0: S0 discards 5p -> S1 Rons (地胡 3番, +8 from S0) and leaves; game continues!
 * - Turn 2: S3 declares `ankan:5s` (下雨, active S0 & S2 each pay 2 -> S3 +4; S1 pays 0).
 * - Remaining active seats S0 (noten), S2 (tenpai on 6s, 门清 1番 -> 2), S3 (花猪, holds p)
 *   tsumogiri to wall exhaustion -> 查花猪 (S3 pays 16 to S0 & S2), 查大叫 (S0 pays 2 to S2),
 *   退税 (S3 refunds ankan 2 to S0 & 2 to S2).
 * - Exact final scores: S0 +6, S1 +8, S2 +18, S3 -32 (sum = 0).
 */
export const FIXTURE_FULL_BLOODY_CHAJIAO = Object.freeze({
  dealer: 0,
  hands: [
    ['1m', '1m', '2m', '2m', '8m', '8m', '1p', '2p', '3p', '9p', '7s', '8s', '9s'],
    ['1m', '2m', '3m', '4p', '6p', '7p', '8p', '9p', '1s', '2s', '3s', '4s', '4s'],
    ['1p', '2p', '3p', '4m', '5m', '6m', '7m', '8m', '9m', '2s', '3s', '4s', '6s'],
    ['4p', '5p', '6p', '5s', '5s', '5s', '5s', '7p', '1s', '3s', '6s', '7s', '9s'],
  ],
  dealerDraw: '5p',
  tailDraws: ['8s'],
  swapPicks: [
    ['7s', '8s', '9s'],
    ['1m', '2m', '3m'],
    ['1p', '2p', '3p'],
    ['4p', '5p', '6p'],
  ],
  voidSuits: ['s', 'm', 'p', 'p'],
});

/**
 * Golden Fixture 2: Three sequential winners end Bloody Battle immediately (no 查叫/退税).
 * - `swapThree: false`, `ding_que`: S0:s, S1:s, S2:m, S3:p.
 * - S0 discards 5m -> S1 Rons (地胡 3番, +8 from S0) -> continues (3 active).
 * - S2 draws 5p -> Tsumo (门清 1番 + 自摸加底 = 3 each from S0 & S3 -> +6) -> continues (2 active).
 * - S3 draws 5s -> Tsumo (门清 1番 + 自摸加底 = 3 from S0 -> +3) -> ENDS (only S0 active)!
 * - Exact final scores: S0 -14, S1 +8, S2 +6, S3 0 (sum = 0).
 */
export const FIXTURE_THREE_WINNERS_END = Object.freeze({
  dealer: 0,
  hands: [
    ['1m', '1m', '2m', '2m', '8m', '8m', '9m', '9m', '1p', '1p', '9p', '9p', '1s'],
    ['1m', '2m', '3m', '4m', '6m', '7m', '8m', '9m', '2p', '3p', '4p', '7p', '7p'],
    ['1p', '2p', '3p', '4p', '6p', '7p', '8p', '9p', '1s', '2s', '3s', '8s', '8s'],
    ['1s', '2s', '3s', '4s', '6s', '7s', '8s', '9s', '2m', '3m', '4m', '6m', '6m'],
  ],
  dealerDraw: '5m',
  nextDraws: ['5p', '5s'],
  voidSuits: ['s', 's', 'm', 'p'],
});

/**
 * Golden Fixture 3A: Direct Kong (直杠) -> Kong Cannon (杠上炮) -> 呼叫转移!
 * - S0 discards 5m -> S1 claims `kong` (S0 -2, S1 +2).
 * - S1 draws tail `9p` and discards `9p` -> S2 Rons (门清 1 + 杠上炮 1 = 2番 = 4, plus 呼叫转移 +2 = +6 from S1).
 * - Net after win: S0 -2, S1 -4, S2 +6, S3 0 (sum = 0).
 */
export const FIXTURE_GANG_SHANG_PAO_TRANSFER = Object.freeze({
  dealer: 0,
  hands: [
    ['1m', '1m', '2m', '2m', '8m', '8m', '1p', '1p', '2p', '2p', '3p', '3p', '1s'],
    ['5m', '5m', '5m', '1m', '3m', '7m', '9m', '4p', '5p', '6p', '7p', '8p', '9p'],
    ['2m', '3m', '4m', '6m', '7m', '8m', '1p', '2p', '3p', '7p', '8p', '4p', '4p'],
    ['1s', '2s', '3s', '4s', '5s', '6s', '7s', '8s', '9s', '2s', '4s', '6s', '8s'],
  ],
  dealerDraw: '5m',
  tailDraws: ['9p'],
  voidSuits: ['s', 's', 's', 'm'],
});

/**
 * Golden Fixture 3B: 点杠花 (Open Kong replacement draw Tsumo) rule comparison.
 * - S0 discards 5m -> S1 claims `kong` (S0 -2, S1 +2).
 * - S1 draws tail `6p` -> Tsumo (带根×1 + 杠上开花 = 2番 = 4).
 * - `dianGangHuaMode: 'zimo'` + `add_base`: S0,S2,S3 each pay 5 -> S1 net +17 (total [-7,+17,-5,-5]).
 * - `dianGangHuaMode: 'dianpao'`: S0 alone pays 4 -> S1 net +6 (total [-6,+6,0,0]).
 */
export const FIXTURE_DIAN_GANG_HUA = Object.freeze({
  dealer: 0,
  hands: [
    ['1m', '1m', '2m', '2m', '8m', '8m', '1p', '1p', '3p', '3p', '9p', '9p', '1s'],
    ['5m', '5m', '5m', '1m', '2m', '3m', '7m', '8m', '9m', '2p', '3p', '4p', '6p'],
    ['4m', '4m', '6m', '6m', '7m', '7m', '9m', '9m', '5p', '5p', '7p', '7p', '8p'],
    ['1s', '2s', '3s', '4s', '5s', '6s', '7s', '8s', '9s', '2s', '4s', '6s', '8s'],
  ],
  dealerDraw: '5m',
  tailDraws: ['6p'],
  voidSuits: ['s', 's', 's', 'm'],
});

/**
 * Golden Fixture 4A: 一炮多响 (Double Ron on S0's 5m; S1 & S2 win & leave, S0 & S3 continue).
 */
export const FIXTURE_DOUBLE_RON = Object.freeze({
  dealer: 0,
  hands: [
    ['1p', '1p', '2p', '2p', '8p', '8p', '9p', '9p', '1s', '2s', '3s', '4s', '5s'],
    ['1m', '2m', '3m', '4m', '6m', '7m', '8m', '9m', '2p', '3p', '4p', '7p', '7p'],
    ['4m', '6m', '1m', '2m', '3m', '7m', '8m', '9m', '4p', '5p', '6p', '3p', '3p'],
    ['1s', '2s', '3s', '4s', '5s', '6s', '7s', '8s', '9s', '6s', '7s', '8s', '9s'],
  ],
  dealerDraw: '5m',
  voidSuits: ['s', 's', 's', 'm'],
});

/**
 * Golden Fixture 4B: 抢杠胡 (S1 pongs 8s, later declares Kakan on 8s, S2 robs the kong ->
 * zero kong payout, S2 wins with 门清 + 抢杠胡 = 2番 = 4 from S1, game continues).
 */
export const FIXTURE_ROB_KONG = Object.freeze({
  dealer: 0,
  hands: [
    ['1m', '2m', '3m', '4m', '5m', '6m', '7m', '8m', '9m', '2p', '3p', '4p', '5p'],
    ['8s', '8s', '1m', '2p', '3p', '4p', '5p', '6p', '7p', '1s', '2s', '3s', '6s'],
    ['9s', '2m', '1p', '2p', '3p', '4s', '5s', '6s', '7p', '8p', '9p', '7p', '7p'],
    ['1s', '1s', '4s', '4s', '5s', '5s', '9s', '9s', '1p', '1p', '9p', '9p', '3m'],
  ],
  dealerDraw: '8s',
  nextDraws: ['7s', '4m', '6m', '8s'],
  voidSuits: ['s', 'm', 'm', 'm'],
});

/**
 * Golden Fixture 5A: Authoritative integer `1..10` bot intelligence split on closed 5-pair hand.
 * - S0 discards 4m -> S1 has `[pong, pass]` where Pong is shanten-neutral (`1 -> 1`) but breaks
 *   Seven Pairs & Menzen.
 * - Low intelligence (`1..3` / `'easy'`) calls `pong`; high intelligence (`8..10` / `'hard'`) chooses `pass`.
 */
export const FIXTURE_BOT_INTEL_SEVEN_PAIRS = Object.freeze({
  dealer: 0,
  hands: [
    ['1m', '1m', '8m', '8m', '9m', '9m', '1p', '1p', '7p', '7p', '9p', '9p', '1s'],
    ['4m', '4m', '2m', '2m', '5m', '5m', '7m', '7m', '2p', '2p', '3p', '4p', '8p'],
    ['1m', '3m', '6m', '8m', '9m', '1p', '5p', '6p', '7p', '9p', '2s', '3s', '4s'],
    ['1s', '2s', '3s', '4s', '5s', '6s', '7s', '8s', '9s', '5s', '6s', '7s', '8s'],
  ],
  dealerDraw: '4m',
  voidSuits: ['s', 's', 's', 'm'],
});

/**
 * Golden Fixture 5B: Authoritative integer `1..10` bot search-budget & ukeire split on play-turn discard.
 * - S0 holds `1m,2m,3m,4m, 8m,8m,8m, 4p,5p,5p,6p,7p,8p,9p` (0 void `'s'` tiles, 0 quads).
 * - Only `1m`, `4m`, `5p` keep shanten 0 (Tenpai):
 *     - Discarding `1m` leaves 1 wait (`5p`, 2 live copies).
 *     - Discarding `5p` leaves 2 waits (`1m`, `4m`, 6 live copies — 3x live ukeire!).
 * - Low intelligence (`1..2`, `ukeireCandidateLimit = 0`) sheds terminal `1m`;
 *   Mid/High intelligence (`3..10`, ukeire + wait-fan lookahead) sheds `5p`, and
 *   actual evaluated candidate/wait counts grow monotonically from level 1 to 10.
 */
export const FIXTURE_BOT_INTEL_UKEIRE = Object.freeze({
  dealer: 0,
  hands: [
    ['1m', '2m', '3m', '4m', '8m', '8m', '8m', '4p', '5p', '6p', '7p', '8p', '9p'],
    ['1p', '1p', '2p', '2p', '3p', '3p', '6m', '6m', '7m', '7m', '9m', '9m', '1s'],
    ['1p', '2p', '3p', '6m', '7m', '9m', '2s', '3s', '4s', '5s', '6s', '7s', '8s'],
    ['1s', '2s', '3s', '4s', '5s', '6s', '7s', '8s', '9s', '2s', '4s', '6s', '9s'],
  ],
  dealerDraw: '5p',
  voidSuits: ['s', 's', 's', 's'],
});

/**
 * Golden Fixture 6: Multi-turn `forceDiscardVoidFirst: true` progression via normal `create`/`apply`.
 * - S0 starts with two void `'s'` tiles (`5s, 5s`), is forced to discard them across Turns 0 & 4,
 *   and once void tiles reach 0 on Turn 8 (`6p` draw), non-void discards & `tsumo` unlock.
 */
export const FIXTURE_FORCE_VOID_PROGRESSION = Object.freeze({
  dealer: 0,
  hands: [
    ['1m', '2m', '3m', '4m', '5m', '6m', '7m', '8m', '9m', '2p', '3p', '4p', '5s'],
    ['1p', '1p', '5p', '5p', '8p', '8p', '1m', '1m', '8m', '8m', '9m', '9m', '1s'],
    ['3p', '3p', '6p', '6p', '7p', '7p', '2m', '2m', '7m', '7m', '9p', '9p', '2s'],
    ['3s', '4s', '6s', '7s', '8s', '9s', '1p', '3p', '5p', '7p', '9p', '1m', '3m'],
  ],
  dealerDraw: '5s',
  nextDraws: ['4s', '6s', '4m', '6p', '8s', '7s', '5m', '6p'],
  voidSuits: ['s', 's', 's', 'm'],
});

/**
 * Golden Fixture 7: Real 5-fan 清一色 + 龙七对 (`totalFan = 5`, `rootCount = 1`) for
 * end-to-end `maxFan` / `basePoints` boundary verification and direct-vs-hook parity.
 */
export const FIXTURE_FAN_CAP_QINGLONG_QIDUI = Object.freeze({
  seat0Hand: ['1m', '1m', '1m', '1m', '2m', '2m', '3m', '3m', '5m', '5m', '7m', '7m', '9m'],
  dealerDraw: '9m',
  voidSuits: ['s', 's', 'p', 'p'],
});
