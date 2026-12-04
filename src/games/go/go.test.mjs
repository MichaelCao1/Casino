import test from 'node:test';
import assert from 'node:assert/strict';

import go from './index.mjs';
import {
  GOLDEN_CAPTURE_AND_SUICIDE,
  GOLDEN_CAPTURE_BEATS_SUICIDE,
  GOLDEN_POSITIONAL_SUPERKO,
  GOLDEN_SCORING_DEAD_STONES_AND_RESUME,
  GOLDEN_SIMPLE_KO,
  GOLDEN_SNAPBACK,
  SEEDED_BOT_GOLDEN_CONFIGS,
  build19x19KomiThresholdEvents,
  createSeededRng,
  renderBoardAscii,
  runReplay,
  runSeededBotMatch,
} from './fixtures.mjs';

function applySeq(state, seq) {
  let cur = state;
  for (const step of seq) {
    cur = go.apply(cur, step.seat, step.actionId);
  }
  return cur;
}

// ---------------------------------------------------------------------------
// 1. Contractual API, Metadata, Boundary Cases, RNG & JSON Roundtrip
// ---------------------------------------------------------------------------

test('plugin exports contractual metadata, publicOptions, and botContract', () => {
  assert.equal(go.id, 'go');
  assert.equal(typeof go.title, 'string');
  assert.ok(go.title.length > 0);
  assert.equal(go.minSeats, 2);
  assert.equal(go.maxSeats, 2);
  assert.deepEqual(go.publicOptions, ['boardSize', 'komi', 'randomFirst']);

  // Compact pre-opening ruleSummary exposed directly on the plugin
  assert.ok(go.ruleSummary && typeof go.ruleSummary === 'object');
  assert.deepEqual(JSON.parse(JSON.stringify(go.ruleSummary)), go.ruleSummary);
  assert.equal(go.ruleSummary.rulesVersion, go.rulesVersion);
  assert.equal(go.ruleSummary.seats, 2);
  assert.equal(go.ruleSummary.boardSize, 19);
  assert.equal(go.ruleSummary.komi, 7.5);
  assert.match(go.ruleSummary.scoring, /数子/);
  assert.match(go.ruleSummary.repetition, /全同|Superko/);
  assert.match(go.ruleSummary.suicide, /自杀/);
  assert.match(go.ruleSummary.endgame, /停着.*死子/);
  assert.equal(typeof go.ruleSummary.summary, 'string');
  assert.ok(go.ruleSummary.summary.length > 0 && go.ruleSummary.summary.length <= 160);

  assert.ok(go.botContract && typeof go.botContract === 'object');
  assert.ok(Array.isArray(go.botContract.signals) && go.botContract.signals.length >= 15);
  assert.ok(Array.isArray(go.botContract.actions) && go.botContract.actions.length >= 5);
  for (const sig of go.botContract.signals) {
    assert.equal(typeof go.botContract.signalLabels[sig], 'string');
    assert.ok(go.botContract.signalLabels[sig].length > 0);
  }
  for (const act of go.botContract.actions) {
    assert.equal(typeof go.botContract.actionLabels[act], 'string');
    assert.ok(go.botContract.actionLabels[act].length > 0);
  }
});

test('create validates seat count, publicOptions, and rng contract', () => {
  const rng = createSeededRng(42);

  // rng.shuffle must return a NEW array without mutating input
  const original = [0, 1, 2, 3, 4];
  const shuffled = rng.shuffle(original);
  assert.notEqual(shuffled, original);
  assert.deepEqual(original, [0, 1, 2, 3, 4]);
  assert.deepEqual([...shuffled].sort((a, b) => a - b), [0, 1, 2, 3, 4]);

  // Invalid seat counts rejected
  for (const badSeats of [0, 1, 3, -1, 2.5, '2', null, undefined]) {
    assert.throws(() => go.create({ seats: badSeats, rng }));
  }

  // Invalid options rejected
  assert.throws(() => go.create({ seats: 2, rng, options: { unknownFlag: true } }));
  assert.throws(() => go.create({ seats: 2, rng, options: { boardSize: 4 } }));
  assert.throws(() => go.create({ seats: 2, rng, options: { boardSize: 20 } }));
  assert.throws(() => go.create({ seats: 2, rng, options: { boardSize: 9.5 } }));
  assert.throws(() => go.create({ seats: 2, rng, options: { komi: Number.NaN } }));
  assert.throws(() => go.create({ seats: 2, rng, options: { komi: Number.POSITIVE_INFINITY } }));
  assert.throws(() => go.create({ seats: 2, rng, options: { komi: 999 } }));
  assert.throws(() => go.create({ seats: 2, rng, options: { randomFirst: 'yes' } }));
  assert.throws(() => go.create({ seats: 2, options: { randomFirst: true } }));

  // Default 19x19 Chinese rules
  const st = go.create({ seats: 2, rng });
  assert.equal(st.boardSize, 19);
  assert.equal(st.komi, 7.5);
  assert.equal(st.blackSeat, 0);
  assert.equal(st.whiteSeat, 1);
  assert.equal(st.phase, 'play');
  assert.deepEqual(go.actors(st), [0]);
  assert.equal(go.outcome(st), null);

  // randomFirst works with both rng.int and shuffle-only rng (without mutating array)
  let sawSeat0Black = false;
  let sawSeat1Black = false;
  for (let seed = 1; seed <= 30; seed++) {
    const s = go.create({ seats: 2, rng: createSeededRng(seed), options: { randomFirst: true } });
    if (s.blackSeat === 0) sawSeat0Black = true;
    if (s.blackSeat === 1) sawSeat1Black = true;
    assert.equal(s.turn, s.blackSeat);
    assert.equal(s.whiteSeat, 1 - s.blackSeat);
  }
  assert.ok(sawSeat0Black && sawSeat1Black, 'randomFirst should assign both seat 0 and seat 1 across seeds');

  const shuffleOnlyRng = {
    shuffle(arr) {
      return arr.slice().reverse();
    },
  };
  const sShuffle = go.create({ seats: 2, rng: shuffleOnlyRng, options: { randomFirst: true } });
  assert.equal(sShuffle.blackSeat, 1);
  assert.equal(sShuffle.whiteSeat, 0);
});

test('randomFirst uses rng.forDomain("seats") without perturbing game/deal streams and stays compatible with legacy rng', () => {
  const calls = {
    domains: [],
    rootInt: 0,
    rootShuffle: 0,
    seatsInt: 0,
    gameInt: 0,
    dealInt: 0,
  };

  // Stateful deal stream to prove create() does not advance or perturb deal draws
  const dealSeq = [0, 3, 7, 11];
  let dealCursor = 0;

  const seatsStream = {
    int(n) {
      assert.equal(n, 2);
      calls.seatsInt++;
      return 1;
    },
    shuffle(arr) {
      return arr.slice().reverse();
    },
  };

  const gameStream = {
    int() {
      calls.gameInt++;
      return 0;
    },
    shuffle(arr) {
      calls.gameInt++;
      return arr.slice();
    },
  };

  const dealStream = {
    int() {
      calls.dealInt++;
      const val = dealSeq[dealCursor % dealSeq.length];
      dealCursor++;
      return val;
    },
    shuffle(arr) {
      calls.dealInt++;
      dealCursor++;
      return arr.slice();
    },
  };

  const domainRng = {
    int() {
      calls.rootInt++;
      return 0;
    },
    shuffle(arr) {
      calls.rootShuffle++;
      return arr.slice();
    },
    forDomain(domain) {
      calls.domains.push(domain);
      if (domain === 'seats') return seatsStream;
      if (domain === 'game') return gameStream;
      if (domain === 'deal') return dealStream;
      throw new Error(`unexpected rng domain: ${domain}`);
    },
  };

  const state = go.create({ seats: 2, rng: domainRng, options: { randomFirst: true } });
  assert.equal(state.blackSeat, 1, 'blackSeat must use rng.forDomain("seats") result');
  assert.equal(state.whiteSeat, 0);
  assert.equal(state.turn, 1);
  assert.deepEqual(go.actors(state), [1]);
  assert.deepEqual(calls.domains, ['seats']);
  assert.equal(calls.seatsInt, 1);
  assert.equal(calls.rootInt, 0, 'must not consume root stream when forDomain is present');
  assert.equal(calls.rootShuffle, 0);
  assert.equal(calls.gameInt, 0, 'must not perturb game stream');
  assert.equal(calls.dealInt, 0, 'must not perturb deal stream');
  assert.equal(dealCursor, 0, 'deal stream state must remain unperturbed');

  // Confirm game and deal streams still yield their untouched opening values (0, then 3)
  assert.equal(domainRng.forDomain('game').int(2), 0);
  assert.equal(domainRng.forDomain('deal').int(16), 0);
  assert.equal(domainRng.forDomain('deal').int(16), 3);

  // Shuffle-only seats domain stream also works without touching game/deal/root
  let shuffleOnlyDealCalls = 0;
  let shuffleOnlyRootCalls = 0;
  const shuffleDomainRng = {
    int() {
      shuffleOnlyRootCalls++;
      return 0;
    },
    forDomain(domain) {
      if (domain === 'seats') {
        return {
          shuffle(arr) {
            return arr.slice().reverse();
          },
        };
      }
      return {
        int() {
          shuffleOnlyDealCalls++;
          return 0;
        },
      };
    },
  };
  const sShuffleDomain = go.create({ seats: 2, rng: shuffleDomainRng, options: { randomFirst: true } });
  assert.equal(sShuffleDomain.blackSeat, 1);
  assert.equal(sShuffleDomain.whiteSeat, 0);
  assert.equal(shuffleOnlyRootCalls, 0);
  assert.equal(shuffleOnlyDealCalls, 0);

  // randomFirst: false must not touch forDomain or any stream
  let touchedOnDefault = false;
  const strictDefaultRng = {
    int() {
      touchedOnDefault = true;
      return 0;
    },
    shuffle(arr) {
      touchedOnDefault = true;
      return arr.slice();
    },
    forDomain() {
      touchedOnDefault = true;
      return seatsStream;
    },
  };
  const sDefault = go.create({ seats: 2, rng: strictDefaultRng, options: { randomFirst: false } });
  assert.equal(sDefault.blackSeat, 0);
  assert.equal(sDefault.whiteSeat, 1);
  assert.equal(touchedOnDefault, false);

  // Injected legacy RNG without forDomain stays compatible
  let legacyCalls = 0;
  const legacyIntRng = {
    int(n) {
      assert.equal(n, 2);
      legacyCalls++;
      return 1;
    },
  };
  const sLegacy = go.create({ seats: 2, rng: legacyIntRng, options: { randomFirst: true } });
  assert.equal(sLegacy.blackSeat, 1);
  assert.equal(sLegacy.whiteSeat, 0);
  assert.equal(legacyCalls, 1);

  // Pre-opening view reflects active options in ruleSummary
  const customState = go.create({
    seats: 2,
    rng: legacyIntRng,
    options: { boardSize: 9, komi: 0, randomFirst: true },
  });
  const customView = go.observe(customState, 0);
  assert.equal(customView.ruleSummary.boardSize, 9);
  assert.equal(customView.ruleSummary.komi, 0);
  assert.match(customView.ruleSummary.draw, /和/);
  assert.match(customView.ruleSummary.seating, /seats/);
});

test('observe returns {kind:"go", board:<matrix null/seat>}, legal actions include labels and coordinates, and JSON roundtrips cleanly', () => {
  const st = go.create({ seats: 2, rng: createSeededRng(7) });
  const roundtripped = JSON.parse(JSON.stringify(st));
  assert.deepEqual(roundtripped, st);

  const view0 = go.observe(roundtripped, 0);
  const viewSpec = go.observe(roundtripped, null);
  assert.equal(view0.kind, 'go');
  assert.equal(viewSpec.kind, 'go');
  assert.equal(view0.board.length, 19);
  assert.equal(view0.board[0].length, 19);
  assert.equal(view0.board[3][3], null);
  assert.equal(view0.viewer, 0);
  assert.equal(viewSpec.viewer, null);
  assert.deepEqual(view0.ruleSummary, go.ruleSummary);
  assert.deepEqual(viewSpec.ruleSummary, go.ruleSummary);

  // Invalid observe seats rejected
  assert.throws(() => go.observe(st, 2));
  assert.throws(() => go.observe(st, -1));
  assert.throws(() => go.observe(st, '0'));

  // Legal actions on empty 19x19 board: 361 plays + pass + resign = 363
  const legal0 = go.legal(roundtripped, 0);
  const legal1 = go.legal(roundtripped, 1);
  assert.equal(legal1.length, 0);
  assert.equal(legal0.length, 363);

  const d16 = legal0.find((a) => a.id === 'play:D16');
  assert.ok(d16);
  assert.equal(d16.row, 3);
  assert.equal(d16.col, 3);
  assert.equal(d16.coord, 'D16');
  assert.equal(d16.label, '落子 D16');

  // Column 'I' must be skipped; 19th column must be 'T'
  assert.equal(legal0.find((a) => a.coord === 'I10'), undefined);
  assert.ok(legal0.find((a) => a.id === 'play:T1'));
  assert.ok(legal0.find((a) => a.id === 'play:A19'));
  assert.ok(legal0.find((a) => a.id === 'pass' && a.label.length > 0));
  assert.ok(legal0.find((a) => a.id === 'resign' && a.label.length > 0));

  // Immutability & board matrix values
  const next = go.apply(roundtripped, 0, 'play:D16');
  assert.equal(roundtripped.cells[3 * 19 + 3], null, 'original state must not be mutated');
  const nextView = go.observe(JSON.parse(JSON.stringify(next)), 1);
  assert.equal(nextView.board[3][3], 0);
  assert.equal(nextView.turn, 1);

  // Illegal inputs throw
  assert.throws(() => go.apply(next, 0, 'play:Q4')); // wrong turn
  assert.throws(() => go.apply(next, 1, 'play:D16')); // occupied
  assert.throws(() => go.apply(next, 1, 'play:I10')); // skipped letter I
  assert.throws(() => go.apply(next, 1, 'play:D04')); // non-canonical
  assert.throws(() => go.apply(next, 1, 'play:Z99')); // out of bounds
  assert.throws(() => go.apply(next, 1, 'agree_score')); // wrong phase
  assert.throws(() => go.apply(next, 1, '')); // empty action

  // resolveAction convenience
  const resolved = go.resolveAction(next, 1, { row: 15, col: 15 });
  assert.equal(resolved.id, 'play:Q4');
  assert.equal(go.resolveAction(next, 1, 'q4').id, 'play:Q4');
  assert.throws(() => go.resolveAction(next, 1, 'D16')); // occupied -> illegal
});

// ---------------------------------------------------------------------------
// 2. Tactical Rules Goldens: Captures, Suicide, Snapback, Ko, Positional Superko
// ---------------------------------------------------------------------------

test('Golden: captures and suicide prohibition (single-stone and multi-stone group)', () => {
  const { state, view } = runReplay(go, GOLDEN_CAPTURE_AND_SUICIDE);
  assert.equal(view.board[4][4], null, 'Black E5 must be captured');
  assert.deepEqual(view.captures, GOLDEN_CAPTURE_AND_SUICIDE.expectedCaptures);

  const legal0 = go.legal(state, 0);
  assert.equal(
    legal0.find((a) => a.id === GOLDEN_CAPTURE_AND_SUICIDE.forbiddenSuicideAction),
    undefined,
    'Suicide move E5 must not be in legal actions'
  );
  assert.throws(() => go.apply(state, 0, GOLDEN_CAPTURE_AND_SUICIDE.forbiddenSuicideAction), /自杀/);

  // Multi-stone group suicide on 5x5: Black A5 surrounded by White A4, B4, C5 -> B5 is 2-stone suicide
  let s5 = go.create({ seats: 2, rng: createSeededRng(20), options: { boardSize: 5 } });
  s5 = applySeq(s5, [
    { seat: 0, actionId: 'play:A5' },
    { seat: 1, actionId: 'play:A4' },
    { seat: 0, actionId: 'play:E1' },
    { seat: 1, actionId: 'play:B4' },
    { seat: 0, actionId: 'play:D1' },
    { seat: 1, actionId: 'play:C5' },
  ]);
  assert.equal(go.legal(s5, 0).find((a) => a.id === 'play:B5'), undefined);
  assert.throws(() => go.apply(s5, 0, 'play:B5'), /自杀/);
});

test('Golden: capture takes priority over suicide (simultaneous multi-group corner capture)', () => {
  const { view } = runReplay(go, GOLDEN_CAPTURE_BEATS_SUICIDE);
  assert.deepEqual(view.captures, GOLDEN_CAPTURE_BEATS_SUICIDE.expectedCaptures);
  assert.equal(view.board[0][8], 0, 'Black stone J9 must survive after capturing H9 and J8');
  assert.equal(view.board[0][7], null, 'White H9 must be removed');
  assert.equal(view.board[1][8], null, 'White J8 must be removed');
});

test('Golden: simple ko forbidden immediately, legal after ko threat and response', () => {
  const step1 = runReplay(go, {
    seed: GOLDEN_SIMPLE_KO.seed,
    options: GOLDEN_SIMPLE_KO.options,
    events: GOLDEN_SIMPLE_KO.setupToKoCapture,
  });

  assert.equal(step1.view.koPoint?.coord, 'E5');
  assert.equal(step1.view.board[4][4], null);
  assert.equal(
    go.legal(step1.state, 1).find((a) => a.id === GOLDEN_SIMPLE_KO.forbiddenImmediateRecapture),
    undefined
  );
  assert.throws(() => go.apply(step1.state, 1, GOLDEN_SIMPLE_KO.forbiddenImmediateRecapture), /劫|全同/);

  // After ko threat + answer, recapture E5 is legal
  const afterRecap = applySeq(step1.state, GOLDEN_SIMPLE_KO.threatAndRecapture);
  const viewAfter = go.observe(afterRecap, 0);
  assert.equal(viewAfter.board[4][4], 1);
  assert.equal(viewAfter.board[4][5], null);
  assert.equal(viewAfter.koPoint?.coord, 'F5');
  assert.equal(
    go.legal(afterRecap, 0).find((a) => a.id === GOLDEN_SIMPLE_KO.forbiddenCounterRecapture),
    undefined
  );
  assert.throws(() => go.apply(afterRecap, 0, GOLDEN_SIMPLE_KO.forbiddenCounterRecapture), /劫|全同/);
});

test('Golden: snapback is legal immediately and not blocked by ko', () => {
  const { view } = runReplay(go, GOLDEN_SNAPBACK);
  assert.deepEqual(view.captures, GOLDEN_SNAPBACK.expectedCaptures);
  assert.equal(view.board[0][0], 0, 'Black A9 remains after snapback');
  assert.equal(view.board[1][0], null, 'White A8 captured');
  assert.equal(view.board[1][1], null, 'White B8 captured');
  assert.equal(view.board[0][1], null, 'White B9 captured');
});

test('Golden: positional superko blocks multi-step cycle across passes and across resume_play', () => {
  const { state } = runReplay(go, {
    seed: GOLDEN_POSITIONAL_SUPERKO.seed,
    options: GOLDEN_POSITIONAL_SUPERKO.options,
    events: GOLDEN_POSITIONAL_SUPERKO.eventsToSuperko,
  });

  assert.equal(
    go.legal(state, 0).find((a) => a.id === GOLDEN_POSITIONAL_SUPERKO.forbiddenSuperkoAction),
    undefined,
    'Multi-step cycle recreating S0 must be illegal under Positional Superko'
  );
  assert.throws(() => go.apply(state, 0, GOLDEN_POSITIONAL_SUPERKO.forbiddenSuperkoAction), /全同|劫/);

  // Even if both players pass into scoring and resume play, positionHistory MUST stay enforced!
  let resumed = go.apply(state, 0, 'pass');
  resumed = go.apply(resumed, 1, 'pass');
  assert.equal(resumed.phase, 'scoring');
  resumed = go.apply(resumed, 0, 'resume_play');
  assert.equal(resumed.phase, 'play');
  assert.equal(resumed.turn, 0);
  assert.equal(
    go.legal(resumed, 0).find((a) => a.id === GOLDEN_POSITIONAL_SUPERKO.forbiddenSuperkoAction),
    undefined,
    'Positional superko must remain enforced after resume_play'
  );
  assert.throws(() => go.apply(resumed, 0, GOLDEN_POSITIONAL_SUPERKO.forbiddenSuperkoAction), /全同|劫/);
});

// ---------------------------------------------------------------------------
// 3. Double Pass, Dead-Stone Marking, Mutual Agreement, Resume & Chinese Area Scoring
// ---------------------------------------------------------------------------

test('Golden: double pass -> whole-group dead-stone marking -> dispute resume -> mutual agreement & exact area scoring', () => {
  // Single pass does not end play; play resets consecutivePasses
  let s = go.create({ seats: 2, rng: createSeededRng(100), options: { boardSize: 5 } });
  s = go.apply(s, 0, 'pass');
  assert.equal(s.phase, 'play');
  assert.equal(s.consecutivePasses, 1);
  s = go.apply(s, 1, 'play:C3');
  assert.equal(s.consecutivePasses, 0);

  // Full dead-stone + unmark + agreement invalidation + resume + final agreement golden
  const res = runReplay(go, GOLDEN_SCORING_DEAD_STONES_AND_RESUME);
  assert.equal(res.state.phase, 'finished');
  assert.deepEqual(go.actors(res.state), []);
  assert.equal(res.state.resumeCount, 1);
  assert.deepEqual(res.view.deadStones, ['A5', 'A4', 'A3']);
  assert.deepEqual(res.outcome.winners, GOLDEN_SCORING_DEAD_STONES_AND_RESUME.expectedOutcome.winners);
  assert.deepEqual(res.outcome.scores, GOLDEN_SCORING_DEAD_STONES_AND_RESUME.expectedOutcome.scores);
  assert.equal(res.outcome.detail.blackArea, GOLDEN_SCORING_DEAD_STONES_AND_RESUME.expectedOutcome.blackArea);
  assert.equal(res.outcome.detail.whiteArea, GOLDEN_SCORING_DEAD_STONES_AND_RESUME.expectedOutcome.whiteArea);
  assert.equal(res.outcome.detail.neutralPoints, GOLDEN_SCORING_DEAD_STONES_AND_RESUME.expectedOutcome.neutralPoints);

  // Verify modifying a dead mark invalidates opponent's prior agreement & unmark works on any stone of the group
  const prefix = GOLDEN_SCORING_DEAD_STONES_AND_RESUME.events.slice(0, 18); // up to seat 0 agree_score
  let mid = runReplay(go, {
    seed: GOLDEN_SCORING_DEAD_STONES_AND_RESUME.seed,
    options: GOLDEN_SCORING_DEAD_STONES_AND_RESUME.options,
    events: prefix,
  }).state;
  assert.equal(mid.phase, 'scoring');
  assert.deepEqual(mid.agreements, [true, false]);
  assert.deepEqual(mid.deadStones, ['A5', 'A4']);
  assert.equal(mid.turn, 1);

  // Seat 1 unmarks A5 (the OTHER stone of the 2-stone group {A5, A4})
  mid = go.apply(mid, 1, 'unmark_dead:A5');
  assert.deepEqual(mid.deadStones, []);
  assert.deepEqual(mid.agreements, [false, false], 'modifying dead stones must invalidate prior agreement');
  assert.equal(mid.turn, 1);
});

test('Golden: 19x19 Chinese komi 7.5 exact threshold (185 vs 176 Black wins; 184 vs 177 White wins), empty board, draw with komi 0, and resign', () => {
  // 185 vs 176 (+7.5 = 183.5) -> Black wins by 1.5 points (0.75 zi)
  const blackWins = runReplay(go, {
    seed: 19185,
    options: { boardSize: 19, komi: 7.5 },
    events: build19x19KomiThresholdEvents(14),
    roundtripJson: false,
  });
  assert.deepEqual(blackWins.outcome.winners, [0]);
  assert.deepEqual(blackWins.outcome.scores, [185, 183.5]);
  assert.equal(blackWins.outcome.detail.blackArea, 185);
  assert.equal(blackWins.outcome.detail.whiteArea, 176);
  assert.equal(blackWins.outcome.detail.blackZi, 0.75);

  // 184 vs 177 (+7.5 = 184.5) -> White wins by 0.5 points (0.25 zi)
  const whiteWins = runReplay(go, {
    seed: 19184,
    options: { boardSize: 19, komi: 7.5 },
    events: build19x19KomiThresholdEvents(13),
    roundtripJson: false,
  });
  assert.deepEqual(whiteWins.outcome.winners, [1]);
  assert.deepEqual(whiteWins.outcome.scores, [184, 184.5]);
  assert.equal(whiteWins.outcome.detail.blackArea, 184);
  assert.equal(whiteWins.outcome.detail.whiteArea, 177);
  assert.equal(whiteWins.outcome.detail.blackZi, -0.25);

  // Empty 19x19 board -> Black 0, White 7.5
  const emptyRes = runReplay(go, {
    seed: 19000,
    options: { boardSize: 19, komi: 7.5 },
    events: [
      { seat: 0, actionId: 'pass' },
      { seat: 1, actionId: 'pass' },
      { seat: 0, actionId: 'agree_score' },
      { seat: 1, actionId: 'agree_score' },
    ],
  });
  assert.deepEqual(emptyRes.outcome.winners, [1]);
  assert.deepEqual(emptyRes.outcome.scores, [0, 7.5]);
  assert.equal(emptyRes.outcome.detail.neutralPoints, 361);

  // Symmetric 5x5 with integer komi: 0 and neutral center column -> exact draw
  const drawEvents = [];
  for (let rowNum = 5; rowNum >= 1; rowNum--) {
    drawEvents.push({ seat: 0, actionId: `play:B${rowNum}` });
    drawEvents.push({ seat: 1, actionId: `play:D${rowNum}` });
  }
  drawEvents.push(
    { seat: 0, actionId: 'pass' },
    { seat: 1, actionId: 'pass' },
    { seat: 0, actionId: 'agree_score' },
    { seat: 1, actionId: 'agree_score' }
  );
  const drawRes = runReplay(go, {
    seed: 5000,
    options: { boardSize: 5, komi: 0 },
    events: drawEvents,
  });
  assert.deepEqual(drawRes.outcome.winners, [0, 1]);
  assert.deepEqual(drawRes.outcome.scores, [10, 10]);
  assert.equal(drawRes.outcome.detail.neutralPoints, 5);

  // Resign terminates immediately
  let rState = go.create({ seats: 2, rng: createSeededRng(1) });
  rState = go.apply(rState, 0, 'play:D16');
  rState = go.apply(rState, 1, 'resign');
  assert.deepEqual(go.actors(rState), []);
  assert.deepEqual(go.outcome(rState).winners, [0]);
  assert.throws(() => go.apply(rState, 0, 'pass'));
});

// ---------------------------------------------------------------------------
// 4. botContract Signals & Honest Bounded Evaluator
// ---------------------------------------------------------------------------

test('signals returns exact finite numbers for all botContract.signals and reflects real tactics', () => {
  let s = go.create({ seats: 2, rng: createSeededRng(301), options: { boardSize: 9 } });
  // Build White {E5, E4} in atari with sole liberty E3
  s = applySeq(s, [
    { seat: 0, actionId: 'play:E6' },
    { seat: 1, actionId: 'play:E5' },
    { seat: 0, actionId: 'play:D5' },
    { seat: 1, actionId: 'play:E4' },
    { seat: 0, actionId: 'play:F5' },
    { seat: 1, actionId: 'play:A9' },
    { seat: 0, actionId: 'play:D4' },
    { seat: 1, actionId: 'play:B9' },
    { seat: 0, actionId: 'play:F4' },
  ]);

  // White's turn: own 2-stone group in atari, savable at E3
  const viewW = go.observe(s, 1);
  const legalW = go.legal(s, 1);
  const sigW = go.signals(viewW, legalW);
  assert.deepEqual(Object.keys(sigW).sort(), [...go.botContract.signals].sort());
  for (const [k, v] of Object.entries(sigW)) {
    assert.equal(typeof v, 'number', `signal ${k} must be a number`);
    assert.ok(Number.isFinite(v), `signal ${k} must be finite`);
  }
  assert.equal(sigW.phase_scoring, 0);
  assert.equal(sigW.my_atari_groups, 1);
  assert.equal(sigW.my_atari_stones, 2);
  assert.equal(sigW.can_save_atari, 1);

  // White ignores atari -> Black can immediately capture 2 stones at E3
  const sB = go.apply(s, 1, 'play:C9');
  const viewB = go.observe(sB, 0);
  const legalB = go.legal(sB, 0);
  const sigB = go.signals(viewB, legalB);
  assert.equal(sigB.opp_atari_groups, 1);
  assert.equal(sigB.opp_atari_stones, 2);
  assert.equal(sigB.can_capture, 1);
  assert.equal(sigB.max_capture_gain, 2);

  // Bot must choose E3 both to save (for White) and to capture (for Black)
  assert.equal(go.bot(viewW, legalW, 5), 'play:E3');
  assert.equal(go.bot(viewW, legalW, 10), 'play:E3');
  assert.equal(go.bot(viewB, legalB, 5), 'play:E3');
  assert.equal(go.bot(viewB, legalB, 10), 'play:E3');

  // Honest evaluator ranks capture E3 strictly above pass and resign
  const ev1 = go.evaluate(viewB, legalB, { maxCandidates: 10 });
  const ev2 = go.evaluate(viewB, legalB, { maxCandidates: 10 });
  assert.deepEqual(ev1, ev2, 'evaluate must be deterministic');
  assert.equal(ev1.metric, 'expectedScore');
  assert.equal(ev1.calibrated, false);
  assert.ok(Number.isInteger(ev1.samples) && ev1.samples >= 1);
  assert.equal(typeof ev1.version, 'string');
  assert.equal(Object.keys(ev1.values).length, legalB.length);
  for (const a of legalB) {
    assert.ok(Number.isFinite(ev1.values[a.id]), `missing or non-finite eval value for ${a.id}`);
  }
  assert.ok(ev1.values['play:E3'] > ev1.values['pass'], 'capture E3 must outscore passing');
  assert.ok(ev1.values['pass'] > ev1.values['resign'], 'pass must outscore resign');
});

test('evaluate and signals work honestly in scoring phase', () => {
  const prefix = GOLDEN_SCORING_DEAD_STONES_AND_RESUME.events.slice(0, 16); // right after double pass
  const { state } = runReplay(go, {
    seed: GOLDEN_SCORING_DEAD_STONES_AND_RESUME.seed,
    options: GOLDEN_SCORING_DEAD_STONES_AND_RESUME.options,
    events: prefix,
  });
  const view = go.observe(state, 0);
  const legal0 = go.legal(state, 0);
  const sig = go.signals(view, legal0);
  assert.equal(sig.phase_scoring, 1);
  assert.equal(sig.dead_discrepancy, 2, '2 dead White stones {A5, A4} should be detected as unmarked');

  const ev = go.evaluate(view, legal0, 8);
  assert.equal(ev.metric, 'expectedScore');
  assert.equal(ev.calibrated, false);
  assert.equal(Object.keys(ev.values).length, legal0.length);
  assert.ok(ev.values['mark_dead:A5'] > ev.values['agree_score'], 'marking dead enemy stones should outscore agreeing prematurely');
  assert.ok(ev.values['mark_dead:A5'] > ev.values['mark_dead:D5'], 'marking dead stones should outscore falsely marking alive enemy wall');
});

// ---------------------------------------------------------------------------
// 5. Competitive Deterministic Level 1-10 Bot & Settling / Passing
// ---------------------------------------------------------------------------

test('Bot settles and passes across levels 1-10 on a closed board without filling own eyes', () => {
  let s = go.create({ seats: 2, rng: createSeededRng(55), options: { boardSize: 5, komi: 7.5 } });
  // Construct settled 5x5: Black wall C5..C1 + B3 + A3 (two 4-point regions), White wall D5..D1 + E3 + E5 (1-pt & 2-pt regions)
  s = applySeq(s, [
    { seat: 0, actionId: 'play:C5' },
    { seat: 1, actionId: 'play:D5' },
    { seat: 0, actionId: 'play:C4' },
    { seat: 1, actionId: 'play:D4' },
    { seat: 0, actionId: 'play:C3' },
    { seat: 1, actionId: 'play:D3' },
    { seat: 0, actionId: 'play:C2' },
    { seat: 1, actionId: 'play:D2' },
    { seat: 0, actionId: 'play:C1' },
    { seat: 1, actionId: 'play:D1' },
    { seat: 0, actionId: 'play:B3' },
    { seat: 1, actionId: 'play:E3' },
    { seat: 0, actionId: 'play:A3' },
    { seat: 1, actionId: 'play:E5' },
  ]);

  const viewB = go.observe(s, 0);
  const legalB = go.legal(s, 0);
  for (let level = 1; level <= 10; level++) {
    const a1 = go.bot(viewB, legalB, level);
    const a2 = go.bot(JSON.parse(JSON.stringify(viewB)), legalB, level);
    assert.equal(a1, a2, `Bot level ${level} must be deterministic`);
    assert.equal(a1, 'pass', `Bot level ${level} should pass on settled board instead of filling own territory`);
  }

  // Advance through double pass and scoring agreement via Bot
  s = go.apply(s, 0, 'pass');
  const viewW = go.observe(s, 1);
  assert.equal(go.bot(viewW, go.legal(s, 1), 8), 'pass');
  s = go.apply(s, 1, 'pass');
  assert.equal(s.phase, 'scoring');

  // If seat 0 falsely marks White's alive wall D5 dead and agrees, Bot seat 1 MUST push back (unmark)
  let disputed = go.apply(s, 0, 'mark_dead:D5');
  disputed = go.apply(disputed, 0, 'agree_score');
  const botDefense = go.bot(go.observe(disputed, 1), go.legal(disputed, 1), 7);
  assert.equal(botDefense, 'unmark_dead:D5', 'Bot must unmark its own living group when falsely marked dead');

  // Normal mutual agreement finishes cleanly
  let settled = go.apply(s, 0, go.bot(go.observe(s, 0), go.legal(s, 0), 5));
  settled = go.apply(settled, 1, go.bot(go.observe(settled, 1), go.legal(settled, 1), 5));
  assert.equal(settled.phase, 'finished');
  assert.deepEqual(go.outcome(settled).scores, [15, 17.5]);
});

// ---------------------------------------------------------------------------
// 6. Full 19x19 & 9x9 Independent Seeded Goldens & Visibly Reproducible Replays
// ---------------------------------------------------------------------------

for (const cfg of SEEDED_BOT_GOLDEN_CONFIGS) {
  test(`Seeded Bot Golden & Reproducible Replay: ${cfg.id}`, () => {
    const run1 = runSeededBotMatch(go, {
      seed: cfg.seed,
      options: cfg.options,
      levels: cfg.levels,
      maxPlies: 900,
    });

    assert.ok(run1.finalOutcome !== null, `${cfg.id} must progress naturally to completion`);
    assert.equal(run1.finalView.phase, 'finished');
    assert.equal(run1.finalOutcome.detail?.method, undefined, 'Bot match should finish via Chinese area scoring, not resign');
    assert.ok(run1.moveCount >= 16, `${cfg.id} should play genuine Go moves before settling (got ${run1.moveCount})`);
    assert.equal(run1.finalOutcome.scores.length, 2);
    assert.ok(
      run1.finalOutcome.detail.blackArea +
        run1.finalOutcome.detail.whiteArea +
        run1.finalOutcome.detail.neutralPoints ===
        run1.finalView.boardSize * run1.finalView.boardSize,
      'Chinese area accounting must conserve total board intersections'
    );

    // Visible ASCII board check
    assert.ok(run1.finalBoardAscii.includes('A B C D E'));
    assert.match(run1.finalBoardAscii, /[Xx]/);
    assert.match(run1.finalBoardAscii, /[Oo]/);

    // Second independent seeded run must be byte-for-byte identical
    const run2 = runSeededBotMatch(go, {
      seed: cfg.seed,
      options: cfg.options,
      levels: cfg.levels,
      maxPlies: 900,
    });
    assert.deepEqual(run2.events, run1.events, 'Independent seeded run must replay identically');
    assert.deepEqual(run2.finalOutcome, run1.finalOutcome);
    assert.equal(run2.finalBoardAscii, run1.finalBoardAscii);

    // Explicit replay from recorded events reproduces identical board & outcome
    const replayed = runReplay(go, {
      seed: cfg.seed,
      options: cfg.options,
      events: run1.events,
      roundtripJson: cfg.options.boardSize <= 9,
    });
    assert.deepEqual(replayed.outcome, run1.finalOutcome);
    assert.deepEqual(replayed.view.board, run1.finalView.board);
    assert.equal(
      renderBoardAscii(replayed.view.board, { deadBoard: replayed.view.deadBoard }),
      run1.finalBoardAscii
    );
  });
}

test('evaluate stays bounded and fast on full 19x19 opening position', () => {
  const st = go.create({ seats: 2, rng: createSeededRng(1919) });
  const view = go.observe(st, 0);
  const legal0 = go.legal(st, 0);
  const ev = go.evaluate(view, legal0, { maxCandidates: 12 });
  assert.equal(ev.metric, 'expectedScore');
  assert.equal(ev.calibrated, false);
  assert.equal(ev.samples, 12);
  assert.equal(Object.keys(ev.values).length, 363);
  // Corner / 3rd-4th line opening moves should rank ahead of 1st-line corner A19 and resign
  assert.ok(ev.values['play:D16'] > ev.values['play:A19']);
  assert.ok(ev.values['play:D16'] > ev.values['resign']);
});
