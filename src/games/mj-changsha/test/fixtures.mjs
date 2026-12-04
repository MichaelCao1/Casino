/**
 * Deterministic 108-tile rigged fixtures for Changsha Mahjong (`mj-changsha`).
 * Every fixture conserves all 108 physical tile entities (1-9 万/筒/条 × 4).
 */

import { buildTileDeck } from '../../mahjong-core/index.mjs';

const SUIT_ORDER = Object.freeze({ m: 0, p: 1, s: 2 });

/**
 * Builds an exact 108-tile deck-conserving `wallSpec` aligned with `engine.mjs`
 * dealing order (3×4 + 1 per seat starting from `dealer`, 14th tile for `dealer`,
 * then `nextDraws`, remaining deck, and `tailDraws` at the back of `liveWall`).
 */
export function buildChangshaWallSpec({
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

  const deck = buildTileDeck('108');
  const pool = deck.map((t) => ({ code: t.code, suit: t.suit, rank: t.rank, copy: t.copy, red: false }));

  function take(code) {
    const idx = pool.findIndex((t) => t.code === code);
    if (idx < 0) {
      throw new Error(`buildChangshaWallSpec: tile "${code}" exhausted from 108-tile deck`);
    }
    return pool.splice(idx, 1)[0].code;
  }

  const takenHands = hands.map((h) => h.map(take));
  const takenDealerDraw = take(dealerDraw);
  const takenNextDraws = nextDraws.map(take);
  const takenTailDraws = tailDraws.map(take);

  // Sort remaining pool deterministically by (copy, rank, suit)
  pool.sort((a, b) => {
    if (a.copy !== b.copy) return a.copy - b.copy;
    if (a.rank !== b.rank) return a.rank - b.rank;
    return SUIT_ORDER[a.suit] - SUIT_ORDER[b.suit];
  });
  const restCodes = pool.map((t) => t.code);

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
    ...restCodes,
    ...takenTailDraws,
  ];

  if (wallSpec.length !== 108) {
    throw new Error(`Expected 108 tiles in wallSpec, got ${wallSpec.length}`);
  }
  return wallSpec;
}

/**
 * Helper when only Seat 0's starting 14 tiles (plus optional `nextDraws` / `tailDraws`)
 * matter. Fills Seats 1..3 in balanced `(copy, rank, suit)` order so they hold all 3
 * suits and 2/5/8 tiles without inadvertently triggering opening_hu.
 */
export function buildSeat0ChangshaWall({
  seat0Hand,
  dealerDraw,
  nextDraws = [],
  tailDraws = [],
}) {
  const deck = buildTileDeck('108');
  const pool = deck.map((t) => ({ code: t.code, suit: t.suit, rank: t.rank, copy: t.copy }));

  const take = (code) => {
    const idx = pool.findIndex((t) => t.code === code);
    if (idx < 0) {
      throw new Error(`buildSeat0ChangshaWall: tile "${code}" exhausted`);
    }
    return pool.splice(idx, 1)[0].code;
  };

  const s0 = seat0Hand.map(take);
  const dDraw = take(dealerDraw);
  const nDraws = nextDraws.map(take);
  const tDraws = tailDraws.map(take);

  pool.sort((a, b) => {
    if (a.copy !== b.copy) return a.copy - b.copy;
    if (a.rank !== b.rank) return a.rank - b.rank;
    return SUIT_ORDER[a.suit] - SUIT_ORDER[b.suit];
  });

  const s1 = pool.splice(0, 13).map((t) => t.code);
  const s2 = pool.splice(0, 13).map((t) => t.code);
  const s3 = pool.splice(0, 13).map((t) => t.code);

  return buildChangshaWallSpec({
    dealer: 0,
    hands: [s0, s1, s2, s3],
    dealerDraw: dDraw,
    nextDraws: nDraws,
    tailDraws: tDraws,
  });
}

/**
 * Fixture 1: Opening small wins (起手小胡) covering all 4 canonical patterns:
 * - Seat 0 (Dealer, 14 tiles): 大四喜 (1m×4) + 六六顺 (3p×3, 4s×3) -> 2 units
 * - Seat 1 (13 tiles): 板板胡 (no 2/5/8) + 缺一色 (missing 条) -> 2 units
 * - Seat 2 (13 tiles): regular hand (not eligible)
 * - Seat 3 (13 tiles): 缺一色 (missing 万) -> 1 unit
 */
export const FIXTURE_OPENING_HU_ALL_PATTERNS = Object.freeze({
  dealer: 0,
  hands: [
    ['1m', '1m', '1m', '1m', '3p', '3p', '3p', '4s', '4s', '4s', '2m', '5p', '8s'],
    ['3m', '3m', '4m', '6m', '7m', '9m', '1p', '1p', '4p', '6p', '7p', '9p', '9p'],
    ['2m', '4m', '5m', '7m', '8m', '2p', '5p', '8p', '1s', '2s', '5s', '7s', '9s'],
    ['1p', '2p', '4p', '5p', '6p', '8p', '9p', '1s', '2s', '3s', '5s', '6s', '8s'],
  ],
  dealerDraw: '6m',
});

/**
 * Fixture 2: Multi-Ron (一炮双响) + Bird-tile (扎鸟) modes.
 * Seat 0 (Dealer) discards `5m`:
 * - Seat 1 Rons with 平胡 (258 pair `2p2p`)
 * - Seat 2 Rons with 碰碰胡 大胡免将 (non-258 pair `9s9s`)
 * Next wall tiles (birds): `['5s', '3p', '2m', '9p']`
 */
export const FIXTURE_MULTI_RON_AND_BIRDS = Object.freeze({
  dealer: 0,
  hands: [
    ['1m', '2m', '3m', '7m', '8m', '9m', '4p', '5p', '6p', '1s', '2s', '3s', '8s'],
    ['1m', '2m', '3m', '4m', '6m', '7m', '8m', '9m', '2p', '2p', '4s', '5s', '6s'],
    ['5m', '5m', '1p', '1p', '1p', '3p', '3p', '3p', '7s', '7s', '7s', '9s', '9s'],
    ['1m', '2m', '8m', '9m', '4p', '5p', '6p', '7p', '8p', '1s', '2s', '3s', '8s'],
  ],
  dealerDraw: '5m',
  nextDraws: ['5s', '3p', '2m', '9p'],
});

/**
 * Fixture 3: Robbing Kong (抢杠胡) 大胡免将.
 * Seat 0 discards `8s` -> Seat 1 Pongs `8s` & discards `9p` ->
 * Seat 2 draws `7s` (tenpai on `8s` with non-258 pair `9m9m`) & discards `9p` ->
 * Seat 3 draws/discards `6p` -> Seat 0 draws/discards `6p` ->
 * Seat 1 draws 4th `8s` and declares Kakan -> Seat 2 robs the Kong!
 */
export const FIXTURE_ROB_KONG_BIG_WIN = Object.freeze({
  dealer: 0,
  hands: [
    ['1m', '1m', '3m', '3m', '5m', '5m', '2p', '2p', '4p', '4p', '1s', '1s', '4s'],
    ['8s', '8s', '9p', '1m', '2m', '4m', '6m', '7m', '1p', '3p', '5p', '2s', '5s'],
    ['9s', '9p', '1m', '2m', '3m', '4p', '5p', '6p', '2s', '3s', '4s', '9m', '9m'],
    ['2m', '4m', '4m', '6m', '7m', '8m', '8m', '1p', '3p', '5p', '2s', '3s', '5s'],
  ],
  dealerDraw: '8s',
  nextDraws: ['7s', '6p', '6p', '8s', '1s', '2p'],
});

/**
 * Fixture 4: 全求人 (4 open non-ankan melds + single wait Ron on non-258 `9m`) + Chow legality.
 * - S0 discards `3m` -> S1 Chows `1m,2m` & discards `1s`
 * - S2 draws/discards `5p` -> S1 Pongs `5p,5p` & discards `2s`
 * - S2 draws/discards `8s` -> S1 Pongs `8s,8s` & discards `3s`
 * - S2 draws/discards `4p` -> S1 Pongs `4p,4p` & discards `6s`
 * - S2 draws/discards `9m` -> S1 Rons with 全求人 (non-258 pair `9m9m`)!
 */
export const FIXTURE_QUANQIUREN_AND_CHOW = Object.freeze({
  dealer: 0,
  hands: [
    ['7m', '7m', '8m', '8m', '1p', '1p', '2p', '2p', '7p', '7p', '9p', '9p', '5s'],
    ['1m', '2m', '5p', '5p', '8s', '8s', '4p', '4p', '9m', '1s', '2s', '3s', '6s'],
    ['4m', '4m', '6m', '6m', '1p', '1p', '7p', '7p', '9p', '9p', '5s', '5s', '9s'],
    ['1m', '1m', '2m', '2m', '4m', '4m', '5m', '5m', '6m', '6m', '2p', '2p', '9s'],
  ],
  dealerDraw: '3m',
  nextDraws: ['5p', '8s', '4p', '9m'],
});

/**
 * Fixture 5: 海底捞月 (last wall tile Tsumo bypasses 258 pair + last-tile bird boundary).
 * Seat 3 waits ONLY on `4s` with non-258 pair `1m1m`.
 * Other 3 copies of `4s` reside in Seat 0's standing hand; final 4th `4s` is the very
 * last tile in `liveWall` (drawn on draw #55 by Seat 3).
 */
export const FIXTURE_HAIDI_LAST_TILE = Object.freeze({
  dealer: 0,
  hands: [
    ['4s', '4s', '4s', '1m', '6m', '8m', '1p', '3p', '7p', '9p', '1s', '2s', '6s'],
    ['1m', '5m', '7m', '9m', '2p', '3p', '8p', '9p', '1s', '2s', '6s', '7s', '9s'],
    ['2m', '5m', '7m', '9m', '1p', '2p', '7p', '8p', '1s', '2s', '6s', '8s', '9s'],
    ['1m', '1m', '2m', '3m', '4m', '4p', '5p', '6p', '7s', '8s', '9s', '3s', '5s'],
  ],
  dealerDraw: '6m',
  tailDraws: ['4s'],
});

/**
 * Fixture 6: Bot intelligence contrast (258 pair preservation vs dead non-258 tenpai).
 * Hand: 1m 1m 2m 3m 4m 5m 5m 6m + 456p + 789s (no Big Win exemption):
 * - Discard `5m`: breaks last 258 pair (`5m5m`), 3 raw waits (`1m/4m/7m`, 9 visible tiles), 0 Changsha-legal waits.
 * - Discard `2m`: keeps `5m5m` superficially, 2 raw waits (`4m/7m`, 7 visible tiles), 0 Changsha-legal waits.
 * - Discard `1m` / `6m`: keeps `5m5m` as legal 258 pair with 1 Changsha-legal wait (`5m` or `1m`, 2 visible tiles).
 * Low tier (`1`) naturally discards `5m`; mid tier (`3`/`4`) discards `2m`; high tier (`6`..`10`) discards `1m` or `6m`.
 */
export const FIXTURE_BOT_INTEL_258 = Object.freeze({
  seat0Hand: ['1m', '1m', '2m', '3m', '4m', '5m', '5m', '6m', '4p', '5p', '6p', '7s', '8s'],
  dealerDraw: '9s',
});

/**
 * Fixture 7: Bot intelligence contrast in Claim Window (Chow breaks 碰碰胡 Big Win).
 * Seat 0 discards `7m`. Seat 1 can Chow `6m,8m` or Pass:
 * Low tier (`1`..`4`) eagerly calls Chow; High tier (`5`..`10`) passes to protect 碰碰胡.
 */
export const FIXTURE_BOT_INTEL_CHOW = Object.freeze({
  dealer: 0,
  hands: [
    ['1m', '3m', '4m', '9m', '1p', '2p', '3p', '6p', '7p', '9p', '1s', '2s', '3s'],
    ['2m', '2m', '2m', '5p', '5p', '5p', '8s', '8s', '4p', '4p', '6m', '8m', '9s'],
    ['1m', '3m', '4m', '5m', '9m', '1p', '2p', '3p', '6p', '8p', '1s', '4s', '6s'],
    ['1m', '3m', '4m', '5m', '9m', '1p', '2p', '3p', '6p', '8p', '2s', '4s', '6s'],
  ],
  dealerDraw: '7m',
});
