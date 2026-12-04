import test from 'node:test';
import assert from 'node:assert/strict';

import {
  CORE_TOOLKIT_VERSION,
  MAHJONG_EVALUATOR_VERSION,
  SUPPORTED_VARIANTS,
  PHASE,
  createMahjongPlugin,
  validateRuleset,
  buildTileDeck,
  buildWall,
  createSeededRng,
  nextDoraCode,
  auditTileConservation,
  assertNoInformationLeak,
  countTiles34,
  decomposeStandardHand,
  detectSevenPairs,
  detectThirteenOrphans,
  classifyWait,
  checkWin,
  findWaits,
  findTenpaiDiscards,
  estimateShanten,
  evaluateMahjongActions,
  is258Tile,
  isTerminalOrHonor,
} from '../index.mjs';

import {
  buildRiggedWallSpec,
  SCENARIO_CLAIM_PRIORITY,
  SCENARIO_TRIPLE_RON,
  SCENARIO_ROB_KONG,
  SCENARIO_BLOODY_BATTLE_THREE_WINS,
  createCoreTestHarness,
  createRiichiHookHarness,
  createSichuanHookHarness,
  createChangshaHookHarness,
} from './fixtures.mjs';

/**
 * Helper: constructs a valid deck-conserving wallSpec when only Seat 0's hand
 * and draw matter (deterministically fills Seats 1..3 from the remaining deck).
 */
function buildSeat0WallSpec({
  tileSet,
  seat0Hand,
  dealerDraw,
  deadWallSize = 0,
  nextDraws = [],
  tailDraws = [],
  deadWall = [],
}) {
  const deck = buildTileDeck(tileSet);
  const pool = deck.map((t) => ({ code: t.code, red: t.red }));
  const take = (spec) => {
    const code = typeof spec === 'string' ? spec : spec.code;
    const idx = pool.findIndex((t) => t.code === code);
    assert.ok(idx >= 0, `Tile ${code} must exist in ${tileSet}`);
    return pool.splice(idx, 1)[0];
  };

  // Reserve explicit items first so Seats 1..3 never collide with them
  const s0 = seat0Hand.map(take);
  const dDraw = take(dealerDraw);
  const nDraws = nextDraws.map(take);
  const tDraws = tailDraws.map(take);
  const dWall = deadWall.map(take);

  const s1 = pool.splice(0, 13);
  const s2 = pool.splice(0, 13);
  const s3 = pool.splice(0, 13);

  return buildRiggedWallSpec({
    tileSet,
    dealer: 0,
    deadWallSize,
    hands: [s0, s1, s2, s3],
    dealerDraw: dDraw,
    nextDraws: nDraws,
    tailDraws: tDraws,
    deadWall: dWall,
  });
}

function findActionByPrefix(actions, prefix) {
  return actions.find((a) => a.id.startsWith(prefix));
}

function findDiscardByCode(actions, code) {
  return actions.find((a) => a.type === 'discard' && a.tile?.code === code);
}

// ============================================================================
// 1. Factory Validation, Tile Sets, Unique IDs & Wall Generation
// ============================================================================

test('toolkit metadata & ruleset validation enforce explicit variant identity', () => {
  assert.equal(typeof CORE_TOOLKIT_VERSION, 'string');
  assert.deepEqual(SUPPORTED_VARIANTS, [
    'mj-riichi',
    'mj-sichuan',
    'mj-guangdong',
    'mj-tuidaohu',
    'mj-hunan',
    'mj-changsha',
  ]);

  assert.throws(() => validateRuleset(null), /ruleset object/i);
  assert.throws(() => validateRuleset({ title: 'X', tileSet: '136' }), /id/i);
  assert.throws(() => validateRuleset({ id: 'mj-x', tileSet: '136' }), /title/i);
  assert.throws(() => validateRuleset({ id: 'mj-x', title: 'X' }), /tileSet/i);

  const harness = createCoreTestHarness();
  assert.equal(harness.minSeats, 4);
  assert.equal(harness.maxSeats, 4);
  assert.throws(() => harness.create({ seats: 3, rng: createSeededRng(1) }), /4 seats/);
  assert.throws(() => harness.create({ seats: 5, rng: createSeededRng(1) }), /4 seats/);
});

test('tile decks generate unique entity IDs across all 6 preset sizes and dora wraps accurately', () => {
  const cases = [
    { preset: '108', count: 108, reds: 0, flowers: 0, honors: 0 },
    { preset: '112_red_dragon', count: 112, reds: 0, flowers: 0, honors: 4 },
    { preset: '136', count: 136, reds: 0, flowers: 0, honors: 28 },
    { preset: '136_aka3', count: 136, reds: 3, flowers: 0, honors: 28 },
    { preset: '136_aka4', count: 136, reds: 4, flowers: 0, honors: 28 },
    { preset: '144', count: 144, reds: 0, flowers: 8, honors: 28 },
  ];

  for (const c of cases) {
    const deck = buildTileDeck(c.preset);
    assert.equal(deck.length, c.count, `preset ${c.preset} length`);
    const ids = new Set(deck.map((t) => t.id));
    assert.equal(ids.size, c.count, `preset ${c.preset} unique IDs`);
    assert.equal(deck.filter((t) => t.red).length, c.reds, `preset ${c.preset} reds`);
    assert.equal(deck.filter((t) => t.suit === 'f').length, c.flowers, `preset ${c.preset} flowers`);
    assert.equal(deck.filter((t) => t.suit === 'z').length, c.honors, `preset ${c.preset} honors`);
  }

  assert.equal(nextDoraCode('9m'), '1m');
  assert.equal(nextDoraCode('5p'), '6p');
  assert.equal(nextDoraCode('4z'), '1z');
  assert.equal(nextDoraCode('7z'), '5z');

  // Seeded wall determinism + 14-tile dead wall structure
  const w1 = buildWall({
    tileSet: '136_aka3',
    rng: createSeededRng(12345),
    deadWallSize: 14,
    initialDoraCount: 1,
  });
  const w2 = buildWall({
    tileSet: '136_aka3',
    rng: createSeededRng(12345),
    deadWallSize: 14,
    initialDoraCount: 1,
  });
  assert.deepEqual(w1, w2);
  assert.equal(w1.liveWall.length, 122);
  assert.equal(w1.rinshanTiles.length, 4);
  assert.equal(w1.doraIndicatorsPool.length, 5);
  assert.equal(w1.uraDoraIndicatorsPool.length, 5);
  assert.equal(w1.revealedDoraCount, 1);
});

// ============================================================================
// 2. Hand Decomposition, Special Shapes, Wildcards, Waits & Shanten
// ============================================================================

test('hand decomposition handles ambiguous hands, strict vs non-strict seven pairs, kokushi, wildcards & custom shapes', () => {
  // Ambiguous pure-suit hand: 111222333m can decompose as 3 pongs OR 3 chows
  const ambig = ['1m', '1m', '1m', '2m', '2m', '2m', '3m', '3m', '3m', '5p', '6p', '7p', '9s', '9s'];
  const { counts } = countTiles34(ambig);
  const decomps = decomposeStandardHand(counts, 4, 0);
  assert.ok(decomps.length >= 2, `Expected >= 2 decompositions, got ${decomps.length}`);
  const hasThreePongs = decomps.some(
    (d) => d.melds.filter((m) => m.type === 'pong').length === 3,
  );
  const hasFourChows = decomps.some(
    (d) => d.melds.filter((m) => m.type === 'chow').length === 4,
  );
  assert.ok(hasThreePongs, 'Should find 3-pong decomposition');
  assert.ok(hasFourChows, 'Should find 4-chow decomposition');

  // Seven Pairs with 4-of-a-kind (龙七对 vs strict Riichi Chiitoitsu)
  const quadSeven = ['1m', '1m', '1m', '1m', '2p', '2p', '3p', '3p', '4s', '4s', '5s', '5s', '6s', '6s'];
  const qCounts = countTiles34(quadSeven).counts;
  assert.equal(detectSevenPairs(qCounts, 0, { strictDistinctPairs: true }), null);
  const dragonSeven = detectSevenPairs(qCounts, 0, { strictDistinctPairs: false });
  assert.ok(dragonSeven);
  assert.equal(dragonSeven.quadCount, 1);

  // Verify checkWin forwards strictSevenPairs to detectSevenPairs({ strictDistinctPairs })
  assert.equal(checkWin(quadSeven, [], { strictSevenPairs: true }).isWin, false);
  const nonStrictWin = checkWin(quadSeven, [], { strictSevenPairs: false });
  assert.equal(nonStrictWin.isWin, true);
  assert.equal(nonStrictWin.sevenPairs?.quadCount, 1);
  const distinctSeven = ['1m', '1m', '2m', '2m', '2p', '2p', '3p', '3p', '4s', '4s', '5s', '5s', '6s', '6s'];
  assert.equal(checkWin(distinctSeven, [], { strictSevenPairs: true }).sevenPairs?.quadCount, 0);

  // Thirteen Orphans (13-way wait)
  const kokushi13 = ['1m', '9m', '1p', '9p', '1s', '9s', '1z', '2z', '3z', '4z', '5z', '6z', '7z'];
  const kokushiWaits = findWaits(kokushi13, [], {
    allowSevenPairs: false,
    allowThirteenOrphans: true,
  });
  assert.equal(kokushiWaits.length, 13);
  const kokushiWin = detectThirteenOrphans(
    countTiles34([...kokushi13, '1m']).counts,
    0,
    '1m',
  );
  assert.ok(kokushiWin);
  assert.equal(kokushiWin.isThirteenWayWait, true);

  // Wildcard (Hunan Red Dragon `7z`) completing high chow `[wild=7m, 8m, 9m]`
  const wildHand = ['8m', '9m', '7z', '1p', '2p', '3p', '4p', '5p', '6p', '7s', '8s', '9s', '5s', '5s'];
  const wildWin = checkWin(wildHand, [], { wildCodes: ['7z'] });
  assert.equal(wildWin.isWin, true);
  assert.ok(
    wildWin.standardDecomps.some((d) =>
      d.melds.some((m) => m.type === 'chow' && m.codes.join(',') === '7m,8m,9m'),
    ),
  );

  // Custom non-standard win shape: Changsha 将将胡 (all 14 tiles in 2/5/8, no standard melds, no 7 pairs)
  const jjh = ['2m', '2m', '5m', '8m', '8m', '2p', '5p', '5p', '8p', '2s', '2s', '5s', '8s', '8s'];
  const noCustom = checkWin(jjh, []);
  assert.equal(noCustom.isWin, false);
  const withCustom = checkWin(jjh, [], {
    customWinShapes: ({ handTiles }) =>
      handTiles.every((t) => is258Tile(typeof t === 'string' ? t : t.code))
        ? [{ shape: 'jiangjianghu', label: '将将胡' }]
        : [],
  });
  assert.equal(withCustom.isWin, true);
  assert.deepEqual(withCustom.shapes, ['jiangjianghu']);
});

test('wait classification, tenpai discards, and exact shanten match Mahjong theory', () => {
  // Ryanmen wait: 23m -> 4m
  const dRyanmen = checkWin(
    ['2m', '3m', '4m', '4p', '5p', '6p', '7s', '8s', '9s', '1s', '1s', '1s', '5z', '5z'],
    [],
  ).standardDecomps[0];
  assert.equal(classifyWait(dRyanmen, '4m').primary, 'ryanmen');
  assert.equal(classifyWait(dRyanmen, '3m').primary, 'kanchan');
  assert.equal(classifyWait(dRyanmen, '1s').primary, 'shanpon');
  assert.equal(classifyWait(dRyanmen, '5z').primary, 'tanki');

  // Penchan wait: 12m -> 3m and 89m -> 7m
  const dPenchan = checkWin(
    ['1m', '2m', '3m', '7m', '8m', '9m', '4p', '5p', '6p', '1s', '1s', '1s', '5z', '5z'],
    [],
  ).standardDecomps[0];
  assert.equal(classifyWait(dPenchan, '3m').primary, 'penchan');
  assert.equal(classifyWait(dPenchan, '7m').primary, 'penchan');

  // Shanten checks
  assert.equal(
    estimateShanten(['1m', '2m', '3m', '4p', '5p', '6p', '7s', '8s', '9s', '2m', '2m', '2m', '5p', '5p']),
    -1,
  );
  assert.equal(
    estimateShanten(['1m', '2m', '3m', '4p', '5p', '6p', '7s', '8s', '9s', '2m', '2m', '5p', '6p']),
    0,
  );
  assert.equal(
    estimateShanten(['1m', '2m', '3m', '4p', '5p', '6p', '7s', '8s', '2m', '2m', '5p', '6p', '1z']),
    1,
  );

  // Kokushi & strict vs non-strict Seven Pairs shanten
  assert.equal(
    estimateShanten(
      ['1m', '9m', '1p', '9p', '1s', '9s', '1z', '2z', '3z', '4z', '5z', '6z', '7z'],
      0,
      { allowThirteenOrphans: true },
    ),
    0,
  );
  assert.equal(
    estimateShanten(
      ['1m', '9m', '1p', '9p', '1s', '9s', '1z', '2z', '3z', '4z', '5z', '6z', '7z', '1m'],
      0,
      { allowThirteenOrphans: true },
    ),
    -1,
  );
  const quadPair13 = ['1m', '1m', '1m', '1p', '1p', '4p', '4p', '7p', '7p', '1s', '1s', '5s', '5s'];
  assert.equal(
    estimateShanten(quadPair13, 0, { allowSevenPairs: true, strictSevenPairs: true }),
    1,
  );
  assert.equal(
    estimateShanten(quadPair13, 0, { allowSevenPairs: true, strictSevenPairs: false }),
    0,
  );

  // Tenpai discards on 14-tile hand
  const hand14 = ['1m', '2m', '3m', '4p', '5p', '6p', '7s', '8s', '9s', '2m', '2m', '5p', '6p', '7z'];
  const tenpaiMap = findTenpaiDiscards(hand14, []);
  assert.ok(tenpaiMap['7z'], 'Discarding 7z should leave hand tenpai');
  assert.deepEqual(
    tenpaiMap['7z'].map((w) => w.code).sort(),
    ['4p', '7p'],
  );
});

// ============================================================================
// 3. Deal, Immutability, JSON Round-Trip, Flower Replacement & Illegal Inputs
// ============================================================================

test('deal, immutability, JSON round-trip, flower auto-replacement & illegal input guards', () => {
  const harness = createCoreTestHarness({ tileSet: '136' });
  const s0 = harness.create({ seats: 4, rng: createSeededRng(777) });

  assert.equal(s0.phase, PHASE.PLAY_TURN);
  assert.equal(s0.players[0].hand.length, 13);
  assert.ok(s0.players[0].drawnTile !== null);
  assert.equal(s0.players[1].hand.length, 13);
  assert.equal(s0.players[1].drawnTile, null);
  assert.equal(auditTileConservation(s0).ok, true);
  assert.deepEqual(s0, JSON.parse(JSON.stringify(s0)));

  // Illegal seat & illegal action throw
  assert.throws(() => harness.apply(s0, 1, 'discard:0'), /not an active actor/i);
  assert.throws(() => harness.apply(s0, 0, 'bogus_action'), /Illegal action/i);
  assert.throws(() => harness.apply(s0, 9, 'discard:0'), /Invalid seat/i);

  // Immutability check
  const snapshotBefore = JSON.stringify(s0);
  const firstLegal = harness.legal(s0, 0).find((a) => a.type === 'discard');
  const s1 = harness.apply(s0, 0, firstLegal.id);
  assert.equal(JSON.stringify(s0), snapshotBefore, 'apply must never mutate previous state');
  assert.equal(auditTileConservation(s1).ok, true);

  // 144-tile flower auto-replacement
  const flowerHarness = createCoreTestHarness({ tileSet: '144', autoReplaceFlowers: true });
  const wallSpec = buildSeat0WallSpec({
    tileSet: '144',
    seat0Hand: ['1m', '2m', '3m', '4p', '5p', '6p', '7s', '8s', '9s', '1z', '2z', '3z', '4z'],
    dealerDraw: '1f',
    tailDraws: ['5z'],
  });
  const fs0 = flowerHarness.create({ seats: 4, options: { wallSpec } });
  assert.equal(fs0.players[0].flowers.length, 1);
  assert.equal(fs0.players[0].flowers[0].code, '1f');
  assert.equal(fs0.players[0].drawnTile.code, '5z');
  assert.equal(auditTileConservation(fs0).ok, true);
});

// ============================================================================
// 4. Prioritized Claims (WIN > KONG = PONG > CHOW > PASS) & Multi-Win Modes
// ============================================================================

test('claim window enforces WIN > PONG > CHOW priority regardless of submission order', () => {
  const harness = createCoreTestHarness({ tileSet: '136', allowChow: true, allowPong: true, allowRon: true });
  const wallSpec = buildRiggedWallSpec(SCENARIO_CLAIM_PRIORITY);
  const start = harness.create({ seats: 4, options: { wallSpec } });

  const discard5m = findDiscardByCode(harness.legal(start, 0), '5m');
  assert.ok(discard5m);
  const claimState = harness.apply(start, 0, discard5m.id);

  assert.equal(claimState.phase, PHASE.CLAIM_WINDOW);
  assert.deepEqual(harness.actors(claimState).sort(), [1, 2, 3]);

  // Subtest A: Chow submitted first, then Pong, then Ron -> Ron wins
  const chow1 = findActionByPrefix(harness.legal(claimState, 1), 'chow:');
  const pong2 = findActionByPrefix(harness.legal(claimState, 2), 'pong:');
  const ron3 = harness.legal(claimState, 3).find((a) => a.id === 'ron');
  assert.ok(chow1 && pong2 && ron3);

  let stA = harness.apply(claimState, 1, chow1.id);
  assert.equal(stA.phase, PHASE.CLAIM_WINDOW);
  stA = harness.apply(stA, 2, pong2.id);
  assert.equal(stA.phase, PHASE.CLAIM_WINDOW);
  stA = harness.apply(stA, 3, 'ron');
  assert.equal(stA.phase, PHASE.ENDED);
  assert.deepEqual(harness.outcome(stA).winners, [3]);
  assert.equal(auditTileConservation(stA).ok, true);
  assert.throws(() => harness.apply(stA, 0, 'pass'), /ended/i);

  // Subtest B: Chow submitted, Ron passes (activating tempFuriten/passedWin), Pong wins
  let stB = harness.apply(claimState, 1, chow1.id);
  stB = harness.apply(stB, 3, 'pass');
  assert.equal(stB.players[3].tempFuriten, true);
  assert.ok(stB.players[3].passedWinTiles.includes('5m'));
  stB = harness.apply(stB, 2, pong2.id);
  assert.equal(stB.phase, PHASE.PLAY_TURN);
  assert.equal(stB.currentSeat, 2);
  assert.equal(stB.players[2].melds.length, 1);
  assert.equal(stB.players[2].melds[0].type, 'pong');
  assert.equal(stB.players[2].melds[0].fromSeat, 0);
  assert.equal(auditTileConservation(stB).ok, true);

  // Subtest C: Ron & Pong pass -> Chow executes for Seat 1
  let stC = harness.apply(claimState, 3, 'pass');
  stC = harness.apply(stC, 2, 'pass');
  stC = harness.apply(stC, 1, chow1.id);
  assert.equal(stC.phase, PHASE.PLAY_TURN);
  assert.equal(stC.currentSeat, 1);
  assert.equal(stC.players[1].melds[0].type, 'chow');
  assert.equal(auditTileConservation(stC).ok, true);

  // Subtest D: Early resolution when Pong beats undecided Chow (no Ron possible)
  const noRonHarness = createCoreTestHarness({ tileSet: '136', allowChow: true, allowPong: true, allowRon: false });
  const nr0 = noRonHarness.create({ seats: 4, options: { wallSpec } });
  const nrClaim = noRonHarness.apply(nr0, 0, findDiscardByCode(noRonHarness.legal(nr0, 0), '5m').id);
  assert.deepEqual(noRonHarness.actors(nrClaim).sort(), [1, 2]);
  const nrPong2 = findActionByPrefix(noRonHarness.legal(nrClaim, 2), 'pong:');
  const nrDone = noRonHarness.apply(nrClaim, 2, nrPong2.id);
  assert.equal(nrDone.phase, PHASE.PLAY_TURN, 'Pong should resolve immediately without waiting for Chow');
  assert.equal(nrDone.currentSeat, 2);
});

test('multi-Ron supports all (一炮多响), head_bump (头跳截胡), and abort_triple (三家和流局) with exact conservation', () => {
  const wallSpec = buildRiggedWallSpec(SCENARIO_TRIPLE_RON);

  // 1. multiWinMode: 'all' -> all 3 win & physical tile conservation holds!
  const allH = createCoreTestHarness({ multiWinMode: 'all' });
  let sAll = allH.create({ seats: 4, options: { wallSpec } });
  sAll = allH.apply(sAll, 0, findDiscardByCode(allH.legal(sAll, 0), '5m').id);
  assert.deepEqual(allH.actors(sAll).sort(), [1, 2, 3]);
  sAll = allH.apply(sAll, 3, 'ron');
  sAll = allH.apply(sAll, 1, 'ron');
  sAll = allH.apply(sAll, 2, 'ron');
  assert.equal(sAll.phase, PHASE.ENDED);
  assert.deepEqual(allH.outcome(sAll).winners, [1, 2, 3]);
  assert.equal(auditTileConservation(sAll).ok, true);

  // 2. multiWinMode: 'head_bump' -> seat 2 submits first (waits for closer seat 1), seat 1 wins immediately!
  const hbH = createCoreTestHarness({ multiWinMode: 'head_bump' });
  let sHb = hbH.create({ seats: 4, options: { wallSpec } });
  sHb = hbH.apply(sHb, 0, findDiscardByCode(hbH.legal(sHb, 0), '5m').id);
  sHb = hbH.apply(sHb, 2, 'ron');
  assert.equal(sHb.phase, PHASE.CLAIM_WINDOW, 'Must still wait for closer Seat 1');
  sHb = hbH.apply(sHb, 1, 'ron');
  assert.equal(sHb.phase, PHASE.ENDED, 'Seat 1 is closest to Seat 0 so resolves immediately');
  assert.deepEqual(hbH.outcome(sHb).winners, [1]);
  assert.equal(auditTileConservation(sHb).ok, true);

  // 3. multiWinMode: 'abort_triple' -> triple ron triggers abortive draw (三家和了流局)
  const trH = createCoreTestHarness({ multiWinMode: 'abort_triple' });
  let sTr = trH.create({ seats: 4, options: { wallSpec } });
  sTr = trH.apply(sTr, 0, findDiscardByCode(trH.legal(sTr, 0), '5m').id);
  sTr = trH.apply(sTr, 1, 'ron');
  sTr = trH.apply(sTr, 2, 'ron');
  sTr = trH.apply(sTr, 3, 'ron');
  assert.equal(sTr.phase, PHASE.ENDED);
  assert.equal(sTr.settlement.kind, 'abortive_draw');
  assert.equal(sTr.settlement.code, 'sanchahou');
  assert.deepEqual(trH.outcome(sTr).winners, []);
  assert.equal(auditTileConservation(sTr).ok, true);
});

// ============================================================================
// 5. Robbing Kong (抢杠胡), Riichi, Furiten, Yaku Gate, Kuikae & Abortive Draws
// ============================================================================

test('robbing added kong (抢杠胡) works even when regular Ron is disabled (Tuidaohu zimo-only pattern)', () => {
  const tuidaohuStyle = createCoreTestHarness({
    id: 'test-tuidaohu-hooks',
    tileSet: '136',
    allowChow: false,
    allowRon: false,
    allowRobKong: true,
  });
  const wallSpec = buildRiggedWallSpec(SCENARIO_ROB_KONG);
  let st = tuidaohuStyle.create({ seats: 4, options: { wallSpec } });

  // S0 discards 8s -> S1 pongs 8s
  st = tuidaohuStyle.apply(st, 0, findDiscardByCode(tuidaohuStyle.legal(st, 0), '8s').id);
  assert.equal(st.phase, PHASE.CLAIM_WINDOW);
  const pong8s = findActionByPrefix(tuidaohuStyle.legal(st, 1), 'pong:');
  assert.ok(pong8s);
  st = tuidaohuStyle.apply(st, 1, pong8s.id);

  // S1 discards 4z -> S2 draws 7s (now tenpai on 8s!) and discards 3z
  st = tuidaohuStyle.apply(st, 1, findDiscardByCode(tuidaohuStyle.legal(st, 1), '4z').id);
  st = tuidaohuStyle.apply(st, 2, findDiscardByCode(tuidaohuStyle.legal(st, 2), '3z').id);
  // S3 draws/discards 2z -> S0 draws/discards 4z -> S1 draws 4th 8s
  st = tuidaohuStyle.apply(st, 3, findDiscardByCode(tuidaohuStyle.legal(st, 3), '2z').id);
  st = tuidaohuStyle.apply(st, 0, findDiscardByCode(tuidaohuStyle.legal(st, 0), '4z').id);

  // S1 declares Kakan on 8s -> triggers rob_kong_window for Seat 2!
  const kakan = findActionByPrefix(tuidaohuStyle.legal(st, 1), 'kakan:');
  assert.ok(kakan, 'Seat 1 must be able to declare kakan on 8s');
  st = tuidaohuStyle.apply(st, 1, kakan.id);
  assert.equal(st.phase, PHASE.ROB_KONG_WINDOW);
  assert.deepEqual(tuidaohuStyle.actors(st), [2]);
  assert.ok(tuidaohuStyle.legal(st, 2).some((a) => a.id === 'ron' && a.isRobKong));

  st = tuidaohuStyle.apply(st, 2, 'ron');
  assert.equal(st.phase, PHASE.ENDED);
  assert.deepEqual(tuidaohuStyle.outcome(st).winners, [2]);
  assert.equal(st.settlement.winType, 'rob_kong');
  assert.equal(auditTileConservation(st).ok, true);
});

test('Riichi hooks enforce yaku gate, aborted vs finalized riichi stick, furiten, kuikae & kyuushu_kyuuhai', () => {
  const riichi = createRiichiHookHarness();

  // A. Riichi declaration Ron'd vs Succeeding + Temp Furiten
  const riichiWall = buildRiggedWallSpec({
    tileSet: '136_aka3',
    deadWallSize: 14,
    hands: [
      ['1m', '2m', '3m', '4m', '5m', '6m', '7m', '8m', '9m', '2p', '3p', '4p', '5p'],
      ['1p', '1p', '6p', '6p', '8p', '8p', '1s', '1s', '3s', '3s', '9s', '2z', '3z'],
      ['7p', '7p', '9p', '9p', '2s', '2s', '4s', '4s', '6s', '6s', '8s', '4z', '5z'],
      ['1m', '2m', '3m', '4m', '6m', '7m', '8m', '9m', '7z', '7z', '7z', '1z', '1z'],
    ],
    dealerDraw: '5m',
    nextDraws: ['6z', '6z', '5m', '5p'],
  });
  const r0 = riichi.create({ seats: 4, options: { wallSpec: riichiWall } });
  const riichi5m = riichi.legal(r0, 0).find((a) => a.type === 'riichi' && a.tile.code === '5m');
  assert.ok(riichi5m, 'Seat 0 should be able to declare Riichi discarding 5m');
  const rClaim = riichi.apply(r0, 0, riichi5m.id);

  // If Seat 3 Rons the Riichi discard: Riichi fails and Seat 0 does NOT lose the 1000-pt stick
  const rRonned = riichi.apply(rClaim, 3, 'ron');
  assert.equal(rRonned.phase, PHASE.ENDED);
  assert.equal(rRonned.players[0].riichi, false);
  assert.equal(rRonned.riichiSticks, 0);
  assert.equal(rRonned.uraDoraRevealed, false);
  assert.equal(riichi.observe(rRonned, 3).uraDoraIndicators.length, 0);
  for (const viewer of [0, 1, 2, 3, null]) {
    assert.equal(assertNoInformationLeak(riichi.observe(rRonned, viewer), rRonned, viewer).ok, true);
  }

  // If Seat 3 passes: Riichi succeeds (Double Riichi + Ippatsu + -1000 pts + stick=1)
  const rPassed = riichi.apply(rClaim, 3, 'pass');
  assert.equal(rPassed.players[0].riichi, true);
  assert.equal(rPassed.players[0].doubleRiichi, true);
  assert.equal(rPassed.players[0].ippatsu, true);
  assert.equal(rPassed.players[0].score, 24000);
  assert.equal(rPassed.riichiSticks, 1);
  assert.equal(rPassed.players[3].tempFuriten, true);

  // Play to Seat 0 Riichi Tsumo on 5p: verify 1000-pt Riichi stick conservation & ura-dora reveal
  let rPlay = riichi.apply(rPassed, 1, findDiscardByCode(riichi.legal(rPassed, 1), '6z').id);
  rPlay = riichi.apply(rPlay, 2, findDiscardByCode(riichi.legal(rPlay, 2), '6z').id);
  rPlay = riichi.apply(rPlay, 3, findDiscardByCode(riichi.legal(rPlay, 3), '5m').id);
  assert.ok(riichi.legal(rPlay, 0).some((a) => a.id === 'tsumo'));
  rPlay = riichi.apply(rPlay, 0, 'tsumo');
  assert.equal(rPlay.phase, PHASE.ENDED);
  assert.equal(rPlay.riichiSticks, 0);
  assert.equal(rPlay.players[0].score, 28000);
  assert.equal(
    rPlay.players.reduce((sum, p) => sum + p.score, 0),
    100000,
    'Riichi stick must be conserved into winner score',
  );
  assert.equal(rPlay.uraDoraRevealed, true);
  assert.equal(riichi.observe(rPlay, 0).uraDoraIndicators.length, 1);
  assert.equal(auditTileConservation(rPlay).ok, true);
  for (const viewer of [0, 1, 2, 3, null]) {
    assert.equal(assertNoInformationLeak(riichi.observe(rPlay, viewer), rPlay, viewer).ok, true);
  }

  // B. Yaku gate (无役不可胡): Seat 3 holds valid shape with terminals & no yaku -> cannot Ron!
  const noYakuWall = buildRiggedWallSpec({
    tileSet: '136_aka3',
    deadWallSize: 14,
    hands: [
      ['1p', '2p', '3p', '7p', '8p', '9p', '1s', '2s', '3s', '7s', '8s', '9s', '1z'],
      ['1p', '1p', '6p', '6p', '8p', '8p', '1s', '1s', '3s', '3s', '9s', '2z', '3z'],
      ['7p', '7p', '9p', '9p', '2s', '2s', '4s', '4s', '6s', '6s', '8s', '4z', '5z'],
      ['1m', '2m', '3m', '4m', '6m', '7m', '8m', '9m', '2p', '3p', '4p', '9s', '9s'],
    ],
    dealerDraw: '5m',
  });
  const ny0 = riichi.create({ seats: 4, options: { wallSpec: noYakuWall } });
  const ny1 = riichi.apply(ny0, 0, findDiscardByCode(riichi.legal(ny0, 0), '5m').id);
  // Nobody has a valid claim -> advances directly to Seat 1's play_turn (Seat 3 blocked by 无役)
  assert.equal(ny1.phase, PHASE.PLAY_TURN);
  assert.equal(ny1.currentSeat, 1);

  // C. Kuikae restriction: after Chow 3m+4m on 5m, Seat 1 cannot discard 5m OR 2m!
  const kuikaeWall = buildRiggedWallSpec({
    tileSet: '136_aka3',
    deadWallSize: 14,
    hands: [
      ['1p', '2p', '3p', '7p', '8p', '9p', '1s', '2s', '3s', '7s', '8s', '9s', '1z'],
      ['2m', '3m', '4m', '5m', '9m', '4p', '5p', '6p', '4s', '5s', '6s', '2z', '3z'],
      ['1p', '1p', '6p', '6p', '8p', '8p', '1s', '1s', '3s', '3s', '9s', '4z', '5z'],
      ['7p', '7p', '9p', '9p', '2s', '2s', '4s', '4s', '6s', '6s', '8s', '6z', '7z'],
    ],
    dealerDraw: '5m',
  });
  let ks = riichi.create({ seats: 4, options: { wallSpec: kuikaeWall } });
  ks = riichi.apply(ks, 0, findDiscardByCode(riichi.legal(ks, 0), '5m').id);
  const chow34 = riichi
    .legal(ks, 1)
    .find((a) => a.type === 'chow' && a.sequenceCodes.join(',') === '3m,4m,5m');
  assert.ok(chow34);
  ks = riichi.apply(ks, 1, chow34.id);
  const s1DiscardCodes = riichi
    .legal(ks, 1)
    .filter((a) => a.type === 'discard')
    .map((a) => a.tile.code);
  assert.ok(!s1DiscardCodes.includes('5m'), 'Kuikae forbids discarding called tile 5m');
  assert.ok(!s1DiscardCodes.includes('2m'), 'Kuikae forbids discarding suji opposite end 2m');

  // D. Extra turn action: Kyuushu Kyuuhai (九种九牌)
  const kyuushuWall = buildSeat0WallSpec({
    tileSet: '136_aka3',
    deadWallSize: 14,
    seat0Hand: ['1m', '9m', '1p', '9p', '1s', '9s', '1z', '2z', '3z', '4m', '5m', '6p', '7s'],
    dealerDraw: '5z',
  });
  let kk = riichi.create({ seats: 4, options: { wallSpec: kyuushuWall } });
  assert.ok(riichi.legal(kk, 0).some((a) => a.id === 'kyuushu_kyuuhai'));
  kk = riichi.apply(kk, 0, 'kyuushu_kyuuhai');
  assert.equal(kk.phase, PHASE.ENDED);
  assert.equal(kk.settlement.code, 'kyuushu_kyuuhai');
});

// ============================================================================
// 6. Sichuan Hooks: Swap Three, Secret Ding Que, Void Suit Gate & Bloody Battle
// ============================================================================

test('Sichuan hooks run simultaneous swap_three + secret ding_que and 3-winner bloody battle continuation', () => {
  const sichuan = createSichuanHookHarness();

  // Subtest A: Full swap_three + ding_que setup phases + secret hiding + conservation
  let st = sichuan.create({ seats: 4, rng: createSeededRng(2026) });
  assert.equal(st.phase, PHASE.SETUP);
  assert.equal(st.setupPhaseId, 'swap_three');
  assert.deepEqual(sichuan.actors(st), [0, 1, 2, 3]);

  // Complete all 12 swap picks using the reusable bot
  let swapSteps = 0;
  while (st.phase === PHASE.SETUP && st.setupPhaseId === 'swap_three') {
    const seat = sichuan.actors(st)[0];
    const view = sichuan.observe(st, seat);
    assert.equal(assertNoInformationLeak(view, st, seat).ok, true);
    const actionId = sichuan.bot(view, sichuan.legal(st, seat), 'normal');
    st = sichuan.apply(st, seat, actionId);
    assert.equal(auditTileConservation(st).ok, true);
    swapSteps += 1;
  }
  assert.equal(swapSteps, 12);
  assert.equal(st.phase, PHASE.SETUP);
  assert.equal(st.setupPhaseId, 'ding_que');
  assert.deepEqual(sichuan.actors(st), [0, 1, 2, 3]);
  // Private swapReceipt visible to self (face-only without entity IDs), null for others
  const s0AfterSwapView = sichuan.observe(st, 0);
  const receipt0 = s0AfterSwapView.players[0].swapReceipt;
  assert.ok(receipt0);
  assert.equal(receipt0.given.length, 3);
  assert.equal(receipt0.received.length, 3);
  for (const item of [...receipt0.given, ...receipt0.received]) {
    assert.equal(typeof item.code, 'string');
    assert.equal(typeof item.suit, 'string');
    assert.equal(typeof item.rank, 'number');
    assert.equal(typeof item.label, 'string');
    assert.equal('id' in item, false, 'swapReceipt projection must not expose physical tile id');
    assert.equal('copy' in item, false, 'swapReceipt projection must not expose physical tile copy');
  }
  assert.equal(sichuan.observe(st, 1).players[0].swapReceipt, null);
  for (const viewer of [0, 1, 2, 3, null]) {
    const view = sichuan.observe(st, viewer);
    const leak = assertNoInformationLeak(view, st, viewer);
    assert.equal(leak.ok, true, `Post-swap leak for viewer=${viewer}: ${leak.issues.join('; ')}`);
  }

  // Negative check: leaking an opponent's currently held swapped tile ID must still be flagged
  const tamperedView = structuredClone(s0AfterSwapView);
  tamperedView.players[0].swapReceipt.given[0] = { ...st.players[0].swapReceipt.given[0] };
  assert.equal(assertNoInformationLeak(tamperedView, st, 0).ok, false);

  // Reassignment safety: if a previously received tile moves into an opponent's concealed hand, view still does not leak its ID
  const reassignedState = structuredClone(st);
  const movedTile = reassignedState.players[0].hand.find((t) =>
    reassignedState.players[0].swapReceipt.received.some((r) => r.id === t.id),
  );
  assert.ok(movedTile);
  reassignedState.players[0].hand = reassignedState.players[0].hand.filter((t) => t.id !== movedTile.id);
  reassignedState.players[1].hand.push(movedTile);
  assert.equal(assertNoInformationLeak(sichuan.observe(reassignedState, 0), reassignedState, 0).ok, true);

  // Seat 0 picks void suit secretly -> hidden from Seat 1 until all 4 submit!
  st = sichuan.apply(st, 0, 'void:m');
  assert.equal(sichuan.observe(st, 0).players[0].voidSuit, 'm');
  assert.equal(sichuan.observe(st, 1).players[0].voidSuit, null);
  assert.equal(sichuan.observe(st, 1).players[0].voidSuitSelected, true);

  st = sichuan.apply(st, 1, 'void:p');
  st = sichuan.apply(st, 2, 'void:s');
  st = sichuan.apply(st, 3, 'void:m');
  assert.equal(st.phase, PHASE.PLAY_TURN);
  assert.equal(sichuan.observe(st, 1).players[0].voidSuit, 'm', 'All void suits reveal once all 4 choose');

  // Subtest B: Bloody Battle (血战到底) continues through 1st and 2nd wins, ends on 3rd win!
  const bbWall = buildRiggedWallSpec(SCENARIO_BLOODY_BATTLE_THREE_WINS);
  let bb = sichuan.create({
    seats: 4,
    options: { wallSpec: bbWall, swapThree: false, dingQue: false },
  });
  assert.equal(bb.phase, PHASE.PLAY_TURN);

  // Win #1: Seat 0 discards 5m -> Seat 1 Ron
  bb = sichuan.apply(bb, 0, findDiscardByCode(sichuan.legal(bb, 0), '5m').id);
  bb = sichuan.apply(bb, 1, 'ron');
  assert.equal(sichuan.outcome(bb), null, 'Hand must continue after 1st win in Bloody Battle');
  assert.equal(bb.players[1].active, false);
  assert.equal(bb.players[1].won, true);
  assert.equal(bb.currentSeat, 2);
  assert.equal(auditTileConservation(bb).ok, true);

  // Win #2: Seat 2 draws 5p -> Tsumo
  assert.ok(sichuan.legal(bb, 2).some((a) => a.id === 'tsumo'));
  bb = sichuan.apply(bb, 2, 'tsumo');
  assert.equal(sichuan.outcome(bb), null, 'Hand must continue after 2nd win (2 active seats left)');
  assert.equal(bb.players[2].active, false);
  assert.equal(bb.currentSeat, 3);
  assert.equal(auditTileConservation(bb).ok, true);

  // Win #3: Seat 3 draws 5s -> Tsumo -> only Seat 0 left active -> hand ENDS!
  assert.ok(sichuan.legal(bb, 3).some((a) => a.id === 'tsumo'));
  bb = sichuan.apply(bb, 3, 'tsumo');
  assert.equal(bb.phase, PHASE.ENDED);
  assert.deepEqual(sichuan.outcome(bb).winners, [1, 2, 3]);
  assert.equal(bb.winHistory.length, 3);
  assert.equal(auditTileConservation(bb).ok, true);
});

// ============================================================================
// 7. Guangdong, Hunan & Changsha Hook Verification
// ============================================================================

test('Guangdong (minFan/maxFan + horse tiles), Hunan (Red Dragon wild), and Changsha (opening_hu + 258/大胡/将将胡 + birds) hooks', () => {
  // 7A. Guangdong minFan gate + maxFan cap + remainingWall horse tiles
  const gd = createCoreTestHarness({
    id: 'test-guangdong-hooks',
    tileSet: '136',
    hooks: {
      validateWin(ctx) {
        // Simple test fan: all-simples/dragon triplet = 3 fan, plain = 1 fan
        const hasDragon = ctx.structural.standardDecomps.some((d) =>
          d.melds.some((m) => m.type === 'pong' && ['5z', '6z', '7z'].includes(m.codes[0])),
        );
        const fan = hasDragon ? 3 : 1;
        if (fan < 3) return { ok: false, reason: '未达3番起胡门槛' };
        return { ok: true, details: { fan: Math.min(fan, 8) } };
      },
      scoreWin(ctx) {
        const horses = ctx.remainingWall.slice(0, 2).map((t) => ({ ...t }));
        const deltas = [0, 0, 0, 0];
        const w = ctx.winners[0];
        deltas[w.seat] = 12;
        for (let s = 0; s < 4; s += 1) if (s !== w.seat) deltas[s] = -4;
        return { scoreDeltas: deltas, reason: '广东番表+买马结算', breakdown: { horses } };
      },
    },
  });

  const lowFanWall = buildSeat0WallSpec({
    tileSet: '136',
    seat0Hand: ['1m', '2m', '3m', '4p', '5p', '6p', '7s', '8s', '9s', '2m', '3m', '4m', '5s'],
    dealerDraw: '5s',
  });
  const gdLow = gd.create({ seats: 4, options: { wallSpec: lowFanWall } });
  assert.ok(!gd.legal(gdLow, 0).some((a) => a.id === 'tsumo'), 'Below minFan must not allow tsumo');

  const highFanWall = buildSeat0WallSpec({
    tileSet: '136',
    seat0Hand: ['1m', '2m', '3m', '4p', '5p', '6p', '7s', '8s', '9s', '7z', '7z', '7z', '5s'],
    dealerDraw: '5s',
  });
  let gdHigh = gd.create({ seats: 4, options: { wallSpec: highFanWall } });
  assert.ok(gd.legal(gdHigh, 0).some((a) => a.id === 'tsumo'), 'At/above minFan allows tsumo');
  gdHigh = gd.apply(gdHigh, 0, 'tsumo');
  assert.equal(gdHigh.phase, PHASE.ENDED);
  assert.equal(gdHigh.settlement.breakdown.horses.length, 2);

  // 7B. Hunan 112-tile Red Dragon wildcard Tsumo
  const hunan = createCoreTestHarness({
    id: 'test-hunan-hooks',
    tileSet: '112_red_dragon',
    wildTileCodes: ['7z'],
    allowChow: false,
  });
  const hnWall = buildSeat0WallSpec({
    tileSet: '112_red_dragon',
    seat0Hand: ['8m', '9m', '1p', '2p', '3p', '4p', '5p', '6p', '7s', '8s', '9s', '5s', '5s'],
    dealerDraw: '7z',
  });
  let hn = hunan.create({ seats: 4, options: { wallSpec: hnWall } });
  assert.ok(hunan.legal(hn, 0).some((a) => a.id === 'tsumo'), 'Red Dragon wildcard completes winning hand');
  hn = hunan.apply(hn, 0, 'tsumo');
  assert.equal(hn.phase, PHASE.ENDED);

  // 7C. Changsha custom opening_hu phase, 258-pair restriction + 大胡 exemption + 将将胡 + 扎鸟
  const cs = createChangshaHookHarness();

  // Opening Hu (板板胡) phase triggers for Seat 1 only, awards points, then enters play_turn
  const openHuWall = buildRiggedWallSpec({
    tileSet: '108',
    dealer: 0,
    hands: [
      ['1m', '3m', '4m', '6m', '7m', '9m', '1p', '3p', '4p', '6p', '7p', '9p', '2s'],
      ['1m', '1m', '3m', '3m', '4m', '6m', '7m', '9m', '1p', '3p', '4p', '6p', '9s'],
      ['2m', '5m', '8m', '2p', '5p', '8p', '2s', '5s', '8s', '1s', '3s', '4s', '6s'],
      ['2m', '5m', '8m', '2p', '5p', '8p', '2s', '5s', '8s', '7s', '9s', '7p', '9p'],
    ],
    dealerDraw: '5s',
  });
  let csOpen = cs.create({ seats: 4, options: { wallSpec: openHuWall } });
  assert.equal(csOpen.phase, PHASE.SETUP);
  assert.equal(csOpen.setupPhaseId, 'opening_hu');
  assert.deepEqual(cs.actors(csOpen), [1]);
  csOpen = cs.apply(csOpen, 1, 'claim_opening_hu:banbanhu');
  assert.equal(csOpen.phase, PHASE.PLAY_TURN);
  assert.equal(csOpen.players[1].score, 6);
  assert.equal(csOpen.players[0].score, -2);

  // Pinghu non-258 pair rejected vs 258 pair accepted vs All-Pongs 大胡 exempt
  const pingBad = cs.create({
    seats: 4,
    options: {
      enableOpeningHu: false,
      wallSpec: buildSeat0WallSpec({
        tileSet: '108',
        seat0Hand: ['1m', '1m', '2m', '3m', '4m', '4p', '5p', '6p', '7s', '8s', '9s', '3s', '4s'],
        dealerDraw: '5s',
      }),
    },
  });
  assert.ok(!cs.legal(pingBad, 0).some((a) => a.id === 'tsumo'), 'Changsha Pinghu requires 258 pair');

  const pingGood = cs.create({
    seats: 4,
    options: {
      enableOpeningHu: false,
      wallSpec: buildSeat0WallSpec({
        tileSet: '108',
        seat0Hand: ['2m', '2m', '1m', '2m', '3m', '4p', '5p', '6p', '7s', '8s', '9s', '3s', '4s'],
        dealerDraw: '5s',
      }),
    },
  });
  assert.ok(cs.legal(pingGood, 0).some((a) => a.id === 'tsumo'), 'Changsha Pinghu with 2m pair allowed');

  const allPongsExempt = cs.create({
    seats: 4,
    options: {
      enableOpeningHu: false,
      wallSpec: buildSeat0WallSpec({
        tileSet: '108',
        seat0Hand: ['1m', '1m', '3m', '3m', '3m', '4p', '4p', '4p', '7s', '7s', '7s', '9s', '9s'],
        dealerDraw: '9s',
      }),
    },
  });
  assert.ok(
    cs.legal(allPongsExempt, 0).some((a) => a.id === 'tsumo'),
    'All-Pongs 大胡 bypasses 258 pair restriction',
  );

  // Jiangjianghu custom non-standard shape + bird tiles settlement + anti-leak check
  const jjhWall = buildRiggedWallSpec({
    tileSet: '108',
    dealer: 0,
    hands: [
      ['2m', '2m', '5m', '8m', '8m', '2p', '5p', '5p', '8p', '2s', '2s', '5s', '8s'],
      ['1m', '3m', '4m', '6m', '7m', '9m', '1p', '3p', '4p', '6p', '7p', '9p', '2m'],
      ['1m', '3m', '4m', '6m', '7m', '9m', '1p', '3p', '4p', '6p', '7p', '9p', '5m'],
      ['1s', '3s', '4s', '6s', '7s', '9s', '1s', '3s', '4s', '6s', '7s', '9s', '2p'],
    ],
    dealerDraw: '8s',
  });
  let csJjh = cs.create({ seats: 4, options: { wallSpec: jjhWall, birdCount: 2 } });
  assert.ok(cs.legal(csJjh, 0).some((a) => a.id === 'tsumo'));
  csJjh = cs.apply(csJjh, 0, 'tsumo');
  assert.equal(csJjh.phase, PHASE.ENDED);
  assert.equal(csJjh.settlement.breakdown.birds.length, 2);
  assert.equal(assertNoInformationLeak(cs.observe(csJjh, null), csJjh, null).ok, true);
});

// ============================================================================
// 8. Private Observation Anti-Leak Audit & Full Deterministic Bot Playthroughs
// ============================================================================

test('private observation leaks zero hidden wall/hand/claim data across all phases & spectator view', () => {
  const riichi = createRiichiHookHarness();
  const wallSpec = buildRiggedWallSpec({
    ...SCENARIO_CLAIM_PRIORITY,
    tileSet: '136_aka3',
    deadWallSize: 14,
  });
  const s0 = riichi.create({ seats: 4, options: { wallSpec } });

  for (const viewer of [0, 1, 2, 3, null]) {
    const view = riichi.observe(s0, viewer);
    assert.deepEqual(view, JSON.parse(JSON.stringify(view)));
    const leak = assertNoInformationLeak(view, s0, viewer);
    assert.equal(leak.ok, true, `Leak for viewer=${viewer}: ${leak.issues.join('; ')}`);
    if (viewer === null) {
      assert.equal(view.hand, null);
      assert.equal(view.drawnTile, null);
    } else {
      assert.ok(Array.isArray(view.hand));
      for (const p of view.players) {
        if (p.seat !== viewer) {
          assert.equal(p.hand, null);
          assert.equal(p.drawnTile, null);
        }
      }
    }
  }

  // Also audit during active claim_window
  const sClaim = riichi.apply(s0, 0, findDiscardByCode(riichi.legal(s0, 0), '5m').id);
  for (const viewer of [0, 1, 2, 3, null]) {
    const view = riichi.observe(sClaim, viewer);
    const leak = assertNoInformationLeak(view, sClaim, viewer);
    assert.equal(leak.ok, true, `Claim window leak for viewer=${viewer}: ${leak.issues.join('; ')}`);
  }
});

test('reusable bot, signals & evaluator complete deterministic full games with invariant & replay parity', () => {
  const scenarios = [
    {
      name: 'Riichi-hooked 136_aka3 + dead wall',
      plugin: createRiichiHookHarness(),
      seed: 202601,
      levels: ['easy', 'normal', 'hard', 'hard'],
    },
    {
      name: 'Sichuan-hooked 108 + swap_three + ding_que + bloody battle',
      plugin: createSichuanHookHarness(),
      seed: 202602,
      levels: ['normal', 'hard', 'normal', 'hard'],
    },
    {
      name: 'Hunan-wildcard 112_red_dragon',
      plugin: createCoreTestHarness({
        id: 'test-hunan-bot',
        tileSet: '112_red_dragon',
        wildTileCodes: ['7z'],
        allowChow: false,
      }),
      seed: 202603,
      levels: ['easy', 'normal', 'hard', 'normal'],
    },
  ];

  for (const sc of scenarios) {
    let state = sc.plugin.create({ seats: 4, rng: createSeededRng(sc.seed) });
    const transcript = [];
    let steps = 0;

    while (sc.plugin.outcome(state) === null) {
      const acting = sc.plugin.actors(state);
      assert.ok(acting.length > 0, `${sc.name}: non-ended state must have actors`);
      const seat = acting[0];
      const legalActions = sc.plugin.legal(state, seat);
      assert.ok(legalActions.length > 0, `${sc.name}: actor ${seat} must have legal actions`);

      const view = sc.plugin.observe(state, seat);
      const leak = assertNoInformationLeak(view, state, seat);
      assert.equal(leak.ok, true, `${sc.name} step ${steps}: ${leak.issues.join('; ')}`);

      // Verify signals() and evaluate() on sample turns
      if (steps % 15 === 0) {
        const sigs = sc.plugin.signals(view, legalActions);
        for (const [k, v] of Object.entries(sigs)) {
          assert.equal(Number.isFinite(v), true, `signal ${k} must be finite`);
        }
        const evalRes = sc.plugin.evaluate(view, legalActions, { level: 'hard' });
        assert.equal(evalRes.metric, 'expected_utility');
        assert.equal(evalRes.samples, legalActions.length);
        for (const act of legalActions) {
          const val = evalRes.values[act.id];
          assert.ok(
            typeof val === 'number' && val >= 0 && val <= 1,
            `evaluate value for ${act.id} out of [0,1]: ${val}`,
          );
        }
      }

      const chosenId = sc.plugin.bot(view, legalActions, sc.levels[seat]);
      assert.ok(
        legalActions.some((a) => a.id === chosenId),
        `${sc.name}: bot returned illegal action ${chosenId}`,
      );

      state = sc.plugin.apply(state, seat, chosenId);
      transcript.push({ seat, actionId: chosenId });
      steps += 1;

      const audit = auditTileConservation(state);
      assert.equal(audit.ok, true, `${sc.name} step ${steps} conservation failed: ${JSON.stringify(audit)}`);
      assert.ok(steps < 400, `${sc.name}: exceeded step safety cap`);
    }

    const finalOutcome = sc.plugin.outcome(state);
    assert.ok(finalOutcome !== null);
    assert.deepEqual(sc.plugin.actors(state), []);
    assert.equal(finalOutcome.scores.length, 4);
    assert.equal(typeof finalOutcome.reason, 'string');

    // Deterministic replay verification
    let replay = sc.plugin.create({ seats: 4, rng: createSeededRng(sc.seed) });
    for (const move of transcript) {
      replay = sc.plugin.apply(replay, move.seat, move.actionId);
    }
    assert.deepEqual(sc.plugin.outcome(replay), finalOutcome);
    assert.deepEqual(replay, state);
  }
});

test('wallSpec red-tile matching, create option guards, and unequal initialScores outcome deltas', () => {
  // Bare '5m' before explicit red '5m' on 136_aka3 must not falsely exhaust deck multiset
  const deck136 = buildTileDeck('136_aka3');
  const pool = deck136.map((t) => ({ code: t.code, red: t.red }));
  const removeOne = (code, red) => {
    const idx = pool.findIndex((t) => t.code === code && t.red === red);
    assert.ok(idx >= 0);
    return pool.splice(idx, 1)[0];
  };
  removeOne('5m', false);
  removeOne('5m', true);
  const customSpec = ['5m', { code: '5m', red: true }, ...pool.map((t) => t.code)];
  const built = buildWall({ tileSet: '136_aka3', wallSpec: customSpec });
  assert.equal(built.liveWall[0].code, '5m');
  assert.equal(built.liveWall[0].red, false);
  assert.equal(built.liveWall[1].code, '5m');
  assert.equal(built.liveWall[1].red, true);

  // Invalid create options rejected
  const harness = createCoreTestHarness({ tileSet: '136', initialScore: 25000 });
  assert.throws(
    () => harness.create({ seats: 4, rng: createSeededRng(1), options: { dice: [0, 7] } }),
    /dice/i,
  );
  assert.throws(
    () => harness.create({ seats: 4, rng: createSeededRng(1), options: { dealer: 4 } }),
    /dealer/i,
  );
  assert.throws(
    () => harness.create({ seats: 4, rng: createSeededRng(1), options: { initialScores: [100, 200] } }),
    /initialScores/i,
  );

  // Unequal starting scores yield true per-hand deltas in outcome()
  const winWall = buildSeat0WallSpec({
    tileSet: '136',
    seat0Hand: ['1m', '2m', '3m', '4p', '5p', '6p', '7s', '8s', '9s', '2m', '2m', '2m', '5s'],
    dealerDraw: '5s',
  });
  let st = harness.create({
    seats: 4,
    options: { wallSpec: winWall, initialScores: [30000, 25000, 22000, 23000] },
  });
  st = harness.apply(st, 0, 'tsumo');
  const out = harness.outcome(st);
  assert.deepEqual(out.scores, [33000, 24000, 21000, 22000]);
  assert.deepEqual(out.deltas, [3000, -1000, -1000, -1000]);
});

test('evaluateMahjongActions and plugin.evaluatorVersion report consistent stable versions across normal and empty candidate paths', () => {
  const harness = createCoreTestHarness({ tileSet: '136' });
  const state = harness.create({ seats: 4, rng: createSeededRng(4242) });
  const activeSeat = harness.actors(state)[0];
  const idleSeat = (activeSeat + 1) % 4;
  const activeView = harness.observe(state, activeSeat);
  const idleView = harness.observe(state, idleSeat);
  const legal = harness.legal(state, activeSeat);
  const idleLegal = harness.legal(state, idleSeat);

  assert.ok(legal.length > 0, 'active seat must have legal actions in play_turn');
  assert.deepEqual(idleLegal, [], 'non-acting seat must have empty legal actions');
  assert.equal(typeof harness.evaluatorVersion, 'string');
  assert.ok(harness.evaluatorVersion.length > 0);
  assert.equal(harness.evaluatorVersion, MAHJONG_EVALUATOR_VERSION);

  const normalEval = harness.evaluate(activeView, legal, { level: 'hard' });
  const idleEmptyEval = harness.evaluate(idleView, idleLegal, { level: 'hard' });
  const directNormalEval = evaluateMahjongActions(activeView, legal, { level: 'normal' });
  const directEmptyEval = evaluateMahjongActions(activeView, [], {});

  for (const res of [normalEval, idleEmptyEval, directNormalEval, directEmptyEval]) {
    assert.equal(res.metric, 'expected_utility');
    assert.equal(res.calibrated, false);
    assert.equal(typeof res.evaluatorVersion, 'string');
    assert.ok(res.evaluatorVersion.length > 0);
  }

  assert.equal(normalEval.evaluatorVersion, idleEmptyEval.evaluatorVersion);
  assert.equal(normalEval.evaluatorVersion, harness.evaluatorVersion);
  assert.equal(directNormalEval.evaluatorVersion, directEmptyEval.evaluatorVersion);
  assert.equal(directNormalEval.evaluatorVersion, MAHJONG_EVALUATOR_VERSION);
  assert.equal(normalEval.samples, legal.length);
  assert.ok(legal.some((a) => a.id === normalEval.bestAction));
  assert.equal(idleEmptyEval.samples, 0);
  assert.deepEqual(idleEmptyEval.values, {});
  assert.equal(idleEmptyEval.bestAction, null);

  // Variant with custom botScoreAction hook derives a stable variant-scoped evaluatorVersion
  const hookedVariant = createCoreTestHarness({
    id: 'test-hooked-variant',
    tileSet: '136',
    hooks: {
      botScoreAction(_view, _action, baseScore) {
        return baseScore;
      },
    },
  });
  const hookedNormal = hookedVariant.evaluate(activeView, legal, { level: 'hard' });
  const hookedEmpty = hookedVariant.evaluate(idleView, [], { level: 'hard' });
  assert.equal(typeof hookedVariant.evaluatorVersion, 'string');
  assert.ok(hookedVariant.evaluatorVersion.includes('test-hooked-variant'));
  assert.equal(hookedNormal.evaluatorVersion, hookedEmpty.evaluatorVersion);
  assert.equal(hookedNormal.evaluatorVersion, hookedVariant.evaluatorVersion);

  // Variant with explicit ruleset.evaluatorVersion stays consistent on plugin + both branches
  const explicitVariant = createCoreTestHarness({
    id: 'test-explicit-eval-variant',
    tileSet: '136',
    evaluatorVersion: 'test-explicit-utility-v1',
  });
  const explicitNormal = explicitVariant.evaluate(activeView, legal, {});
  const explicitEmpty = explicitVariant.evaluate(idleView, [], {});
  assert.equal(explicitVariant.evaluatorVersion, 'test-explicit-utility-v1');
  assert.equal(explicitNormal.evaluatorVersion, explicitEmpty.evaluatorVersion);
  assert.equal(explicitNormal.evaluatorVersion, explicitVariant.evaluatorVersion);
});
