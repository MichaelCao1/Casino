import test from 'node:test';
import assert from 'node:assert/strict';

import {
  PHASE,
  createSeededRng,
  auditTileConservation,
  assertNoInformationLeak,
  collectAllTileIds,
} from '../../mahjong-core/index.mjs';

import changsha, {
  PUBLIC_OPTIONS,
  BOT_CONTRACT,
  CHANGSHA_EVALUATOR_VERSION,
  CHANGSHA_LEVEL_MIN,
  CHANGSHA_LEVEL_MAX,
  detectOpeningHuPatterns,
  evaluateChangshaWin,
  resolveChangshaLevel,
  normalizeIntelligence,
  parseChangshaBotProfile,
} from '../index.mjs';

import {
  buildChangshaWallSpec,
  buildSeat0ChangshaWall,
  FIXTURE_OPENING_HU_ALL_PATTERNS,
  FIXTURE_MULTI_RON_AND_BIRDS,
  FIXTURE_ROB_KONG_BIG_WIN,
  FIXTURE_QUANQIUREN_AND_CHOW,
  FIXTURE_HAIDI_LAST_TILE,
  FIXTURE_BOT_INTEL_258,
  FIXTURE_BOT_INTEL_CHOW,
} from './fixtures.mjs';

function findDiscardByCode(actions, code) {
  return actions.find((a) => a.type === 'discard' && a.tile?.code === code);
}

function findActionByPrefix(actions, prefix) {
  return actions.find((a) => a.id.startsWith(prefix));
}

function assertZeroSum(state) {
  const sum = state.players.reduce((acc, p) => acc + p.score, 0);
  assert.equal(sum, 0, `Scores must remain zero-sum, got [${state.players.map((p) => p.score).join(', ')}]`);
}

function assertAllViewsLeakFree(state) {
  for (const viewer of [0, 1, 2, 3, null]) {
    const view = changsha.observe(state, viewer);
    assert.deepEqual(view, JSON.parse(JSON.stringify(view)), `View for ${viewer} must be pure JSON`);
    const leak = assertNoInformationLeak(view, state, viewer);
    assert.equal(leak.ok, true, `Leak for viewer=${viewer}: ${leak.issues.join('; ')}`);
    if (viewer === null) {
      assert.equal(view.hand, null, 'Spectator must not see top-level hand');
      assert.equal(view.drawnTile, null, 'Spectator must not see drawnTile');
      assert.equal(view.changsha.selfOpeningHuEligible, null, 'Spectator must not see private opening-hu eligibility');
      for (const p of view.players) {
        assert.equal(p.hand, null, `Spectator must not see seat ${p.seat} hand`);
        assert.equal(p.drawnTile, null, `Spectator must not see seat ${p.seat} drawnTile`);
      }
    } else {
      for (const p of view.players) {
        if (p.seat !== viewer) {
          assert.equal(p.hand, null, `Seat ${viewer} must not see seat ${p.seat} hand`);
          assert.equal(p.drawnTile, null, `Seat ${viewer} must not see seat ${p.seat} drawnTile`);
        }
      }
    }
  }
}

// ============================================================================
// 1. Contract Metadata, Public Options Guard, 4-Seat Bounds & 108-Tile Deck
// ============================================================================

test('adapter metadata, publicOptions safety guard, botContract parity & seat bounds', () => {
  assert.equal(changsha.id, 'mj-changsha');
  assert.equal(changsha.title, '长沙麻将');
  assert.equal(changsha.minSeats, 4);
  assert.equal(changsha.maxSeats, 4);
  assert.ok(changsha.ruleSummary && changsha.ruleSummary.tileCount === 108);

  // publicOptions strictly excludes wallSpec / seed / deal / dice / tileSet / initialScores
  assert.ok(Array.isArray(changsha.publicOptions));
  assert.deepEqual(changsha.publicOptions, [...PUBLIC_OPTIONS]);
  for (const forbidden of ['wallSpec', 'seed', 'deal', 'dice', 'tileSet', 'initialScores', 'dealer']) {
    assert.ok(
      !changsha.publicOptions.includes(forbidden),
      `publicOptions must NEVER expose "${forbidden}"`,
    );
  }

  // Invalid seat counts rejected (3 / 5 seats)
  assert.throws(() => changsha.create({ seats: 3, rng: createSeededRng(1) }), /4 seats/);
  assert.throws(() => changsha.create({ seats: 5, rng: createSeededRng(1) }), /4 seats/);

  // Invalid public options rejected cleanly
  assert.throws(() => changsha.create({ seats: 4, rng: createSeededRng(1), options: { birdCount: 9 } }), RangeError);
  assert.throws(() => changsha.create({ seats: 4, rng: createSeededRng(1), options: { birdMode: 'invalid' } }), RangeError);
  assert.throws(() => changsha.create({ seats: 4, rng: createSeededRng(1), options: { birdRule: 'invalid' } }), RangeError);
  assert.throws(() => changsha.create({ seats: 4, rng: createSeededRng(1), options: { multiWinMode: 'abort_triple' } }), RangeError);

  // Strictly 108 suited tiles even if caller passes bogus tileSet (zero 7z Red Dragon!)
  const st = changsha.create({
    seats: 4,
    rng: createSeededRng(42),
    options: { tileSet: '112_red_dragon' },
  });
  assert.equal(st.wall.deckSize, 108);
  assert.equal(auditTileConservation(st).ok, true);
  assert.equal(collectAllTileIds(st).length, 108);
  assert.deepEqual(st.config.wildTileCodes, []);
  const allDealtCodes = [
    ...st.wall.liveWall.map((t) => t.code),
    ...st.players.flatMap((p) => [...p.hand, ...(p.drawnTile ? [p.drawnTile] : [])].map((t) => t.code)),
  ];
  assert.ok(
    allDealtCodes.every((c) => c[1] === 'm' || c[1] === 'p' || c[1] === 's'),
    'Changsha deck must contain only suited tiles (no 7z Red Dragon or honors)',
  );

  // botContract matches real signals() keys 1-to-1 and all labels are Chinese strings
  const view0 = changsha.observe(st, 0);
  const legal0 = changsha.legal(st, 0);
  const sigs0 = changsha.signals(view0, legal0);
  assert.deepEqual(Object.keys(sigs0), BOT_CONTRACT.signals);
  assert.deepEqual(changsha.botContract.signals, BOT_CONTRACT.signals);
  for (const key of changsha.botContract.signals) {
    assert.equal(Number.isFinite(sigs0[key]), true, `Signal ${key} must be finite`);
    assert.equal(typeof changsha.botContract.signalLabels[key], 'string');
    assert.ok(changsha.botContract.signalLabels[key].length > 0);
  }
  for (const act of changsha.botContract.actions) {
    assert.equal(typeof changsha.botContract.actionLabels[act], 'string');
    assert.ok(changsha.botContract.actionLabels[act].length > 0);
  }

  // Spectator signals also produce finite values for all keys without throwing
  const specSigs = changsha.signals(changsha.observe(st, null), []);
  assert.deepEqual(Object.keys(specSigs), BOT_CONTRACT.signals);
  for (const [k, v] of Object.entries(specSigs)) {
    assert.equal(Number.isFinite(v), true, `Spectator signal ${k} must be finite`);
  }
});

test('illegal seat, illegal action, post-ended action guards & immutability', () => {
  const wallSpec = buildSeat0ChangshaWall(FIXTURE_BOT_INTEL_258);
  const st = changsha.create({ seats: 4, options: { wallSpec } });
  const beforeJson = JSON.stringify(st);

  assert.equal(st.phase, PHASE.PLAY_TURN);
  assert.deepEqual(changsha.actors(st), [0]);
  assert.throws(() => changsha.apply(st, 1, 'discard:0'), /not an active actor/i);
  assert.throws(() => changsha.apply(st, -1, 'discard:0'), /Invalid seat/i);
  assert.throws(() => changsha.apply(st, 4, 'discard:0'), /Invalid seat/i);
  assert.throws(() => changsha.apply(st, 0, 'tsumo'), /Illegal action/i);
  assert.throws(() => changsha.apply(st, 0, 'nonexistent_action'), /Illegal action/i);
  assert.throws(() => changsha.observe(st, 4), /Invalid observation seat/i);

  const firstDiscard = changsha.legal(st, 0).find((a) => a.type === 'discard');
  const next = changsha.apply(st, 0, firstDiscard.id);
  assert.equal(JSON.stringify(st), beforeJson, 'apply() must never mutate prior state');
  assert.deepEqual(next, JSON.parse(JSON.stringify(next)));
  assert.equal(auditTileConservation(next).ok, true);
});

// ============================================================================
// 2. Opening Small Win (起手小胡): All 4 Patterns, Continuation & Toggle Off
// ============================================================================

test('opening_hu scores all 4 classic patterns, keeps hands intact to continue play, and respects enableOpeningHu toggle', () => {
  const wallSpec = buildChangshaWallSpec(FIXTURE_OPENING_HU_ALL_PATTERNS);

  // Unit verification of detectOpeningHuPatterns
  const p0 = detectOpeningHuPatterns([
    ...FIXTURE_OPENING_HU_ALL_PATTERNS.hands[0],
    FIXTURE_OPENING_HU_ALL_PATTERNS.dealerDraw,
  ]);
  assert.deepEqual(p0.patterns, ['dasixi', 'liuliushun']);
  assert.equal(p0.units, 2);

  // A. enableOpeningHu: true (default)
  let st = changsha.create({ seats: 4, options: { wallSpec, enableOpeningHu: true } });
  assert.equal(st.phase, PHASE.SETUP);
  assert.equal(st.setupPhaseId, 'opening_hu');
  assert.deepEqual(changsha.actors(st), [0, 1, 3]);
  assertAllViewsLeakFree(st);

  // Verify scalar signals & action metadata during opening_hu
  const v0 = changsha.observe(st, 0);
  const l0 = changsha.legal(st, 0);
  assert.equal(l0.length, 2);
  assert.equal(l0[0].id, 'claim_opening_hu');
  assert.equal(l0[0].type, 'opening_hu');
  assert.deepEqual(l0[0].patterns, ['dasixi', 'liuliushun']);
  assert.equal(l0[0].claimUnits, 2);
  assert.equal(l0[0].expectedGain, 18);
  const sigs0 = changsha.signals(v0, l0);
  assert.equal(sigs0.canOpeningHu, 1);
  assert.equal(sigs0.openingHuUnits, 2);

  // Seat 2 must NOT see Seat 0/1/3's un-claimed secret opening-hu patterns
  const v2 = changsha.observe(st, 2);
  assert.equal(v2.changsha.selfOpeningHuEligible, null);
  assert.deepEqual(v2.changsha.openingHuClaims, []);

  // Seat 1 claims 板板胡 + 缺一色 (2 units): dealer pays 6, Seats 2 & 3 each pay 4 -> +14
  st = changsha.apply(st, 1, 'claim_opening_hu');
  assert.equal(st.phase, PHASE.SETUP);
  assert.deepEqual(changsha.actors(st), [0, 3]);
  assert.deepEqual(st.players.map((p) => p.score), [-6, 14, -4, -4]);
  assertZeroSum(st);
  assertAllViewsLeakFree(st);

  // Seat 3 chooses to PASS (keeps secret 缺一色 hidden!)
  st = changsha.apply(st, 3, 'pass_opening_hu');
  assert.equal(st.phase, PHASE.SETUP);
  assert.deepEqual(changsha.actors(st), [0]);
  assert.equal(st.variantState.openingHuClaims.length, 1);
  assertAllViewsLeakFree(st);

  // Seat 0 (Dealer) claims 大四喜 + 六六顺 (2 units): Seats 1, 2, 3 each pay 6 -> +18
  st = changsha.apply(st, 0, 'claim_opening_hu');

  // Hand CONTINUES into normal play_turn from dealer Seat 0 with all hands & 108 tiles intact!
  assert.equal(st.phase, PHASE.PLAY_TURN);
  assert.equal(st.currentSeat, 0);
  assert.equal(changsha.outcome(st), null);
  assert.equal(st.players[0].hand.length, 13);
  assert.ok(st.players[0].drawnTile !== null);
  assert.equal(st.players[1].hand.length, 13);
  assert.deepEqual(st.players.map((p) => p.score), [12, 8, -10, -10]);
  assertZeroSum(st);
  assert.equal(auditTileConservation(st).ok, true);
  assertAllViewsLeakFree(st);

  // Seat 0 can immediately discard and play normally
  const d0 = findDiscardByCode(changsha.legal(st, 0), '6m');
  assert.ok(d0);
  st = changsha.apply(st, 0, d0.id);
  assert.equal(auditTileConservation(st).ok, true);

  // B. Rule-difference contrast: SAME wallSpec with enableOpeningHu: false skips directly to play_turn
  const stOff = changsha.create({ seats: 4, options: { wallSpec, enableOpeningHu: false } });
  assert.equal(stOff.phase, PHASE.PLAY_TURN);
  assert.equal(stOff.currentSeat, 0);
  assert.deepEqual(stOff.players.map((p) => p.score), [0, 0, 0, 0]);
  assert.equal(changsha.signals(changsha.observe(stOff, 0), changsha.legal(stOff, 0)).canOpeningHu, 0);
});

// ============================================================================
// 3. 2/5/8 Pair Rule for Pinghu & Every Big-Win (大胡) Exemption
// ============================================================================

test('Pinghu enforces 2/5/8 pair strictly while 大胡 (将将胡/碰碰胡/清一色/七小对/豪华七小对) bypass 258 pair', () => {
  // 3A. Pinghu with non-258 pair `1m1m` -> REJECTED
  const pingBad = changsha.create({
    seats: 4,
    options: {
      enableOpeningHu: false,
      wallSpec: buildSeat0ChangshaWall({
        seat0Hand: ['1m', '1m', '2m', '3m', '4m', '4p', '5p', '6p', '7s', '8s', '9s', '3s', '4s'],
        dealerDraw: '5s',
      }),
    },
  });
  assert.ok(!changsha.legal(pingBad, 0).some((a) => a.id === 'tsumo'), 'Non-258 pair Pinghu must be rejected');

  // 3B. Same structure with 258 pair `2m2m` -> ACCEPTED as Pinghu
  let pingGood = changsha.create({
    seats: 4,
    options: {
      enableOpeningHu: false,
      birdCount: 0,
      wallSpec: buildSeat0ChangshaWall({
        seat0Hand: ['2m', '2m', '1m', '2m', '3m', '4p', '5p', '6p', '7s', '8s', '9s', '3s', '4s'],
        dealerDraw: '5s',
      }),
    },
  });
  const tsumoPing = changsha.legal(pingGood, 0).find((a) => a.id === 'tsumo');
  assert.ok(tsumoPing, '258 pair Pinghu must be allowed');
  assert.equal(tsumoPing.isBigWin, false);
  assert.deepEqual(tsumoPing.patterns, ['pinghu']);
  pingGood = changsha.apply(pingGood, 0, 'tsumo');
  const outPing = changsha.outcome(pingGood);
  assert.deepEqual(outPing.winners, [0]);
  // Dealer self-draw Pinghu: each non-dealer pays 2 + 1 = 3 -> [+9, -3, -3, -3]
  assert.deepEqual(outPing.scores, [9, -3, -3, -3]);
  assert.equal(outPing.seatResults.length, 4);
  assert.equal(outPing.seatResults[0].isBigWin, false);

  // 3C. 将将胡 (all 14 tiles are 2/5/8, NO standard melds, NO seven pairs!) -> ACCEPTED as 大胡
  let jjh = changsha.create({
    seats: 4,
    options: {
      enableOpeningHu: false,
      birdCount: 0,
      wallSpec: buildSeat0ChangshaWall({
        seat0Hand: ['2m', '2m', '5m', '8m', '8m', '2p', '5p', '5p', '8p', '2s', '2s', '5s', '8s'],
        dealerDraw: '8s',
      }),
    },
  });
  const tsumoJjh = changsha.legal(jjh, 0).find((a) => a.id === 'tsumo');
  assert.ok(tsumoJjh, '将将胡 non-standard shape must be legal');
  assert.equal(tsumoJjh.isBigWin, true);
  assert.deepEqual(tsumoJjh.patterns, ['jiangjianghu']);
  jjh = changsha.apply(jjh, 0, 'tsumo');
  // Dealer self-draw 1 Big Win: each non-dealer pays 6 + 1 = 7 -> [+21, -7, -7, -7]
  assert.deepEqual(changsha.outcome(jjh).scores, [21, -7, -7, -7]);

  // 3D. 碰碰胡 with non-258 pair `1m1m` -> ACCEPTED (大胡免将!)
  let pph = changsha.create({
    seats: 4,
    options: {
      enableOpeningHu: false,
      birdCount: 0,
      wallSpec: buildSeat0ChangshaWall({
        seat0Hand: ['1m', '1m', '3m', '3m', '3m', '4p', '4p', '4p', '7s', '7s', '7s', '9s', '9s'],
        dealerDraw: '9s',
      }),
    },
  });
  const tsumoPph = changsha.legal(pph, 0).find((a) => a.id === 'tsumo');
  assert.ok(tsumoPph && tsumoPph.isBigWin && tsumoPph.bypasses258Pair);
  assert.deepEqual(tsumoPph.patterns, ['pengpenghu']);
  pph = changsha.apply(pph, 0, 'tsumo');
  assert.deepEqual(changsha.outcome(pph).scores, [21, -7, -7, -7]);

  // 3E. 清一色 with non-258 pair `9m9m` -> ACCEPTED (大胡免将!)
  const qys = changsha.create({
    seats: 4,
    options: {
      enableOpeningHu: false,
      birdCount: 0,
      wallSpec: buildSeat0ChangshaWall({
        seat0Hand: ['1m', '2m', '3m', '3m', '4m', '5m', '5m', '6m', '7m', '7m', '8m', '9m', '9m'],
        dealerDraw: '9m',
      }),
    },
  });
  const tsumoQys = changsha.legal(qys, 0).find((a) => a.id === 'tsumo');
  assert.ok(tsumoQys && tsumoQys.isBigWin && tsumoQys.bypasses258Pair);
  assert.deepEqual(tsumoQys.patterns, ['qingyise']);

  // 3F. 豪华七小对 with ZERO 2/5/8 tiles -> ACCEPTED (2 大胡 units -> 12 + 1 = 13 per seat -> +39!)
  let hqxd = changsha.create({
    seats: 4,
    options: {
      enableOpeningHu: false,
      birdCount: 0,
      wallSpec: buildSeat0ChangshaWall({
        seat0Hand: ['1m', '1m', '1m', '1m', '3m', '3m', '4p', '4p', '6p', '6p', '7s', '7s', '9s'],
        dealerDraw: '9s',
      }),
    },
  });
  const tsumoHqxd = changsha.legal(hqxd, 0).find((a) => a.id === 'tsumo');
  assert.ok(tsumoHqxd && tsumoHqxd.isBigWin && tsumoHqxd.bigWinUnits === 2);
  assert.deepEqual(tsumoHqxd.patterns, ['haohua_qixiaodui']);
  hqxd = changsha.apply(hqxd, 0, 'tsumo');
  assert.deepEqual(changsha.outcome(hqxd).scores, [39, -13, -13, -13]);

  // 3G. Stacked Big Wins: 将将胡 + 碰碰胡 = 2 大胡 units -> 13 per seat -> +39
  let stacked = changsha.create({
    seats: 4,
    options: {
      enableOpeningHu: false,
      birdCount: 0,
      wallSpec: buildSeat0ChangshaWall({
        seat0Hand: ['2m', '2m', '2m', '5m', '5m', '5m', '8p', '8p', '8p', '2s', '2s', '2s', '5s'],
        dealerDraw: '5s',
      }),
    },
  });
  const tsumoStacked = changsha.legal(stacked, 0).find((a) => a.id === 'tsumo');
  assert.ok(tsumoStacked && tsumoStacked.bigWinUnits === 2);
  assert.deepEqual(tsumoStacked.patterns, ['jiangjianghu', 'pengpenghu']);
  stacked = changsha.apply(stacked, 0, 'tsumo');
  assert.deepEqual(changsha.outcome(stacked).scores, [39, -13, -13, -13]);
});

test('situational Big Wins (抢杠胡, 杠上开花, 全求人, 海底捞月) bypass 2/5/8 pair & Chow is allowed', () => {
  // 4A. 抢杠胡 (Robbing Added Kong) with non-258 pair `9m9m`
  const robWall = buildChangshaWallSpec(FIXTURE_ROB_KONG_BIG_WIN);
  let rob = changsha.create({ seats: 4, options: { wallSpec: robWall, enableOpeningHu: false, birdCount: 0 } });
  rob = changsha.apply(rob, 0, findDiscardByCode(changsha.legal(rob, 0), '8s').id);
  rob = changsha.apply(rob, 1, findActionByPrefix(changsha.legal(rob, 1), 'pong:').id);
  rob = changsha.apply(rob, 1, findDiscardByCode(changsha.legal(rob, 1), '9p').id);
  rob = changsha.apply(rob, 2, findDiscardByCode(changsha.legal(rob, 2), '9p').id);
  rob = changsha.apply(rob, 3, findDiscardByCode(changsha.legal(rob, 3), '6p').id);
  rob = changsha.apply(rob, 0, findDiscardByCode(changsha.legal(rob, 0), '6p').id);
  const kakan = findActionByPrefix(changsha.legal(rob, 1), 'kakan:');
  assert.ok(kakan, 'Seat 1 must have kakan on 8s');
  rob = changsha.apply(rob, 1, kakan.id);
  assert.equal(rob.phase, PHASE.ROB_KONG_WINDOW);
  assert.deepEqual(changsha.actors(rob), [2]);
  assertAllViewsLeakFree(rob);
  const robAction = changsha.legal(rob, 2).find((a) => a.id === 'ron');
  assert.ok(robAction && robAction.isBigWin && robAction.bypasses258Pair);
  assert.deepEqual(robAction.patterns, ['qiangganghu']);
  rob = changsha.apply(rob, 2, 'ron');
  // Non-dealer Seat 2 robs non-dealer Seat 1: 6 points
  assert.deepEqual(changsha.outcome(rob).winners, [2]);
  assert.deepEqual(changsha.outcome(rob).scores, [0, -6, 6, 0]);
  assert.equal(auditTileConservation(rob).ok, true);

  // 4B. 杠上开花 (Ankan + tail draw) with non-258 pair `9p9p`
  let gskh = changsha.create({
    seats: 4,
    options: {
      enableOpeningHu: false,
      birdCount: 0,
      wallSpec: buildSeat0ChangshaWall({
        seat0Hand: ['1m', '1m', '1m', '3p', '4p', '5p', '7s', '8s', '9s', '4m', '6m', '9p', '9p'],
        dealerDraw: '1m',
        tailDraws: ['5m'],
      }),
    },
  });
  assert.ok(changsha.legal(gskh, 0).some((a) => a.id === 'ankan:1m'));
  gskh = changsha.apply(gskh, 0, 'ankan:1m');
  const gskhTsumo = changsha.legal(gskh, 0).find((a) => a.id === 'tsumo');
  assert.ok(gskhTsumo && gskhTsumo.isBigWin && gskhTsumo.bypasses258Pair);
  assert.deepEqual(gskhTsumo.patterns, ['gangshangkaihua']);
  gskh = changsha.apply(gskh, 0, 'tsumo');
  assert.deepEqual(changsha.outcome(gskh).scores, [21, -7, -7, -7]);
  assert.equal(auditTileConservation(gskh).ok, true);

  // 4C. Chow allowed (distinct from Hunan Red Dragon & Sichuan) + 全求人免将 (non-258 pair `9m9m`)
  const qqrWall = buildChangshaWallSpec(FIXTURE_QUANQIUREN_AND_CHOW);
  let qqr = changsha.create({ seats: 4, options: { wallSpec: qqrWall, enableOpeningHu: false, birdCount: 0 } });
  qqr = changsha.apply(qqr, 0, findDiscardByCode(changsha.legal(qqr, 0), '3m').id);
  const chowAct = findActionByPrefix(changsha.legal(qqr, 1), 'chow:');
  assert.ok(chowAct, 'Changsha MUST allow Chow (distinguishing it from Hunan Red Dragon / Sichuan)');
  assert.equal(chowAct.breaksPengPengHu, true);
  qqr = changsha.apply(qqr, 1, chowAct.id);
  qqr = changsha.apply(qqr, 1, findDiscardByCode(changsha.legal(qqr, 1), '1s').id);

  qqr = changsha.apply(qqr, 2, findDiscardByCode(changsha.legal(qqr, 2), '5p').id);
  qqr = changsha.apply(qqr, 1, findActionByPrefix(changsha.legal(qqr, 1), 'pong:').id);
  qqr = changsha.apply(qqr, 1, findDiscardByCode(changsha.legal(qqr, 1), '2s').id);

  qqr = changsha.apply(qqr, 2, findDiscardByCode(changsha.legal(qqr, 2), '8s').id);
  qqr = changsha.apply(qqr, 1, findActionByPrefix(changsha.legal(qqr, 1), 'pong:').id);
  qqr = changsha.apply(qqr, 1, findDiscardByCode(changsha.legal(qqr, 1), '3s').id);

  qqr = changsha.apply(qqr, 2, findDiscardByCode(changsha.legal(qqr, 2), '4p').id);
  qqr = changsha.apply(qqr, 1, findActionByPrefix(changsha.legal(qqr, 1), 'pong:').id);
  qqr = changsha.apply(qqr, 1, findDiscardByCode(changsha.legal(qqr, 1), '6s').id);

  qqr = changsha.apply(qqr, 2, findDiscardByCode(changsha.legal(qqr, 2), '9m').id);
  const qqrRon = changsha.legal(qqr, 1).find((a) => a.id === 'ron');
  assert.ok(qqrRon && qqrRon.isBigWin && qqrRon.bypasses258Pair);
  assert.deepEqual(qqrRon.patterns, ['quanqiuren']);
  qqr = changsha.apply(qqr, 1, 'ron');
  assert.deepEqual(changsha.outcome(qqr).winners, [1]);
  assert.deepEqual(changsha.outcome(qqr).scores, [0, 6, -6, 0]);
  assert.equal(auditTileConservation(qqr).ok, true);

  // 4D. 海底捞月 (last tile in wall bypasses 258 pair) + last-tile bird boundary
  const hdWall = buildChangshaWallSpec(FIXTURE_HAIDI_LAST_TILE);
  let hd = changsha.create({
    seats: 4,
    options: { wallSpec: hdWall, enableOpeningHu: false, birdCount: 2, birdRule: 'seat_order', birdMode: 'add' },
  });
  while (hd.wall.liveWall.length > 0) {
    if (hd.phase === PHASE.CLAIM_WINDOW) {
      for (const s of changsha.actors(hd)) {
        hd = changsha.apply(hd, s, 'pass');
        if (hd.phase !== PHASE.CLAIM_WINDOW) break;
      }
      continue;
    }
    const actor = changsha.actors(hd)[0];
    const tsumogiri = changsha.legal(hd, actor).find((a) => a.type === 'discard' && a.isTsumogiri);
    assert.ok(tsumogiri);
    hd = changsha.apply(hd, actor, tsumogiri.id);
  }
  assert.equal(hd.wall.liveWall.length, 0);
  assert.equal(hd.currentSeat, 3);
  const hdTsumo = changsha.legal(hd, 3).find((a) => a.id === 'tsumo');
  assert.ok(hdTsumo && hdTsumo.isBigWin && hdTsumo.bypasses258Pair);
  assert.deepEqual(hdTsumo.patterns, ['haidilaoyue']);
  hd = changsha.apply(hd, 3, 'tsumo');
  const hdOut = changsha.outcome(hd);
  assert.deepEqual(hdOut.winners, [3]);
  assert.equal(hdOut.changsha.birdSource, 'last_tile');
  assert.equal(hdOut.changsha.birds.length, 1);
  assert.equal(hdOut.changsha.birds[0].tile.code, '4s');
  // 4s -> offset 3 from anchor 3 -> targetSeat 2 (hits Seat 2 only): [-7, -6, -8, +21]
  assert.deepEqual(hdOut.scores, [-7, -6, -8, 21]);
  assertAllViewsLeakFree(hd);
  assert.equal(auditTileConservation(hd).ok, true);
});

// ============================================================================
// 4. Multi-Ron (一炮多响), Bird Modes (扎鸟) & Rule-Difference Contrasts
// ============================================================================

test('multi-Ron (一炮双响) and bird modes (off / seat_order+add / seat_order+double / 159 / head_bump) compute exact zero-sum scores', () => {
  const wallSpec = buildChangshaWallSpec(FIXTURE_MULTI_RON_AND_BIRDS);

  function runMultiRon(opts) {
    let st = changsha.create({
      seats: 4,
      options: { wallSpec, enableOpeningHu: false, ...opts },
    });
    st = changsha.apply(st, 0, findDiscardByCode(changsha.legal(st, 0), '5m').id);
    assert.equal(st.phase, PHASE.CLAIM_WINDOW);
    assert.deepEqual(changsha.actors(st).sort(), [1, 2]);
    // Submit Seat 2 first to verify order-independence
    st = changsha.apply(st, 2, 'ron');
    st = changsha.apply(st, 1, 'ron');
    assert.equal(st.phase, PHASE.ENDED);
    assertZeroSum(st);
    assert.equal(auditTileConservation(st).ok, true);
    assertAllViewsLeakFree(st);
    return changsha.outcome(st);
  }

  // 1. No birds
  const outNoBirds = runMultiRon({ birdCount: 0 });
  assert.deepEqual(outNoBirds.winners, [1, 2]);
  assert.deepEqual(outNoBirds.scores, [-9, 2, 7, 0]);

  // 2. seat_order + add (2 birds: 5s -> seat 0 payer, 3p -> seat 2 winner)
  const outSeatAdd = runMultiRon({ birdCount: 2, birdRule: 'seat_order', birdMode: 'add' });
  assert.deepEqual(outSeatAdd.winners, [1, 2]);
  assert.deepEqual(outSeatAdd.scores, [-15, 4, 11, 0]);
  assert.equal(outSeatAdd.changsha.birdAnchorSeat, 0);
  assert.equal(outSeatAdd.seatResults[0].winBaseDelta, -9);
  assert.equal(outSeatAdd.seatResults[0].birdDelta, -6);
  assert.equal(outSeatAdd.seatResults[2].winBaseDelta, 7);
  assert.equal(outSeatAdd.seatResults[2].birdDelta, 4);

  // 3. seat_order + double (same 2 birds: S1 2*2=4, S2 7*4=28)
  const outSeatDouble = runMultiRon({ birdCount: 2, birdRule: 'seat_order', birdMode: 'double' });
  assert.deepEqual(outSeatDouble.winners, [1, 2]);
  assert.deepEqual(outSeatDouble.scores, [-32, 4, 28, 0]);

  // 4. 159 rule + add (5s hits both winners, 3p misses)
  const out159 = runMultiRon({ birdCount: 2, birdRule: '159', birdMode: 'add' });
  assert.deepEqual(out159.winners, [1, 2]);
  assert.deepEqual(out159.scores, [-13, 4, 9, 0]);

  // 5. head_bump mode (头跳截胡: only closest seat 1 wins; anchor = 1; 5s hits seat 1, 3p hits seat 3)
  const outHeadBump = runMultiRon({
    birdCount: 2,
    birdRule: 'seat_order',
    birdMode: 'add',
    multiWinMode: 'head_bump',
  });
  assert.deepEqual(outHeadBump.winners, [1]);
  assert.deepEqual(outHeadBump.scores, [-4, 4, 0, 0]);
  assert.equal(outHeadBump.changsha.birdAnchorSeat, 1);

  // 6. Opening-hu + Multi-Ron + Birds combined (Seat 2 has 六六顺 in FIXTURE_MULTI_RON_AND_BIRDS!)
  let combined = changsha.create({
    seats: 4,
    options: { wallSpec, enableOpeningHu: true, birdCount: 2, birdRule: 'seat_order', birdMode: 'add' },
  });
  assert.equal(combined.phase, PHASE.SETUP);
  assert.deepEqual(changsha.actors(combined), [2]);
  combined = changsha.apply(combined, 2, 'claim_opening_hu');
  // Opening hu for Seat 2 (1 unit): [-3, -2, +7, -2]
  assert.deepEqual(combined.players.map((p) => p.score), [-3, -2, 7, -2]);
  combined = changsha.apply(combined, 0, findDiscardByCode(changsha.legal(combined, 0), '5m').id);
  combined = changsha.apply(combined, 1, 'ron');
  combined = changsha.apply(combined, 2, 'ron');
  const outCombined = changsha.outcome(combined);
  // Total scores = opening [-3, -2, +7, -2] + win+bird [-15, +4, +11, 0] = [-18, +2, +18, -2]
  assert.deepEqual(outCombined.scores, [-18, 2, 18, -2]);
  assert.equal(outCombined.seatResults[2].openingHuDelta, 7);
  assert.equal(outCombined.seatResults[2].winBaseDelta, 7);
  assert.equal(outCombined.seatResults[2].birdDelta, 4);
  assert.equal(outCombined.seatResults[2].delta, 18);
  assertZeroSum(combined);
});

// ============================================================================
// 5. Numeric Bot Intelligence Mapping, Scalar Signals & Action Metadata
// ============================================================================

test('numeric Bot intelligence (strict integer 1..10) maps monotonically to search/behavior budget and real Changsha decisions without reading opponent hands', () => {
  // 1. Strict integer 1..10 monotonicity: 1 lowest, 10 highest, 3 < 4, 5 < 6, every step monotonic
  assert.equal(CHANGSHA_LEVEL_MIN, 1);
  assert.equal(CHANGSHA_LEVEL_MAX, 10);
  const profiles = [];
  for (let lvl = 1; lvl <= 10; lvl += 1) {
    assert.equal(resolveChangshaLevel(lvl), lvl);
    assert.equal(resolveChangshaLevel({ intelligence: lvl }), lvl);
    assert.equal(resolveChangshaLevel({ level: lvl }), lvl);
    assert.equal(resolveChangshaLevel({ strategy: { intelligence: lvl } }), lvl);
    profiles.push(parseChangshaBotProfile(lvl));
  }
  assert.equal(profiles[0].intelligence, 0, 'Level 1 must be lowest');
  assert.equal(profiles[9].intelligence, 1, 'Level 10 must be highest');
  for (let i = 0; i < 9; i += 1) {
    const lo = profiles[i];
    const hi = profiles[i + 1];
    assert.ok(lo.intelligence < hi.intelligence, `level ${lo.level} < ${hi.level} intelligence`);
    assert.ok(lo.searchDepth <= hi.searchDepth, `level ${lo.level} <= ${hi.level} searchDepth`);
    assert.ok(lo.candidateBudget < hi.candidateBudget, `level ${lo.level} < ${hi.level} candidateBudget`);
    assert.ok(lo.claimSearchBudget < hi.claimSearchBudget, `level ${lo.level} < ${hi.level} claimSearchBudget`);
    assert.ok(lo.ukeireWeight < hi.ukeireWeight, `level ${lo.level} < ${hi.level} ukeireWeight`);
    assert.ok(lo.pair258Weight <= hi.pair258Weight, `level ${lo.level} <= ${hi.level} pair258Weight`);
    assert.ok(lo.validWaitWeight <= hi.validWaitWeight, `level ${lo.level} <= ${hi.level} validWaitWeight`);
    assert.ok(lo.bigWinWeight <= hi.bigWinWeight, `level ${lo.level} <= ${hi.level} bigWinWeight`);
    assert.ok(lo.defenseWeight <= hi.defenseWeight, `level ${lo.level} <= ${hi.level} defenseWeight`);
    assert.ok(lo.callDiscipline < hi.callDiscipline, `level ${lo.level} < ${hi.level} callDiscipline`);
  }
  assert.ok(normalizeIntelligence(3) < normalizeIntelligence(4), 'level 3 must not be stronger than level 4');
  assert.ok(normalizeIntelligence(5) < normalizeIntelligence(6), 'level 5 must not be stronger than level 6');
  assert.ok(normalizeIntelligence('easy') < normalizeIntelligence('normal'));
  assert.ok(normalizeIntelligence('normal') < normalizeIntelligence('hard'));
  assert.ok(normalizeIntelligence('hard') < normalizeIntelligence('expert'));

  // 2. Eliminate numeric multi-scale ambiguity: bare numbers & strategy.intelligence only accept integer 1..10;
  //    extended scales are accepted ONLY via explicit unambiguous fields (intelligenceRatio, intelligencePercent, tier5).
  for (const invalid of [0, 0.1, 0.5, 0.9, 3.5, 11, 50, 90, 100, Number.NaN]) {
    assert.throws(() => normalizeIntelligence(invalid), RangeError);
    assert.throws(() => parseChangshaBotProfile({ intelligence: invalid }), RangeError);
    assert.throws(() => parseChangshaBotProfile({ level: invalid }), RangeError);
  }
  assert.equal(resolveChangshaLevel({ intelligenceRatio: 0 }), 1);
  assert.equal(resolveChangshaLevel({ intelligenceRatio: 1 }), 10);
  assert.ok(
    normalizeIntelligence({ intelligenceRatio: 0.1 }) <
      normalizeIntelligence({ intelligenceRatio: 0.9 }),
  );
  assert.equal(resolveChangshaLevel({ intelligencePercent: 0 }), 1);
  assert.equal(resolveChangshaLevel({ intelligencePercent: 100 }), 10);
  assert.ok(
    normalizeIntelligence({ intelligencePercent: 10 }) <
      normalizeIntelligence({ intelligencePercent: 90 }),
  );
  assert.equal(resolveChangshaLevel({ tier5: 1 }), 1);
  assert.equal(resolveChangshaLevel({ tier5: 5 }), 10);
  assert.ok(normalizeIntelligence({ tier5: 2 }) < normalizeIntelligence({ tier5: 4 }));
  assert.throws(() => resolveChangshaLevel({ intelligenceRatio: 1.5 }), RangeError);
  assert.throws(() => resolveChangshaLevel({ intelligencePercent: 120 }), RangeError);
  assert.throws(() => resolveChangshaLevel({ tier5: 6 }), RangeError);

  // 5A. 258-pair preservation contrast on FIXTURE_BOT_INTEL_258:
  // Seat 0 holds 1m 1m 2m 3m 4m 5m 5m 6m | 4p 5p 6p | 7s 8s 9s (no Big Win exemption).
  // - Discard 5m: breaks last 258 pair (5m5m), 3 raw waits (1m/4m/7m, 9 visible tiles), 0 Changsha-legal waits.
  // - Discard 2m: keeps 5m5m superficially, 2 raw waits (4m/7m, 7 visible tiles), 0 Changsha-legal waits.
  // - Discard 1m (wait 5m, 2 visible tiles) or 6m (wait 1m, 2 visible tiles): legal Changsha 258-pair tenpai!
  const wall258 = buildSeat0ChangshaWall(FIXTURE_BOT_INTEL_258);
  const st258 = changsha.create({ seats: 4, options: { wallSpec: wall258 } });
  const view258 = changsha.observe(st258, 0);
  const legal258 = changsha.legal(st258, 0);
  assertAllViewsLeakFree(st258);

  // Action metadata reflects Changsha 258-pair awareness
  const discard5m = findDiscardByCode(legal258, '5m');
  assert.equal(discard5m.is258, true);
  assert.equal(discard5m.breaksLast258Pair, true);
  assert.equal(discard5m.changshaTag, 'break_258_pair');

  const sigs258 = changsha.signals(view258, legal258);
  assert.equal(sigs258.pair258Count, 1);
  assert.ok(sigs258.tile258Count >= 4);

  const lowChoice = changsha.bot(view258, legal258, { intelligence: 1 });
  const lowChoiceNum = changsha.bot(view258, legal258, 1);
  const midChoice = changsha.bot(view258, legal258, { intelligence: 3 });
  const highChoice = changsha.bot(view258, legal258, { intelligence: 10 });
  const highChoiceNum = changsha.bot(view258, legal258, 10);
  assert.equal(lowChoice, lowChoiceNum, 'Object {intelligence:1} and numeric 1 must agree');
  assert.equal(highChoice, highChoiceNum, 'Object {intelligence:10} and numeric 10 must agree');
  assert.notEqual(lowChoice, highChoice, 'Actual integer levels 1 and 10 must choose differently on 258 trap');

  const lowAct = legal258.find((a) => a.id === lowChoice);
  const midAct = legal258.find((a) => a.id === midChoice);
  const highAct = legal258.find((a) => a.id === highChoice);
  assert.equal(
    lowAct.tile.code,
    '5m',
    'Level 1 naturally falls into widest dead non-258 tenpai trap (discarding 5m for 1m/4m/7m raw waits)',
  );
  assert.equal(
    midAct.tile.code,
    '2m',
    'Level 3 avoids breaking 5m5m pair but still falls into subtler 2m dead non-258 tenpai trap',
  );
  assert.ok(
    highAct.tile.code === '1m' || highAct.tile.code === '6m',
    `Level 10 must keep a Changsha-legal 258-pair wait, got ${highAct.tile.code}`,
  );
  const lvl4Act = legal258.find((a) => a.id === changsha.bot(view258, legal258, 4));
  const lvl6Act = legal258.find((a) => a.id === changsha.bot(view258, legal258, 6));
  assert.equal(lvl4Act.tile.code, '2m');
  assert.ok(lvl6Act.tile.code === '1m' || lvl6Act.tile.code === '6m');

  // 5B. Claim-window contrast: Chow breaks 碰碰胡 Big Win
  const wallChow = buildChangshaWallSpec(FIXTURE_BOT_INTEL_CHOW);
  let stChow = changsha.create({ seats: 4, options: { wallSpec: wallChow, enableOpeningHu: false } });
  stChow = changsha.apply(stChow, 0, findDiscardByCode(changsha.legal(stChow, 0), '7m').id);
  assert.equal(stChow.phase, PHASE.CLAIM_WINDOW);
  assert.deepEqual(changsha.actors(stChow), [1]);

  const view1 = changsha.observe(stChow, 1);
  const legal1 = changsha.legal(stChow, 1);
  assert.equal(view1.players[0].hand, null, 'Bot view must never contain opponents hands');
  const lowClaim = changsha.bot(view1, legal1, { intelligence: 2 });
  const highClaim = changsha.bot(view1, legal1, { intelligence: 9 });
  assert.notEqual(lowClaim, highClaim, 'Actual levels 2 and 9 must differ on Chow vs 碰碰胡');
  assert.ok(lowClaim.startsWith('chow:'), `Low-level bot (2) should greedily take Chow, got ${lowClaim}`);
  assert.equal(highClaim, 'pass', `High-level bot (9) should pass Chow to preserve 碰碰胡, got ${highClaim}`);
});

test('variant-owned evaluate() returns stable Changsha evaluatorVersion/version and honest uncalibrated output for empty and non-empty legal actions', () => {
  const wall258 = buildSeat0ChangshaWall(FIXTURE_BOT_INTEL_258);
  const st258 = changsha.create({ seats: 4, options: { wallSpec: wall258 } });
  const view258 = changsha.observe(st258, 0);
  const legal258 = changsha.legal(st258, 0);

  // Stable variant-specific evaluator version (distinct from generic library version)
  assert.equal(typeof CHANGSHA_EVALUATOR_VERSION, 'string');
  assert.ok(CHANGSHA_EVALUATOR_VERSION.startsWith('mj-changsha-'));
  assert.notEqual(CHANGSHA_EVALUATOR_VERSION, '1.0.0');

  // 1. Empty legalActions list
  const emptyEval = changsha.evaluate(view258, []);
  assert.deepEqual(emptyEval, JSON.parse(JSON.stringify(emptyEval)), 'Empty evaluate result must be pure JSON');
  assert.equal(emptyEval.evaluatorVersion, CHANGSHA_EVALUATOR_VERSION);
  assert.equal(emptyEval.version, CHANGSHA_EVALUATOR_VERSION);
  assert.equal(emptyEval.metric, 'expected_utility');
  assert.equal(emptyEval.calibrated, false, 'Numeric analysis must honestly report calibrated: false');
  assert.equal(emptyEval.level, 10);
  assert.equal(emptyEval.samples, 0);
  assert.deepEqual(emptyEval.values, {});
  assert.equal(emptyEval.bestAction, null);

  const emptyLvl3 = changsha.evaluate(view258, [], { level: 3 });
  assert.equal(emptyLvl3.evaluatorVersion, CHANGSHA_EVALUATOR_VERSION);
  assert.equal(emptyLvl3.version, CHANGSHA_EVALUATOR_VERSION);
  assert.equal(emptyLvl3.calibrated, false);
  assert.equal(emptyLvl3.level, 3);

  // 2. Non-empty legalActions list comparing actual levels 1 and 10
  const evalHigh = changsha.evaluate(view258, legal258, { intelligence: 10 });
  const evalLow = changsha.evaluate(view258, legal258, { intelligence: 1 });
  assert.deepEqual(evalHigh, JSON.parse(JSON.stringify(evalHigh)));
  assert.equal(evalHigh.evaluatorVersion, CHANGSHA_EVALUATOR_VERSION);
  assert.equal(evalHigh.version, CHANGSHA_EVALUATOR_VERSION);
  assert.equal(evalHigh.calibrated, false);
  assert.equal(evalHigh.metric, 'expected_utility');
  assert.equal(evalHigh.level, 10);
  assert.equal(evalHigh.samples, legal258.length);
  assert.equal(evalHigh.bestAction, changsha.bot(view258, legal258, 10));

  assert.equal(evalLow.evaluatorVersion, CHANGSHA_EVALUATOR_VERSION);
  assert.equal(evalLow.version, CHANGSHA_EVALUATOR_VERSION);
  assert.equal(evalLow.calibrated, false);
  assert.equal(evalLow.level, 1);
  assert.equal(evalLow.bestAction, changsha.bot(view258, legal258, 1));
  assert.notEqual(evalLow.bestAction, evalHigh.bestAction);

  const bestVal = evalHigh.values[evalHigh.bestAction];
  for (const act of legal258) {
    const v = evalHigh.values[act.id];
    assert.ok(typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 1, `Invalid eval value ${v}`);
    assert.ok(bestVal >= v, `bestAction value ${bestVal} must be >= ${v}`);
  }

  // Invalid numeric scale rejected consistently
  assert.throws(() => changsha.evaluate(view258, legal258, { intelligence: 90 }), RangeError);
  assert.throws(() => changsha.evaluate(view258, [], { level: 0.5 }), RangeError);
});

// ============================================================================
// 6. Full End-to-End Playthroughs (PVE & Full 4-Bot), Replay Stability & Leaks
// ============================================================================

test('full PVE (human seat 0 + 3 bots) and full 4-Bot games run create -> actors -> legal -> observe -> apply -> outcome with deterministic replay', () => {
  const runs = [
    {
      name: 'PVE Seat 0 scripted human + 3 mixed-intelligence bots (openingHu ON)',
      seed: 20261201,
      pveSeat0: true,
      options: { enableOpeningHu: true, birdCount: 2, birdRule: 'seat_order', birdMode: 'add' },
      profiles: [null, { intelligence: 2 }, { intelligence: 6 }, { intelligence: 10 }],
    },
    {
      name: 'Full 4-Bot game seed 20261202 (birdCount 4, birdMode double)',
      seed: 20261202,
      pveSeat0: false,
      options: { enableOpeningHu: true, birdCount: 4, birdRule: 'seat_order', birdMode: 'double' },
      profiles: [{ intelligence: 1 }, { intelligence: 5 }, { intelligence: 8 }, { intelligence: 10 }],
    },
    {
      name: 'Full 4-Bot game seed 20261203 (openingHu OFF, 159 birds)',
      seed: 20261203,
      pveSeat0: false,
      options: { enableOpeningHu: false, birdCount: 2, birdRule: '159', birdMode: 'add' },
      profiles: [1, 4, 7, 10],
    },
    {
      name: 'Full 4-Bot game seed 20261204 (head_bump, basePoint 2)',
      seed: 20261204,
      pveSeat0: false,
      options: { enableOpeningHu: true, birdCount: 2, multiWinMode: 'head_bump', basePoint: 2 },
      profiles: ['easy', 'normal', 'hard', 'expert'],
    },
  ];

  for (const run of runs) {
    let state = changsha.create({
      seats: 4,
      rng: createSeededRng(run.seed),
      options: run.options,
    });
    const transcript = [];
    let steps = 0;

    while (changsha.outcome(state) === null) {
      const acting = changsha.actors(state);
      assert.ok(acting.length > 0, `${run.name}: non-ended state must have actors`);
      const seat = acting[0];
      const legal = changsha.legal(state, seat);
      assert.ok(legal.length > 0, `${run.name}: actor ${seat} must have legal actions`);

      const view = changsha.observe(state, seat);
      const leak = assertNoInformationLeak(view, state, seat);
      assert.equal(leak.ok, true, `${run.name} step ${steps}: ${leak.issues.join('; ')}`);

      // Periodically verify spectator view, signals, and evaluate
      if (steps % 12 === 0) {
        assertAllViewsLeakFree(state);
        const sigs = changsha.signals(view, legal);
        assert.deepEqual(Object.keys(sigs), BOT_CONTRACT.signals);
        for (const [k, v] of Object.entries(sigs)) {
          assert.equal(Number.isFinite(v), true, `${run.name} signal ${k} must be finite`);
        }
        const ev = changsha.evaluate(view, legal, { intelligence: 9 });
        assert.equal(ev.evaluatorVersion, CHANGSHA_EVALUATOR_VERSION);
        assert.equal(ev.version, CHANGSHA_EVALUATOR_VERSION);
        assert.equal(ev.calibrated, false);
        assert.equal(ev.samples, legal.length);
      }

      let chosenId;
      if (run.pveSeat0 && seat === 0) {
        // Scripted human policy: take win or opening_hu if available, otherwise discard first non-258 tile or first legal action
        const winAct = legal.find((a) => a.type === 'tsumo' || a.type === 'ron' || a.type === 'opening_hu');
        const safeDiscard = legal.find((a) => a.type === 'discard' && !a.breaksLast258Pair);
        const passAct = legal.find((a) => a.type === 'pass');
        chosenId = (winAct || safeDiscard || passAct || legal[0]).id;
      } else {
        chosenId = changsha.bot(view, legal, run.profiles[seat]);
      }

      assert.ok(
        legal.some((a) => a.id === chosenId),
        `${run.name}: selected illegal action "${chosenId}"`,
      );

      state = changsha.apply(state, seat, chosenId);
      transcript.push({ seat, actionId: chosenId });
      steps += 1;

      assert.equal(auditTileConservation(state).ok, true, `${run.name} step ${steps}: conservation violated`);
      assertZeroSum(state);
      assert.ok(steps < 400, `${run.name}: exceeded step safety bound`);
    }

    const finalOutcome = changsha.outcome(state);
    assert.ok(finalOutcome !== null);
    assert.deepEqual(changsha.actors(state), []);
    assert.equal(finalOutcome.scores.length, 4);
    assert.equal(finalOutcome.seatResults.length, 4);
    assert.equal(typeof finalOutcome.reason, 'string');
    assert.throws(() => changsha.apply(state, 0, 'pass'), /ended/i);

    // Every seatResult's component deltas sum to its total delta
    for (const sr of finalOutcome.seatResults) {
      assert.equal(
        sr.openingHuDelta + sr.winBaseDelta + sr.birdDelta,
        sr.delta,
        `${run.name} seat ${sr.seat} breakdown must sum to delta`,
      );
      assert.equal(sr.score, finalOutcome.scores[sr.seat]);
    }
    assertAllViewsLeakFree(state);

    // Exact deterministic replay verification with identical seed & action transcript
    let replay = changsha.create({
      seats: 4,
      rng: createSeededRng(run.seed),
      options: run.options,
    });
    for (const step of transcript) {
      replay = changsha.apply(replay, step.seat, step.actionId);
    }
    assert.deepEqual(changsha.outcome(replay), finalOutcome, `${run.name}: replay outcome mismatch`);
    assert.deepEqual(replay, state, `${run.name}: replay final state mismatch`);
  }
});

test('evaluateChangshaWin enforces pass-win lock (过水不胡) within same cycle', () => {
  const resLocked = evaluateChangshaWin({
    config: { enablePassWinLock: true, enableHaiDi: true },
    winType: 'ron',
    winTile: { code: '5m' },
    handTiles: ['1m', '2m', '3m', '4m', '5m', '6m', '4p', '5p', '6p', '7s', '8s', '9s', '2p', '2p'],
    melds: [],
    structural: {
      isWin: true,
      shapes: ['standard'],
      standardDecomps: [
        {
          shape: 'standard',
          pair: { code: '2p', wildUsed: 0 },
          has258Pair: true,
          melds: [
            { type: 'chow', codes: ['1m', '2m', '3m'] },
            { type: 'chow', codes: ['4m', '5m', '6m'] },
            { type: 'chow', codes: ['4p', '5p', '6p'] },
            { type: 'chow', codes: ['7s', '8s', '9s'] },
          ],
        },
      ],
      sevenPairs: null,
      thirteenOrphans: null,
      customShapes: [],
    },
    passedWinTiles: ['5m'],
  });
  assert.equal(resLocked.ok, false);
  assert.match(resLocked.reason, /过水不胡/);
});
