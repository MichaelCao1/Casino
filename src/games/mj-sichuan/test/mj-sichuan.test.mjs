import test from 'node:test';
import assert from 'node:assert/strict';

import mjSichuan, {
  SICHUAN_RULE_VERSION,
  SICHUAN_EVALUATOR_VERSION,
  PUBLIC_OPTIONS,
  BOT_CONTRACT,
  normalizeIntelligence,
  analyzeSichuanBotDecision,
  evaluateSichuanHand,
  findSichuanWaits,
  countRoots,
} from '../index.mjs';

import {
  PHASE,
  MELD_TYPE,
  createSeededRng,
  auditTileConservation,
  assertNoInformationLeak,
  checkWin,
} from '../../mahjong-core/index.mjs';

import {
  buildSichuanWallSpec,
  buildSeat0SichuanWall,
  FIXTURE_FULL_BLOODY_CHAJIAO,
  FIXTURE_THREE_WINNERS_END,
  FIXTURE_GANG_SHANG_PAO_TRANSFER,
  FIXTURE_DIAN_GANG_HUA,
  FIXTURE_DOUBLE_RON,
  FIXTURE_ROB_KONG,
  FIXTURE_BOT_INTEL_SEVEN_PAIRS,
  FIXTURE_BOT_INTEL_UKEIRE,
  FIXTURE_FORCE_VOID_PROGRESSION,
  FIXTURE_FAN_CAP_QINGLONG_QIDUI,
} from './fixtures.mjs';

function sumScores(scores) {
  return scores.reduce((a, b) => a + b, 0);
}

function assertInvariants(state, expectedScoreSum = 0, label = '') {
  const tileAudit = auditTileConservation(state);
  assert.equal(
    tileAudit.ok,
    true,
    `${label}: tile conservation failed: ${JSON.stringify(tileAudit)}`,
  );
  const scores = state.players.map((p) => p.score);
  assert.equal(
    sumScores(scores),
    expectedScoreSum,
    `${label}: score conservation failed, scores=${JSON.stringify(scores)}`,
  );
}

function assertAllViewsZeroLeak(state, label = '') {
  for (const viewer of [0, 1, 2, 3, null]) {
    const view = mjSichuan.observe(state, viewer);
    assert.deepEqual(view, JSON.parse(JSON.stringify(view)), `${label}: view JSON round-trip`);
    const audit = assertNoInformationLeak(view, state, viewer);
    assert.equal(
      audit.ok,
      true,
      `${label}: info leak for viewer=${String(viewer)}: ${audit.issues.join('; ')}`,
    );
    if (viewer === null) {
      assert.equal(view.hand, null, `${label}: spectator hand must be null`);
      assert.equal(view.drawnTile, null, `${label}: spectator drawnTile must be null`);
      for (const p of view.players) {
        assert.equal(p.hand, null);
        assert.equal(p.drawnTile, null);
        assert.equal(p.pendingSwapTiles, null);
        assert.equal(p.swapReceipt, null);
      }
    }
  }
}

function findDiscardByCode(legalActions, code) {
  return legalActions.find((a) => a.type === 'discard' && a.tile?.code === code);
}

function findActionByPrefix(legalActions, prefix) {
  return legalActions.find((a) => a.id.startsWith(prefix));
}

function runDingQue(state, voidSuits) {
  let st = state;
  assert.equal(st.phase, PHASE.SETUP);
  assert.equal(st.setupPhaseId, 'ding_que');
  for (let s = 0; s < 4; s += 1) {
    st = mjSichuan.apply(st, s, `void:${voidSuits[s]}`);
  }
  assert.equal(st.phase, PHASE.PLAY_TURN);
  return st;
}

// ============================================================================
// 1. Plugin Contract, Safe `publicOptions`, `botContract`, Seat & Illegal Guards
// ============================================================================

test('plugin exposes safe publicOptions, exact botContract, and rejects invalid seats/actions/options', () => {
  assert.equal(mjSichuan.id, 'mj-sichuan');
  assert.equal(mjSichuan.minSeats, 4);
  assert.equal(mjSichuan.maxSeats, 4);
  assert.equal(mjSichuan.rulesVersion, SICHUAN_RULE_VERSION);
  assert.equal(mjSichuan.evaluatorVersion, SICHUAN_EVALUATOR_VERSION);
  assert.ok(mjSichuan.ruleSummary && typeof mjSichuan.ruleSummary.name === 'string');

  // Strict security check: publicOptions must NEVER expose wallSpec/seed/deal/dice/dealer/initialScores
  const forbiddenPublic = ['wallSpec', 'seed', 'deal', 'dice', 'dealer', 'initialScores', 'tileSet'];
  assert.ok(Array.isArray(mjSichuan.publicOptions) && mjSichuan.publicOptions.length > 0);
  for (const key of forbiddenPublic) {
    assert.ok(
      !mjSichuan.publicOptions.includes(key),
      `Forbidden internal option "${key}" must not appear in publicOptions`,
    );
  }
  assert.deepEqual(mjSichuan.publicOptions, PUBLIC_OPTIONS);

  // Bot contract structure & completeness
  assert.deepEqual(mjSichuan.botContract, BOT_CONTRACT);
  for (const sig of mjSichuan.botContract.signals) {
    assert.equal(typeof mjSichuan.botContract.signalLabels[sig], 'string');
  }
  for (const act of mjSichuan.botContract.actions) {
    assert.equal(typeof mjSichuan.botContract.actionLabels[act], 'string');
  }

  // Reject 3 / 5 seats
  assert.throws(() => mjSichuan.create({ seats: 3, rng: createSeededRng(1) }), /4 seats/);
  assert.throws(() => mjSichuan.create({ seats: 5, rng: createSeededRng(1) }), /4 seats/);

  // Reject invalid safe option values
  assert.throws(
    () => mjSichuan.create({ seats: 4, rng: createSeededRng(1), options: { basePoints: 0 } }),
    /basePoints/i,
  );
  assert.throws(
    () => mjSichuan.create({ seats: 4, rng: createSeededRng(1), options: { maxFan: 12 } }),
    /maxFan/i,
  );
  assert.throws(
    () => mjSichuan.create({ seats: 4, rng: createSeededRng(1), options: { swapDirection: 'random_bad' } }),
    /swapDirection/i,
  );
  assert.throws(
    () => mjSichuan.create({ seats: 4, rng: createSeededRng(1), options: { zimoBonusMode: 'bad' } }),
    /zimoBonusMode/i,
  );

  // Illegal seat / action / immutability checks
  const st0 = mjSichuan.create({ seats: 4, rng: createSeededRng(42) });
  assert.deepEqual(st0, JSON.parse(JSON.stringify(st0)));
  assertInvariants(st0, 0, 'initial');
  assertAllViewsZeroLeak(st0, 'initial');

  const snapshotBefore = JSON.stringify(st0);
  assert.throws(() => mjSichuan.apply(st0, -1, 'void:m'), /Invalid seat/i);
  assert.throws(() => mjSichuan.apply(st0, 4, 'void:m'), /Invalid seat/i);
  assert.throws(() => mjSichuan.apply(st0, 0, 'illegal_action_id'), /Illegal action/i);
  assert.throws(() => mjSichuan.apply(st0, 0, 'void:m'), /Illegal action/i);
  assert.equal(JSON.stringify(st0), snapshotBefore, 'apply must never mutate state on error');

  // Verify signals() matches botContract.signals 1-to-1
  const v0 = mjSichuan.observe(st0, 0);
  const l0 = mjSichuan.legal(st0, 0);
  const sigs = mjSichuan.signals(v0, l0);
  assert.deepEqual(Object.keys(sigs), [...mjSichuan.botContract.signals]);
  for (const [k, v] of Object.entries(sigs)) {
    assert.equal(Number.isFinite(v), true, `Signal ${k} must be finite`);
  }
});

// ============================================================================
// 2. Simultaneous Secret Swap Three & Ding Que + Full Golden Bloody Battle + 查叫/查花猪/退税
// ============================================================================

test('golden full lifecycle: secret swap_three -> secret ding_que -> 1st Hu continues -> ankan -> 查花猪/查大叫/退税 with strict conservation', () => {
  const wallSpec = buildSichuanWallSpec(FIXTURE_FULL_BLOODY_CHAJIAO);
  let st = mjSichuan.create({
    seats: 4,
    options: {
      wallSpec,
      swapThree: true,
      swapDirection: 'counterclockwise',
    },
  });

  // Phase 1: Simultaneous secret Swap Three (all 4 seats can submit in any order)
  assert.equal(st.phase, PHASE.SETUP);
  assert.equal(st.setupPhaseId, 'swap_three');
  assert.deepEqual(mjSichuan.actors(st), [0, 1, 2, 3]);

  // Verify Seat 0's swap picks stay private until all 4 seats submit 3 tiles
  for (const code of FIXTURE_FULL_BLOODY_CHAJIAO.swapPicks[0]) {
    const pick = mjSichuan.legal(st, 0).find((a) => a.type === 'swap_pick' && a.tile.code === code);
    assert.ok(pick, `Seat 0 must be able to pick ${code} for swap_three`);
    assert.equal(pick.actionCategory, 'swap_pick');
    assert.equal(typeof pick.isWeakestSuit, 'boolean');
    st = mjSichuan.apply(st, 0, pick.id);
    assertInvariants(st, 0, `swap s0 ${code}`);
    assertAllViewsZeroLeak(st, `swap s0 ${code}`);
  }

  // Seat 0 finished picking 3 tiles; Seats 1..3 & spectator MUST NOT see Seat 0's chosen tiles
  assert.equal(mjSichuan.observe(st, 0).players[0].pendingSwapTiles.length, 3);
  assert.equal(mjSichuan.observe(st, 1).players[0].pendingSwapTiles, null);
  assert.equal(mjSichuan.observe(st, 1).players[0].pendingSwapCount, 3);
  assert.equal(mjSichuan.observe(st, null).players[0].pendingSwapTiles, null);
  assert.deepEqual(mjSichuan.actors(st), [1, 2, 3]);

  // Complete swap picks for Seats 1, 2, 3
  for (let s = 1; s < 4; s += 1) {
    for (const code of FIXTURE_FULL_BLOODY_CHAJIAO.swapPicks[s]) {
      const pick = mjSichuan.legal(st, s).find((a) => a.type === 'swap_pick' && a.tile.code === code);
      assert.ok(pick, `Seat ${s} must be able to pick ${code}`);
      st = mjSichuan.apply(st, s, pick.id);
      assertInvariants(st, 0, `swap s${s} ${code}`);
    }
  }

  // Phase 2: Simultaneous secret Ding Que
  assert.equal(st.phase, PHASE.SETUP);
  assert.equal(st.setupPhaseId, 'ding_que');
  assert.deepEqual(mjSichuan.actors(st), [0, 1, 2, 3]);

  // Verify swapReceipt is private to each seat only
  assert.ok(mjSichuan.observe(st, 0).players[0].swapReceipt);
  assert.equal(mjSichuan.observe(st, 1).players[0].swapReceipt, null);
  assert.equal(mjSichuan.observe(st, null).players[0].swapReceipt, null);

  // Seat 0 submits void:s -> hidden from Seats 1..3 and spectator until all 4 submit!
  const dqLegal0 = mjSichuan.legal(st, 0);
  assert.equal(dqLegal0.length, 3);
  assert.ok(dqLegal0.every((a) => a.actionCategory === 'ding_que' && typeof a.isShortestSuit === 'boolean'));
  st = mjSichuan.apply(st, 0, `void:${FIXTURE_FULL_BLOODY_CHAJIAO.voidSuits[0]}`);
  assert.equal(mjSichuan.observe(st, 0).players[0].voidSuit, 's');
  assert.equal(mjSichuan.observe(st, 1).players[0].voidSuit, null);
  assert.equal(mjSichuan.observe(st, 1).players[0].voidSuitSelected, true);
  assert.equal(mjSichuan.observe(st, null).players[0].voidSuit, null);
  assert.equal(mjSichuan.observe(st, null).players[0].voidSuitSelected, true);
  assertAllViewsZeroLeak(st, 'mid ding_que');

  // Remaining seats submit Ding Que -> all 4 reveal simultaneously and play begins!
  st = mjSichuan.apply(st, 1, `void:${FIXTURE_FULL_BLOODY_CHAJIAO.voidSuits[1]}`);
  st = mjSichuan.apply(st, 2, `void:${FIXTURE_FULL_BLOODY_CHAJIAO.voidSuits[2]}`);
  st = mjSichuan.apply(st, 3, `void:${FIXTURE_FULL_BLOODY_CHAJIAO.voidSuits[3]}`);
  assert.equal(st.phase, PHASE.PLAY_TURN);
  assert.equal(st.currentSeat, 0);
  assert.deepEqual(
    mjSichuan.observe(st, null).players.map((p) => p.voidSuit),
    ['s', 'm', 'p', 'p'],
  );

  // Turn 0: Seat 0 discards 5p -> Seat 1 Rons (地胡 3番 = 8) -> Seat 1 leaves, game CONTINUES!
  const disc5p = findDiscardByCode(mjSichuan.legal(st, 0), '5p');
  assert.ok(disc5p);
  assert.equal(disc5p.actionCategory, 'discard');
  assert.equal(disc5p.isVoidTile, false);
  st = mjSichuan.apply(st, 0, disc5p.id);
  assert.equal(st.phase, PHASE.CLAIM_WINDOW);
  assert.deepEqual(mjSichuan.actors(st), [1]);

  const s1Legal = mjSichuan.legal(st, 1);
  const s1Ron = s1Legal.find((a) => a.id === 'ron');
  assert.ok(s1Ron);
  assert.equal(s1Ron.cappedFan, 3);
  assert.ok(s1Ron.yakuNames.includes('地胡'));
  assert.equal(s1Ron.estimatedPayout, 8);
  assert.equal(s1Legal.find((a) => a.id === 'pass').passesWin, true);

  st = mjSichuan.apply(st, 1, 'ron');
  assert.equal(mjSichuan.outcome(st), null, 'Bloody Battle MUST continue after 1st player Hu');
  assert.equal(st.players[1].won, true);
  assert.equal(st.players[1].active, false);
  assert.equal(st.currentSeat, 2);
  assert.deepEqual(st.players.map((p) => p.score), [-8, 8, 0, 0]);
  assertInvariants(st, 0, 'after 1st Hu');

  // Check Sichuan signals reflect 1 won seat & 2 active opponents for Seat 2
  const s2View = mjSichuan.observe(st, 2);
  const s2Sigs = mjSichuan.signals(s2View, mjSichuan.legal(st, 2));
  assert.equal(s2Sigs.wonSeatsCount, 1);
  assert.equal(s2Sigs.activeOpponents, 2);

  // Continue playing: S3 declares ankan:5s once, then S0/S2/S3 tsumogiri & pass all claims to wall exhaustion
  let ankanDeclared = false;
  let safety = 0;
  while (mjSichuan.outcome(st) === null) {
    safety += 1;
    assert.ok(safety < 200, 'Exhaustive draw loop exceeded cap');
    const acting = mjSichuan.actors(st);
    const seat = acting[0];
    const legal = mjSichuan.legal(st, seat);

    if (st.phase === PHASE.CLAIM_WINDOW || st.phase === PHASE.ROB_KONG_WINDOW) {
      st = mjSichuan.apply(st, seat, 'pass');
    } else if (seat === 3 && !ankanDeclared && legal.some((a) => a.id === 'ankan:5s')) {
      const ankanAct = legal.find((a) => a.id === 'ankan:5s');
      assert.equal(ankanAct.actionCategory, 'ankan');
      assert.equal(ankanAct.immediateGain, 4); // 2 active opponents (S0, S2) * 2
      st = mjSichuan.apply(st, 3, 'ankan:5s');
      ankanDeclared = true;
      // Verify instant 下雨 transfer: S0 -2, S1 0 (already won!), S2 -2, S3 +4
      assert.deepEqual(st.players.map((p) => p.score), [-10, 8, -2, 4]);
      assert.equal(mjSichuan.observe(st, 3).sichuan.kongNetBySeat[3], 4);
      assert.equal(mjSichuan.signals(mjSichuan.observe(st, 3), mjSichuan.legal(st, 3)).kongNetIncome, 4);
    } else {
      const drawn = st.players[seat].drawnTile;
      const tsumogiri = legal.find((a) => a.type === 'discard' && a.tileId === drawn.id);
      assert.ok(tsumogiri, `Seat ${seat} should be able to tsumogiri`);
      st = mjSichuan.apply(st, seat, tsumogiri.id);
    }

    assertInvariants(st, 0, `draw loop step ${safety}`);
  }

  assert.equal(ankanDeclared, true, 'Seat 3 must have declared ankan:5s');
  const out = mjSichuan.outcome(st);
  assert.ok(out !== null);
  assert.deepEqual(mjSichuan.actors(st), []);
  assert.equal(st.settlement.kind, 'exhaustive_draw');

  // Verify 查花猪 (S3 pays 16 to S0 & S2), 查大叫 (S0 pays 2 to S2), 退税 (S3 refunds 2 to S0 & S2)
  assert.deepEqual(st.settlement.breakdown.huaZhuSeats, [3]);
  assert.deepEqual(st.settlement.breakdown.tenpaiSeats, [2]);
  assert.deepEqual(st.settlement.breakdown.notenSeats, [0]);
  assert.deepEqual(st.settlement.breakdown.huaZhuDeltas, [16, 0, 16, -32]);
  assert.deepEqual(st.settlement.breakdown.chaJiaoDeltas, [-2, 0, 2, 0]);
  assert.deepEqual(st.settlement.breakdown.taxRefundDeltas, [2, 0, 2, -4]);

  assert.deepEqual(out.winners, [1]);
  assert.deepEqual(out.scores, [6, 8, 18, -32]);
  assert.equal(sumScores(out.scores), 0);

  // Verify seatResults exact reconciliation
  assert.equal(out.seatResults.length, 4);
  assert.equal(out.seatResults[0].status, 'noten');
  assert.equal(out.seatResults[1].status, 'won');
  assert.equal(out.seatResults[1].winOrder, 1);
  assert.equal(out.seatResults[2].status, 'tenpai');
  assert.equal(out.seatResults[2].tenpaiCheck.cappedBestFan, 1);
  assert.equal(out.seatResults[3].status, 'hua_zhu');
  for (const sr of out.seatResults) {
    assert.equal(sr.kongNet + sr.winNet + sr.drawNet, sr.delta);
  }

  // Ended game rejects further actions
  assert.throws(() => mjSichuan.apply(st, 0, 'pass'), /ended/i);
});

// ============================================================================
// 3. Three Sequential Winners End Bloody Battle Immediately
// ============================================================================

test('three sequential wins end Bloody Battle immediately without exhaustive 查叫/退税', () => {
  const wallSpec = buildSichuanWallSpec(FIXTURE_THREE_WINNERS_END);
  let st = mjSichuan.create({
    seats: 4,
    options: { wallSpec, swapThree: false },
  });
  st = runDingQue(st, FIXTURE_THREE_WINNERS_END.voidSuits);

  // Win #1: S0 discards 5m -> S1 Ron (地胡 3番 = 8)
  st = mjSichuan.apply(st, 0, findDiscardByCode(mjSichuan.legal(st, 0), '5m').id);
  st = mjSichuan.apply(st, 1, 'ron');
  assert.equal(mjSichuan.outcome(st), null);
  assert.deepEqual(st.players.map((p) => p.score), [-8, 8, 0, 0]);
  assertInvariants(st, 0, '3-win #1');

  // Win #2: S2 draws 5p -> Tsumo (门清 1番 + add_base 1 = 3 from S0 & S3 -> +6)
  assert.ok(mjSichuan.legal(st, 2).some((a) => a.id === 'tsumo'));
  st = mjSichuan.apply(st, 2, 'tsumo');
  assert.equal(mjSichuan.outcome(st), null);
  assert.deepEqual(st.players.map((p) => p.score), [-11, 8, 6, -3]);
  assertInvariants(st, 0, '3-win #2');

  // Win #3: S3 draws 5s -> Tsumo (门清 1番 + add_base 1 = 3 from S0 -> +3) -> ENDS!
  assert.ok(mjSichuan.legal(st, 3).some((a) => a.id === 'tsumo'));
  st = mjSichuan.apply(st, 3, 'tsumo');
  const out = mjSichuan.outcome(st);
  assert.ok(out !== null);
  assert.equal(st.settlement.kind, 'win');
  assert.deepEqual(out.winners, [1, 2, 3]);
  assert.deepEqual(out.scores, [-14, 8, 6, 0]);
  assert.equal(out.seatResults[0].status, 'remaining');
  assert.equal(out.seatResults[3].winOrder, 3);
  assertInvariants(st, 0, '3-win #3');
});

// ============================================================================
// 4. 杠上炮 + 呼叫转移, 点杠花 (`zimo` vs `dianpao`), 一炮多响 & 抢杠胡
// ============================================================================

test('direct kong + 杠上炮 triggers 呼叫转移 without double refund on 退税', () => {
  const wallSpec = buildSichuanWallSpec(FIXTURE_GANG_SHANG_PAO_TRANSFER);
  let st = mjSichuan.create({
    seats: 4,
    options: { wallSpec, swapThree: false },
  });
  st = runDingQue(st, FIXTURE_GANG_SHANG_PAO_TRANSFER.voidSuits);

  // S0 discards 5m -> S1 claims Open Kong (S0 -2, S1 +2)
  st = mjSichuan.apply(st, 0, findDiscardByCode(mjSichuan.legal(st, 0), '5m').id);
  const kongAct = mjSichuan.legal(st, 1).find((a) => a.id === 'kong');
  assert.ok(kongAct);
  assert.equal(kongAct.immediateGain, 2);
  st = mjSichuan.apply(st, 1, 'kong');
  assert.deepEqual(st.players.map((p) => p.score), [-2, 2, 0, 0]);
  assertInvariants(st, 0, 'after open_kong');

  // S1 received tail replacement 9p and discards 9p -> S2 Rons (杠上炮 + 呼叫转移!)
  assert.equal(st.players[1].drawnTile.code, '9p');
  st = mjSichuan.apply(st, 1, `discard:${st.players[1].drawnTile.id}`);
  assert.equal(st.phase, PHASE.CLAIM_WINDOW);
  const s2Ron = mjSichuan.legal(st, 2).find((a) => a.id === 'ron');
  assert.ok(s2Ron);
  assert.ok(s2Ron.yakuNames.includes('杠上炮'));
  assert.equal(s2Ron.cappedFan, 2); // 门清 1 + 杠上炮 1

  st = mjSichuan.apply(st, 2, 'ron');
  assert.equal(mjSichuan.outcome(st), null, 'Game continues with 3 active seats');
  // S1 pays 4 (2番) + 2 (呼叫转移) = 6 to S2
  assert.deepEqual(st.players.map((p) => p.score), [-2, -4, 6, 0]);
  assert.equal(st.winHistory[0].breakdown.kongTransfer.fromSeat, 1);
  assert.equal(st.winHistory[0].breakdown.kongTransfer.toSeat, 2);
  assert.equal(st.winHistory[0].breakdown.kongTransfer.amount, 2);
  assert.equal(st.variantState.kongLedger[0].transferredTo, 2);
  assertInvariants(st, 0, 'after gangshangpao transfer');

  // Verify exhaustive draw later does NOT refund transferred kongLedger[0] a second time!
  let safety = 0;
  while (mjSichuan.outcome(st) === null) {
    safety += 1;
    assert.ok(safety < 200);
    const seat = mjSichuan.actors(st)[0];
    if (st.phase === PHASE.CLAIM_WINDOW || st.phase === PHASE.ROB_KONG_WINDOW) {
      st = mjSichuan.apply(st, seat, 'pass');
    } else {
      const drawn = st.players[seat].drawnTile;
      st = mjSichuan.apply(st, seat, `discard:${drawn.id}`);
    }
  }
  assert.equal(st.settlement.breakdown.taxRefunds.length, 0, 'Transferred kong must not be double-refunded');
  assertInvariants(st, 0, 'after gangshangpao draw');
});

test('点杠花 respects dianGangHuaMode: zimo vs dianpao on identical wall', () => {
  const wallSpec = buildSichuanWallSpec(FIXTURE_DIAN_GANG_HUA);

  function runMode(dianGangHuaMode) {
    let st = mjSichuan.create({
      seats: 4,
      options: { wallSpec, swapThree: false, dianGangHuaMode },
    });
    st = runDingQue(st, FIXTURE_DIAN_GANG_HUA.voidSuits);
    st = mjSichuan.apply(st, 0, findDiscardByCode(mjSichuan.legal(st, 0), '5m').id);
    st = mjSichuan.apply(st, 1, 'kong');
    assert.equal(st.players[1].drawnTile.code, '6p');
    const tsumoAct = mjSichuan.legal(st, 1).find((a) => a.id === 'tsumo');
    assert.ok(tsumoAct);
    assert.equal(tsumoAct.cappedFan, 2); // 带根×1 + 杠上开花（点杠花）
    st = mjSichuan.apply(st, 1, 'tsumo');
    assertInvariants(st, 0, `dianGangHua ${dianGangHuaMode}`);
    return st.players.map((p) => p.score);
  }

  assert.deepEqual(runMode('zimo'), [-7, 17, -5, -5]);
  assert.deepEqual(runMode('dianpao'), [-6, 6, 0, 0]);
});

test('一炮多响 settles all winners simultaneously and continues with remaining active seats', () => {
  const wallSpec = buildSichuanWallSpec(FIXTURE_DOUBLE_RON);
  let st = mjSichuan.create({
    seats: 4,
    options: { wallSpec, swapThree: false },
  });
  st = runDingQue(st, FIXTURE_DOUBLE_RON.voidSuits);

  st = mjSichuan.apply(st, 0, findDiscardByCode(mjSichuan.legal(st, 0), '5m').id);
  assert.equal(st.phase, PHASE.CLAIM_WINDOW);
  assert.deepEqual(mjSichuan.actors(st).sort(), [1, 2]);

  // Seat 2 submits first -> must still wait for Seat 1!
  st = mjSichuan.apply(st, 2, 'ron');
  assert.equal(st.phase, PHASE.CLAIM_WINDOW);
  assert.deepEqual(mjSichuan.actors(st), [1]);

  st = mjSichuan.apply(st, 1, 'ron');
  assert.equal(mjSichuan.outcome(st), null, '2 active seats [0, 3] remain -> continue');
  assert.deepEqual(st.handWinners, [1, 2]);
  assert.equal(st.players[1].won, true);
  assert.equal(st.players[2].won, true);
  assert.equal(st.currentSeat, 3);
  // Both S1 & S2 win 地胡 (3番 = 8 each) from S0 -> [-16, 8, 8, 0]
  assert.deepEqual(st.players.map((p) => p.score), [-16, 8, 8, 0]);
  assertInvariants(st, 0, 'double ron');
});

test('抢杠胡 cancels kakan kong payout and awards 抢杠胡 bonus while continuing Bloody Battle', () => {
  const wallSpec = buildSichuanWallSpec(FIXTURE_ROB_KONG);
  let st = mjSichuan.create({
    seats: 4,
    options: { wallSpec, swapThree: false },
  });
  st = runDingQue(st, FIXTURE_ROB_KONG.voidSuits);

  // S0 discards 8s -> S1 pongs 8s -> discards 1m
  st = mjSichuan.apply(st, 0, findDiscardByCode(mjSichuan.legal(st, 0), '8s').id);
  const pong8s = findActionByPrefix(mjSichuan.legal(st, 1), 'pong:');
  assert.ok(pong8s);
  st = mjSichuan.apply(st, 1, pong8s.id);
  st = mjSichuan.apply(st, 1, findDiscardByCode(mjSichuan.legal(st, 1), '1m').id);

  // S2 draws 7s, discards void 2m -> S3 draws 4m, discards 4m -> S0 draws 6m, discards 6m -> S1 draws 8s
  st = mjSichuan.apply(st, 2, findDiscardByCode(mjSichuan.legal(st, 2), '2m').id);
  st = mjSichuan.apply(st, 3, findDiscardByCode(mjSichuan.legal(st, 3), '4m').id);
  st = mjSichuan.apply(st, 0, findDiscardByCode(mjSichuan.legal(st, 0), '6m').id);

  const kakanAct = findActionByPrefix(mjSichuan.legal(st, 1), 'kakan:');
  assert.ok(kakanAct, 'Seat 1 must be able to declare kakan on 8s');
  st = mjSichuan.apply(st, 1, kakanAct.id);
  assert.equal(st.phase, PHASE.ROB_KONG_WINDOW);
  assert.deepEqual(mjSichuan.actors(st), [2]);

  const robAct = mjSichuan.legal(st, 2).find((a) => a.id === 'ron');
  assert.ok(robAct && robAct.isRobKong);
  assert.equal(robAct.actionCategory, 'rob_kong');
  assert.ok(robAct.yakuNames.includes('抢杠胡'));

  st = mjSichuan.apply(st, 2, 'ron');
  assert.equal(mjSichuan.outcome(st), null);
  assert.equal(st.variantState.kongLedger.length, 0, 'Robbed kakan must NOT pay kong money');
  assert.deepEqual(st.variantState.kongNetBySeat, [0, 0, 0, 0]);
  // S2 wins 门清(1) + 抢杠胡(1) = 2番 = 4 from S1
  assert.deepEqual(st.players.map((p) => p.score), [0, -4, 4, 0]);
  assertInvariants(st, 0, 'after rob kong');
});

// ============================================================================
// 5. Sichuan Rule Gates (不可吃, 未打缺禁胡/禁碰杠, 同巡过手胡) & Option Differences
// ============================================================================

test('enforces no Chow, void-suit Hu/Meld ban, same-turn 过手胡, and forceDiscardVoidFirst option difference', () => {
  // 5A. No Chow even when next seat holds 4m + 6m
  const noChowWall = buildSichuanWallSpec({
    dealer: 0,
    hands: [
      ['1p', '2p', '3p', '7p', '8p', '9p', '1s', '2s', '3s', '7s', '8s', '9s', '1m'],
      ['4m', '6m', '1m', '9m', '4p', '5p', '6p', '2p', '3p', '7p', '8p', '9p', '1p'],
      ['1m', '2m', '3m', '7m', '8m', '9m', '2p', '3p', '4p', '6p', '7p', '8p', '9p'],
      ['1s', '2s', '3s', '4s', '5s', '6s', '7s', '8s', '9s', '2s', '4s', '6s', '8s'],
    ],
    dealerDraw: '5m',
  });
  let nc = mjSichuan.create({ seats: 4, options: { wallSpec: noChowWall, swapThree: false } });
  nc = runDingQue(nc, ['s', 's', 's', 'm']);
  nc = mjSichuan.apply(nc, 0, findDiscardByCode(mjSichuan.legal(nc, 0), '5m').id);
  assert.equal(nc.phase, PHASE.PLAY_TURN, 'No Chow claim window may open in Sichuan Mahjong');
  assert.equal(nc.currentSeat, 1);

  // 5B. Holding voidSuit tile blocks Tsumo & blocks Ankan on voidSuit; forceDiscardVoidFirst restricts discards until cleared
  const voidWall = buildSichuanWallSpec(FIXTURE_FORCE_VOID_PROGRESSION);
  let vFree = mjSichuan.create({
    seats: 4,
    options: { wallSpec: voidWall, swapThree: false, forceDiscardVoidFirst: false },
  });
  vFree = runDingQue(vFree, FIXTURE_FORCE_VOID_PROGRESSION.voidSuits);
  const freeLegal = mjSichuan.legal(vFree, 0);
  assert.ok(!freeLegal.some((a) => a.id === 'tsumo'), 'Cannot win while holding voidSuit 5s');
  assert.ok(freeLegal.some((a) => a.type === 'discard' && a.tile.suit !== 's'), 'Default allows discarding non-void tiles');

  let vForced = mjSichuan.create({
    seats: 4,
    options: { wallSpec: voidWall, swapThree: false, forceDiscardVoidFirst: true },
  });
  vForced = runDingQue(vForced, FIXTURE_FORCE_VOID_PROGRESSION.voidSuits);
  const forcedLegal0 = mjSichuan.legal(vForced, 0);
  assert.equal(forcedLegal0.length, 2, 'Seat 0 holds two void 5s tiles -> only 2 legal discards');
  assert.ok(
    forcedLegal0.every((a) => a.type === 'discard' && a.tile.suit === 's'),
    'forceDiscardVoidFirst: true must force discarding voidSuit tiles first',
  );

  // Drive real apply steps until Seat 0 sheds both void 5s tiles and unlocks non-void discards & Tsumo
  vForced = mjSichuan.apply(vForced, 0, `discard:${vForced.players[0].drawnTile.id}`);
  assert.equal(vForced.phase, PHASE.PLAY_TURN);
  assert.equal(vForced.currentSeat, 1);
  assert.ok(mjSichuan.legal(vForced, 1).every((a) => a.type === 'discard' && a.tile.suit === 's'));
  vForced = mjSichuan.apply(vForced, 1, `discard:${vForced.players[1].drawnTile.id}`);
  assert.equal(vForced.currentSeat, 2);
  vForced = mjSichuan.apply(vForced, 2, `discard:${vForced.players[2].drawnTile.id}`);
  assert.equal(vForced.currentSeat, 3);
  vForced = mjSichuan.apply(vForced, 3, `discard:${vForced.players[3].drawnTile.id}`);
  assert.equal(vForced.currentSeat, 0);
  const forcedLegal4 = mjSichuan.legal(vForced, 0);
  assert.equal(forcedLegal4.length, 1, 'Seat 0 still holds final void 5s -> must discard it');
  assert.equal(forcedLegal4[0].tile.code, '5s');
  vForced = mjSichuan.apply(vForced, 0, forcedLegal4[0].id);
  vForced = mjSichuan.apply(vForced, 1, `discard:${vForced.players[1].drawnTile.id}`);
  vForced = mjSichuan.apply(vForced, 2, `discard:${vForced.players[2].drawnTile.id}`);
  vForced = mjSichuan.apply(vForced, 3, `discard:${vForced.players[3].drawnTile.id}`);
  assert.equal(vForced.phase, PHASE.PLAY_TURN);
  assert.equal(vForced.currentSeat, 0);
  const unlockedLegal = mjSichuan.legal(vForced, 0);
  assert.ok(unlockedLegal.some((a) => a.id === 'tsumo'), 'Once all void tiles are cleared, Tsumo unlocks');
  assert.ok(
    unlockedLegal.some((a) => a.type === 'discard' && a.tile.suit !== 's'),
    'Once all void tiles are cleared, non-void discards unlock',
  );
  vForced = mjSichuan.apply(vForced, 0, 'tsumo');
  assert.equal(mjSichuan.outcome(vForced), null, 'Bloody Battle continues after S0 Tsumo');
  assert.deepEqual(vForced.players.map((p) => p.score), [9, -3, -3, -3]);
  assertInvariants(vForced, 0, 'after forceDiscardVoidFirst cleared Tsumo');

  // Void-suit Ankan blocked
  const voidAnkanWall = buildSeat0SichuanWall({
    seat0Hand: ['5s', '5s', '5s', '1m', '2m', '3m', '4m', '5m', '6m', '7p', '8p', '9p', '2p'],
    dealerDraw: '5s',
  });
  let va = mjSichuan.create({ seats: 4, options: { wallSpec: voidAnkanWall, swapThree: false } });
  va = runDingQue(va, ['s', 'm', 'p', 'm']);
  assert.ok(!mjSichuan.legal(va, 0).some((a) => a.type === 'ankan'), 'Cannot Ankan own voidSuit');

  // 5C. Same-turn 过手胡 (passed Ron blocks another Ron in same turn, clears after own draw & allows next-turn Ron)
  const passHuWall = buildSichuanWallSpec({
    dealer: 0,
    hands: [
      ['1p', '1p', '2p', '2p', '8p', '8p', '1m', '1m', '8m', '8m', '9m', '9m', '1s'],
      ['3p', '3p', '4p', '4p', '6p', '6p', '2m', '2m', '7m', '7m', '1p', '3m', '9p'],
      ['1m', '2m', '3m', '4m', '6m', '7m', '8m', '9m', '2p', '3p', '4p', '7p', '7p'],
      ['1s', '2s', '3s', '4s', '5s', '6s', '7s', '8s', '9s', '2s', '4s', '6s', '8s'],
    ],
    dealerDraw: '5m',
    nextDraws: ['5m', '5p', '5m'],
  });
  let ph = mjSichuan.create({ seats: 4, options: { wallSpec: passHuWall, swapThree: false } });
  ph = runDingQue(ph, ['s', 's', 's', 'm']);

  // S0 discards 5m -> S2 passes Ron -> tempFuriten active!
  ph = mjSichuan.apply(ph, 0, findDiscardByCode(mjSichuan.legal(ph, 0), '5m').id);
  assert.deepEqual(mjSichuan.actors(ph), [2]);
  ph = mjSichuan.apply(ph, 2, 'pass');
  assert.equal(ph.players[2].tempFuriten, true);

  // S1 draws 5m and discards 5m -> S2 MUST be blocked by 同巡过手胡!
  assert.equal(ph.phase, PHASE.PLAY_TURN);
  assert.equal(ph.currentSeat, 1);
  assert.equal(ph.players[1].drawnTile?.code, '5m');
  ph = mjSichuan.apply(ph, 1, `discard:${ph.players[1].drawnTile.id}`);
  assert.equal(ph.phase, PHASE.PLAY_TURN, 'S2 must be blocked from Ron in same turn after pass');
  assert.equal(ph.currentSeat, 2);
  assert.equal(ph.players[2].tempFuriten, false, 'Own draw clears tempFuriten');
  assert.equal(ph.players[2].drawnTile?.code, '5p');

  // S2 discards 5p (nobody claims) -> S3 draws 5m and discards 5m -> S2 CAN Ron now and win cleanly!
  ph = mjSichuan.apply(ph, 2, `discard:${ph.players[2].drawnTile.id}`);
  assert.equal(ph.phase, PHASE.PLAY_TURN, 'S2 discarding 5p must advance cleanly to Seat 3');
  assert.equal(ph.currentSeat, 3);
  assert.ok(ph.players[3].drawnTile, 'Seat 3 must have drawn 5m');
  assert.equal(ph.players[3].drawnTile.code, '5m');
  ph = mjSichuan.apply(ph, 3, `discard:${ph.players[3].drawnTile.id}`);
  assert.equal(ph.phase, PHASE.CLAIM_WINDOW);
  assert.deepEqual(mjSichuan.actors(ph), [2]);
  assert.ok(mjSichuan.legal(ph, 2).some((a) => a.id === 'ron'));

  ph = mjSichuan.apply(ph, 2, 'ron');
  assert.equal(ph.players[2].won, true);
  assert.equal(ph.players[2].active, false);
  assert.equal(mjSichuan.outcome(ph), null, 'Bloody Battle continues after S2 Ron');
  assert.deepEqual(ph.players.map((p) => p.score), [0, 0, 2, -2]);
  assertInvariants(ph, 0, 'after 过水解除 Ron');

  // 5D. 天胡 (dealer immediate Tsumo right after Ding Que)
  const tianHuWall = buildSeat0SichuanWall({
    seat0Hand: ['1m', '2m', '3m', '4m', '5m', '6m', '7m', '8m', '9m', '2p', '3p', '4p', '6p'],
    dealerDraw: '6p',
  });
  let th = mjSichuan.create({ seats: 4, options: { wallSpec: tianHuWall, swapThree: false } });
  th = runDingQue(th, ['s', 's', 'm', 'p']);
  const thAct = mjSichuan.legal(th, 0).find((a) => a.id === 'tsumo');
  assert.ok(thAct, 'Dealer with complete non-void opening hand should be able to Tsumo 天胡');
  assert.ok(thAct.yakuNames.includes('天胡'));
  assert.equal(thAct.cappedFan, 4);
});

test('fan scoring table covers Sichuan patterns, roots, caps, and rule-option differences', () => {
  const mkTiles = (codes) =>
    codes.map((code, id) => ({ id, code, suit: code[1], rank: Number(code[0]), red: false }));

  const evalCodes = (codes, melds = [], overrides = {}) => {
    const { config: cfgOverride, ...restOverrides } = overrides;
    const handTiles = mkTiles(codes);
    const structural = checkWin(handTiles, melds, {
      allowSevenPairs: true,
      strictSevenPairs: false,
      allowThirteenOrphans: false,
    });
    assert.equal(structural.isWin, true, `Expected winning hand for ${codes.join(',')}`);
    return evaluateSichuanHand({
      ...restOverrides,
      handTiles,
      melds,
      structural,
      winType: restOverrides.winType || 'ron',
      config: {
        basePoints: 1,
        maxFan: 4,
        zimoBonusMode: 'add_base',
        dianGangHuaMode: 'zimo',
        menQingZhongZhang: true,
        yaoJiuJiangDui: true,
        tianDiHu: true,
        ...(cfgOverride || {}),
      },
    });
  };

  // 1. Open 平胡 (0番)
  const openPong = { type: MELD_TYPE.PONG, code: '1m', tiles: mkTiles(['1m', '1m', '1m']) };
  const pinghu = evalCodes(['2m', '3m', '4m', '5p', '6p', '7p', '7s', '8s', '9s', '4p', '4p'], [openPong]);
  assert.equal(pinghu.totalFan, 0);
  assert.deepEqual(pinghu.yakuNames, ['平胡']);
  assert.equal(pinghu.perPayerScore, 1);

  // 2. 龙七对 (七对 2 + 带根×1 = 3番, no redundant 门清!)
  const longQiDui = evalCodes(['1m', '1m', '1m', '1m', '2m', '2m', '9m', '9m', '3p', '3p', '5p', '5p', '7p', '7p']);
  assert.equal(longQiDui.shape, 'seven_pairs');
  assert.equal(longQiDui.totalFan, 3);
  assert.equal(longQiDui.rootCount, 1);
  assert.ok(!longQiDui.yakuNames.includes('门清'));
  assert.equal(longQiDui.perPayerScore, 8);

  // 3. 将对 (all 2/5/8 pongs = 3番, no redundant 碰碰胡/中张)
  const pong2m = { type: MELD_TYPE.PONG, code: '2m', tiles: mkTiles(['2m', '2m', '2m']) };
  const jiangDui = evalCodes(['5m', '5m', '5m', '8p', '8p', '8p', '2s', '2s', '2s', '5s', '5s'], [pong2m]);
  assert.equal(jiangDui.totalFan, 3);
  assert.ok(jiangDui.yakuNames.includes('将对'));
  assert.ok(!jiangDui.yakuNames.includes('碰碰胡'));
  assert.ok(!jiangDui.yakuNames.includes('中张'));

  // 4. 清一色(2) + 碰碰胡(1) + 金钩钓(1) + 带根×1(1) = 5番 -> capped by maxFan
  const qMelds = [
    { type: MELD_TYPE.OPEN_KONG, code: '1m', tiles: mkTiles(['1m', '1m', '1m', '1m']) },
    { type: MELD_TYPE.PONG, code: '3m', tiles: mkTiles(['3m', '3m', '3m']) },
    { type: MELD_TYPE.PONG, code: '6m', tiles: mkTiles(['6m', '6m', '6m']) },
    { type: MELD_TYPE.PONG, code: '9m', tiles: mkTiles(['9m', '9m', '9m']) },
  ];
  const cap4 = evalCodes(['5m', '5m'], qMelds, { config: { maxFan: 4 } });
  const cap3 = evalCodes(['5m', '5m'], qMelds, { config: { maxFan: 3 } });
  assert.equal(cap4.totalFan, 5);
  assert.equal(cap4.cappedFan, 4);
  assert.equal(cap4.rootCount, 1);
  assert.equal(cap4.basePoints, 1);
  assert.equal(cap4.perPayerScore, 16);
  assert.equal(cap3.cappedFan, 3);
  assert.equal(cap3.perPayerScore, 8);

  // Direct evaluateSichuanHand calls with partial / omitted / null config must NEVER return NaN
  // and must match full resolved hook config identically.
  const qPairTiles = mkTiles(['5m', '5m']);
  const cap4Partial = evaluateSichuanHand({
    handTiles: qPairTiles,
    melds: qMelds,
    winType: 'ron',
    config: { maxFan: 4 },
  });
  const cap4Omitted = evaluateSichuanHand({
    handTiles: qPairTiles,
    melds: qMelds,
    winType: 'ron',
  });
  const cap4NullCfg = evaluateSichuanHand({
    handTiles: qPairTiles,
    melds: qMelds,
    winType: 'ron',
    config: null,
  });
  const cap3Unit2Partial = evaluateSichuanHand({
    handTiles: qPairTiles,
    melds: qMelds,
    winType: 'ron',
    config: { basePoints: 2, maxFan: 3 },
  });
  assert.deepEqual(cap4Partial, cap4);
  assert.deepEqual(cap4Omitted, cap4);
  assert.deepEqual(cap4NullCfg, cap4);
  assert.equal(cap3Unit2Partial.basePoints, 2);
  assert.equal(cap3Unit2Partial.cappedFan, 3);
  assert.equal(cap3Unit2Partial.perPayerScore, 16);

  // 5. 带幺九 (2番, 0 roots) + 碰3手1凑根 (rootCount = 1 -> +1番) with yaoJiuJiangDui true vs false
  const pong9s = { type: MELD_TYPE.PONG, code: '9s', tiles: mkTiles(['9s', '9s', '9s']) };
  const yaoOn = evalCodes(['1m', '2m', '3m', '7m', '8m', '9m', '1p', '2p', '3p', '9p', '9p'], [pong9s], {
    config: { yaoJiuJiangDui: true },
  });
  const yaoOff = evalCodes(['1m', '2m', '3m', '7m', '8m', '9m', '1p', '2p', '3p', '9p', '9p'], [pong9s], {
    config: { yaoJiuJiangDui: false },
  });
  assert.equal(yaoOn.rootCount, 0);
  assert.equal(yaoOn.totalFan, 2);
  assert.ok(yaoOn.yakuNames.includes('带幺九'));
  assert.equal(yaoOff.rootCount, 0);
  assert.equal(yaoOff.totalFan, 0);

  // Open Pong 1m×3 + 1m in hand = 4 copies -> 带根×1 (+1番) stacks with 带幺九 (+2番) = 3番
  const yaoRootOn = evalCodes(['1m', '2m', '3m', '7m', '8m', '9m', '1p', '2p', '3p', '9p', '9p'], [openPong], {
    config: { yaoJiuJiangDui: true },
  });
  const yaoRootOff = evalCodes(['1m', '2m', '3m', '7m', '8m', '9m', '1p', '2p', '3p', '9p', '9p'], [openPong], {
    config: { yaoJiuJiangDui: false },
  });
  assert.equal(yaoRootOn.rootCount, 1);
  assert.equal(yaoRootOn.totalFan, 3);
  assert.equal(yaoRootOn.perPayerScore, 8);
  assert.equal(yaoRootOff.rootCount, 1);
  assert.equal(yaoRootOff.totalFan, 1);
  assert.equal(yaoRootOff.perPayerScore, 2);

  // 6. 门清(1) + 中张(1) vs menQingZhongZhang: false
  const mqzzOn = evalCodes(['2m', '3m', '4m', '5m', '6m', '7m', '2p', '3p', '4p', '5p', '6p', '7p', '8p', '8p'], [], {
    config: { menQingZhongZhang: true },
  });
  const mqzzOff = evalCodes(['2m', '3m', '4m', '5m', '6m', '7m', '2p', '3p', '4p', '5p', '6p', '7p', '8p', '8p'], [], {
    config: { menQingZhongZhang: false },
  });
  assert.equal(mqzzOn.totalFan, 2);
  assert.equal(mqzzOff.totalFan, 0);

  // 7. zimoBonusMode differences: add_base vs add_fan vs none on 1-fan 碰碰胡 Tsumo
  const ppMelds = [openPong];
  const ppHand = ['3m', '3m', '3m', '6p', '6p', '6p', '9p', '9p', '9p', '4s', '4s'];
  const zBase = evalCodes(ppHand, ppMelds, { winType: 'tsumo', config: { zimoBonusMode: 'add_base' } });
  const zFan = evalCodes(ppHand, ppMelds, { winType: 'tsumo', config: { zimoBonusMode: 'add_fan' } });
  const zNone = evalCodes(ppHand, ppMelds, { winType: 'tsumo', config: { zimoBonusMode: 'none' } });
  assert.equal(zBase.perPayerScore, 3); // 2^1 + 1
  assert.equal(zFan.perPayerScore, 4);  // 2^(1+1)
  assert.equal(zNone.perPayerScore, 2); // 2^1
  assert.equal(countRoots(mkTiles(['1m', '1m', '1m', '1m']), []), 1);

  // 8. End-to-end create/apply fan-cap & basePoints parity with direct evaluateSichuanHand & findSichuanWaits
  const capWall = buildSeat0SichuanWall({
    seat0Hand: FIXTURE_FAN_CAP_QINGLONG_QIDUI.seat0Hand,
    dealerDraw: FIXTURE_FAN_CAP_QINGLONG_QIDUI.dealerDraw,
  });
  function runRealCapWin(opts) {
    let st = mjSichuan.create({
      seats: 4,
      options: { wallSpec: capWall, swapThree: false, zimoBonusMode: 'none', tianDiHu: false, ...opts },
    });
    st = runDingQue(st, FIXTURE_FAN_CAP_QINGLONG_QIDUI.voidSuits);
    const fullCfg = st.config;
    st = mjSichuan.apply(st, 0, 'tsumo');
    assertInvariants(st, 0, `real cap win ${JSON.stringify(opts)}`);
    return {
      scores: st.players.map((p) => p.score),
      winner: st.winHistory[0].breakdown.winners[0],
      fullCfg,
    };
  }
  const realCap4 = runRealCapWin({ basePoints: 1, maxFan: 4 });
  const realCap3 = runRealCapWin({ basePoints: 1, maxFan: 3 });
  const realCap3Unit2 = runRealCapWin({ basePoints: 2, maxFan: 3 });

  assert.deepEqual(realCap4.scores, [48, -16, -16, -16]);
  assert.equal(realCap4.winner.totalFan, 5);
  assert.equal(realCap4.winner.cappedFan, 4);
  assert.equal(realCap4.winner.rootCount, 1);
  assert.equal(realCap4.winner.perPayerScore, 16);

  assert.deepEqual(realCap3.scores, [24, -8, -8, -8]);
  assert.equal(realCap3.winner.cappedFan, 3);
  assert.equal(realCap3.winner.perPayerScore, 8);

  assert.deepEqual(realCap3Unit2.scores, [48, -16, -16, -16]);
  assert.equal(realCap3Unit2.winner.cappedFan, 3);
  assert.equal(realCap3Unit2.winner.perPayerScore, 16);

  // Direct call with partial config matches real hook breakdown
  const directRealTiles = mkTiles([
    ...FIXTURE_FAN_CAP_QINGLONG_QIDUI.seat0Hand,
    FIXTURE_FAN_CAP_QINGLONG_QIDUI.dealerDraw,
  ]);
  const directCap4 = evaluateSichuanHand({
    handTiles: directRealTiles,
    melds: [],
    winType: 'tsumo',
    config: { maxFan: 4, zimoBonusMode: 'none', tianDiHu: false },
  });
  assert.equal(directCap4.totalFan, realCap4.winner.totalFan);
  assert.equal(directCap4.cappedFan, realCap4.winner.cappedFan);
  assert.equal(directCap4.rootCount, realCap4.winner.rootCount);
  assert.equal(directCap4.perPayerScore, realCap4.winner.perPayerScore);
  assert.deepEqual(directCap4.yakuNames, realCap4.winner.yakuNames);

  // findSichuanWaits with partial/omitted config produces finite callScore matching full state.config
  const waitPlayer = {
    hand: mkTiles(FIXTURE_FAN_CAP_QINGLONG_QIDUI.seat0Hand),
    melds: [],
    voidSuit: 's',
  };
  const waitsPartial = findSichuanWaits(waitPlayer, { maxFan: 3 });
  const waitsFull = findSichuanWaits(waitPlayer, realCap3.fullCfg);
  assert.equal(waitsPartial.isTenpai, true);
  assert.equal(waitsPartial.bestFan, 5);
  assert.equal(waitsPartial.cappedBestFan, 3);
  assert.equal(waitsPartial.callScore, 8);
  assert.deepEqual(waitsPartial, waitsFull);
  assert.equal(findSichuanWaits(waitPlayer).callScore, 16);
});

// ============================================================================
// 6. Authoritative 1..10 Bot Intelligence Mapping, Search Budgets, Signals & Evaluator Version
// ============================================================================

test('authoritative 1..10 intelligence maps monotonically with real search budgets, tactical divergence, and stable evaluatorVersion', () => {
  // 1. Strict monotonicity across all authoritative integers 1..10 for BOTH bare level & { intelligence }
  for (let k = 1; k <= 10; k += 1) {
    const pNum = normalizeIntelligence(k);
    const pObj = normalizeIntelligence({ intelligence: k });
    assert.equal(pNum.intelligenceLevel, k, `level ${k} must preserve canonical 1..10 level`);
    assert.deepEqual(pObj, pNum, `{ intelligence: ${k} } must match bare level ${k} with zero scale ambiguity`);
    if (k < 10) {
      const next = normalizeIntelligence(k + 1);
      assert.ok(pNum.intel < next.intel, `intel(${k}) must be strictly < intel(${k + 1})`);
      assert.ok(pNum.searchBudget < next.searchBudget, `searchBudget(${k}) must be strictly < searchBudget(${k + 1})`);
      assert.ok(pNum.ukeireCandidateLimit <= next.ukeireCandidateLimit);
      assert.ok(pNum.lookaheadDepth <= next.lookaheadDepth);
      assert.ok(pNum.twoPlyCandidates <= next.twoPlyCandidates);
      assert.ok(pNum.waitEvalLimit <= next.waitEvalLimit);
    }
  }
  assert.equal(normalizeIntelligence(1).intel, 0);
  assert.equal(normalizeIntelligence(1).tier, 'easy');
  assert.equal(normalizeIntelligence(5).tier, 'normal');
  assert.equal(normalizeIntelligence(8).tier, 'hard');
  assert.equal(normalizeIntelligence(10).intel, 1);
  assert.equal(normalizeIntelligence(10).tier, 'expert');

  // Out-of-range clamping stays monotonic without scale jumps (e.g. 1 never becomes 100%, 2 never drops to 2%)
  assert.equal(normalizeIntelligence(0).intel, normalizeIntelligence(1).intel);
  assert.equal(normalizeIntelligence(-3).intel, normalizeIntelligence(1).intel);
  assert.equal(normalizeIntelligence(11).intel, normalizeIntelligence(10).intel);
  assert.equal(normalizeIntelligence(100).intel, normalizeIntelligence(10).intel);
  assert.ok(normalizeIntelligence('easy').intel < normalizeIntelligence('normal').intel);
  assert.ok(normalizeIntelligence('normal').intel < normalizeIntelligence('hard').intel);
  assert.ok(normalizeIntelligence('hard').intel < normalizeIntelligence('expert').intel);

  // 2. Real tactical divergence A: closed 5-pair hand (Seven Pairs + Menzen): Pong (1..3) vs Pass (8..10)
  const wallSpec = buildSichuanWallSpec(FIXTURE_BOT_INTEL_SEVEN_PAIRS);
  let st = mjSichuan.create({ seats: 4, options: { wallSpec, swapThree: false } });
  st = runDingQue(st, FIXTURE_BOT_INTEL_SEVEN_PAIRS.voidSuits);
  st = mjSichuan.apply(st, 0, findDiscardByCode(mjSichuan.legal(st, 0), '4m').id);

  assert.equal(st.phase, PHASE.CLAIM_WINDOW);
  assert.deepEqual(mjSichuan.actors(st), [1]);

  const view1 = mjSichuan.observe(st, 1);
  assert.equal(assertNoInformationLeak(view1, st, 1).ok, true);
  assert.equal(view1.players[0].hand, null);
  assert.equal(view1.players[2].hand, null);
  assert.equal(view1.players[3].hand, null);

  const legal1 = mjSichuan.legal(st, 1);
  const sigs1 = mjSichuan.signals(view1, legal1);
  assert.equal(sigs1.pairCount, 5);
  assert.equal(sigs1.isMenzen, 1);
  assert.equal(sigs1.canClaim, 1);
  assert.equal(sigs1.voidTileCount, 0);

  const lowChoice1 = mjSichuan.bot(view1, legal1, 1);
  const lowChoice2 = mjSichuan.bot(view1, legal1, 2);
  const highChoice8 = mjSichuan.bot(view1, legal1, 8);
  const highChoice10 = mjSichuan.bot(view1, legal1, 10);
  const lowObj1 = mjSichuan.bot(view1, legal1, { intelligence: 1 });
  const lowObj2 = mjSichuan.bot(view1, legal1, { intelligence: 2 });
  const highObj9 = mjSichuan.bot(view1, legal1, { intelligence: 9 });
  const highObj10 = mjSichuan.bot(view1, legal1, { intelligence: 10 });

  assert.ok(lowChoice1.startsWith('pong:'), `Low intelligence (1) should call pong, got ${lowChoice1}`);
  assert.equal(lowChoice2, lowChoice1);
  assert.equal(lowObj1, lowChoice1);
  assert.equal(lowObj2, lowChoice1);
  assert.equal(highChoice8, 'pass', `High intelligence (8) should preserve Seven Pairs/Menzen via pass, got ${highChoice8}`);
  assert.equal(highChoice10, 'pass');
  assert.equal(highObj9, 'pass');
  assert.equal(highObj10, 'pass');

  // 3. Real tactical divergence B & executed search budget growth on play-turn ukeire/wait-fan fixture
  const ukeWall = buildSichuanWallSpec(FIXTURE_BOT_INTEL_UKEIRE);
  let uSt = mjSichuan.create({ seats: 4, options: { wallSpec: ukeWall, swapThree: false } });
  uSt = runDingQue(uSt, FIXTURE_BOT_INTEL_UKEIRE.voidSuits);
  const uView0 = mjSichuan.observe(uSt, 0);
  const uLegal0 = mjSichuan.legal(uSt, 0);
  assert.equal(assertNoInformationLeak(uView0, uSt, 0).ok, true);

  const dec1 = analyzeSichuanBotDecision(uView0, uLegal0, 1);
  const dec2 = analyzeSichuanBotDecision(uView0, uLegal0, { intelligence: 2 });
  const dec3 = analyzeSichuanBotDecision(uView0, uLegal0, 3);
  const dec5 = analyzeSichuanBotDecision(uView0, uLegal0, { intelligence: 5 });
  const dec10 = analyzeSichuanBotDecision(uView0, uLegal0, { intelligence: 10 });

  const tileByActionId = (id) => uLegal0.find((a) => a.id === id)?.tile?.code;
  assert.equal(tileByActionId(dec1.actionId), '1m', 'Level 1 without ukeire sheds terminal 1m (2 waits)');
  assert.equal(tileByActionId(dec2.actionId), '1m', 'Level 2 without ukeire sheds terminal 1m (2 waits)');
  assert.equal(tileByActionId(dec3.actionId), '5p', 'Level 3 with ukeire sheds 5p (6 live waits)');
  assert.equal(tileByActionId(dec5.actionId), '5p', 'Level 5 with ukeire + wait-fan sheds 5p');
  assert.equal(tileByActionId(dec10.actionId), '5p', 'Level 10 with full search budget sheds 5p');

  assert.equal(dec1.searchStats.ukeireEvaluated, 0);
  assert.equal(dec2.searchStats.ukeireEvaluated, 0);
  assert.equal(dec3.searchStats.ukeireEvaluated, 3);
  assert.equal(dec5.searchStats.ukeireEvaluated, 7);
  assert.equal(dec10.searchStats.ukeireEvaluated, 11);
  assert.equal(dec1.searchStats.waitsEvaluated, 0);
  assert.equal(dec2.searchStats.waitsEvaluated, 0);
  assert.equal(dec3.searchStats.waitsEvaluated, 0);
  assert.equal(dec5.searchStats.waitsEvaluated, 3, 'Level 5 must evaluate tenpai wait fan');
  assert.equal(dec10.searchStats.waitsEvaluated, 43, 'Level 10 must evaluate tenpai waits + 2-ply probes');
  assert.ok(
    dec10.searchStats.waitsEvaluated > dec5.searchStats.waitsEvaluated,
    'Level 10 must evaluate strictly more wait/2-ply nodes than Level 5',
  );

  // Same-phase evaluator parity on play-turn fixture (never regresses from 0-shanten 5p to 1-shanten 4p/9p)
  const uEval10 = mjSichuan.evaluate(uView0, uLegal0, { intelligence: 10 });
  assert.equal(uEval10.evaluatorVersion, SICHUAN_EVALUATOR_VERSION);
  assert.equal(uEval10.version, SICHUAN_EVALUATOR_VERSION);
  assert.equal(tileByActionId(uEval10.bestAction), '5p');
  assert.equal(uEval10.bestAction, dec10.actionId);

  // 4. evaluate() returns stable evaluatorVersion & version on BOTH normal and empty-candidate branches
  const evalRes = mjSichuan.evaluate(view1, legal1, { intelligence: 10 });
  assert.equal(evalRes.metric, 'expected_utility');
  assert.equal(evalRes.calibrated, false);
  assert.equal(evalRes.evaluatorVersion, SICHUAN_EVALUATOR_VERSION);
  assert.equal(evalRes.version, SICHUAN_EVALUATOR_VERSION);
  assert.equal(evalRes.evaluatorVersion, mjSichuan.evaluatorVersion);
  assert.equal(evalRes.bestAction, 'pass');
  for (const act of legal1) {
    assert.ok(evalRes.values[act.id] >= 0 && evalRes.values[act.id] <= 1);
  }

  const idleView0 = mjSichuan.observe(st, 0);
  const idleLegal0 = mjSichuan.legal(st, 0);
  assert.deepEqual(idleLegal0, []);
  const emptyEval = mjSichuan.evaluate(idleView0, idleLegal0, { intelligence: 8 });
  const directEmptyEval = mjSichuan.evaluate(view1, [], {});
  for (const eRes of [emptyEval, directEmptyEval]) {
    assert.equal(eRes.metric, 'expected_utility');
    assert.equal(eRes.calibrated, false);
    assert.equal(eRes.evaluatorVersion, SICHUAN_EVALUATOR_VERSION);
    assert.equal(eRes.version, SICHUAN_EVALUATOR_VERSION);
    assert.equal(eRes.evaluatorVersion, evalRes.evaluatorVersion);
    assert.equal(eRes.samples, 0);
    assert.deepEqual(eRes.values, {});
    assert.equal(eRes.bestAction, null);
  }
});

// ============================================================================
// 7. Full Deterministic End-to-End PVE & All-Bot Matches + Replay Parity
// ============================================================================

test('full deterministic 4-seat PVE and all-Bot matches run to outcome with strict invariants & replay stability', () => {
  const configs = [
    { name: 'swapThree=true mixed 1..10 intelligence all-bot', seed: 202611, options: { swapThree: true }, levels: [1, 4, 7, 10] },
    { name: 'swapThree=false PVE seat0-human + 3 bots', seed: 202612, options: { swapThree: false, zimoBonusMode: 'add_fan' }, levels: ['human', 'easy', 'normal', 'hard'] },
    { name: 'forceDiscardVoidFirst=true maxFan=3', seed: 202613, options: { swapThree: true, forceDiscardVoidFirst: true, maxFan: 3 }, levels: [2, 5, { intelligence: 8 }, { intelligence: 10 }] },
  ];

  for (const cfg of configs) {
    let state = mjSichuan.create({
      seats: 4,
      rng: createSeededRng(cfg.seed),
      options: cfg.options,
    });
    const transcript = [];
    let steps = 0;

    while (mjSichuan.outcome(state) === null) {
      const acting = mjSichuan.actors(state);
      assert.ok(acting.length > 0, `${cfg.name}: non-ended state must have active actors`);
      const seat = acting[0];
      const legal = mjSichuan.legal(state, seat);
      assert.ok(legal.length > 0, `${cfg.name}: seat ${seat} must have legal actions`);

      const view = mjSichuan.observe(state, seat);
      assert.equal(
        assertNoInformationLeak(view, state, seat).ok,
        true,
        `${cfg.name} step ${steps}: player view leaked`,
      );

      if (steps % 12 === 0) {
        const specView = mjSichuan.observe(state, null);
        assert.equal(assertNoInformationLeak(specView, state, null).ok, true);
        assert.equal(specView.hand, null);

        const sigs = mjSichuan.signals(view, legal);
        assert.deepEqual(Object.keys(sigs), [...mjSichuan.botContract.signals]);
        for (const [k, v] of Object.entries(sigs)) {
          assert.equal(Number.isFinite(v), true, `${cfg.name} signal ${k} must be finite`);
        }

        const ev = mjSichuan.evaluate(view, legal, { intelligence: 8 });
        assert.equal(ev.evaluatorVersion, SICHUAN_EVALUATOR_VERSION);
        assert.equal(ev.version, SICHUAN_EVALUATOR_VERSION);
        assert.equal(ev.samples, legal.length);
        assert.ok(legal.some((a) => a.id === ev.bestAction));
      }

      let actionId;
      if (cfg.levels[seat] === 'human') {
        // Deterministic simulated human seat 0: prefer Hu > shortest ding_que > void discard > first legal
        const winAct = legal.find((a) => a.type === 'tsumo' || a.type === 'ron');
        const dqAct = legal.find((a) => a.type === 'ding_que' && a.isShortestSuit);
        const voidDisc = legal.find((a) => a.type === 'discard' && a.isVoidTile);
        actionId = (winAct || dqAct || voidDisc || legal[0]).id;
      } else {
        actionId = mjSichuan.bot(view, legal, cfg.levels[seat]);
      }

      assert.ok(
        legal.some((a) => a.id === actionId),
        `${cfg.name}: chosen action ${actionId} must be legal`,
      );

      state = mjSichuan.apply(state, seat, actionId);
      transcript.push({ seat, actionId });
      steps += 1;

      assertInvariants(state, 0, `${cfg.name} step ${steps}`);
      assert.ok(steps < 400, `${cfg.name}: exceeded step safety cap`);
    }

    const finalOutcome = mjSichuan.outcome(state);
    assert.ok(finalOutcome !== null);
    assert.deepEqual(mjSichuan.actors(state), []);
    assert.equal(finalOutcome.scores.length, 4);
    assert.equal(sumScores(finalOutcome.scores), 0);
    assert.equal(finalOutcome.seatResults.length, 4);
    for (const sr of finalOutcome.seatResults) {
      assert.equal(sr.kongNet + sr.winNet + sr.drawNet, sr.delta);
    }

    // Exact deterministic replay verification
    let replay = mjSichuan.create({
      seats: 4,
      rng: createSeededRng(cfg.seed),
      options: cfg.options,
    });
    for (const step of transcript) {
      replay = mjSichuan.apply(replay, step.seat, step.actionId);
    }
    assert.deepEqual(mjSichuan.outcome(replay), finalOutcome);
    assert.deepEqual(replay, state);
  }
});
