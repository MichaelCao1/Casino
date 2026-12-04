import test from 'node:test';
import assert from 'node:assert/strict';

import {
  PHASE,
  createSeededRng,
  auditTileConservation,
  assertNoInformationLeak,
  isTerminalOrHonor,
  checkWin,
} from '../../mahjong-core/index.mjs';

import mjRiichi, {
  PUBLIC_OPTIONS,
  RULE_SUMMARY,
  RIICHI_EVALUATOR_VERSION,
  RIICHI_BOT_MIN_LEVEL,
  RIICHI_BOT_MAX_LEVEL,
  RIICHI_BOT_CONTRACT,
  YAKU_CATALOG,
  normalizeRiichiBotProfile,
  evaluateRiichiHand,
  calculateBasePoints,
  calculatePayments,
} from '../index.mjs';

import {
  buildRiichiWallSpec,
  buildDealerHandWallSpec,
  SCENARIO_NO_YAKU_WITH_DORA,
  SCENARIO_3HAN_40FU_CHILD_RON_5200,
  SCENARIO_FURITEN_BASE,
  SCENARIO_ANKAN_IMMEDIATE_KANDORA,
  SCENARIO_OPEN_KONG_DELAYED_KANDORA,
  SCENARIO_RIICHI_STICK_AND_URADORA,
  SCENARIO_TRIPLE_RON,
  SCENARIO_4HAN_30FU_KIRIAGE,
  SCENARIO_BOT_DEFENSE_VS_RIICHI,
  SCENARIO_ROB_KAKAN,
  SCENARIO_RENHOU,
} from './fixtures.mjs';

function findDiscard(actions, code) {
  const found = actions.find((a) => a.type === 'discard' && a.tile?.code === code);
  assert.ok(
    found,
    `Expected legal discard for "${code}", got [${actions.map((a) => a.id).join(', ')}]`,
  );
  return found;
}

function findRiichi(actions, code) {
  const found = actions.find((a) => a.type === 'riichi' && a.tile?.code === code);
  assert.ok(
    found,
    `Expected legal riichi for "${code}", got [${actions.map((a) => a.id).join(', ')}]`,
  );
  return found;
}

function findByType(actions, type) {
  const found = actions.find((a) => a.type === type);
  assert.ok(
    found,
    `Expected legal action of type "${type}", got [${actions.map((a) => a.id).join(', ')}]`,
  );
  return found;
}

function assertUniqueLegalActionIds(actions, contextLabel = '') {
  const ids = actions.map((a) => a.id);
  assert.equal(
    new Set(ids).size,
    ids.length,
    `Duplicate legal action IDs ${contextLabel ? `(${contextLabel})` : ''}: [${ids.join(', ')}]`,
  );
}

function totalPointsWithSticks(state) {
  const sumScores = state.players.reduce((acc, p) => acc + p.score, 0);
  return sumScores + state.riichiSticks * 1000;
}

function collectAllTilesFromState(state) {
  return [
    ...state.wall.liveWall,
    ...state.wall.rinshanTiles,
    ...state.wall.doraIndicatorsPool,
    ...state.wall.uraDoraIndicatorsPool,
    ...state.wall.deadWallOverflow,
    ...state.players.flatMap((p) => (p.drawnTile ? [...p.hand, p.drawnTile] : p.hand)),
  ];
}

/**
 * Helper: builds a direct scoring context for unit-testing WRC 2025 yaku/fu/yakuman
 * formulas without requiring multi-turn wall setup.
 */
function evalDirectHand({
  handCodes,
  winCode,
  melds = [],
  winType = 'ron',
  dealer = 0,
  seat = 1,
  roundWind = 'E',
  seatWind = 'S',
  riichi = false,
  doubleRiichi = false,
  ippatsu = false,
  doraIndicators = [],
  uraDoraIndicators = [],
  isFirstTurn = false,
  isLastDraw = false,
  isLastDiscard = false,
  isAfterKongDraw = false,
  isRobKong = false,
  discardCount = 1,
  anyMeldCalled = false,
  akaDora = 'none',
  kuitan = true,
  kiriageMangan = true,
  includeUraDora = false,
}) {
  const toTile = (spec, id) => {
    const code = typeof spec === 'string' ? spec : spec.code;
    const red = typeof spec === 'object' && spec !== null ? Boolean(spec.red) : false;
    return { id, code, suit: code[1], rank: Number(code[0]), copy: 0, red };
  };

  let idSeq = 0;
  const handTiles = handCodes.map((c) => toTile(c, idSeq++));
  const normalizedMelds = melds.map((m) => ({
    type: m.type,
    code: m.code || m.codes[0],
    fromSeat: m.fromSeat ?? 0,
    tiles: m.codes.map((c) => toTile(c, idSeq++)),
  }));
  const winTile = toTile(winCode, idSeq++);
  const isMenzen = normalizedMelds.every((m) => m.type === 'concealed_kong');

  const structural = checkWin(handTiles, normalizedMelds, {
    allowSevenPairs: true,
    strictSevenPairs: true,
    allowThirteenOrphans: true,
    winCode: winTile.code,
  });

  const ctx = {
    state: {
      dealer,
      roundWind,
      anyMeldCalled,
      tableKongs: normalizedMelds.filter((m) => m.type.includes('kong')).length,
    },
    config: {
      akaDora,
      kuitan,
      kiriageMangan,
    },
    seat,
    player: {
      seat,
      seatWind,
      riichi,
      doubleRiichi,
      ippatsu,
      discardLog: new Array(discardCount).fill({ code: '1z' }),
    },
    winType,
    winTile,
    fromSeat: winType === 'tsumo' ? seat : (seat + 3) % 4,
    handTiles,
    melds: normalizedMelds,
    isMenzen,
    structural,
    isFirstTurn,
    isLastDraw,
    isLastDiscard,
    isAfterKongDraw,
    isRobKong,
    doraIndicators: doraIndicators.map((c) => toTile(c, idSeq++)),
    uraDoraIndicators: uraDoraIndicators.map((c) => toTile(c, idSeq++)),
    variantState: {
      firstGoAroundUninterrupted: !anyMeldCalled && normalizedMelds.length === 0,
      doubleRiichiSeats: doubleRiichi ? { [seat]: true } : {},
    },
  };

  return evaluateRiichiHand(ctx, { includeUraDora });
}

// ============================================================================
// 1. Plugin Contract, publicOptions, ruleSummary Consistency, Non-WRC Aka & Duplicate Actions
// ============================================================================

test('plugin exposes safe publicOptions, consistent WRC ruleSummary, non-WRC aka marking, and guards illegal/duplicate actions', () => {
  assert.equal(mjRiichi.id, 'mj-riichi');
  assert.equal(mjRiichi.minSeats, 4);
  assert.equal(mjRiichi.maxSeats, 4);
  assert.equal(mjRiichi.evaluatorVersion, RIICHI_EVALUATOR_VERSION);
  assert.ok(YAKU_CATALOG.length >= 35);

  // Strictly safe table-rule publicOptions (NEVER wallSpec/seed/deal/dice/initialScores/tileSet)
  assert.deepEqual(mjRiichi.publicOptions, ['akaDora', 'abortiveDraws', 'kuitan', 'kiriageMangan']);
  assert.deepEqual(PUBLIC_OPTIONS, ['akaDora', 'abortiveDraws', 'kuitan', 'kiriageMangan']);
  for (const forbidden of ['wallSpec', 'seed', 'deal', 'dice', 'dealer', 'initialScores', 'tileSet']) {
    assert.ok(
      !mjRiichi.publicOptions.includes(forbidden),
      `publicOptions must NEVER expose "${forbidden}"`,
    );
  }

  // Reject invalid seat counts (3 and 5) and invalid option values
  assert.throws(() => mjRiichi.create({ seats: 3, rng: createSeededRng(1) }), /4 seats/);
  assert.throws(() => mjRiichi.create({ seats: 5, rng: createSeededRng(1) }), /4 seats/);
  assert.throws(
    () => mjRiichi.create({ seats: 4, rng: createSeededRng(1), options: { akaDora: 'aka99' } }),
    /akaDora/,
  );
  assert.throws(
    () => mjRiichi.create({ seats: 4, rng: createSeededRng(1), options: { abortiveDraws: 'yes' } }),
    /abortiveDraws/,
  );
  assert.throws(
    () => mjRiichi.create({ seats: 4, rng: createSeededRng(1), options: { multiWinMode: 'invalid' } }),
    /multiWinMode/,
  );

  // Create default WRC 2025 match & verify consistency with ruleSummary
  const s0 = mjRiichi.create({ seats: 4, rng: createSeededRng(2025) });
  assert.equal(s0.config.rulesProfile, 'wrc_2025');
  assert.equal(s0.config.isVanillaWrc, true);
  assert.deepEqual(s0.config.nonWrcReasons, []);
  assert.equal(s0.config.akaDora, 'none');
  assert.equal(s0.config.abortiveDraws, false);
  assert.equal(s0.config.kuitan, true);
  assert.equal(s0.config.kiriageMangan, true);
  assert.equal(s0.config.multiWinMode, 'head_bump');
  assert.equal(s0.config.allowRobConcealedKong, false);
  assert.equal(s0.config.riichiMinWall, 1);
  assert.ok(s0.config.riichiMinScore < 0, 'WRC 2025 allows Riichi with < 1000 / negative points');
  assert.deepEqual(s0, JSON.parse(JSON.stringify(s0)), 'State with negative riichiMinScore must JSON round-trip');

  // Confirm ruleSummary defaults match actual runtime state & observation riichiConfig
  const view0 = mjRiichi.observe(s0, 0);
  assert.deepEqual(mjRiichi.ruleSummary.defaults, RULE_SUMMARY.defaults);
  assert.equal(mjRiichi.ruleSummary.defaults.multiWinMode, s0.config.multiWinMode);
  assert.equal(mjRiichi.ruleSummary.defaults.allowRobConcealedKong, s0.config.allowRobConcealedKong);
  assert.equal(mjRiichi.ruleSummary.defaults.doubleWindPairFu, view0.riichiConfig.doubleWindPairFu);
  assert.equal(mjRiichi.ruleSummary.defaults.riichiMinWall, view0.riichiConfig.riichiMinWall);
  assert.equal(mjRiichi.ruleSummary.defaults.nagashiMangan, view0.riichiConfig.nagashiMangan);
  assert.equal(view0.riichiConfig.doubleWindPairFu, 2);
  assert.equal(view0.riichiConfig.han13Limit, 'yonbaiman');
  assert.deepEqual(view0.riichiConfig.paoYakuman, ['daisangen', 'daisuushii', 'suukantsu']);
  assert.ok(Array.isArray(mjRiichi.ruleSummary.penaltiesAndKnownDifferences));
  assert.ok(mjRiichi.ruleSummary.penaltiesAndKnownDifferences.length >= 3);

  assert.equal(s0.wall.deckSize, 136);
  assert.equal(s0.wall.liveWall.length, 69);
  assert.equal(s0.wall.rinshanTiles.length, 4);
  assert.equal(s0.wall.doraIndicatorsPool.length, 5);
  assert.equal(s0.wall.uraDoraIndicatorsPool.length, 5);
  assert.equal(s0.wall.revealedDoraCount, 1);
  assert.deepEqual(
    s0.players.map((p) => p.score),
    [30000, 30000, 30000, 30000],
  );
  assert.equal(auditTileConservation(s0).ok, true);
  assert.equal(
    collectAllTilesFromState(s0).filter((t) => t.red).length,
    0,
    'WRC 2025 default has zero red fives',
  );

  // Selecting akaDora ('aka3' or 'aka4') explicitly marks the match as non-WRC house rules
  for (const [akaOpt, expectedReds] of [
    ['aka3', 3],
    ['aka4', 4],
  ]) {
    const sAka = mjRiichi.create({
      seats: 4,
      rng: createSeededRng(2025),
      options: { akaDora: akaOpt },
    });
    assert.equal(sAka.config.isVanillaWrc, false, `akaDora=${akaOpt} must be explicitly non-WRC`);
    assert.equal(sAka.config.rulesProfile, 'riichi_house_rules');
    assert.ok(
      sAka.config.nonWrcReasons.some((r) => r.includes('赤宝牌') && r.includes('非原版 WRC')),
      `akaDora=${akaOpt} must record explicit non-WRC reason`,
    );
    const vAka = mjRiichi.observe(sAka, 0);
    assert.equal(vAka.isVanillaWrc, false);
    assert.equal(vAka.rulesProfile, 'riichi_house_rules');
    assert.deepEqual(vAka.nonWrcReasons, sAka.config.nonWrcReasons);
    assert.equal(collectAllTilesFromState(sAka).filter((t) => t.red).length, expectedReds);
  }

  // Verify botContract exact 1-to-1 correspondence with real signals() output & unique legal IDs
  const legal0 = mjRiichi.legal(s0, 0);
  assertUniqueLegalActionIds(legal0, 'turn 0');
  const sigs0 = mjRiichi.signals(view0, legal0);
  assert.deepEqual(Object.keys(sigs0), mjRiichi.botContract.signals);
  assert.deepEqual(mjRiichi.botContract.signals, RIICHI_BOT_CONTRACT.signals);
  assert.deepEqual(mjRiichi.botContract.levelRange, { min: 1, max: 10 });
  for (const key of mjRiichi.botContract.signals) {
    assert.equal(Number.isFinite(sigs0[key]), true, `signal "${key}" must be finite`);
    assert.equal(typeof mjRiichi.botContract.signalLabels[key], 'string');
    assert.ok(mjRiichi.botContract.signalLabels[key].length > 0);
  }
  for (const actKey of mjRiichi.botContract.actions) {
    assert.equal(typeof mjRiichi.botContract.actionLabels[actKey], 'string');
    assert.ok(mjRiichi.botContract.actionLabels[actKey].length > 0);
  }

  // Authoritative duplicate action check & immutability
  const snap0 = JSON.stringify(s0);
  const firstDiscard = findByType(legal0, 'discard');
  const s1a = mjRiichi.apply(s0, 0, firstDiscard.id);
  const s1b = mjRiichi.apply(s0, 0, firstDiscard.id);
  assert.equal(JSON.stringify(s0), snap0, 'apply() must never mutate prior state');
  assert.deepEqual(s1a, s1b, 'Re-applying identical action on identical prior state must be deterministic');
  assert.throws(
    () => mjRiichi.apply(s1a, 0, firstDiscard.id),
    /not an active actor/i,
    'Duplicate submission of already-applied play_turn action on next state must throw',
  );

  // Illegal seat, wrong turn, bogus action
  assert.throws(() => mjRiichi.apply(s0, 1, firstDiscard.id), /not an active actor/i);
  assert.throws(() => mjRiichi.apply(s0, 0, 'nonexistent_action'), /Illegal action/i);
  assert.throws(() => mjRiichi.apply(s0, -1, firstDiscard.id), /Invalid seat/i);
  assert.throws(() => mjRiichi.apply(s0, 4, firstDiscard.id), /Invalid seat/i);
  assert.throws(() => mjRiichi.observe(s0, 4), /Invalid observation seat/i);
});

// ============================================================================
// 2. Spectator Hidden Hand, Private Views & Zero Information Leak (incl. Ura-Dora)
// ============================================================================

test('spectator and player observations hide all private hands, wall, and unrevealed ura-dora', () => {
  const wallSpec = buildRiichiWallSpec(SCENARIO_RIICHI_STICK_AND_URADORA);
  let st = mjRiichi.create({ seats: 4, options: { wallSpec } });

  // Audit all seats + spectator at initial state
  for (const viewer of [0, 1, 2, 3, null]) {
    const view = mjRiichi.observe(st, viewer);
    assert.deepEqual(view, JSON.parse(JSON.stringify(view)));
    const audit = assertNoInformationLeak(view, st, viewer);
    assert.equal(audit.ok, true, `Leak for viewer=${viewer}: ${audit.issues.join('; ')}`);

    if (viewer === null) {
      assert.equal(view.hand, null);
      assert.equal(view.drawnTile, null);
      assert.equal(view.selfFuriten, null);
      for (const p of view.players) {
        assert.equal(p.hand, null);
        assert.equal(p.drawnTile, null);
      }
    } else {
      assert.ok(Array.isArray(view.hand));
      assert.ok(view.selfFuriten !== null);
      for (const p of view.players) {
        if (p.seat !== viewer) {
          assert.equal(p.hand, null);
          assert.equal(p.drawnTile, null);
        }
      }
    }
    assert.deepEqual(view.uraDoraIndicators, []);
    assert.deepEqual(view.uraDoraCodes, []);
  }

  // Seat 0 declares Riichi discarding 1z -> 3 turns pass -> Seat 0 draws 5p (winning tile)
  st = mjRiichi.apply(st, 0, findRiichi(mjRiichi.legal(st, 0), '1z').id);
  assert.equal(st.players[0].riichi, true);
  assert.equal(st.players[0].doubleRiichi, true);
  assert.equal(st.players[0].score, 29000);
  assert.equal(st.riichiSticks, 1);

  st = mjRiichi.apply(st, 1, findDiscard(mjRiichi.legal(st, 1), '2z').id);
  st = mjRiichi.apply(st, 2, findDiscard(mjRiichi.legal(st, 2), '3z').id);
  st = mjRiichi.apply(st, 3, findDiscard(mjRiichi.legal(st, 3), '4z').id);

  // BEFORE Tsumo commitment: ura-dora MUST remain hidden in BOTH observe() AND legal()!
  const preWinView = mjRiichi.observe(st, 0);
  assert.deepEqual(preWinView.uraDoraIndicators, []);
  assert.equal(assertNoInformationLeak(preWinView, st, 0).ok, true);

  const preWinLegal = mjRiichi.legal(st, 0);
  assertUniqueLegalActionIds(preWinLegal, 'pre-tsumo');
  const tsumoAct = preWinLegal.find((a) => a.id === 'tsumo');
  assert.ok(tsumoAct, 'Seat 0 must be able to declare Tsumo');
  assert.equal(tsumoAct.actionCategory, 'win');
  // Double Riichi (2) + Ippatsu (1) + Menzen Tsumo (1) + Ittsuu (2) = 6 han (NO ura-dora leaked!)
  assert.equal(tsumoAct.totalHan, 6);
  assert.equal(tsumoAct.winDetails.dora.uraDora, 0);

  // AFTER Tsumo commitment: ura-dora (`4p` -> `5p`, 2 copies!) reveals & boosts 6 han -> 8 han (Baiman)!
  st = mjRiichi.apply(st, 0, 'tsumo');
  assert.equal(st.phase, PHASE.ENDED);
  assert.deepEqual(mjRiichi.actors(st), []);
  assert.throws(() => mjRiichi.apply(st, 0, 'tsumo'), /ended/i);

  const out = mjRiichi.outcome(st);
  assert.deepEqual(out.winners, [0]);
  assert.equal(out.riichiSticksRemaining, 0);
  const wb = out.settlement.breakdown.winners[0];
  assert.equal(wb.dora.uraDora, 2);
  assert.equal(wb.totalHan, 8);
  assert.equal(wb.limitName, '倍满');
  assert.equal(wb.payment.tsumoAll, 8000);
  assert.equal(wb.riichiBonus, 1000);
  // Dealer paid -1000 stick, won 8000*3 + 1000 stick = +24000 net -> 54000; others 22000
  assert.deepEqual(out.scores, [54000, 22000, 22000, 22000]);
  assert.equal(totalPointsWithSticks(st), 120000);

  const endSpectator = mjRiichi.observe(st, null);
  assert.equal(endSpectator.uraDoraIndicators.length, 1);
  assert.deepEqual(endSpectator.uraDoraCodes, ['5p']);
  assert.equal(assertNoInformationLeak(endSpectator, st, null).ok, true);
});

// ============================================================================
// 3. Golden Case: No-Yaku Counterexample & Dora Cannot Satisfy Yaku Gate
// ============================================================================

test('golden: no-yaku hand cannot Ron even with front Dora and optional Aka-Dora, but Menzen Tsumo succeeds', () => {
  for (const akaDora of ['none', 'aka3']) {
    const hands = SCENARIO_NO_YAKU_WITH_DORA.hands.map((h) => [...h]);
    if (akaDora === 'aka3') {
      // Give Seat 3 the red 5s in addition to two 8s front dora (3 dora total, still 0 yaku!)
      const idx5s = hands[3].indexOf('5s');
      hands[3][idx5s] = { code: '5s', red: true };
    }
    const wallSpec = buildRiichiWallSpec({
      ...SCENARIO_NO_YAKU_WITH_DORA,
      akaDora,
      hands,
    });
    let st = mjRiichi.create({ seats: 4, options: { wallSpec, akaDora } });
    assert.equal(st.config.isVanillaWrc, akaDora === 'none');

    // Round 1 harmless discards so Renhou is not active
    st = mjRiichi.apply(st, 0, findDiscard(mjRiichi.legal(st, 0), '1z').id);
    st = mjRiichi.apply(st, 1, findDiscard(mjRiichi.legal(st, 1), '1z').id);
    st = mjRiichi.apply(st, 2, findDiscard(mjRiichi.legal(st, 2), '2z').id);
    st = mjRiichi.apply(st, 3, findDiscard(mjRiichi.legal(st, 3), '3z').id);

    // Turn 4: Seat 0 discards Seat 3's winning wait `5m`
    st = mjRiichi.apply(st, 0, findDiscard(mjRiichi.legal(st, 0), '5m').id);

    // Seat 3 MUST NOT be offered Ron (blocked by 无役; Dora/Aka-Dora NEVER count as a yaku!)
    assert.equal(st.phase, PHASE.PLAY_TURN, `akaDora=${akaDora}: Seat 3 must not Ron without yaku`);
    assert.equal(st.currentSeat, 1);

    // Play continues -> Seat 3 self-draws `5m` -> Menzen Tsumo (1 han) + Dora IS legal!
    st = mjRiichi.apply(st, 1, findDiscard(mjRiichi.legal(st, 1), '5z').id);
    st = mjRiichi.apply(st, 2, findDiscard(mjRiichi.legal(st, 2), '6z').id);
    const legal3 = mjRiichi.legal(st, 3);
    assert.ok(
      legal3.some((a) => a.id === 'tsumo'),
      `akaDora=${akaDora}: Menzen Tsumo provides 1 yaku so Seat 3 can win`,
    );
    st = mjRiichi.apply(st, 3, 'tsumo');
    const out = mjRiichi.outcome(st);
    assert.equal(out.isVanillaWrc, akaDora === 'none');
    assert.equal(out.rulesProfile, akaDora === 'none' ? 'wrc_2025' : 'riichi_house_rules');
    const wb = out.settlement.breakdown.winners[0];
    assert.deepEqual(wb.yakuNames, ['门前清自摸和']);
    assert.equal(wb.dora.dora, 2);
    assert.equal(wb.dora.akaDora, akaDora === 'aka3' ? 1 : 0);
    assert.equal(wb.totalHan, akaDora === 'aka3' ? 4 : 3);
    assert.equal(auditTileConservation(st).ok, true);
  }
});

// ============================================================================
// 4. Golden Case: 3 Han 40 Fu Non-Dealer Ron = 5200 Points
// ============================================================================

test('golden: 3 han 40 fu non-dealer Ron settles exact 5200 points with full breakdown & seatResults', () => {
  const wallSpec = buildRiichiWallSpec(SCENARIO_3HAN_40FU_CHILD_RON_5200);
  let st = mjRiichi.create({ seats: 4, options: { wallSpec } });

  st = mjRiichi.apply(st, 0, findDiscard(mjRiichi.legal(st, 0), '1z').id);
  st = mjRiichi.apply(st, 1, findDiscard(mjRiichi.legal(st, 1), '1z').id);
  st = mjRiichi.apply(st, 2, findDiscard(mjRiichi.legal(st, 2), '2z').id);
  st = mjRiichi.apply(st, 3, findDiscard(mjRiichi.legal(st, 3), '3z').id);

  // Turn 4: Dealer (Seat 0) discards `6p` -> Non-dealer (Seat 3) Rons
  st = mjRiichi.apply(st, 0, findDiscard(mjRiichi.legal(st, 0), '6p').id);
  assert.equal(st.phase, PHASE.CLAIM_WINDOW);
  assert.deepEqual(mjRiichi.actors(st), [3]);

  const ronAct = mjRiichi.legal(st, 3).find((a) => a.id === 'ron');
  assert.ok(ronAct);
  assert.equal(ronAct.totalHan, 3);
  assert.equal(ronAct.fu, 40);
  assert.equal(ronAct.points, 5200);
  assert.deepEqual(ronAct.yakuNames, ['役牌·中']);

  st = mjRiichi.apply(st, 3, 'ron');
  const out = mjRiichi.outcome(st);
  assert.deepEqual(out.winners, [3]);
  assert.deepEqual(out.scores, [24800, 30000, 30000, 35200]);
  assert.deepEqual(out.deltas, [-5200, 0, 0, 5200]);

  const wb = out.settlement.breakdown.winners[0];
  assert.equal(wb.yakuHan, 1);
  assert.equal(wb.dora.dora, 2);
  assert.equal(wb.totalHan, 3);
  assert.equal(wb.fu, 40);
  assert.equal(wb.basePoints, 1280);
  assert.equal(wb.payment.ron, 5200);

  assert.equal(out.seatResults.length, 4);
  assert.equal(out.seatResults[3].rank, 1);
  assert.equal(out.seatResults[3].han, 3);
  assert.equal(out.seatResults[3].fu, 40);
  assert.equal(out.seatResults[3].doraCount, 2);
  assert.equal(out.seatResults[0].rank, 4);
  assert.equal(auditTileConservation(st).ok, true);
});

// ============================================================================
// 5. Golden Case: Furiten (Discard / Temporary) vs Normal Tenpai
// ============================================================================

test('golden: discard furiten & temporary furiten block Ron while allowing Tsumo; normal tenpai Rons cleanly', () => {
  // Branch A: Discard Furiten (Seat 3 discards 3p, cannot Ron 6p, CAN Tsumo 6p)
  const wallA = buildRiichiWallSpec({
    ...SCENARIO_FURITEN_BASE,
    nextDraws: ['1z', '2z', '3p', '4z', '5z', '6z', '6p'],
  });
  let stA = mjRiichi.create({ seats: 4, options: { wallSpec: wallA } });
  stA = mjRiichi.apply(stA, 0, findDiscard(mjRiichi.legal(stA, 0), '1z').id);
  stA = mjRiichi.apply(stA, 1, findDiscard(mjRiichi.legal(stA, 1), '1z').id);
  stA = mjRiichi.apply(stA, 2, findDiscard(mjRiichi.legal(stA, 2), '2z').id);

  // Seat 3 draws `3p` and deliberately discards `3p` instead of Tsumo -> Discard Furiten!
  stA = mjRiichi.apply(stA, 3, findDiscard(mjRiichi.legal(stA, 3), '3p').id);
  const viewA3 = mjRiichi.observe(stA, 3);
  assert.equal(viewA3.selfFuriten.isFuriten, true);
  assert.equal(viewA3.selfFuriten.discardFuriten, true);
  assert.equal(mjRiichi.signals(viewA3, mjRiichi.legal(stA, 3)).isFuriten, 1);

  // Seat 0 discards `6p` (Seat 3's OTHER wait) -> blocked by Discard Furiten!
  stA = mjRiichi.apply(stA, 0, findDiscard(mjRiichi.legal(stA, 0), '6p').id);
  assert.equal(stA.phase, PHASE.PLAY_TURN);
  assert.equal(stA.currentSeat, 1);

  // Seat 1 & 2 discard -> Seat 3 self-draws `6p` -> CAN Tsumo despite Discard Furiten!
  stA = mjRiichi.apply(stA, 1, findDiscard(mjRiichi.legal(stA, 1), '5z').id);
  stA = mjRiichi.apply(stA, 2, findDiscard(mjRiichi.legal(stA, 2), '6z').id);
  assert.ok(mjRiichi.legal(stA, 3).some((a) => a.id === 'tsumo'));
  stA = mjRiichi.apply(stA, 3, 'tsumo');
  assert.deepEqual(mjRiichi.outcome(stA).winners, [3]);

  // Branch B: Normal Tenpai -> Rons `6p`, OR passes `6p` -> Temporary Furiten blocks `3p` until next draw!
  const wallB = buildRiichiWallSpec({
    ...SCENARIO_FURITEN_BASE,
    nextDraws: ['1z', '2z', '3z', '4z', '5z', '6z', '4z', '7z'],
  });
  let stB = mjRiichi.create({ seats: 4, options: { wallSpec: wallB } });
  stB = mjRiichi.apply(stB, 0, findDiscard(mjRiichi.legal(stB, 0), '1z').id);
  stB = mjRiichi.apply(stB, 1, findDiscard(mjRiichi.legal(stB, 1), '1z').id);
  stB = mjRiichi.apply(stB, 2, findDiscard(mjRiichi.legal(stB, 2), '2z').id);
  stB = mjRiichi.apply(stB, 3, findDiscard(mjRiichi.legal(stB, 3), '3z').id);

  assert.equal(mjRiichi.observe(stB, 3).selfFuriten.isFuriten, false);
  stB = mjRiichi.apply(stB, 0, findDiscard(mjRiichi.legal(stB, 0), '6p').id);
  assert.equal(stB.phase, PHASE.CLAIM_WINDOW);
  assert.deepEqual(mjRiichi.actors(stB), [3]);

  // Sub-branch B1: Normal Tenpai Rons `6p` immediately
  const stRon = mjRiichi.apply(stB, 3, 'ron');
  assert.deepEqual(mjRiichi.outcome(stRon).winners, [3]);

  // Sub-branch B2: Passing `6p` activates Temporary Furiten -> blocks Seat 1's `3p`, clears on Seat 3's draw!
  let stTemp = mjRiichi.apply(stB, 3, 'pass');
  assert.equal(mjRiichi.observe(stTemp, 3).selfFuriten.tempFuriten, true);
  stTemp = mjRiichi.apply(stTemp, 1, findDiscard(mjRiichi.legal(stTemp, 1), '3p').id);
  assert.equal(stTemp.phase, PHASE.PLAY_TURN, 'Temporary furiten must block Ron on 3p');
  assert.equal(stTemp.currentSeat, 2);

  // Seat 2 discards `6z`, Seat 3 draws `4z` -> Temporary Furiten clears!
  stTemp = mjRiichi.apply(stTemp, 2, findDiscard(mjRiichi.legal(stTemp, 2), '6z').id);
  assert.equal(mjRiichi.observe(stTemp, 3).selfFuriten.tempFuriten, false);
  stTemp = mjRiichi.apply(stTemp, 3, findDiscard(mjRiichi.legal(stTemp, 3), '4z').id);

  // Seat 0 discards `3p` -> Seat 3 CAN Ron now!
  stTemp = mjRiichi.apply(stTemp, 0, findDiscard(mjRiichi.legal(stTemp, 0), '3p').id);
  assert.equal(stTemp.phase, PHASE.CLAIM_WINDOW);
  assert.ok(mjRiichi.legal(stTemp, 3).some((a) => a.id === 'ron'));
  stTemp = mjRiichi.apply(stTemp, 3, 'ron');
  assert.deepEqual(mjRiichi.outcome(stTemp).winners, [3]);
});

// ============================================================================
// 6. Golden Case: Kan Dora Timing (Ankan Immediate vs Open Kong After-Discard)
// ============================================================================

test('golden: Ankan reveals kan dora immediately (counting for Rinshan), Open Kong reveals after discard', () => {
  // A. Ankan immediate kan dora + Rinshan Kaihou
  const ankanWall = buildDealerHandWallSpec(SCENARIO_ANKAN_IMMEDIATE_KANDORA);
  let stA = mjRiichi.create({ seats: 4, options: { wallSpec: ankanWall } });
  assert.deepEqual(mjRiichi.observe(stA, 0).doraCodes, ['1p']);

  stA = mjRiichi.apply(stA, 0, 'ankan:7z');
  assert.equal(stA.wall.revealedDoraCount, 2, 'Ankan must flip kan dora immediately');
  assert.deepEqual(mjRiichi.observe(stA, 0).doraCodes, ['1p', '4p']);
  assert.equal(stA.turnFlags.afterKongDraw, true);

  stA = mjRiichi.apply(stA, 0, 'tsumo');
  const outA = mjRiichi.outcome(stA);
  const wbA = outA.settlement.breakdown.winners[0];
  assert.ok(wbA.yakuNames.includes('岭上开花'));
  assert.equal(wbA.dora.dora, 1, 'Rinshan win must count the newly flipped Ankan kan dora (4p)');
  assert.equal(wbA.totalHan, 4);
  assert.equal(wbA.fu, 60);
  assert.equal(wbA.payment.tsumoAll, 4000);
  assert.deepEqual(outA.scores, [42000, 26000, 26000, 26000]);
  assert.equal(auditTileConservation(stA).ok, true);

  // B. Open Kong (大明杠) reveals kan dora ONLY AFTER post-kan discard survives Ron
  const openKanWall = buildRiichiWallSpec(SCENARIO_OPEN_KONG_DELAYED_KANDORA);
  let stB = mjRiichi.create({ seats: 4, options: { wallSpec: openKanWall } });
  stB = mjRiichi.apply(stB, 0, findDiscard(mjRiichi.legal(stB, 0), '5z').id);
  assert.equal(stB.phase, PHASE.CLAIM_WINDOW);
  stB = mjRiichi.apply(stB, 1, 'kong');

  // Before Seat 1 discards: kan dora is STILL pending!
  assert.equal(stB.wall.revealedDoraCount, 1);
  assert.equal(stB.pendingKanDora, 1);
  assert.deepEqual(mjRiichi.observe(stB, 1).doraCodes, ['1p']);

  // After Seat 1 discards `6z` safely: kan dora flips to 2!
  stB = mjRiichi.apply(stB, 1, findDiscard(mjRiichi.legal(stB, 1), '6z').id);
  assert.equal(stB.wall.revealedDoraCount, 2);
  assert.equal(stB.pendingKanDora, 0);
  assert.deepEqual(mjRiichi.observe(stB, 1).doraCodes, ['1p', '2s']);
  assert.equal(auditTileConservation(stB).ok, true);
});

// ============================================================================
// 7. Golden Case: WRC 2025 Yaku, Double Wind (2 Han / 2 Fu), Kiriage (4h30f & 3h60f),
//    11–12 Han Sanbaiman, 13+ Han Yonbaiman, Renhou Non-Stacking & Yakuman Stacking
// ============================================================================

test('golden: WRC 2025 yaku, double wind triplet (2 han) & pair (2 fu), kiriage, 11-12h Sanbaiman, 13+h Yonbaiman, Renhou & yakuman stacking', () => {
  // 1. Double Wind Triplet (连风刻 = 2 han)
  const doubleWind = evalDirectHand({
    handCodes: ['1z', '1z', '1z', '2m', '3m', '4m', '5p', '6p', '7p', '3s', '4s', '5s', '8s', '8s'],
    winCode: '5s',
    dealer: 0,
    seat: 0,
    roundWind: 'E',
    seatWind: 'E',
    winType: 'ron',
  });
  assert.equal(doubleWind.yakuHan, 2);
  assert.deepEqual(doubleWind.yakuNames, ['场风·东', '自风·东']);
  assert.equal(doubleWind.fu, 40); // 20 + 10 + 8(1z concealed triplet) = 38 -> 40
  assert.equal(doubleWind.payment.ron, 3900); // Dealer 2 han 40 fu = 3900

  // 2. Double Wind Pair = EXACT 2 fu under WRC 2025 (NOT 4 fu!)
  //    20 (base) + 10 (menzen ron) + 8 (concealed 7z triplet) + 2 (double wind pair 1z) = 40 fu (2000),
  //    whereas wrong 4 fu would yield 42 -> 50 fu (2400)!
  const doubleWindPairBoundary = evalDirectHand({
    handCodes: ['1z', '1z', '7z', '7z', '7z', '2m', '3m', '4m', '5p', '6p', '7p', '6s', '7s', '8s'],
    winCode: '8s',
    dealer: 0,
    seat: 0,
    roundWind: 'E',
    seatWind: 'E',
    winType: 'ron',
  });
  assert.equal(doubleWindPairBoundary.yakuHan, 1);
  assert.deepEqual(doubleWindPairBoundary.yakuNames, ['役牌·中']);
  assert.equal(doubleWindPairBoundary.fu, 40, 'WRC 2025 Double Wind pair = 2 fu -> exact 40 fu (not 50 fu)');
  assert.equal(doubleWindPairBoundary.payment.ron, 2000);
  const dwFuEntry = doubleWindPairBoundary.fuBreakdown.find((f) => f.label.includes('连风雀头'));
  assert.ok(dwFuEntry, 'fuBreakdown must record 连风雀头');
  assert.equal(dwFuEntry.fu, 2, 'WRC 2025 Double Wind pair fu must be 2');

  // Double Wind pair still disqualifies Pinfu (vs guest wind pair which qualifies)
  const doubleWindNoPinfu = evalDirectHand({
    handCodes: ['1z', '1z', '2m', '3m', '4m', '2m', '3m', '4m', '5p', '6p', '7p', '6s', '7s', '8s'],
    winCode: '8s',
    dealer: 0,
    seat: 0,
    roundWind: 'E',
    seatWind: 'E',
    winType: 'ron',
  });
  assert.deepEqual(doubleWindNoPinfu.yakuNames, ['一杯口']);
  assert.equal(doubleWindNoPinfu.fu, 40); // 20 + 10 + 2 = 32 -> 40

  const guestWindPair = evalDirectHand({
    handCodes: ['2z', '2z', '2m', '3m', '4m', '2m', '3m', '4m', '5p', '6p', '7p', '6s', '7s', '8s'],
    winCode: '8s',
    dealer: 0,
    seat: 0,
    roundWind: 'E',
    seatWind: 'E',
    winType: 'ron',
  });
  assert.deepEqual(guestWindPair.yakuNames, ['平和', '一杯口']);
  assert.equal(guestWindPair.fu, 30);

  // 3. 3 Han 60 Fu Kiriage Mangan (WRC 2025: 8000 child / 12000 dealer; off: 7700 / 11600)
  //    20 (base) + 16 (open 7z kong) + 8 (concealed 1m pong) + 8 (concealed 9p pong) = 52 -> 60 fu
  const threeHan60Kiri = evalDirectHand({
    melds: [{ type: 'open_kong', code: '7z', codes: ['7z', '7z', '7z', '7z'], fromSeat: 0 }],
    handCodes: ['1m', '1m', '1m', '9p', '9p', '9p', '4s', '5s', '6s', '8s', '8s'],
    winCode: '6s',
    seat: 1,
    winType: 'ron',
    doraIndicators: ['7s'], // 8s x2 = 2 dora -> 3 han 60 fu
    kiriageMangan: true,
  });
  assert.equal(threeHan60Kiri.totalHan, 3);
  assert.equal(threeHan60Kiri.fu, 60);
  assert.equal(threeHan60Kiri.isKiriage, true);
  assert.equal(threeHan60Kiri.limitName, '切上满贯');
  assert.equal(threeHan60Kiri.payment.ron, 8000);

  const threeHan60NoKiri = evalDirectHand({
    melds: [{ type: 'open_kong', code: '7z', codes: ['7z', '7z', '7z', '7z'], fromSeat: 0 }],
    handCodes: ['1m', '1m', '1m', '9p', '9p', '9p', '4s', '5s', '6s', '8s', '8s'],
    winCode: '6s',
    seat: 1,
    winType: 'ron',
    doraIndicators: ['7s'],
    kiriageMangan: false,
  });
  assert.equal(threeHan60NoKiri.totalHan, 3);
  assert.equal(threeHan60NoKiri.fu, 60);
  assert.equal(threeHan60NoKiri.isKiriage, false);
  assert.equal(threeHan60NoKiri.payment.ron, 7700);

  // 4. Pinfu Tsumo = 20 fu (400/700 non-dealer)
  const pinfuTsumo = evalDirectHand({
    handCodes: ['1m', '2m', '3m', '4p', '5p', '6p', '2s', '3s', '4s', '6s', '7s', '8s', '9m', '9m'],
    winCode: '4s',
    seat: 1,
    winType: 'tsumo',
  });
  assert.deepEqual(pinfuTsumo.yakuNames, ['门前清自摸和', '平和']);
  assert.equal(pinfuTsumo.fu, 20);
  assert.equal(pinfuTsumo.payment.tsumoNonDealer, 400);
  assert.equal(pinfuTsumo.payment.tsumoDealer, 700);

  // 5. Chiitoitsu = 25 fu fixed (2 han 25 fu non-dealer Ron = 1600)
  const chiitoi = evalDirectHand({
    handCodes: ['1m', '1m', '9m', '9m', '2p', '2p', '5p', '5p', '8s', '8s', '1z', '1z', '5z', '5z'],
    winCode: '5z',
    seat: 1,
    winType: 'ron',
  });
  assert.deepEqual(chiitoi.yakuNames, ['七对子']);
  assert.equal(chiitoi.fu, 25);
  assert.equal(chiitoi.payment.ron, 1600);

  // 6. Ryanpeikou (3 han) beats Chiitoitsu (2 han) automatically via Takatenhou
  const ryanpeikou = evalDirectHand({
    handCodes: ['2m', '2m', '3m', '3m', '4m', '4m', '5p', '5p', '6p', '6p', '7p', '7p', '8s', '8s'],
    winCode: '4m',
    seat: 1,
    winType: 'ron',
  });
  assert.ok(ryanpeikou.yakuNames.includes('两杯口'));
  assert.ok(!ryanpeikou.yakuNames.includes('七对子'));
  assert.equal(ryanpeikou.totalHan, 5);
  assert.equal(ryanpeikou.payment.ron, 8000);

  // 7. Sanankou Ron vs Suuankou Tsumo on Shanpon wait
  const shanponRon = evalDirectHand({
    handCodes: ['1m', '1m', '1m', '2p', '2p', '2p', '3s', '3s', '3s', '4s', '4s', '4s', '9p', '9p'],
    winCode: '4s',
    seat: 1,
    winType: 'ron',
  });
  assert.equal(shanponRon.isYakuman, false);
  assert.ok(shanponRon.yakuNames.includes('对对和'));
  assert.ok(shanponRon.yakuNames.includes('三暗刻'));

  const shanponTsumo = evalDirectHand({
    handCodes: ['1m', '1m', '1m', '2p', '2p', '2p', '3s', '3s', '3s', '4s', '4s', '4s', '9p', '9p'],
    winCode: '4s',
    seat: 1,
    winType: 'tsumo',
  });
  assert.equal(shanponTsumo.isYakuman, true);
  assert.equal(shanponTsumo.yakumanMultiplier, 1);
  assert.equal(shanponTsumo.payment.total, 32000);

  // 8. Common yaku & single-value Yakuman spot checks
  const sanshoku = evalDirectHand({
    handCodes: ['2m', '3m', '4m', '2p', '3p', '4p', '2s', '3s', '4s', '6s', '7s', '8s', '5m', '5m'],
    winCode: '4s',
    seat: 1,
    winType: 'ron',
  });
  assert.ok(sanshoku.yakuNames.includes('三色同顺'));
  assert.ok(sanshoku.yakuNames.includes('平和'));
  assert.ok(sanshoku.yakuNames.includes('断幺九'));

  const junchan = evalDirectHand({
    handCodes: ['1m', '2m', '3m', '7m', '8m', '9m', '1p', '2p', '3p', '7s', '8s', '9s', '9p', '9p'],
    winCode: '1m',
    seat: 1,
    winType: 'ron',
  });
  assert.ok(junchan.yakuNames.includes('纯全带幺九'));
  assert.ok(!junchan.yakuNames.includes('混全带幺九'));

  const ryuuiisou = evalDirectHand({
    handCodes: ['2s', '3s', '4s', '2s', '3s', '4s', '6s', '6s', '6s', '8s', '8s', '8s', '6z', '6z'],
    winCode: '6z',
    seat: 1,
    winType: 'ron',
  });
  assert.equal(ryuuiisou.isYakuman, true);
  assert.deepEqual(ryuuiisou.yakuNames, ['绿一色']);

  const chuuren = evalDirectHand({
    handCodes: ['1m', '1m', '1m', '2m', '3m', '4m', '5m', '6m', '7m', '8m', '9m', '9m', '9m', '5m'],
    winCode: '5m',
    seat: 1,
    winType: 'ron',
  });
  assert.equal(chuuren.isYakuman, true);
  assert.equal(chuuren.yakumanMultiplier, 1, 'WRC 2025 scores pure 9-wait Chuuren as 1x Yakuman');

  // 9. Distinct Yakuman stacking (resolves pre-run :683 counterexample cleanly!):
  //    9a. Open Daisuushii + Tsuuiisou = 2x Yakuman (64000)
  const doubleYakumanOpen = evalDirectHand({
    melds: [{ type: 'pong', code: '1z', codes: ['1z', '1z', '1z'], fromSeat: 0 }],
    handCodes: ['2z', '2z', '2z', '3z', '3z', '3z', '4z', '4z', '4z', '5z', '5z'],
    winCode: '5z',
    seat: 1,
    winType: 'ron',
  });
  assert.equal(doubleYakumanOpen.isYakuman, true);
  assert.equal(doubleYakumanOpen.yakumanMultiplier, 2);
  assert.deepEqual(doubleYakumanOpen.yakuNames, ['大四喜', '字一色']);
  assert.equal(doubleYakumanOpen.payment.ron, 64000);

  //    9b. Closed Shanpon Ron on 4z -> 4z triplet is open, so NO Suuankou -> 2x Yakuman (64000)
  const doubleYakumanShanponRon = evalDirectHand({
    handCodes: ['1z', '1z', '1z', '2z', '2z', '2z', '3z', '3z', '3z', '4z', '4z', '4z', '5z', '5z'],
    winCode: '4z',
    seat: 1,
    winType: 'ron',
  });
  assert.equal(doubleYakumanShanponRon.isYakuman, true);
  assert.equal(doubleYakumanShanponRon.yakumanMultiplier, 2);
  assert.deepEqual(doubleYakumanShanponRon.yakuNames, ['大四喜', '字一色']);
  assert.equal(doubleYakumanShanponRon.payment.ron, 64000);

  //    9c. Closed Tanki Ron on 5z -> all 4 wind triplets already concealed = Suuankou Tanki + Daisuushii + Tsuuiisou = 3x Yakuman (96000)!
  const tripleYakumanClosedTanki = evalDirectHand({
    handCodes: ['1z', '1z', '1z', '2z', '2z', '2z', '3z', '3z', '3z', '4z', '4z', '4z', '5z', '5z'],
    winCode: '5z',
    seat: 1,
    winType: 'ron',
  });
  assert.equal(tripleYakumanClosedTanki.isYakuman, true);
  assert.equal(tripleYakumanClosedTanki.yakumanMultiplier, 3);
  assert.deepEqual(tripleYakumanClosedTanki.yakuNames, ['四暗刻（单骑）', '大四喜', '字一色']);
  assert.equal(tripleYakumanClosedTanki.payment.ron, 96000);

  // 10. WRC 2025 Limit Tiers: 11–12 han = Sanbaiman (24000), 13+ han = Yonbaiman / 四倍满 (32000)!
  //     Chinitsu(6) + Ryanpeikou(3) + Pinfu(1) + Tanyao(1) = 11 han (Ron) / 12 han (Tsumo)
  const elevenHan = evalDirectHand({
    handCodes: ['2m', '2m', '3m', '3m', '4m', '4m', '5m', '5m', '6m', '6m', '7m', '7m', '8m', '8m'],
    winCode: '4m',
    seat: 1,
    winType: 'ron',
  });
  assert.equal(elevenHan.isYakuman, false);
  assert.equal(elevenHan.totalHan, 11);
  assert.equal(elevenHan.limitName, '三倍满');
  assert.equal(elevenHan.basePoints, 6000);
  assert.equal(elevenHan.payment.ron, 24000);

  const twelveHan = evalDirectHand({
    handCodes: ['2m', '2m', '3m', '3m', '4m', '4m', '5m', '5m', '6m', '6m', '7m', '7m', '8m', '8m'],
    winCode: '4m',
    seat: 1,
    winType: 'tsumo',
  });
  assert.equal(twelveHan.isYakuman, false);
  assert.equal(twelveHan.totalHan, 12);
  assert.equal(twelveHan.limitName, '三倍满');
  assert.equal(twelveHan.basePoints, 6000);
  assert.equal(twelveHan.payment.total, 24000);

  const thirteenHan = evalDirectHand({
    handCodes: ['2m', '2m', '3m', '3m', '4m', '4m', '5m', '5m', '6m', '6m', '7m', '7m', '8m', '8m'],
    winCode: '4m',
    seat: 1,
    winType: 'ron',
    doraIndicators: ['7m'], // 8m x2 = 2 dora -> 11 + 2 = 13 han!
  });
  assert.equal(thirteenHan.isYakuman, false);
  assert.equal(thirteenHan.totalHan, 13);
  assert.equal(thirteenHan.limitName, '四倍满');
  assert.equal(thirteenHan.basePoints, 8000);
  assert.equal(thirteenHan.payment.ron, 32000);

  const fourteenHan = evalDirectHand({
    handCodes: ['2m', '2m', '3m', '3m', '4m', '4m', '5m', '5m', '6m', '6m', '7m', '7m', '8m', '8m'],
    winCode: '4m',
    seat: 1,
    winType: 'tsumo',
    doraIndicators: ['7m'], // 12 + 2 = 14 han -> still 8000 base Yonbaiman (non-yakuman)!
  });
  assert.equal(fourteenHan.isYakuman, false);
  assert.equal(fourteenHan.totalHan, 14);
  assert.equal(fourteenHan.limitName, '四倍满');
  assert.equal(fourteenHan.basePoints, 8000);
  assert.equal(fourteenHan.payment.total, 32000);

  // 11. WRC 2025 Renhou (人和): non-stacking Mangan (live game + direct eval)
  const renhouWall = buildRiichiWallSpec(SCENARIO_RENHOU);
  let stRen = mjRiichi.create({ seats: 4, options: { wallSpec: renhouWall } });
  stRen = mjRiichi.apply(stRen, 0, findDiscard(mjRiichi.legal(stRen, 0), '5m').id);
  assert.equal(stRen.phase, PHASE.CLAIM_WINDOW);
  assert.deepEqual(mjRiichi.actors(stRen), [3]);
  stRen = mjRiichi.apply(stRen, 3, 'ron');
  const outRen = mjRiichi.outcome(stRen);
  const wbRen = outRen.settlement.breakdown.winners[0];
  assert.deepEqual(wbRen.yakuNames, ['人和']);
  assert.equal(wbRen.dora.total, 0, 'Renhou must NOT stack with Dora');
  assert.equal(wbRen.totalHan, 5);
  assert.equal(wbRen.basePoints, 2000);
  assert.equal(wbRen.payment.ron, 8000);
  assert.deepEqual(outRen.deltas, [-8000, 0, 0, 8000]);

  // Higher normal hand on Turn-0 Ron beats Renhou Mangan without stacking Renhou on top
  const renhouBeatenByChinitsu = evalDirectHand({
    handCodes: ['2m', '3m', '4m', '4m', '5m', '6m', '7m', '8m', '9m', '5m', '6m', '7m', '8m', '8m'],
    winCode: '7m',
    seat: 1,
    winType: 'ron',
    discardCount: 0,
    anyMeldCalled: false,
  });
  assert.ok(renhouBeatenByChinitsu.yakuNames.includes('清一色'));
  assert.ok(!renhouBeatenByChinitsu.yakuNames.includes('人和'));
  assert.equal(renhouBeatenByChinitsu.payment.ron, 12000); // 7 han Haneman (6 Chinitsu + 1 Pinfu)

  // 12. Base point formula spot checks
  assert.equal(calculateBasePoints({ totalHan: 3, fu: 40 }).basePoints, 1280);
  assert.equal(calculateBasePoints({ totalHan: 3, fu: 60, kiriageMangan: true }).basePoints, 2000);
  assert.equal(calculateBasePoints({ totalHan: 4, fu: 30, kiriageMangan: true }).basePoints, 2000);
  assert.equal(calculateBasePoints({ totalHan: 12, fu: 30 }).basePoints, 6000);
  assert.equal(calculateBasePoints({ totalHan: 13, fu: 30 }).basePoints, 8000);
  assert.equal(calculatePayments({ basePoints: 1280, isDealer: false, winType: 'ron' }).ron, 5200);
  assert.equal(calculatePayments({ basePoints: 1280, isDealer: true, winType: 'ron' }).ron, 7700);
});

// ============================================================================
// 8. Golden Case: WRC 2025 Pao (Daisangen, Daisuushii, Suukantsu — Fed Yakuman Only),
//    NO Robbing Ankan (Even Kokushi), YES Robbing Added Kong (Kakan)
// ============================================================================

test('golden: WRC 2025 Pao (Daisangen, Daisuushii, Suukantsu; fed yakuman only), NO robbing Ankan even for Kokushi, YES robbing Kakan', () => {
  // 8A. Daisangen Pao (Tsumo full liability vs Ron 50/50 split)
  const daisangenWall = buildRiichiWallSpec({
    dealer: 0,
    hands: [
      ['2p', '2p', '4p', '4p', '6p', '6p', '8p', '8p', '2s', '2s', '4s', '4s', '3z'],
      ['5z', '5z', '6z', '6z', '7z', '7z', '2m', '3m', '4m', '9s', '1m', '9m', '1p'],
      ['3p', '3p', '5p', '5p', '7p', '7p', '9p', '9p', '3s', '3s', '5s', '5s', '4z'],
      ['5m', '5m', '7m', '7m', '8m', '8m', '6s', '6s', '7s', '7s', '8s', '8s', '2z'],
    ],
    dealerDraw: '5z',
    nextDraws: ['6z', '7z', '1z', '9s', '3z', '9s'],
  });
  let st = mjRiichi.create({ seats: 4, options: { wallSpec: daisangenWall } });
  st = mjRiichi.apply(st, 0, findDiscard(mjRiichi.legal(st, 0), '5z').id);
  st = mjRiichi.apply(st, 1, findByType(mjRiichi.legal(st, 1), 'pong').id);
  st = mjRiichi.apply(st, 1, findDiscard(mjRiichi.legal(st, 1), '1m').id);
  st = mjRiichi.apply(st, 2, findDiscard(mjRiichi.legal(st, 2), '6z').id);
  st = mjRiichi.apply(st, 1, findByType(mjRiichi.legal(st, 1), 'pong').id);
  st = mjRiichi.apply(st, 1, findDiscard(mjRiichi.legal(st, 1), '9m').id);
  st = mjRiichi.apply(st, 2, findDiscard(mjRiichi.legal(st, 2), '7z').id);
  st = mjRiichi.apply(st, 1, findByType(mjRiichi.legal(st, 1), 'pong').id);
  assert.equal(st.variantState.pao.daisangen[1], 2);
  st = mjRiichi.apply(st, 1, findDiscard(mjRiichi.legal(st, 1), '1p').id);
  st = mjRiichi.apply(st, 2, findDiscard(mjRiichi.legal(st, 2), '1z').id);

  // Ron 50/50 split between Pao Seat 2 & Discarder Seat 3
  let stRon = mjRiichi.apply(st, 3, findDiscard(mjRiichi.legal(st, 3), '9s').id);
  stRon = mjRiichi.apply(stRon, 1, 'ron');
  assert.deepEqual(mjRiichi.outcome(stRon).deltas, [0, 32000, -16000, -16000]);

  // Tsumo full liability on Pao Seat 2
  let stTsumo = mjRiichi.apply(st, 3, findDiscard(mjRiichi.legal(st, 3), '2z').id);
  stTsumo = mjRiichi.apply(stTsumo, 0, findDiscard(mjRiichi.legal(stTsumo, 0), '3z').id);
  stTsumo = mjRiichi.apply(stTsumo, 1, 'tsumo');
  assert.deepEqual(mjRiichi.outcome(stTsumo).deltas, [0, 32000, -32000, 0]);

  // 8B. Daisuushii Pao (4th wind meld fed by Seat 2)
  const daisuushiiWall = buildRiichiWallSpec({
    dealer: 0,
    hands: [
      ['2p', '2p', '4p', '4p', '6p', '6p', '8p', '8p', '2s', '2s', '4s', '4s', '5z'],
      ['1z', '1z', '2z', '2z', '3z', '3z', '4z', '4z', '9s', '1m', '3m', '7m', '9m'],
      ['3p', '3p', '5p', '5p', '7p', '7p', '9p', '9p', '3s', '3s', '5s', '5s', '6z'],
      ['2m', '2m', '4m', '4m', '6m', '6m', '8m', '8m', '6s', '6s', '7s', '7s', '7z'],
    ],
    dealerDraw: '1z',
    nextDraws: ['2z', '3z', '4z', '5z', '9s', '5z', '9s'],
  });
  let stD4 = mjRiichi.create({ seats: 4, options: { wallSpec: daisuushiiWall } });
  stD4 = mjRiichi.apply(stD4, 0, findDiscard(mjRiichi.legal(stD4, 0), '1z').id);
  stD4 = mjRiichi.apply(stD4, 1, findByType(mjRiichi.legal(stD4, 1), 'pong').id);
  stD4 = mjRiichi.apply(stD4, 1, findDiscard(mjRiichi.legal(stD4, 1), '1m').id);
  stD4 = mjRiichi.apply(stD4, 2, findDiscard(mjRiichi.legal(stD4, 2), '2z').id);
  stD4 = mjRiichi.apply(stD4, 1, findByType(mjRiichi.legal(stD4, 1), 'pong').id);
  stD4 = mjRiichi.apply(stD4, 1, findDiscard(mjRiichi.legal(stD4, 1), '3m').id);
  stD4 = mjRiichi.apply(stD4, 2, findDiscard(mjRiichi.legal(stD4, 2), '3z').id);
  stD4 = mjRiichi.apply(stD4, 1, findByType(mjRiichi.legal(stD4, 1), 'pong').id);
  stD4 = mjRiichi.apply(stD4, 1, findDiscard(mjRiichi.legal(stD4, 1), '7m').id);
  stD4 = mjRiichi.apply(stD4, 2, findDiscard(mjRiichi.legal(stD4, 2), '4z').id);
  stD4 = mjRiichi.apply(stD4, 1, findByType(mjRiichi.legal(stD4, 1), 'pong').id);
  assert.equal(stD4.variantState.pao.daisuushii[1], 2);
  stD4 = mjRiichi.apply(stD4, 1, findDiscard(mjRiichi.legal(stD4, 1), '9m').id);
  stD4 = mjRiichi.apply(stD4, 2, findDiscard(mjRiichi.legal(stD4, 2), '5z').id);
  assert.equal(stD4.phase, PHASE.CLAIM_WINDOW);
  assert.deepEqual(mjRiichi.actors(stD4), [0]);
  assert.deepEqual(
    mjRiichi.legal(stD4, 0).map((a) => a.id),
    ['ron', 'pass'],
  );
  stD4 = mjRiichi.apply(stD4, 0, 'pass');
  assert.equal(stD4.phase, PHASE.PLAY_TURN);
  assert.equal(stD4.currentSeat, 3);

  let stD4Ron = mjRiichi.apply(stD4, 3, findDiscard(mjRiichi.legal(stD4, 3), '9s').id);
  stD4Ron = mjRiichi.apply(stD4Ron, 1, 'ron');
  assert.deepEqual(mjRiichi.outcome(stD4Ron).deltas, [0, 32000, -16000, -16000]);

  let stD4Tsumo = mjRiichi.apply(stD4, 3, findDiscard(mjRiichi.legal(stD4, 3), '7z').id);
  stD4Tsumo = mjRiichi.apply(stD4Tsumo, 0, findDiscard(mjRiichi.legal(stD4Tsumo, 0), '5z').id);
  stD4Tsumo = mjRiichi.apply(stD4Tsumo, 1, 'tsumo');
  assert.deepEqual(mjRiichi.outcome(stD4Tsumo).deltas, [0, 32000, -32000, 0]);

  // 8C. Suukantsu Pao (4th kong fed via Open Kong by Seat 2)
  const suukantsuWall = buildRiichiWallSpec({
    dealer: 0,
    hands: [
      ['2p', '2p', '4p', '4p', '6p', '6p', '8p', '8p', '2s', '2s', '4s', '4s', '1z'],
      ['1m', '1m', '1m', '3m', '3m', '3m', '5m', '5m', '5m', '7m', '7m', '7m', '9s'],
      ['3p', '3p', '5p', '5p', '7p', '7p', '9p', '9p', '3s', '3s', '5s', '5s', '2z'],
      ['2m', '2m', '6m', '6m', '9m', '9m', '1p', '1p', '6s', '6s', '7s', '7s', '3z'],
    ],
    dealerDraw: '1m',
    nextDraws: ['3m', '5m', '7m', '1z', '9s', '2z', '9s'],
    rinshan: ['5z', '6z', '7z', '4z'],
  });
  let stSk = mjRiichi.create({ seats: 4, options: { wallSpec: suukantsuWall } });
  // Kong #1 (1m from S0)
  stSk = mjRiichi.apply(stSk, 0, findDiscard(mjRiichi.legal(stSk, 0), '1m').id);
  stSk = mjRiichi.apply(stSk, 1, 'kong');
  stSk = mjRiichi.apply(stSk, 1, findDiscard(mjRiichi.legal(stSk, 1), '5z').id);
  // Kong #2 (3m from S2)
  stSk = mjRiichi.apply(stSk, 2, findDiscard(mjRiichi.legal(stSk, 2), '3m').id);
  stSk = mjRiichi.apply(stSk, 1, 'kong');
  stSk = mjRiichi.apply(stSk, 1, findDiscard(mjRiichi.legal(stSk, 1), '6z').id);
  // Kong #3 (5m from S2)
  stSk = mjRiichi.apply(stSk, 2, findDiscard(mjRiichi.legal(stSk, 2), '5m').id);
  stSk = mjRiichi.apply(stSk, 1, 'kong');
  stSk = mjRiichi.apply(stSk, 1, findDiscard(mjRiichi.legal(stSk, 1), '7z').id);
  // Kong #4 (7m from S2 -> Suukantsu Pao on Seat 2!)
  stSk = mjRiichi.apply(stSk, 2, findDiscard(mjRiichi.legal(stSk, 2), '7m').id);
  stSk = mjRiichi.apply(stSk, 1, 'kong');
  assert.equal(stSk.variantState.pao.suukantsu[1], 2);
  stSk = mjRiichi.apply(stSk, 1, findDiscard(mjRiichi.legal(stSk, 1), '4z').id);
  stSk = mjRiichi.apply(stSk, 2, findDiscard(mjRiichi.legal(stSk, 2), '1z').id);
  assert.equal(stSk.phase, PHASE.CLAIM_WINDOW);
  assert.deepEqual(mjRiichi.actors(stSk), [0]);
  assert.deepEqual(
    mjRiichi.legal(stSk, 0).map((a) => a.id),
    ['ron', 'pass'],
  );
  stSk = mjRiichi.apply(stSk, 0, 'pass');
  assert.equal(stSk.phase, PHASE.PLAY_TURN);
  assert.equal(stSk.currentSeat, 3);

  let stSkRon = mjRiichi.apply(stSk, 3, findDiscard(mjRiichi.legal(stSk, 3), '9s').id);
  stSkRon = mjRiichi.apply(stSkRon, 1, 'ron');
  assert.deepEqual(mjRiichi.outcome(stSkRon).deltas, [0, 32000, -16000, -16000]);
  assert.deepEqual(mjRiichi.outcome(stSkRon).settlement.breakdown.winners[0].yakuNames, ['四杠子']);

  let stSkTsumo = mjRiichi.apply(stSk, 3, findDiscard(mjRiichi.legal(stSk, 3), '3z').id);
  stSkTsumo = mjRiichi.apply(stSkTsumo, 0, findDiscard(mjRiichi.legal(stSkTsumo, 0), '2z').id);
  assert.equal(stSkTsumo.phase, PHASE.CLAIM_WINDOW);
  assert.deepEqual(mjRiichi.actors(stSkTsumo), [2]);
  assert.deepEqual(
    mjRiichi.legal(stSkTsumo, 2).map((a) => a.id),
    ['ron', 'pass'],
  );
  stSkTsumo = mjRiichi.apply(stSkTsumo, 2, 'pass');
  assert.equal(stSkTsumo.phase, PHASE.PLAY_TURN);
  assert.equal(stSkTsumo.currentSeat, 1);
  stSkTsumo = mjRiichi.apply(stSkTsumo, 1, 'tsumo');
  assert.deepEqual(mjRiichi.outcome(stSkTsumo).deltas, [0, 32000, -32000, 0]);

  // 8D. Pao applies ONLY to the fed Yakuman (Daisangen fed by S2 + Tsuuiisou NOT fed = 2x Yakuman)
  const stackedPaoWall = buildRiichiWallSpec({
    dealer: 0,
    hands: [
      ['2p', '2p', '4p', '4p', '6p', '6p', '8p', '8p', '2s', '2s', '4s', '4s', '3z'],
      ['5z', '5z', '6z', '6z', '7z', '7z', '1z', '1z', '1z', '2z', '1m', '9m', '1p'],
      ['3p', '3p', '5p', '5p', '7p', '7p', '9p', '9p', '3s', '3s', '5s', '5s', '4z'],
      ['5m', '5m', '7m', '7m', '8m', '8m', '6s', '6s', '7s', '7s', '8s', '8s', '9s'],
    ],
    dealerDraw: '5z',
    nextDraws: ['6z', '7z', '4z', '2z', '3z', '2z'],
  });
  let stStack = mjRiichi.create({ seats: 4, options: { wallSpec: stackedPaoWall } });
  stStack = mjRiichi.apply(stStack, 0, findDiscard(mjRiichi.legal(stStack, 0), '5z').id);
  stStack = mjRiichi.apply(stStack, 1, findByType(mjRiichi.legal(stStack, 1), 'pong').id);
  stStack = mjRiichi.apply(stStack, 1, findDiscard(mjRiichi.legal(stStack, 1), '1m').id);
  stStack = mjRiichi.apply(stStack, 2, findDiscard(mjRiichi.legal(stStack, 2), '6z').id);
  stStack = mjRiichi.apply(stStack, 1, findByType(mjRiichi.legal(stStack, 1), 'pong').id);
  stStack = mjRiichi.apply(stStack, 1, findDiscard(mjRiichi.legal(stStack, 1), '9m').id);
  stStack = mjRiichi.apply(stStack, 2, findDiscard(mjRiichi.legal(stStack, 2), '7z').id);
  stStack = mjRiichi.apply(stStack, 1, findByType(mjRiichi.legal(stStack, 1), 'pong').id);
  stStack = mjRiichi.apply(stStack, 1, findDiscard(mjRiichi.legal(stStack, 1), '1p').id);
  stStack = mjRiichi.apply(stStack, 2, findDiscard(mjRiichi.legal(stStack, 2), '4z').id);

  // Ron from S3: Daisangen 50/50 (S2 -16000, S3 -16000) + non-Pao Tsuuiisou (S3 -32000) -> S2 -16000, S3 -48000!
  let stStackRon = mjRiichi.apply(stStack, 3, findDiscard(mjRiichi.legal(stStack, 3), '2z').id);
  stStackRon = mjRiichi.apply(stStackRon, 1, 'ron');
  assert.deepEqual(mjRiichi.outcome(stStackRon).deltas, [0, 64000, -16000, -48000]);

  // Tsumo by S1: Daisangen Pao full (S2 -32000) + non-Pao Tsuuiisou normal split (S0 -16000, S2 -8000, S3 -8000)
  let stStackTsumo = mjRiichi.apply(stStack, 3, findDiscard(mjRiichi.legal(stStack, 3), '9s').id);
  stStackTsumo = mjRiichi.apply(stStackTsumo, 0, findDiscard(mjRiichi.legal(stStackTsumo, 0), '3z').id);
  stStackTsumo = mjRiichi.apply(stStackTsumo, 1, 'tsumo');
  assert.deepEqual(mjRiichi.outcome(stStackTsumo).deltas, [-16000, 64000, -40000, -8000]);

  // 8E. WRC 2025 FORBIDS robbing Concealed Kong (Ankan) even for Kokushi Musou!
  const kokushiAnkanWall = buildRiichiWallSpec({
    dealer: 0,
    hands: [
      ['1z', '1z', '1z', '2m', '3m', '4m', '5p', '6p', '7p', '2s', '3s', '4s', '8s'],
      ['1m', '9m', '1p', '9p', '1s', '9s', '2z', '3z', '4z', '5z', '6z', '7z', '1m'],
      null,
      null,
    ],
    dealerDraw: '1z',
  });
  let stKok = mjRiichi.create({ seats: 4, options: { wallSpec: kokushiAnkanWall } });
  stKok = mjRiichi.apply(stKok, 0, 'ankan:1z');
  assert.equal(
    stKok.phase,
    PHASE.PLAY_TURN,
    'WRC 2025 forbids robbing Concealed Kong (Ankan), even for Kokushi Musou',
  );
  assert.equal(stKok.currentSeat, 0);
  assert.equal(stKok.players[0].melds[0].type, 'concealed_kong');

  const nonKokAnkanWall = buildRiichiWallSpec({
    dealer: 0,
    hands: [
      ['5m', '5m', '5m', '1p', '2p', '3p', '7p', '8p', '9p', '1s', '2s', '3s', '1z'],
      ['4m', '6m', '2p', '3p', '4p', '5p', '6p', '7p', '4s', '5s', '6s', '7z', '7z'],
      null,
      null,
    ],
    dealerDraw: '5m',
  });
  let stNoRob = mjRiichi.create({ seats: 4, options: { wallSpec: nonKokAnkanWall } });
  stNoRob = mjRiichi.apply(stNoRob, 0, 'ankan:5m');
  assert.equal(stNoRob.phase, PHASE.PLAY_TURN, 'Standard hand must NOT rob Ankan');

  // 8F. Added Kong (加杠 / Kakan) CAN be robbed (Chankan +1 han satisfies yaku gate)
  const kakanWall = buildRiichiWallSpec(SCENARIO_ROB_KAKAN);
  let stKak = mjRiichi.create({ seats: 4, options: { wallSpec: kakanWall } });
  stKak = mjRiichi.apply(stKak, 0, findDiscard(mjRiichi.legal(stKak, 0), '8s').id);
  stKak = mjRiichi.apply(stKak, 1, findByType(mjRiichi.legal(stKak, 1), 'pong').id);
  stKak = mjRiichi.apply(stKak, 1, findDiscard(mjRiichi.legal(stKak, 1), '4z').id);
  stKak = mjRiichi.apply(stKak, 2, findDiscard(mjRiichi.legal(stKak, 2), '3z').id);
  stKak = mjRiichi.apply(stKak, 3, findDiscard(mjRiichi.legal(stKak, 3), '2z').id);
  stKak = mjRiichi.apply(stKak, 0, findDiscard(mjRiichi.legal(stKak, 0), '4z').id);
  const kakanAct = findByType(mjRiichi.legal(stKak, 1), 'kakan');
  stKak = mjRiichi.apply(stKak, 1, kakanAct.id);
  assert.equal(stKak.phase, PHASE.ROB_KONG_WINDOW);
  assert.deepEqual(mjRiichi.actors(stKak), [2]);
  stKak = mjRiichi.apply(stKak, 2, 'ron');
  const outKak = mjRiichi.outcome(stKak);
  assert.deepEqual(outKak.winners, [2]);
  assert.deepEqual(outKak.settlement.breakdown.winners[0].yakuNames, ['抢杠']);
  assert.equal(outKak.settlement.breakdown.winners[0].fu, 40);
  assert.deepEqual(outKak.deltas, [0, -1300, 1300, 0]);
  assert.equal(auditTileConservation(stKak).ok, true);
});

// ============================================================================
// 9. Golden Case: WRC 2025 Riichi With < 1000 Points & 1–3 Remaining Live Wall Tiles
// ============================================================================

test('golden: WRC 2025 allows Riichi with < 1000 points (negative score) and 1-3 live wall tiles (forbids 0)', () => {
  // 9A. Sub-1000 and 0-point Riichi declarations succeed and deduct into negative scores
  const lowScoreWall = buildRiichiWallSpec(SCENARIO_RIICHI_STICK_AND_URADORA);
  for (const startPts of [500, 0]) {
    let stLow = mjRiichi.create({
      seats: 4,
      options: {
        wallSpec: lowScoreWall,
        initialScores: [startPts, 30000, 30000, 30000],
      },
    });
    const riichiAct = findRiichi(mjRiichi.legal(stLow, 0), '1z');
    stLow = mjRiichi.apply(stLow, 0, riichiAct.id);
    assert.equal(stLow.players[0].riichi, true, `startPts=${startPts} must allow Riichi`);
    assert.equal(stLow.players[0].score, startPts - 1000);
    assert.equal(stLow.riichiSticks, 1);
    assert.equal(totalPointsWithSticks(stLow), startPts + 90000);
  }

  // 9B. Live wall remaining 3 and 1 allow Riichi; remaining 0 (Haitei final turn) forbids Riichi
  const lateWall = buildRiichiWallSpec({
    dealer: 0,
    hands: [
      ['1m', '2m', '3m', '4p', '5p', '6p', '9p', '9p', '5s', '6s', '7s', '8s', '9s'], // tenpai 4s/7s (acts at wall=1)
      ['1p', '2p', '3p', '4p', '5p', '6p', '7p', '8p', '9p', '2s', '3s', '5s', '5s'], // tenpai 1s/4s (acts at wall=0)
      ['2m', '3m', '7m', '8m', '9m', '1p', '2p', '3p', '8p', '8p', '4s', '5s', '6s'], // tenpai 1m/4m (acts at wall=3)
      ['3m', '6m', '9m', '2p', '5p', '8p', '2s', '8s', '9s', '1z', '2z', '3z', '4z'], // noten
    ],
    dealerDraw: '7z',
    doraIndicators: ['6z'],
  });
  let st = mjRiichi.create({ seats: 4, options: { wallSpec: lateWall } });

  let checkedWall3 = false;
  let checkedWall1 = false;
  let checkedWall0 = false;
  let steps = 0;

  while (mjRiichi.outcome(st) === null) {
    const actor = mjRiichi.actors(st)[0];
    const legal = mjRiichi.legal(st, actor);

    if (st.phase === PHASE.CLAIM_WINDOW || st.phase === PHASE.ROB_KONG_WINDOW) {
      st = mjRiichi.apply(st, actor, 'pass');
    } else {
      const rem = st.wall.liveWall.length;
      if (rem === 3 && actor === 2 && !checkedWall3) {
        const r3 = legal.find((a) => a.type === 'riichi' && a.isTsumogiri);
        assert.ok(r3, 'WRC 2025 must allow Riichi when 3 live wall tiles remain');
        let branch3 = mjRiichi.apply(st, 2, r3.id);
        while (branch3.phase === PHASE.CLAIM_WINDOW) {
          branch3 = mjRiichi.apply(branch3, mjRiichi.actors(branch3)[0], 'pass');
        }
        assert.equal(branch3.players[2].riichi, true);
        assert.equal(branch3.riichiSticks, 1);
        checkedWall3 = true;
      }

      if (rem === 1 && actor === 0 && !checkedWall1) {
        const r1 = legal.find((a) => a.type === 'riichi' && a.isTsumogiri);
        assert.ok(r1, 'WRC 2025 must allow Riichi when 1 live wall tile remains');
        let branch1 = mjRiichi.apply(st, 0, r1.id);
        while (branch1.phase === PHASE.CLAIM_WINDOW) {
          branch1 = mjRiichi.apply(branch1, mjRiichi.actors(branch1)[0], 'pass');
        }
        assert.equal(branch1.players[0].riichi, true);
        assert.equal(branch1.riichiSticks, 1);
        checkedWall1 = true;
      }

      if (rem === 0 && actor === 1 && !checkedWall0) {
        const r0 = legal.find((a) => a.type === 'riichi');
        assert.equal(r0, undefined, 'Riichi must NOT be legal when 0 live wall tiles remain');
        checkedWall0 = true;
      }

      const tsumogiri = legal.find((a) => a.type === 'discard' && a.isTsumogiri);
      assert.ok(tsumogiri, 'Must have tsumogiri discard');
      st = mjRiichi.apply(st, actor, tsumogiri.id);
    }

    steps += 1;
    assert.ok(steps < 400);
  }

  assert.equal(checkedWall3, true);
  assert.equal(checkedWall1, true);
  assert.equal(checkedWall0, true);
  assert.equal(st.settlement.kind, 'exhaustive_draw');
});

// ============================================================================
// 10. Golden Case: Exhaustive Draw Noten Penalties & NO Nagashi Mangan
// ============================================================================

test('golden: full-wall exhaustive draw settles WRC tenpai/noten penalties accurately and never awards Nagashi Mangan', () => {
  // 10A. Seat 0 & Seat 2 are Tenpai; Seat 1 & Seat 3 are Noten -> [+1500, -1500, +1500, -1500]
  //      Every tile code appears <= 3 times across hands + dealerDraw + doraIndicators (exact 4 copies in 136-tile wall)
  const drawWall = buildRiichiWallSpec({
    dealer: 0,
    hands: [
      ['1m', '2m', '3m', '4p', '5p', '6p', '9p', '9p', '5s', '6s', '7s', '8s', '9s'], // tenpai 4s/7s
      ['1m', '4m', '7m', '1p', '4p', '7p', '1s', '4s', '7s', '1z', '2z', '3z', '4z'], // noten
      ['2m', '3m', '7m', '8m', '9m', '1p', '2p', '3p', '8p', '8p', '4s', '5s', '6s'], // tenpai 1m/4m
      ['3m', '6m', '9m', '2p', '5p', '8p', '2s', '5s', '8s', '5z', '6z', '7z', '9s'], // noten
    ],
    dealerDraw: '3p',
    doraIndicators: ['1z'],
  });
  let st = mjRiichi.create({ seats: 4, options: { wallSpec: drawWall } });

  let steps = 0;
  while (mjRiichi.outcome(st) === null) {
    const actor = mjRiichi.actors(st)[0];
    const legal = mjRiichi.legal(st, actor);
    if (st.phase === PHASE.CLAIM_WINDOW || st.phase === PHASE.ROB_KONG_WINDOW) {
      st = mjRiichi.apply(st, actor, 'pass');
    } else {
      const tsumogiri = legal.find((a) => a.type === 'discard' && a.isTsumogiri);
      assert.ok(tsumogiri, 'Must have tsumogiri discard');
      st = mjRiichi.apply(st, actor, tsumogiri.id);
    }
    steps += 1;
    assert.ok(steps < 400);
  }

  const out = mjRiichi.outcome(st);
  assert.equal(st.settlement.kind, 'exhaustive_draw');
  assert.equal(st.settlement.breakdown.nagashiMangan, false);
  assert.deepEqual(out.winners, []);
  assert.deepEqual(st.settlement.tenpaiSeats, [0, 2]);
  assert.deepEqual(out.deltas, [1500, -1500, 1500, -1500]);
  assert.deepEqual(out.scores, [31500, 28500, 31500, 28500]);
  assert.equal(out.seatResults[0].tenpai, true);
  assert.equal(out.seatResults[1].tenpai, false);
  assert.equal(auditTileConservation(st).ok, true);

  // 10B. Nagashi Mangan negative check: Seat 0 discards 18 unclaimed terminals/honors -> NO Nagashi Mangan under WRC 2025
  const notenSimpleHand = ['2m', '3m', '5m', '6m', '8m', '2p', '3p', '5p', '6p', '8p', '2s', '5s', '8s'];
  const s0Orphans = [
    '1m', '1m', '1m', '9m', '9m', '9m', '9m',
    '1p', '1p', '1p', '1p', '9p', '9p', '9p', '9p',
    '1s', '1s',
  ];
  const otherDraws = [
    '4m', '4m', '4m', '4m', '7m', '7m', '7m', '7m',
    '4p', '4p', '4p', '4p', '7p', '7p', '7p', '7p',
    '3s', '3s', '3s', '3s', '4s', '4s', '4s', '4s',
    '6s', '6s', '6s', '6s', '7s', '7s', '7s', '7s',
    '1s', '1s', '9s', '9s', '9s', '9s',
    '1z', '1z', '1z', '1z', '2z', '2z', '2z', '2z',
    '3z', '3z', '3z', '3z', '4z',
  ];
  const nagNextDraws = [];
  for (let i = 0; i < 68; i += 1) {
    nagNextDraws.push(i % 4 === 3 ? s0Orphans.shift() : otherDraws.shift());
  }
  const nagashiWall = buildRiichiWallSpec({
    dealer: 0,
    hands: [notenSimpleHand, notenSimpleHand, notenSimpleHand, notenSimpleHand],
    dealerDraw: '1m',
    nextDraws: nagNextDraws,
  });
  let stNag = mjRiichi.create({ seats: 4, options: { wallSpec: nagashiWall } });
  let nagSteps = 0;
  while (mjRiichi.outcome(stNag) === null) {
    const actor = mjRiichi.actors(stNag)[0];
    const legal = mjRiichi.legal(stNag, actor);
    if (stNag.phase === PHASE.CLAIM_WINDOW || stNag.phase === PHASE.ROB_KONG_WINDOW) {
      stNag = mjRiichi.apply(stNag, actor, 'pass');
    } else {
      const tsumogiri = legal.find((a) => a.type === 'discard' && a.isTsumogiri);
      assert.ok(tsumogiri);
      stNag = mjRiichi.apply(stNag, actor, tsumogiri.id);
    }
    nagSteps += 1;
    assert.ok(nagSteps < 400);
  }
  assert.equal(stNag.players[0].discardLog.length, 18);
  assert.ok(
    stNag.players[0].discardLog.every((d) => isTerminalOrHonor(d.code) && d.claimedBy === null),
    'Seat 0 must have discarded 18 unclaimed terminals/honors',
  );
  const outNag = mjRiichi.outcome(stNag);
  assert.equal(stNag.settlement.kind, 'exhaustive_draw');
  assert.deepEqual(outNag.winners, []);
  assert.deepEqual(outNag.deltas, [0, 0, 0, 0], 'WRC 2025 has NO Nagashi Mangan');
});

// ============================================================================
// 11. Golden Case: WRC 2025 Head Bump & Defaults vs Project House Rules
// ============================================================================

test('rule differences: WRC 2025 default (head_bump, kiriage, no abortive draws, kuitan) vs project house rules', () => {
  // 11A. Kiriage Mangan (4 han 30 fu): WRC 2025 = 8000 vs Non-Kiriage = 7700
  const kiriWall = buildRiichiWallSpec(SCENARIO_4HAN_30FU_KIRIAGE);
  for (const kiriageMangan of [true, false]) {
    let st = mjRiichi.create({ seats: 4, options: { wallSpec: kiriWall, kiriageMangan } });
    assert.equal(st.config.isVanillaWrc, kiriageMangan);
    st = mjRiichi.apply(st, 0, findDiscard(mjRiichi.legal(st, 0), '1z').id);
    st = mjRiichi.apply(st, 1, findDiscard(mjRiichi.legal(st, 1), '1z').id);
    st = mjRiichi.apply(st, 2, findDiscard(mjRiichi.legal(st, 2), '2z').id);
    st = mjRiichi.apply(st, 3, findDiscard(mjRiichi.legal(st, 3), '3z').id);
    st = mjRiichi.apply(st, 0, findDiscard(mjRiichi.legal(st, 0), '6p').id);
    st = mjRiichi.apply(st, 3, 'ron');
    const out = mjRiichi.outcome(st);
    const expected = kiriageMangan ? 8000 : 7700;
    assert.equal(out.deltas[3], expected, `kiriageMangan=${kiriageMangan} must pay ${expected}`);
  }

  // 11B. WRC 2025 Head Bump (头跳唯一和家) vs House-Rule Sanchahou (三家和流局)
  const tripleWall = buildRiichiWallSpec(SCENARIO_TRIPLE_RON);
  let stWrc = mjRiichi.create({
    seats: 4,
    options: { wallSpec: tripleWall, riichiSticks: 2, honba: 1 },
  });
  assert.equal(stWrc.config.multiWinMode, 'head_bump');
  assert.equal(stWrc.config.isVanillaWrc, true);

  stWrc = mjRiichi.apply(stWrc, 0, findDiscard(mjRiichi.legal(stWrc, 0), '3z').id);
  stWrc = mjRiichi.apply(stWrc, 1, findDiscard(mjRiichi.legal(stWrc, 1), '8p').id);
  stWrc = mjRiichi.apply(stWrc, 2, findDiscard(mjRiichi.legal(stWrc, 2), '3z').id);
  stWrc = mjRiichi.apply(stWrc, 3, findDiscard(mjRiichi.legal(stWrc, 3), '3z').id);
  stWrc = mjRiichi.apply(stWrc, 0, findDiscard(mjRiichi.legal(stWrc, 0), '5m').id);
  assert.equal(stWrc.phase, PHASE.CLAIM_WINDOW);
  assert.deepEqual(mjRiichi.actors(stWrc).sort(), [1, 2, 3]);

  // Branch 1: Seat 3 and Seat 2 submit Ron first -> must wait for closer Seat 1; duplicate submission throws!
  let stHead1 = mjRiichi.apply(stWrc, 3, 'ron');
  assert.equal(stHead1.phase, PHASE.CLAIM_WINDOW, 'Head bump must still wait for closer Seats 1 and 2');
  assert.throws(
    () => mjRiichi.apply(stHead1, 3, 'ron'),
    /not an active actor/i,
    'Duplicate claim submission by Seat 3 must throw',
  );
  stHead1 = mjRiichi.apply(stHead1, 2, 'ron');
  assert.equal(stHead1.phase, PHASE.CLAIM_WINDOW, 'Head bump must still wait for closer Seat 1');
  stHead1 = mjRiichi.apply(stHead1, 1, 'ron');
  assert.equal(stHead1.phase, PHASE.ENDED);

  const outHead1 = mjRiichi.outcome(stHead1);
  assert.deepEqual(outHead1.winners, [1], 'WRC 2025 head_bump awards sole win to closest seat (Seat 1)');
  assert.deepEqual(outHead1.deltas, [-12300, 14300, 0, 0]);
  const wbs1 = outHead1.settlement.breakdown.winners;
  assert.equal(wbs1.length, 1);
  assert.equal(wbs1[0].seat, 1);
  assert.deepEqual(wbs1[0].yakuNames, ['场风·东', '一气通贯', '混一色']);
  assert.equal(wbs1[0].totalHan, 6);
  assert.equal(wbs1[0].limitName, '跳满');
  assert.equal(wbs1[0].payment.ron, 12000);
  assert.equal(wbs1[0].riichiBonus, 2000);
  assert.equal(wbs1[0].honbaBonus, 300);
  assert.equal(totalPointsWithSticks(stHead1), 122000);

  // Branch 2: If Seat 1 passes, Seat 2 beats Seat 3 as sole head-bump winner!
  let stHead2 = mjRiichi.apply(stWrc, 1, 'pass');
  stHead2 = mjRiichi.apply(stHead2, 3, 'ron');
  assert.equal(stHead2.phase, PHASE.CLAIM_WINDOW, 'Must still wait for closer Seat 2');
  stHead2 = mjRiichi.apply(stHead2, 2, 'ron');
  assert.equal(stHead2.phase, PHASE.ENDED);
  const outHead2 = mjRiichi.outcome(stHead2);
  assert.deepEqual(outHead2.winners, [2]);
  assert.equal(outHead2.deltas[3], 0, 'Seat 3 is bumped by closer Seat 2');
  assert.equal(outHead2.settlement.breakdown.winners[0].riichiBonus, 2000);
  assert.equal(outHead2.settlement.breakdown.winners[0].honbaBonus, 300);

  // Branch 3: House Rule (`abortiveDraws: true` -> `multiWinMode: 'abort_triple'`) aborts as Sanchahou
  let stHouseTriple = mjRiichi.create({
    seats: 4,
    options: { wallSpec: tripleWall, abortiveDraws: true },
  });
  assert.equal(stHouseTriple.config.isVanillaWrc, false);
  assert.equal(stHouseTriple.config.multiWinMode, 'abort_triple');
  stHouseTriple = mjRiichi.apply(stHouseTriple, 0, findDiscard(mjRiichi.legal(stHouseTriple, 0), '3z').id);
  stHouseTriple = mjRiichi.apply(stHouseTriple, 1, findDiscard(mjRiichi.legal(stHouseTriple, 1), '8p').id);
  stHouseTriple = mjRiichi.apply(stHouseTriple, 2, findDiscard(mjRiichi.legal(stHouseTriple, 2), '3z').id);
  stHouseTriple = mjRiichi.apply(stHouseTriple, 3, findDiscard(mjRiichi.legal(stHouseTriple, 3), '3z').id);
  stHouseTriple = mjRiichi.apply(stHouseTriple, 0, findDiscard(mjRiichi.legal(stHouseTriple, 0), '5m').id);
  stHouseTriple = mjRiichi.apply(stHouseTriple, 1, 'ron');
  stHouseTriple = mjRiichi.apply(stHouseTriple, 2, 'ron');
  stHouseTriple = mjRiichi.apply(stHouseTriple, 3, 'ron');
  assert.equal(stHouseTriple.settlement.code, 'sanchahou');
  assert.deepEqual(mjRiichi.outcome(stHouseTriple).winners, []);

  // 11C. Kyuushu Kyuuhai (九种九牌): disabled in WRC 2025, enabled when abortiveDraws: true
  const kyuushuWall = buildDealerHandWallSpec({
    seat0Hand: ['1m', '9m', '1p', '9p', '1s', '9s', '1z', '2z', '3z', '4m', '5m', '6p', '7s'],
    dealerDraw: '5z',
  });
  const sKyuWrc = mjRiichi.create({ seats: 4, options: { wallSpec: kyuushuWall, abortiveDraws: false } });
  assert.ok(!mjRiichi.legal(sKyuWrc, 0).some((a) => a.id === 'kyuushu_kyuuhai'));
  let sKyuHouse = mjRiichi.create({ seats: 4, options: { wallSpec: kyuushuWall, abortiveDraws: true } });
  assert.ok(mjRiichi.legal(sKyuHouse, 0).some((a) => a.id === 'kyuushu_kyuuhai'));
  sKyuHouse = mjRiichi.apply(sKyuHouse, 0, 'kyuushu_kyuuhai');
  assert.equal(sKyuHouse.settlement.code, 'kyuushu_kyuuhai');

  // 11D. Suufon Renda (四风连打) & Suucha Riichi (四家立直): WRC continues, house rule aborts
  const suufonWall = buildRiichiWallSpec({
    dealer: 0,
    hands: [
      ['2m', '3m', '4m', '2p', '3p', '4p', '2s', '3s', '4s', '5m', '6m', '7m', '8p'],
      ['2m', '3m', '4m', '2p', '3p', '4p', '2s', '3s', '4s', '5p', '6p', '7p', '8s'],
      ['5m', '6m', '7m', '5p', '6p', '7p', '5s', '6s', '7s', '8m', '9m', '9p', '9s'],
      ['1m', '1m', '9m', '9m', '1p', '1p', '9p', '9p', '1s', '1s', '9s', '9s', '5z'],
    ],
    dealerDraw: '1z',
    nextDraws: ['1z', '1z', '1z'],
  });
  for (const abortiveDraws of [false, true]) {
    let stSf = mjRiichi.create({ seats: 4, options: { wallSpec: suufonWall, abortiveDraws } });
    for (let s = 0; s < 4; s += 1) {
      stSf = mjRiichi.apply(stSf, s, findDiscard(mjRiichi.legal(stSf, s), '1z').id);
    }
    if (abortiveDraws) {
      assert.equal(stSf.phase, PHASE.ENDED);
      assert.equal(stSf.settlement.code, 'suufon_renda');
    } else {
      assert.equal(stSf.phase, PHASE.PLAY_TURN);
      assert.equal(stSf.currentSeat, 0);
    }
  }

  const suuchaWall = buildRiichiWallSpec({
    dealer: 0,
    hands: [
      ['1m', '2m', '3m', '4m', '5m', '6m', '7m', '8m', '9m', '2p', '3p', '4p', '5p'],
      ['1m', '2m', '3m', '4m', '5m', '6m', '7m', '8m', '9m', '6p', '7p', '8p', '9p'],
      ['1s', '2s', '3s', '4s', '5s', '6s', '7s', '8s', '9s', '2p', '3p', '4p', '5p'],
      ['1s', '2s', '3s', '4s', '5s', '6s', '7s', '8s', '9s', '6p', '7p', '8p', '9p'],
    ],
    dealerDraw: '1z',
    nextDraws: ['2z', '3z', '4z'],
  });
  for (const abortiveDraws of [false, true]) {
    let stSr = mjRiichi.create({ seats: 4, options: { wallSpec: suuchaWall, abortiveDraws } });
    stSr = mjRiichi.apply(stSr, 0, findRiichi(mjRiichi.legal(stSr, 0), '1z').id);
    stSr = mjRiichi.apply(stSr, 1, findRiichi(mjRiichi.legal(stSr, 1), '2z').id);
    stSr = mjRiichi.apply(stSr, 2, findRiichi(mjRiichi.legal(stSr, 2), '3z').id);
    stSr = mjRiichi.apply(stSr, 3, findRiichi(mjRiichi.legal(stSr, 3), '4z').id);
    if (abortiveDraws) {
      assert.equal(stSr.phase, PHASE.ENDED);
      assert.equal(stSr.settlement.code, 'suucha_riichi');
    } else {
      assert.equal(stSr.phase, PHASE.PLAY_TURN);
      assert.equal(stSr.riichiSticks, 4);
      assert.ok(stSr.players.every((p) => p.riichi && p.doubleRiichi));
    }
  }

  // 11E. Kuitan (食断): WRC 2025 allows open Tanyao; kuitan: false blocks it
  const kuitanWall = buildRiichiWallSpec({
    dealer: 0,
    hands: [
      ['1m', '1m', '7m', '7m', '9m', '9m', '1p', '1p', '9p', '9p', '1s', '5s', '2z'],
      ['4m', '4m', '2p', '3p', '4p', '5p', '6p', '7p', '3s', '4s', '7s', '7s', '1z'],
      ['1m', '7m', '8m', '8m', '9m', '1p', '8p', '8p', '9p', '1s', '8s', '3z', '4z'],
      ['8m', '8m', '9m', '8p', '8p', '9p', '1s', '8s', '8s', '9s', '5z', '6z', '7z'],
    ],
    dealerDraw: '4m',
    nextDraws: ['2z', '3z', '4z'],
    doraIndicators: ['9s'], // Dora is 1s (0 copies in Seat 1's hand -> exact 1 han 30 fu = 1000)
  });
  for (const kuitan of [true, false]) {
    let stK = mjRiichi.create({ seats: 4, options: { wallSpec: kuitanWall, kuitan } });
    stK = mjRiichi.apply(stK, 0, findDiscard(mjRiichi.legal(stK, 0), '4m').id);
    stK = mjRiichi.apply(stK, 1, findByType(mjRiichi.legal(stK, 1), 'pong').id);
    stK = mjRiichi.apply(stK, 1, findDiscard(mjRiichi.legal(stK, 1), '1z').id);
    stK = mjRiichi.apply(stK, 2, findDiscard(mjRiichi.legal(stK, 2), '2z').id);
    stK = mjRiichi.apply(stK, 3, findDiscard(mjRiichi.legal(stK, 3), '3z').id);
    stK = mjRiichi.apply(stK, 0, findDiscard(mjRiichi.legal(stK, 0), '5s').id);

    const hasRon = mjRiichi.legal(stK, 1).some((a) => a.id === 'ron');
    assert.equal(hasRon, kuitan, `kuitan=${kuitan} must ${kuitan ? 'allow' : 'forbid'} open Tanyao Ron`);
    if (kuitan) {
      const stWon = mjRiichi.apply(stK, 1, 'ron');
      const outK = mjRiichi.outcome(stWon);
      assert.deepEqual(outK.winners, [1]);
      assert.equal(outK.deltas[1], 1000);
      assert.deepEqual(outK.settlement.breakdown.winners[0].yakuNames, ['断幺九']);
    }
  }
});

// ============================================================================
// 12. Bot Integer 1..10 Monotonic Mapping, Search Budget & Stable evaluatorVersion
// ============================================================================

test('Bot integer 1..10 monotonic mapping, search budgets, zero-leak defense behavior & stable evaluatorVersion', () => {
  // 12A. Strict monotonic 1..10 mapping with zero ambiguity on 1, 2, 10
  assert.equal(RIICHI_BOT_MIN_LEVEL, 1);
  assert.equal(RIICHI_BOT_MAX_LEVEL, 10);

  const profiles = [];
  for (let lv = 1; lv <= 10; lv += 1) {
    const pNum = normalizeRiichiBotProfile(lv);
    const pObj = normalizeRiichiBotProfile({ intelligence: lv });
    assert.deepEqual(pNum, pObj, `Bare level ${lv} and { intelligence: ${lv} } must match identically`);
    assert.equal(pNum.intelligenceLevel, lv);
    profiles.push(pNum);
  }

  // Level 1 is strictly the weakest (NEVER 100%); Level 2 > Level 1; Level 10 is strictly the strongest (NEVER 10%)!
  assert.equal(profiles[0].intelligence, 0);
  assert.equal(profiles[0].candidateLimit, 0);
  assert.equal(profiles[0].useUkeire, false);
  assert.equal(profiles[0].defenseWeight, 0);
  assert.equal(profiles[9].intelligence, 1);
  assert.equal(profiles[9].tier, 'expert');
  assert.equal(profiles[9].searchDepth, 3);
  assert.equal(profiles[9].candidateLimit, 14);
  assert.equal(profiles[9].lookaheadWidth, 14);

  for (let i = 0; i < 9; i += 1) {
    assert.ok(profiles[i].intelligence < profiles[i + 1].intelligence);
    assert.ok(profiles[i].evaluationBudget < profiles[i + 1].evaluationBudget);
    assert.ok(profiles[i].shantenWeight < profiles[i + 1].shantenWeight);
    assert.ok(profiles[i].ukeireWeight < profiles[i + 1].ukeireWeight);
    assert.ok(profiles[i].doraWeight < profiles[i + 1].doraWeight);
    assert.ok(profiles[i].yakuDiscipline < profiles[i + 1].yakuDiscipline);
    assert.ok(profiles[i].defenseWeight <= profiles[i + 1].defenseWeight);
    assert.ok(profiles[i].candidateLimit <= profiles[i + 1].candidateLimit);
    assert.ok(profiles[i].lookaheadWidth <= profiles[i + 1].lookaheadWidth);
  }

  // Explicit alternate scales require explicit `intelligenceScale` tag so bare 1/2/10 are never ambiguous
  assert.equal(normalizeRiichiBotProfile({ intelligenceScale: 'unit', intelligence: 0 }).intelligenceLevel, 1);
  assert.equal(normalizeRiichiBotProfile({ intelligenceScale: 'unit', intelligence: 1 }).intelligenceLevel, 10);
  assert.equal(normalizeRiichiBotProfile({ intelligenceScale: 'percent', intelligence: 0 }).intelligenceLevel, 1);
  assert.equal(normalizeRiichiBotProfile({ intelligenceScale: 'percent', intelligence: 100 }).intelligenceLevel, 10);

  // 12B. Real game scenario: visible signals, defense behavior contrast & real search budget execution
  const wallSpec = buildRiichiWallSpec(SCENARIO_BOT_DEFENSE_VS_RIICHI);
  let st = mjRiichi.create({ seats: 4, options: { wallSpec } });

  st = mjRiichi.apply(st, 0, findRiichi(mjRiichi.legal(st, 0), '9m').id);
  if (st.phase === PHASE.CLAIM_WINDOW) {
    st = mjRiichi.apply(st, 1, 'pass');
  }

  assert.equal(st.phase, PHASE.PLAY_TURN);
  assert.equal(st.currentSeat, 1);
  assert.equal(st.players[0].riichi, true);

  const view1 = mjRiichi.observe(st, 1);
  assert.equal(assertNoInformationLeak(view1, st, 1).ok, true);
  const legal1 = mjRiichi.legal(st, 1);
  assertUniqueLegalActionIds(legal1, 'bot defense');

  const sigs1 = mjRiichi.signals(view1, legal1);
  assert.equal(sigs1.opponentRiichiCount, 1);
  assert.equal(sigs1.safeDiscardCount, 1);
  assert.equal(sigs1.riichiSticks, 1);
  assert.equal(sigs1.shanten, 2);
  assert.equal(sigs1.isMenzen, 1);

  const d9m = findDiscard(legal1, '9m');
  const d5p = findDiscard(legal1, '5p');
  assert.equal(d9m.actionCategory, 'discard');
  assert.equal(d9m.isGenbutsu, true);
  assert.equal(d9m.safeAgainstRiichiCount, 1);
  assert.equal(d5p.isGenbutsu, false);
  assert.equal(d5p.safeAgainstRiichiCount, 0);

  // High integer levels (8, 9, 10 / { intelligence: 10 }) fold with 100% safe genbutsu `9m`!
  for (const highLvl of [8, 9, 10, { intelligence: 10 }, 'expert']) {
    assert.equal(
      mjRiichi.bot(view1, legal1, highLvl),
      d9m.id,
      `High level ${JSON.stringify(highLvl)} must fold with safe genbutsu 9m`,
    );
  }

  // Low integer levels (1, 2 / { intelligence: 1 }) push dangerous non-genbutsu tile (NEVER fold!)
  for (const lowLvl of [1, 2, { intelligence: 1 }]) {
    const pickedId = mjRiichi.bot(view1, legal1, lowLvl);
    assert.notEqual(
      pickedId,
      d9m.id,
      `Low level ${JSON.stringify(lowLvl)} should push offensively rather than fold`,
    );
    const lowPicked = legal1.find((a) => a.id === pickedId);
    assert.equal(lowPicked.isGenbutsu, false);
  }

  // Real search budget & evaluation work increase strictly monotonically from level 1 -> 10
  let prevBudgetUsed = 0;
  let prevSearchBudget = 0;
  for (let lv = 1; lv <= 10; lv += 1) {
    const ev = mjRiichi.evaluate(view1, legal1, { level: lv });
    assert.equal(ev.evaluatorVersion, RIICHI_EVALUATOR_VERSION);
    assert.equal(ev.version, RIICHI_EVALUATOR_VERSION);
    assert.equal(ev.level, lv);
    assert.equal(ev.metric, 'expected_utility');
    assert.equal(ev.samples, legal1.length);
    assert.ok(
      ev.searchBudget > prevSearchBudget,
      `level ${lv} searchBudget (${ev.searchBudget}) must exceed level ${lv - 1} (${prevSearchBudget})`,
    );
    assert.ok(
      ev.budgetUsed > prevBudgetUsed,
      `level ${lv} budgetUsed (${ev.budgetUsed}) must exceed level ${lv - 1} (${prevBudgetUsed})`,
    );
    prevSearchBudget = ev.searchBudget;
    prevBudgetUsed = ev.budgetUsed;
    for (const a of legal1) {
      assert.ok(ev.values[a.id] >= 0 && ev.values[a.id] <= 1);
    }
  }

  const ev1 = mjRiichi.evaluate(view1, legal1, { intelligence: 1 });
  const ev5 = mjRiichi.evaluate(view1, legal1, { intelligence: 5 });
  const ev10 = mjRiichi.evaluate(view1, legal1, { intelligence: 10 });
  assert.equal(ev1.ukeireEvaluations, 0);
  assert.equal(ev5.ukeireEvaluations, 8);
  assert.equal(ev10.ukeireEvaluations, 14);
  assert.equal(ev1.lookaheadEvaluations, 0);
  assert.equal(ev5.lookaheadEvaluations, 0);
  assert.equal(ev10.lookaheadEvaluations, 14);
  assert.equal(ev10.bestAction, d9m.id);

  // Stable evaluatorVersion & version on BOTH normal AND empty-action branches!
  const evEmpty = mjRiichi.evaluate(view1, [], { intelligence: 10 });
  const evEmptyDefault = mjRiichi.evaluate(view1, []);
  assert.equal(evEmpty.evaluatorVersion, RIICHI_EVALUATOR_VERSION);
  assert.equal(evEmpty.version, RIICHI_EVALUATOR_VERSION);
  assert.equal(evEmpty.bestAction, null);
  assert.equal(evEmpty.samples, 0);
  assert.deepEqual(evEmpty.values, {});
  assert.equal(evEmpty.budgetUsed, 0);
  assert.equal(evEmptyDefault.evaluatorVersion, ev10.evaluatorVersion);
  assert.equal(evEmptyDefault.version, ev10.version);
});

// ============================================================================
// 13. Full End-to-End Playthroughs (PVE + Full 4-Bot), Stability & Replay Parity
// ============================================================================

test('end-to-end PVE (human seat 0 + bots) and full 4-Bot games maintain invariants & deterministic replay', () => {
  const runs = [
    { name: 'PVE WRC 2025 seed=202501', seed: 202501, pve: true, options: {}, levels: [null, 2, 6, 10] },
    { name: 'Full-Bot WRC 2025 seed=202502', seed: 202502, pve: false, options: {}, levels: [1, 4, 7, 10] },
    { name: 'Full-Bot WRC 2025 seed=202503', seed: 202503, pve: false, options: {}, levels: [9, 9, 9, 9] },
    {
      name: 'Full-Bot House Rule aka3+abortive seed=202504',
      seed: 202504,
      pve: false,
      options: { akaDora: 'aka3', abortiveDraws: true },
      levels: [2, 5, 8, 10],
    },
  ];

  for (const run of runs) {
    const playOnce = () => {
      let state = mjRiichi.create({
        seats: 4,
        rng: createSeededRng(run.seed),
        options: run.options,
      });
      const transcript = [];
      let steps = 0;

      while (mjRiichi.outcome(state) === null) {
        const acting = mjRiichi.actors(state);
        assert.ok(acting.length > 0, `${run.name}: active state must have actors`);
        const seat = acting[0];
        const legal = mjRiichi.legal(state, seat);
        assert.ok(legal.length > 0, `${run.name}: seat ${seat} must have legal actions`);
        assertUniqueLegalActionIds(legal, `${run.name} step ${steps}`);

        const view = mjRiichi.observe(state, seat);
        const leak = assertNoInformationLeak(view, state, seat);
        assert.equal(leak.ok, true, `${run.name} step ${steps}: ${leak.issues.join('; ')}`);

        if (steps % 20 === 0) {
          const spec = mjRiichi.observe(state, null);
          assert.equal(spec.hand, null);
          assert.equal(assertNoInformationLeak(spec, state, null).ok, true);
          assert.deepEqual(state, JSON.parse(JSON.stringify(state)));

          const sigs = mjRiichi.signals(view, legal);
          assert.deepEqual(Object.keys(sigs), mjRiichi.botContract.signals);
        }

        let actionId;
        if (run.pve && seat === 0) {
          const pick =
            legal.find((a) => a.type === 'tsumo' || a.type === 'ron') ||
            legal.find((a) => a.type === 'riichi') ||
            legal.find((a) => a.type === 'pass') ||
            legal.find((a) => a.type === 'discard') ||
            legal[0];
          actionId = pick.id;
        } else {
          actionId = mjRiichi.bot(view, legal, run.levels[seat]);
        }

        assert.ok(
          legal.some((a) => a.id === actionId),
          `${run.name}: selected illegal action "${actionId}"`,
        );

        state = mjRiichi.apply(state, seat, actionId);
        transcript.push({ seat, actionId });
        steps += 1;

        assert.equal(auditTileConservation(state).ok, true, `${run.name} step ${steps} conservation`);
        assert.equal(totalPointsWithSticks(state), 120000, `${run.name} step ${steps} point conservation`);
        assert.ok(steps < 450, `${run.name}: exceeded safety step cap`);
      }

      return { state, transcript, outcome: mjRiichi.outcome(state) };
    };

    const r1 = playOnce();
    const r2 = playOnce();

    // Same-input determinism
    assert.deepEqual(r1.transcript, r2.transcript, `${run.name}: identical seed must produce identical transcript`);
    assert.deepEqual(r1.outcome, r2.outcome, `${run.name}: identical seed must produce identical outcome`);

    // End-state contract checks
    assert.deepEqual(mjRiichi.actors(r1.state), []);
    assert.equal(r1.outcome.scores.length, 4);
    assert.equal(r1.outcome.seatResults.length, 4);
    assert.equal(typeof r1.outcome.reason, 'string');
    assert.ok(r1.outcome.reason.length > 0);
    assert.equal(totalPointsWithSticks(r1.state), 120000);

    // Full deterministic replay parity from JSON-cloned transcript
    let replay = mjRiichi.create({
      seats: 4,
      rng: createSeededRng(run.seed),
      options: run.options,
    });
    for (const step of JSON.parse(JSON.stringify(r1.transcript))) {
      replay = mjRiichi.apply(replay, step.seat, step.actionId);
    }
    assert.deepEqual(replay, r1.state);
    assert.deepEqual(mjRiichi.outcome(replay), r1.outcome);
  }
});
