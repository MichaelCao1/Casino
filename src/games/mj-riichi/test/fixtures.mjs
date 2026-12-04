/**
 * Deterministic 136-tile fixtures & wall builders for `mj-riichi` golden tests.
 *
 * Every wall specification strictly conserves all 136 physical tile entities
 * (IDs 0..135) with an exact 14-tile dead wall layout matching `mahjong-core`:
 *   deadWall[0..3]  = rinshan replacement tiles (4)
 *   deadWall[4..8]  = front dora indicators pool (5)
 *   deadWall[9..13] = ura-dora indicators pool (5)
 */

import { buildTileDeck } from '../../mahjong-core/index.mjs';

/**
 * Constructs a validated 136-tile `wallSpec` for Riichi Mahjong golden tests.
 * Any seat left `null` in `hands` is deterministically filled from remaining pool
 * tiles AFTER reserving all explicit hands, draws, and dead wall slots.
 */
export function buildRiichiWallSpec({
  akaDora = 'none',
  dealer = 0,
  hands = [null, null, null, null],
  dealerDraw,
  nextDraws = [],
  rinshan = [],
  doraIndicators = [],
  uraDoraIndicators = [],
}) {
  const tileSet =
    akaDora === 'aka3' ? '136_aka3' : akaDora === 'aka4' ? '136_aka4' : '136';

  if (!Array.isArray(hands) || hands.length !== 4) {
    throw new Error('hands must be an array of 4 seats (tile arrays or null)');
  }
  if (rinshan.length > 4) {
    throw new Error(`rinshan accepts at most 4 tiles, got ${rinshan.length}`);
  }
  if (doraIndicators.length > 5) {
    throw new Error(`doraIndicators accepts at most 5 tiles, got ${doraIndicators.length}`);
  }
  if (uraDoraIndicators.length > 5) {
    throw new Error(`uraDoraIndicators accepts at most 5 tiles, got ${uraDoraIndicators.length}`);
  }

  const deck = buildTileDeck(tileSet);
  const pool = deck.map((t) => ({ code: t.code, red: t.red }));

  function take(spec) {
    const code = typeof spec === 'string' ? spec : spec.code;
    const explicitRed =
      typeof spec === 'object' && spec !== null && 'red' in spec
        ? Boolean(spec.red)
        : null;

    let idx = -1;
    if (explicitRed !== null) {
      idx = pool.findIndex((t) => t.code === code && t.red === explicitRed);
    } else {
      idx = pool.findIndex((t) => t.code === code && !t.red);
      if (idx < 0) idx = pool.findIndex((t) => t.code === code);
    }
    if (idx < 0) {
      throw new Error(
        `buildRiichiWallSpec: tile "${code}"${explicitRed ? ' (red)' : ''} exhausted from "${tileSet}"`,
      );
    }
    return pool.splice(idx, 1)[0];
  }

  // Reserve explicit items first so filler slots never collide
  const takenHands = hands.map((h, s) => {
    if (h === null) return null;
    if (!Array.isArray(h) || h.length !== 13) {
      throw new Error(`Seat ${s} hand must contain 13 tiles, got ${h?.length}`);
    }
    return h.map(take);
  });

  const takenDealerDraw = take(dealerDraw);
  const takenNextDraws = nextDraws.map(take);
  const takenRinshan = rinshan.map(take);
  const takenDora = doraIndicators.map(take);
  const takenUra = uraDoraIndicators.map(take);

  // Pad 14-tile dead wall: [4 rinshan, 5 dora, 5 ura-dora]
  const deadSlice = [
    ...takenRinshan,
    ...pool.splice(0, 4 - takenRinshan.length),
    ...takenDora,
    ...pool.splice(0, 5 - takenDora.length),
    ...takenUra,
    ...pool.splice(0, 5 - takenUra.length),
  ];

  // Fill any null seats deterministically from remaining pool
  const resolvedHands = takenHands.map((h) => (h === null ? pool.splice(0, 13) : h));

  // Canonical 4-seat dealing prefix matching engine.mjs
  const dealPrefix = [];
  for (let round = 0; round < 3; round += 1) {
    for (let step = 0; step < 4; step += 1) {
      const s = (dealer + step) % 4;
      for (let k = 0; k < 4; k += 1) {
        dealPrefix.push(resolvedHands[s][round * 4 + k]);
      }
    }
  }
  for (let step = 0; step < 4; step += 1) {
    const s = (dealer + step) % 4;
    dealPrefix.push(resolvedHands[s][12]);
  }
  dealPrefix.push(takenDealerDraw);

  const wallSpec = [...dealPrefix, ...takenNextDraws, ...pool, ...deadSlice];
  if (wallSpec.length !== deck.length) {
    throw new Error(
      `buildRiichiWallSpec length mismatch: got ${wallSpec.length}, expected ${deck.length}`,
    );
  }

  // Strict 4-copy multiset conservation self-check for 136-tile decks
  const countsByCode = new Map();
  for (const t of wallSpec) {
    countsByCode.set(t.code, (countsByCode.get(t.code) || 0) + 1);
  }
  for (const [code, cnt] of countsByCode.entries()) {
    if (cnt !== 4) {
      throw new Error(
        `buildRiichiWallSpec multiset mismatch for "${code}": got ${cnt}, expected 4`,
      );
    }
  }

  return wallSpec;
}

/**
 * Helper for single-seat immediate Tsumo / turn-0 tests (auto-fills Seats 1..3).
 */
export function buildDealerHandWallSpec({
  akaDora = 'none',
  seat0Hand,
  dealerDraw,
  nextDraws = [],
  rinshan = [],
  doraIndicators = [],
  uraDoraIndicators = [],
}) {
  return buildRiichiWallSpec({
    akaDora,
    dealer: 0,
    hands: [seat0Hand, null, null, null],
    dealerDraw,
    nextDraws,
    rinshan,
    doraIndicators,
    uraDoraIndicators,
  });
}

/**
 * Golden Scenario 1: No-Yaku Counterexample with Dora (无役反例 & 宝牌不可作役)
 *
 * After one full uninterrupted round of discards (no Renhou):
 * - Seat 3 holds `123m 46m 234p 567s 88s` (kanchan wait on `5m`, has `1m` so no Tanyao,
 *   kanchan wait so no Pinfu, no Yakuhai/Ittsuu/Sanshoku/Chanta).
 * - Dora indicator is `7s` -> Dora is `8s` (Seat 3 holds TWO `8s` = 2 dora!).
 * - When Seat 0 discards `5m` on turn 4, Seat 3 CANNOT Ron despite 2 Dora!
 * - When Seat 3 later self-draws `5m`, Menzen Tsumo (1 han) + 2 Dora = 3 han IS valid!
 */
export const SCENARIO_NO_YAKU_WITH_DORA = Object.freeze({
  dealer: 0,
  hands: [
    ['1p', '1p', '6p', '6p', '8p', '8p', '1s', '1s', '3s', '3s', '9s', '2z', '5m'],
    ['1p', '7p', '7p', '9p', '9p', '1s', '2s', '2s', '4s', '4s', '9s', '3z', '4z'],
    ['7p', '7p', '9p', '9p', '2s', '2s', '4s', '4s', '6s', '9s', '3z', '4z', '6z'],
    ['1m', '2m', '3m', '4m', '6m', '2p', '3p', '4p', '5s', '6s', '7s', '8s', '8s'],
  ],
  dealerDraw: '1z',
  nextDraws: ['1z', '2z', '3z', '4z', '5z', '6z', '5m'],
  doraIndicators: ['7s'],
});

/**
 * Golden Scenario 2: 3 Han 40 Fu Non-Dealer Ron = 5200 Points (3番40符子家荣和5200)
 *
 * After 1 go-around (no Renhou):
 * - Seat 3 (North, Non-Dealer) holds `234m 45p 234s 777z 88s` waiting on `3p/6p`.
 * - Dora indicator is `7s` -> Dora is `8s` (2 copies in hand = 2 dora).
 * - Seat 0 (Dealer) discards `6p` -> Seat 3 Rons:
 *   - Yaku: 役牌·中 (1 han) + Dora 2 = 3 han
 *   - Fu: 20 (base) + 10 (menzen ron) + 8 (concealed 7z triplet) = 38 -> 40 fu
 *   - Base points = 40 * 2^5 = 1280 -> Non-dealer Ron = ceil100(5120) = 5200!
 */
export const SCENARIO_3HAN_40FU_CHILD_RON_5200 = Object.freeze({
  dealer: 0,
  hands: [
    ['1m', '1m', '7m', '7m', '9m', '9m', '1p', '1p', '9p', '9p', '1s', '6p', '2z'],
    ['1m', '7m', '8m', '8m', '1p', '2p', '2p', '8p', '8p', '1s', '5s', '3z', '4z'],
    ['8m', '8m', '9m', '9m', '2p', '2p', '8p', '8p', '5s', '6s', '9s', '3z', '4z'],
    ['2m', '3m', '4m', '4p', '5p', '2s', '3s', '4s', '7z', '7z', '7z', '8s', '8s'],
  ],
  dealerDraw: '1z',
  nextDraws: ['1z', '2z', '3z', '4z'],
  doraIndicators: ['7s'],
});

/**
 * Golden Scenario 3: Furiten (Discard & Temporary) vs Normal Tenpai
 *
 * Seat 3 holds `234m 55m 45p 345s 678s` (Tanyao, ryanmen wait on `3p / 6p`).
 * - Mode A (`nextDraws` has `3p` on turn 3): Seat 3 discards `3p` -> Discard Furiten
 *   blocks Ron on Seat 0's `6p`, yet Seat 3 still Tsumos `6p` on turn 7!
 * - Mode B (`nextDraws` has `3z` on turn 3): Seat 3 is Normal Tenpai -> CAN Ron `6p`,
 *   OR passing `6p` activates Temporary Furiten blocking Seat 1's `3p`, which clears
 *   after Seat 3's next draw so Seat 0's `3p` CAN be Ron'd!
 */
export const SCENARIO_FURITEN_BASE = Object.freeze({
  dealer: 0,
  hands: [
    ['1m', '1m', '7m', '7m', '9m', '9m', '1p', '1p', '9p', '9p', '6p', '3p', '2z'],
    ['1m', '7m', '8m', '8m', '1p', '8p', '8p', '9p', '1s', '2s', '3p', '9s', '4z'],
    ['8m', '8m', '9m', '9m', '2p', '2p', '8p', '8p', '1s', '2s', '9s', '5z', '6z'],
    ['2m', '3m', '4m', '5m', '5m', '4p', '5p', '3s', '4s', '5s', '6s', '7s', '8s'],
  ],
  dealerDraw: '1z',
  doraIndicators: ['7z'],
});

/**
 * Golden Scenario 4: Ankan Immediate Kan Dora + Rinshan Kaihou
 *
 * Seat 0 holds `123m 456p 234s 777z 8s`, draws 4th `7z`, declares `ankan:7z`:
 * - Kan dora indicator `3p` flips IMMEDIATELY -> `4p` becomes Dora!
 * - Rinshan replacement draws `8s` -> Tsumo (Menzen Tsumo + Chun + Rinshan + Dora 1 = 4 han 60 fu = Mangan 4000 ALL)!
 */
export const SCENARIO_ANKAN_IMMEDIATE_KANDORA = Object.freeze({
  seat0Hand: ['1m', '2m', '3m', '4p', '5p', '6p', '2s', '3s', '4s', '7z', '7z', '7z', '8s'],
  dealerDraw: '7z',
  rinshan: ['8s'],
  doraIndicators: ['9p', '3p'],
});

/**
 * Golden Scenario 5: Open Kong (大明杠) After-Discard Kan Dora
 *
 * Seat 0 discards `5z`, Seat 1 calls Open Kong (`5z`), draws `rinshan[0] = '6z'`:
 * - Immediately after calling Open Kong, `revealedDoraCount` is STILL 1 (`pendingKanDora === 1`).
 * - Once Seat 1 discards `6z` without being Ron'd, 2nd dora indicator flips (`revealedDoraCount === 2`)!
 */
export const SCENARIO_OPEN_KONG_DELAYED_KANDORA = Object.freeze({
  dealer: 0,
  hands: [
    ['1m', '2m', '3m', '7m', '8m', '9m', '1p', '2p', '3p', '7s', '8s', '9s', '1z'],
    ['5z', '5z', '5z', '1m', '9m', '4p', '5p', '6p', '4s', '5s', '6s', '2z', '3z'],
    ['1p', '1p', '7p', '7p', '9p', '9p', '1s', '1s', '3s', '3s', '9s', '4z', '4z'],
    ['2m', '2m', '4m', '4m', '6m', '6m', '8p', '8p', '2s', '2s', '7s', '7z', '7z'],
  ],
  dealerDraw: '5z',
  rinshan: ['6z'],
  doraIndicators: ['9p', '1s'],
});

/**
 * Golden Scenario 6: Riichi Stick, Ura-Dora (hidden until settlement) & Riichi Furiten
 *
 * Seat 0 declares Riichi discarding `1z` (waiting on `5p` with `123m 456m 789m 234p 5p`).
 * - Ura-dora indicator `4p` -> ura-dora `5p` (2 copies upon Tsumo/Ron = +2 ura-dora!).
 * - Must remain hidden in `observe()` and NOT leaked in `legal()` before win commitment.
 */
export const SCENARIO_RIICHI_STICK_AND_URADORA = Object.freeze({
  dealer: 0,
  hands: [
    ['1m', '2m', '3m', '4m', '5m', '6m', '7m', '8m', '9m', '2p', '3p', '4p', '5p'],
    ['1p', '1p', '6p', '6p', '8p', '8p', '1s', '1s', '3s', '3s', '9s', '2z', '3z'],
    ['7p', '7p', '9p', '9p', '2s', '2s', '4s', '4s', '6s', '6s', '8s', '4z', '5z'],
    ['1s', '2s', '7s', '7s', '8s', '9s', '9s', '2p', '3p', '7p', '5z', '6z', '7z'],
  ],
  dealerDraw: '1z',
  nextDraws: ['2z', '3z', '4z', '5p'],
  doraIndicators: ['7z'],
  uraDoraIndicators: ['4p'],
});

/**
 * Golden Scenario 7: Multi-Ron — WRC 2025 Head Bump (头跳唯一和家) vs House-Rule Sanchahou
 *
 * After Turn 4 (no Renhou): Seat 0 discards `5m`.
 * - Seat 1 (`123m 46m 789m 111z 22z`), Seat 2 (`46m 123p 456p 555z 44z`),
 *   Seat 3 (`46m 456s 789s 777z 66z`) ALL wait on `5m` with valid Yakuhai/Ittsuu!
 * - Under WRC 2025 default (`multiWinMode: 'head_bump'`): ONLY the closest claimant in
 *   counterclockwise turn order (Seat 1, or Seat 2 if Seat 1 passes) wins and receives
 *   all `riichiSticks` + `honba`!
 * - Under Project House Rule (`abortiveDraws: true` -> `multiWinMode: 'abort_triple'`):
 *   Triple Ron aborts (`sanchahou`)!
 */
export const SCENARIO_TRIPLE_RON = Object.freeze({
  dealer: 0,
  hands: [
    ['1p', '1p', '7p', '7p', '9p', '9p', '1s', '1s', '3s', '3s', '9s', '5m', '2z'],
    ['1m', '2m', '3m', '4m', '6m', '7m', '8m', '9m', '1z', '1z', '1z', '2z', '2z'],
    ['4m', '6m', '1p', '2p', '3p', '4p', '5p', '6p', '5z', '5z', '5z', '4z', '4z'],
    ['4m', '6m', '4s', '5s', '6s', '7s', '8s', '9s', '7z', '7z', '7z', '6z', '6z'],
  ],
  dealerDraw: '3z',
  nextDraws: ['8p', '3z', '3z', '8p'],
  doraIndicators: ['9p'],
});

/**
 * Golden Scenario 8: 4 Han 30 Fu Kiriage Mangan Test (WRC 8000 vs Non-Kiriage 7700)
 *
 * Seat 3 (Non-Dealer) holds `234m 234m 45p 678s 55p` -> waiting on `3p/6p`:
 * - On `6p` Ron (turn 4): Pinfu (1) + Tanyao (1) + Iipeikou (1) + Dora 1 (`6s`, ind `5s`) = 4 han 30 fu!
 * - WRC 2025 (`kiriageMangan: true`): 8000 points (切上满贯).
 * - House rule (`kiriageMangan: false`): 7700 points.
 */
export const SCENARIO_4HAN_30FU_KIRIAGE = Object.freeze({
  dealer: 0,
  hands: [
    ['1m', '1m', '7m', '7m', '9m', '9m', '1p', '1p', '9p', '9p', '1s', '6p', '2z'],
    ['1m', '7m', '8m', '8m', '1p', '8p', '8p', '9p', '1s', '2s', '3s', '3z', '4z'],
    ['8m', '8m', '9m', '9m', '2p', '2p', '8p', '8p', '2s', '3s', '9s', '3z', '4z'],
    ['2m', '3m', '4m', '2m', '3m', '4m', '4p', '5p', '5p', '5p', '6s', '7s', '8s'],
  ],
  dealerDraw: '1z',
  nextDraws: ['1z', '2z', '3z', '4z'],
  doraIndicators: ['5s'],
});

/**
 * Golden Scenario 9: Bot Defense Intelligence Contrast (Integer 1..10: Level 1 vs Level 10)
 *
 * - Seat 0 declares Riichi on Turn 0 discarding `9m` (`9m` becomes 100% genbutsu!).
 * - Seat 1 draws `4m` on Turn 1 and holds 14 tiles (2-shanten, no honors, 0 dora):
 *   `7m 8m 9m 4m | 1p 2p 5p 8p 9p | 2s 2s 5s 8s 9s`
 * - High intelligence (`level = 8..10` / `{ intelligence: 10 }`): folds with safe genbutsu `9m`.
 * - Low intelligence (`level = 1..2` / `{ intelligence: 1 }`): pushes dangerous non-genbutsu tile.
 */
export const SCENARIO_BOT_DEFENSE_VS_RIICHI = Object.freeze({
  dealer: 0,
  hands: [
    ['1m', '2m', '3m', '4m', '5m', '6m', '2p', '3p', '4p', '3s', '4s', '5s', '6s'],
    ['7m', '8m', '9m', '1p', '2p', '5p', '8p', '9p', '2s', '2s', '5s', '8s', '9s'],
    ['1m', '1m', '5m', '5m', '6p', '6p', '7p', '7p', '1s', '1s', '7s', '2z', '3z'],
    ['2m', '2m', '6m', '6m', '3p', '3p', '7p', '7p', '3s', '3s', '4s', '4z', '5z'],
  ],
  dealerDraw: '9m',
  nextDraws: ['4m'],
  doraIndicators: ['7z'],
});

/**
 * Golden Scenario 10: Robbing Added Kong (加杠抢杠 / Chankan 1 han)
 *
 * Seat 0 discards `8s`, Seat 1 Pongs `8s` and discards `4z`, Seat 2 draws `7s` (tenpai on `8s`,
 * yakuless except Chankan!) and discards `3z`, Seat 3 discards `2z`, Seat 0 discards `4z`,
 * Seat 1 draws 4th `8s` and declares Kakan -> Seat 2 robs Added Kong for exact 1 han 40 fu = 1300!
 */
export const SCENARIO_ROB_KAKAN = Object.freeze({
  dealer: 0,
  hands: [
    ['1m', '2m', '3m', '4m', '5m', '6m', '7m', '8m', '9m', '2p', '3p', '4p', '5z'],
    ['8s', '8s', '4z', '2p', '3p', '4p', '5p', '6p', '7p', '1s', '2s', '3s', '6z'],
    ['1m', '2m', '3m', '4s', '5s', '6s', '7p', '8p', '9p', '7z', '7z', '9s', '3z'],
    ['1m', '1m', '4m', '4m', '7m', '7m', '9p', '9p', '1s', '1s', '5z', '5z', '2z'],
  ],
  dealerDraw: '8s',
  nextDraws: ['7s', '2z', '4z', '8s'],
  doraIndicators: ['1z'],
});

/**
 * Golden Scenario 11: Renhou (人和) Non-Stacking Mangan on Turn 0
 *
 * Seat 0 discards `5m` on Turn 0 (uninterrupted first go-around).
 * Seat 3 holds yakuless `123m 46m 234p 567s 88s` + 2 Dora (`8s` via indicator `7s`).
 * Under WRC 2025, Renhou pays exact non-stacking Mangan (8,000), NEVER stacking with Dora!
 */
export const SCENARIO_RENHOU = Object.freeze({
  dealer: 0,
  hands: [
    ['1p', '1p', '6p', '6p', '8p', '8p', '1s', '1s', '3s', '3s', '9s', '2z', '1z'],
    ['1p', '7p', '7p', '9p', '9p', '1s', '2s', '2s', '4s', '4s', '9s', '3z', '4z'],
    ['7p', '7p', '9p', '9p', '2s', '2s', '4s', '4s', '6s', '9s', '3z', '4z', '6z'],
    ['1m', '2m', '3m', '4m', '6m', '2p', '3p', '4p', '5s', '6s', '7s', '8s', '8s'],
  ],
  dealerDraw: '5m',
  doraIndicators: ['7s'],
});
