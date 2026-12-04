import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import holdem, {
  DEFAULT_BLIND_SCHEDULE,
  FULL_DECK,
  HOLDEM_ID,
  MAX_SEATS,
  MIN_SEATS,
  SAMPLE_BOT_PROFILE,
  botContract,
  computeNextHandPositions,
  createTournamentState,
  evaluateBestHand,
  evaluateFiveCards,
  getBlindLevel,
  nextDealerSeat,
  prepareNextHandOptions,
  publicOptions,
  recordHandOutcome,
} from './index.mjs';
import { CARD_TO_INDEX, fastEvalIndices } from './evaluator.mjs';
import {
  SEEDED_MATCH_FIXTURES,
  buildRiggedDeck,
  createSeededRng,
  playSeededBotHand,
  playSeededTournament,
} from './fixtures.mjs';

test('CONTRACT metadata, option aliases, and input validation', () => {
  assert.equal(holdem.id, HOLDEM_ID);
  assert.equal(holdem.id, 'holdem');
  assert.equal(holdem.title, '德州扑克');
  assert.equal(holdem.minSeats, MIN_SEATS);
  assert.equal(holdem.maxSeats, MAX_SEATS);
  assert.equal(holdem.minSeats, 2);
  assert.equal(holdem.maxSeats, 7);
  assert.equal(holdem.publicOptions, publicOptions);
  assert.equal(holdem.botContract, botContract);
  assert.deepEqual(JSON.parse(JSON.stringify(publicOptions)), publicOptions);
  assert.deepEqual(JSON.parse(JSON.stringify(botContract)), botContract);
  const publicKeys = publicOptions.fields.map((f) => f.key);
  assert.deepEqual(publicKeys, ['startingStack', 'smallBlind', 'bigBlind', 'ante', 'dealer']);
  assert.equal(publicKeys.includes('deck'), false);
  assert.equal(publicKeys.includes('seed'), false);

  // Reject invalid seat counts
  for (const badSeats of [0, 1, 8, -2, 2.5, '3']) {
    assert.throws(() => holdem.create({ seats: badSeats, rng: createSeededRng(1) }));
  }

  // Reject invalid stacks/blinds/dealer/deck
  assert.throws(() =>
    holdem.create({ seats: 3, rng: createSeededRng(1), options: { stacks: [100, 100] } }),
  );
  assert.throws(() =>
    holdem.create({ seats: 3, rng: createSeededRng(1), options: { stacks: [100, 0, 0] } }),
  );
  assert.throws(() =>
    holdem.create({ seats: 2, rng: createSeededRng(1), options: { stacks: [-10, 100] } }),
  );
  assert.throws(() =>
    holdem.create({
      seats: 2,
      rng: createSeededRng(1),
      options: { smallBlind: 30, bigBlind: 20 },
    }),
  );
  assert.throws(() =>
    holdem.create({ seats: 2, rng: createSeededRng(1), options: { dealer: 2 } }),
  );
  assert.throws(() =>
    holdem.create({
      seats: 2,
      rng: createSeededRng(1),
      options: { deck: FULL_DECK.slice(0, 51) },
    }),
  );

  // Tournament aliases: options.stacks / smallBlind / bigBlind / dealer
  const s1 = holdem.create({
    seats: 4,
    rng: createSeededRng(99),
    options: { stacks: [500, 600, 700, 800], smallBlind: 15, bigBlind: 30, dealer: 2 },
  });
  assert.equal(s1.dealer, 2);
  assert.equal(s1.smallBlind, 15);
  assert.equal(s1.bigBlind, 30);
  assert.equal(s1.smallBlindSeat, 3);
  assert.equal(s1.bigBlindSeat, 0);
  assert.deepEqual(
    s1.players.map((p) => p.startingStack),
    [500, 600, 700, 800],
  );

  // Alternate aliases: startingStacks / blinds object / button
  const s2 = holdem.create({
    seats: 3,
    rng: createSeededRng(99),
    options: {
      startingStacks: [300, 400, 500],
      blinds: { small: 5, big: 10, ante: 2 },
      button: 1,
    },
  });
  assert.equal(s2.dealer, 1);
  assert.equal(s2.smallBlind, 5);
  assert.equal(s2.bigBlind, 10);
  assert.equal(s2.ante, 2);
  assert.equal(s2.smallBlindSeat, 2);
  assert.equal(s2.bigBlindSeat, 0);

  // Blinds tuple alias [sb, bb, ante]
  const s3 = holdem.create({
    seats: 2,
    rng: createSeededRng(100),
    options: { startingStack: 250, blinds: [10, 20, 5], button: 0 },
  });
  assert.equal(s3.smallBlind, 10);
  assert.equal(s3.bigBlind, 20);
  assert.equal(s3.ante, 5);
  assert.deepEqual(
    s3.players.map((p) => p.startingStack),
    [250, 250],
  );
});

test('7-seat card conservation with zero duplicates, burn cards, and dealing order', () => {
  const rng = createSeededRng(7777);
  let state = holdem.create({
    seats: 7,
    rng,
    options: { stacks: [1000, 1000, 1000, 1000, 1000, 1000, 1000], dealer: 3 },
  });

  function assertCardConservation(st, expectedBurns, expectedBoard, expectedStub) {
    const allCards = [];
    for (const p of st.players) {
      assert.equal(p.holeCards.length, 2);
      allCards.push(...p.holeCards);
    }
    assert.equal(st.burnCards.length, expectedBurns);
    assert.equal(st.board.length, expectedBoard);
    assert.equal(st.stub.length, expectedStub);
    allCards.push(...st.burnCards, ...st.board, ...st.stub);

    assert.equal(allCards.length, 52);
    assert.equal(new Set(allCards).size, 52);
    for (const card of FULL_DECK) {
      assert.ok(allCards.includes(card), `Missing card ${card}`);
    }
  }

  // Preflop: 14 hole + 0 burns + 0 board + 38 stub = 52
  assertCardConservation(state, 0, 0, 52 - 14);

  // Dealer is seat 3 -> SB=4, BB=5, UTG=6
  assert.equal(state.smallBlindSeat, 4);
  assert.equal(state.bigBlindSeat, 5);
  assert.deepEqual(holdem.actors(state), [6]);

  // Everyone limps/checks through flop, turn, river to verify burn & stub progression
  for (const s of [6, 0, 1, 2, 3, 4]) {
    state = holdem.apply(state, s, 'call');
  }
  state = holdem.apply(state, 5, 'check');
  assert.equal(state.street, 'flop');
  assertCardConservation(state, 1, 3, 52 - 14 - 4);

  for (const s of [4, 5, 6, 0, 1, 2, 3]) {
    state = holdem.apply(state, s, 'check');
  }
  assert.equal(state.street, 'turn');
  assertCardConservation(state, 2, 4, 52 - 14 - 6);

  for (const s of [4, 5, 6, 0, 1, 2, 3]) {
    state = holdem.apply(state, s, 'check');
  }
  assert.equal(state.street, 'river');
  assertCardConservation(state, 3, 5, 52 - 14 - 8);

  for (const s of [4, 5, 6, 0, 1, 2, 3]) {
    state = holdem.apply(state, s, 'check');
  }
  assert.ok(holdem.outcome(state) !== null);
  assertCardConservation(state, 3, 5, 52 - 14 - 8);
});

test('Three hidden burn cards (TDA 2024 Rules 38/39), 2-seat FULL_DECK golden, and all-in runout burns', () => {
  // FULL_DECK order: 2s,2h,2d,2c (hole) | 3s (burn1) | 3h,3d,3c (flop) | 4s (burn2) | 4h (turn) | 4d (burn3) | 4c (river)
  let s = holdem.create({
    seats: 2,
    options: { stacks: [500, 500], smallBlind: 10, bigBlind: 20, dealer: 0, deck: FULL_DECK },
  });
  assert.deepEqual(s.players[1].holeCards, ['2s', '2d']); // BB dealt first
  assert.deepEqual(s.players[0].holeCards, ['2h', '2c']); // BTN/SB dealt second
  assert.deepEqual(s.burnCards, []);
  assert.deepEqual(s.board, []);
  assert.equal(s.stub.length, 48);

  const assertBurnsHidden = (st) => {
    for (const viewer of [0, 1, null]) {
      const json = JSON.stringify(holdem.observe(st, viewer));
      assert.equal(json.includes('3s'), false, `Viewer ${viewer} leaked flop burn 3s`);
      assert.equal(json.includes('4s'), false, `Viewer ${viewer} leaked turn burn 4s`);
      assert.equal(json.includes('4d'), false, `Viewer ${viewer} leaked river burn 4d`);
      assert.equal(json.includes('burnCards'), false, `Viewer ${viewer} leaked burnCards key`);
      assert.equal(json.includes('stub'), false, `Viewer ${viewer} leaked stub key`);
    }
  };

  assertBurnsHidden(s);
  s = holdem.apply(s, 0, 'call');
  s = holdem.apply(s, 1, 'check');
  assert.equal(s.street, 'flop');
  assert.deepEqual(s.burnCards, ['3s']);
  assert.deepEqual(s.board, ['3h', '3d', '3c']);
  assert.equal(s.stub.length, 44);
  assertBurnsHidden(s);

  s = holdem.apply(s, 1, 'check');
  s = holdem.apply(s, 0, 'check');
  assert.equal(s.street, 'turn');
  assert.deepEqual(s.burnCards, ['3s', '4s']);
  assert.deepEqual(s.board, ['3h', '3d', '3c', '4h']);
  assert.equal(s.stub.length, 42);
  assertBurnsHidden(s);

  s = holdem.apply(s, 1, 'check');
  s = holdem.apply(s, 0, 'check');
  assert.equal(s.street, 'river');
  assert.deepEqual(s.burnCards, ['3s', '4s', '4d']);
  assert.deepEqual(s.board, ['3h', '3d', '3c', '4h', '4c']);
  assert.equal(s.stub.length, 40);
  assertBurnsHidden(s);

  s = holdem.apply(s, 1, 'check');
  s = holdem.apply(s, 0, 'check');
  const out = holdem.outcome(s);
  assert.ok(out !== null);
  assert.deepEqual(s.board, ['3h', '3d', '3c', '4h', '4c']);
  assert.deepEqual(s.burnCards, ['3s', '4s', '4d']);
  assert.equal(out.showdown, true);
  assert.deepEqual(out.winners, [0, 1]); // Both play board full house 33344
  assert.deepEqual(out.scores, [500, 500]);
  assertBurnsHidden(s);
  assert.equal(JSON.stringify(out).includes('3s'), false);
  assert.equal(JSON.stringify(out).includes('4s'), false);
  assert.equal(JSON.stringify(out).includes('4d'), false);

  // Full 52-card conservation
  const allNormal = [
    ...s.players[0].holeCards,
    ...s.players[1].holeCards,
    ...s.burnCards,
    ...s.board,
    ...s.stub,
  ];
  assert.equal(allNormal.length, 52);
  assert.equal(new Set(allNormal).size, 52);

  // All-in board runout from preflop must burn the exact same 3 cards -> 3h,3d,3c,4h,4c
  let allInState = holdem.create({
    seats: 2,
    options: { stacks: [500, 500], smallBlind: 10, bigBlind: 20, dealer: 0, deck: FULL_DECK },
  });
  allInState = holdem.apply(allInState, 0, 'raise:500');
  allInState = holdem.apply(allInState, 1, 'call');
  assert.deepEqual(allInState.board, ['3h', '3d', '3c', '4h', '4c']);
  assert.deepEqual(allInState.burnCards, ['3s', '4s', '4d']);
  assert.equal(allInState.stub.length, 40);
  assert.deepEqual(holdem.outcome(allInState).scores, [500, 500]);
  assertBurnsHidden(allInState);

  // Blind all-in immediate auto-runout must also apply all 3 burns accurately
  const blindAllIn = holdem.create({
    seats: 2,
    options: { stacks: [5, 1000], smallBlind: 10, bigBlind: 20, dealer: 0, deck: FULL_DECK },
  });
  assert.deepEqual(blindAllIn.board, ['3h', '3d', '3c', '4h', '4c']);
  assert.deepEqual(blindAllIn.burnCards, ['3s', '4s', '4d']);
  assert.equal(blindAllIn.stub.length, 40);
  assert.deepEqual(holdem.outcome(blindAllIn).scores, [5, 1000]);
  assertBurnsHidden(blindAllIn);
});

test('Heads-up button/blinds, action order, and 6-seat table reduced to 2 active seats', () => {
  const deck = buildRiggedDeck({
    seats: 2,
    dealer: 0,
    holeCardsBySeat: { 0: ['As', 'Kd'], 1: ['Qh', 'Jh'] },
    board: ['2c', '7d', '9s', '4c', '3h'],
  });
  let state = holdem.create({
    seats: 2,
    options: { stacks: [500, 500], smallBlind: 10, bigBlind: 20, dealer: 0, deck },
  });

  // Heads-up TDA Rule 34B: Button (0) is Small Blind and acts FIRST preflop
  assert.equal(state.isHeadsUp, true);
  assert.equal(state.dealer, 0);
  assert.equal(state.smallBlindSeat, 0);
  assert.equal(state.bigBlindSeat, 1);
  assert.deepEqual(holdem.actors(state), [0]);

  // Seat 0 calls 10 -> Seat 1 (BB) gets option
  state = holdem.apply(state, 0, 'call');
  assert.deepEqual(holdem.actors(state), [1]);
  assert.ok(holdem.legal(state, 1).some((a) => a.id === 'check'));

  // Seat 1 checks -> Flop: BB (1) acts FIRST postflop
  state = holdem.apply(state, 1, 'check');
  assert.equal(state.street, 'flop');
  assert.deepEqual(state.board, ['2c', '7d', '9s']);
  assert.deepEqual(holdem.actors(state), [1]);

  // Check down Flop, Turn, River
  state = holdem.apply(state, 1, 'check');
  assert.deepEqual(holdem.actors(state), [0]);
  state = holdem.apply(state, 0, 'check');

  assert.equal(state.street, 'turn');
  assert.deepEqual(holdem.actors(state), [1]);
  state = holdem.apply(state, 1, 'check');
  state = holdem.apply(state, 0, 'check');

  assert.equal(state.street, 'river');
  assert.deepEqual(holdem.actors(state), [1]);
  state = holdem.apply(state, 1, 'check');
  state = holdem.apply(state, 0, 'check');

  assert.deepEqual(holdem.actors(state), []);
  const out = holdem.outcome(state);
  assert.ok(out !== null);
  assert.deepEqual(out.winners, [0]); // Ace-high beats Queen-high
  assert.deepEqual(out.scores, [520, 480]);

  // 6-seat freezeout table with 4 eliminated seats (dead button at seat 2 snaps to seat 4)
  const hu6 = holdem.create({
    seats: 6,
    rng: createSeededRng(123),
    options: {
      stacks: [0, 400, 0, 0, 600, 0],
      smallBlind: 20,
      bigBlind: 40,
      dealer: 2,
    },
  });
  assert.equal(hu6.isHeadsUp, true);
  assert.equal(hu6.dealer, 4);
  assert.equal(hu6.smallBlindSeat, 4);
  assert.equal(hu6.bigBlindSeat, 1);
  assert.deepEqual(holdem.actors(hu6), [4]);
  for (const elim of [0, 2, 3, 5]) {
    assert.equal(hu6.players[elim].holeCards.length, 0);
    assert.equal(hu6.players[elim].eliminated, true);
  }
  const folded = holdem.apply(hu6, 4, 'fold');
  const foldedOut = holdem.outcome(folded);
  assert.deepEqual(foldedOut.winners, [1]);
  assert.deepEqual(foldedOut.scores, [0, 420, 0, 0, 580, 0]);

  // Heads-up all-in on the blind: auto-runout with uncalled blind returned and exact chip conservation
  const autoAllIn = holdem.create({
    seats: 2,
    rng: createSeededRng(456),
    options: { stacks: [5, 1000], smallBlind: 10, bigBlind: 20, dealer: 0 },
  });
  assert.deepEqual(holdem.actors(autoAllIn), []);
  const autoOut = holdem.outcome(autoAllIn);
  assert.ok(autoOut !== null);
  assert.equal(autoOut.showdown, true);
  assert.equal(autoOut.scores.reduce((a, b) => a + b, 0), 1005);
});

test('Minimum re-raise, short all-in raising rights lock, and cumulative short all-in reopening (TDA 43 & 47)', () => {
  // Part A: Minimum re-raise enforcement
  let s = holdem.create({
    seats: 4,
    rng: createSeededRng(303),
    options: { stacks: [1000, 1000, 1000, 1000], smallBlind: 10, bigBlind: 20, dealer: 0 },
  });
  // UTG (seat 3) open-raises to 60 (+40)
  s = holdem.apply(s, 3, 'raise:60');
  assert.equal(s.currentBet, 60);
  assert.equal(s.lastFullRaiseSize, 40);
  // Button (seat 0) cannot raise to 80 (min is 60 + 40 = 100)
  assert.throws(() => holdem.apply(s, 0, 'raise:80'));
  s = holdem.apply(s, 0, 'raise:100');
  // SB (seat 1) raises to 250 (+150 -> lastFullRaiseSize = 150)
  s = holdem.apply(s, 1, 'raise:250');
  assert.equal(s.lastFullRaiseSize, 150);
  // BB (seat 2) cannot raise to 350 (min is 250 + 150 = 400)
  assert.throws(() => holdem.apply(s, 2, 'raise:350'));
  s = holdem.apply(s, 2, 'raise:400');
  assert.equal(s.currentBet, 400);

  // Part B: Single short all-in does NOT reopen action for already-acted player
  let shortState = holdem.create({
    seats: 4,
    rng: createSeededRng(404),
    options: { stacks: [45, 1000, 1000, 1000], smallBlind: 10, bigBlind: 20, dealer: 0 },
  });
  // Seat 3 (UTG) raises to 40 (+20 full raise)
  shortState = holdem.apply(shortState, 3, 'raise:40');
  // Seat 0 (BTN, stack 45) shoves short all-in to 45 (+5 < 20)
  shortState = holdem.apply(shortState, 0, 'raise:45');
  assert.equal(shortState.currentBet, 45);
  assert.equal(shortState.lastFullRaiseSize, 20);
  assert.equal(shortState.players[0].allIn, true);

  // Seat 1 (SB) has NOT acted yet -> STILL has raising rights, min raise = 45 + 20 = 65
  const sbLegal = holdem.legal(shortState, 1);
  assert.ok(sbLegal.some((a) => a.type === 'raise'));
  assert.throws(() => holdem.apply(shortState, 1, 'raise:60'));
  shortState = holdem.apply(shortState, 1, 'call');

  // Seat 2 (BB) has NOT acted yet -> STILL has raising rights, chooses call
  assert.ok(holdem.legal(shortState, 2).some((a) => a.type === 'raise'));
  shortState = holdem.apply(shortState, 2, 'call');

  // Action returns to Seat 3 (UTG, already acted at 40): facing +5 < 20 -> LOCKED!
  assert.deepEqual(holdem.actors(shortState), [3]);
  const utgLegal = holdem.legal(shortState, 3);
  assert.deepEqual(
    utgLegal.map((a) => a.id),
    ['fold', 'call'],
  );
  assert.equal(utgLegal[1].amount, 5);
  assert.throws(() => holdem.apply(shortState, 3, 'raise:65'));
  assert.throws(() => holdem.apply(shortState, 3, 'raise:100'));

  shortState = holdem.apply(shortState, 3, 'call');
  assert.equal(shortState.street, 'flop');
  assert.equal(shortState.pot, 180);

  // Part C: Cumulative short all-ins reaching >= full raise DO reopen action
  let cumState = holdem.create({
    seats: 4,
    rng: createSeededRng(505),
    options: { stacks: [52, 65, 1000, 1000], smallBlind: 10, bigBlind: 20, dealer: 0 },
  });
  cumState = holdem.apply(cumState, 3, 'raise:40'); // UTG acts at 40, lastFullRaiseSize = 20
  cumState = holdem.apply(cumState, 0, 'raise:52'); // Short all-in (+12 < 20)
  cumState = holdem.apply(cumState, 1, 'raise:65'); // Second short all-in (+13 over 52, cumulative +25 >= 20!)
  cumState = holdem.apply(cumState, 2, 'call');     // BB calls 65

  // Action returns to UTG (seat 3): 65 - 40 = 25 >= 20 -> REOPENED!
  assert.deepEqual(holdem.actors(cumState), [3]);
  const reopenedLegal = holdem.legal(cumState, 3);
  assert.ok(reopenedLegal.some((a) => a.type === 'raise'));
  // Min raise over 65 is 65 + 20 = 85
  assert.throws(() => holdem.apply(cumState, 3, 'raise:80'));
  cumState = holdem.apply(cumState, 3, 'raise:85');
  assert.equal(cumState.currentBet, 85);
});

test('Multi-way side pots, dead money from folded player, and uncalled bet return', () => {
  // Scenario A: 4 players, 3 pots (Main + Side 1 + Side 2), exact chip conservation
  const deckA = buildRiggedDeck({
    seats: 4,
    dealer: 0,
    holeCardsBySeat: {
      0: ['Qs', 'Qd'], // QQQ77 -> wins Side Pot 2
      1: ['As', 'Ah'], // AAA77 -> wins Main Pot
      2: ['Ks', 'Kh'], // KKK77 -> wins Side Pot 1
      3: ['Js', 'Jd'], // JJ77  -> busts
    },
    board: ['Ad', 'Kc', 'Qh', '7s', '7d'],
  });
  let sA = holdem.create({
    seats: 4,
    options: { stacks: [500, 100, 250, 500], smallBlind: 10, bigBlind: 20, dealer: 0, deck: deckA },
  });
  sA = holdem.apply(sA, 3, 'raise:400'); // UTG raises to 400
  sA = holdem.apply(sA, 0, 'raise:500'); // BTN shoves all-in 500
  sA = holdem.apply(sA, 1, 'call');      // SB all-in 100
  sA = holdem.apply(sA, 2, 'call');      // BB all-in 250
  sA = holdem.apply(sA, 3, 'call');      // UTG calls 500 all-in -> auto runout!

  const outA = holdem.outcome(sA);
  assert.ok(outA !== null);
  assert.equal(outA.showdown, true);
  assert.equal(outA.pots.length, 3);
  assert.equal(outA.pots[0].amount, 400);
  assert.deepEqual(outA.pots[0].winners, [1]);
  assert.equal(outA.pots[1].amount, 450);
  assert.deepEqual(outA.pots[1].winners, [2]);
  assert.equal(outA.pots[2].amount, 500);
  assert.deepEqual(outA.pots[2].winners, [0]);
  assert.deepEqual(outA.scores, [500, 400, 450, 0]);
  assert.deepEqual(outA.winners, [0, 1, 2]);
  assert.deepEqual(outA.newlyEliminated, [3]);
  assert.equal(
    outA.scores.reduce((a, b) => a + b, 0),
    500 + 100 + 250 + 500,
  );

  // Scenario B: Folded player's dead money in side pot + uncalled bet returned
  const deckB = buildRiggedDeck({
    seats: 3,
    dealer: 0,
    holeCardsBySeat: {
      0: ['Ks', 'Kh'],
      1: ['As', 'Ah'],
      2: ['7c', '2d'],
    },
    board: ['Ad', 'Kc', '9h', '4s', '3d'],
  });
  let sB = holdem.create({
    seats: 3,
    options: { stacks: [500, 100, 500], smallBlind: 10, bigBlind: 20, dealer: 0, deck: deckB },
  });
  sB = holdem.apply(sB, 0, 'raise:200'); // BTN raises to 200
  sB = holdem.apply(sB, 1, 'call');      // SB all-in for 100
  sB = holdem.apply(sB, 2, 'call');      // BB calls 200
  assert.equal(sB.street, 'flop');
  assert.equal(sB.pot, 500);

  // Flop: BB (2) checks, BTN (0) shoves 300, BB folds -> 300 uncalled returned to BTN!
  sB = holdem.apply(sB, 2, 'check');
  sB = holdem.apply(sB, 0, 'raise:300');
  sB = holdem.apply(sB, 2, 'fold');

  const outB = holdem.outcome(sB);
  assert.ok(outB !== null);
  assert.equal(outB.showdown, true);
  assert.equal(outB.pots.length, 2);
  assert.equal(outB.pots[0].amount, 300);
  assert.deepEqual(outB.pots[0].winners, [1]);
  assert.equal(outB.pots[1].amount, 200);
  assert.deepEqual(outB.pots[1].winners, [0]);
  assert.deepEqual(outB.scores, [500, 300, 300]);
  assert.equal(
    outB.scores.reduce((a, b) => a + b, 0),
    1100,
  );
});

test('7-choose-5 evaluator ordering, edge cases, and fastEvalIndices 100% parity', () => {
  const orderedHands = [
    ['As', 'Jd', '9c', '6h', '2s'], // High card
    ['Ks', 'Kd', '9c', '6h', '2s'], // One pair
    ['Qs', 'Qd', '7c', '7h', '2s'], // Two pair
    ['Ts', 'Td', 'Tc', '6h', '2s'], // Trips
    ['5s', '4d', '3c', '2h', 'As'], // Wheel straight (5-high)
    ['6s', '5d', '4c', '3h', '2s'], // 6-high straight
    ['As', 'Kd', 'Qc', 'Jh', 'Ts'], // Broadway straight
    ['Ah', 'Jh', '8h', '5h', '2h'], // Flush
    ['8s', '8d', '8c', 'Kh', 'Ks'], // Full house (888KK)
    ['9s', '9d', '9c', '2h', '2s'], // Full house (99922 > 888KK)
    ['7s', '7d', '7c', '7h', 'As'], // Four of a kind
    ['5h', '4h', '3h', '2h', 'Ah'], // Wheel straight flush
    ['9h', '8h', '7h', '6h', '5h'], // 9-high straight flush
    ['As', 'Ks', 'Qs', 'Js', 'Ts'], // Royal flush
  ];

  const scores = orderedHands.map((h) => evaluateFiveCards(h));
  for (let i = 1; i < scores.length; i += 1) {
    assert.ok(
      scores[i].score > scores[i - 1].score,
      `Expected ${scores[i].categoryName} (${scores[i].score}) > ${scores[i - 1].categoryName} (${scores[i - 1].score})`,
    );
  }
  assert.equal(scores[scores.length - 1].categoryKey, 'royal_flush');
  assert.equal(scores[scores.length - 1].categoryName, '皇家同花顺');

  // Tricky 7-choose-5 cases
  const twoTrips = evaluateBestHand(['Ks', 'Kh', 'Kd', 'Qs', 'Qh', 'Qd', '2c']);
  assert.equal(twoTrips.categoryKey, 'full_house');
  assert.deepEqual(twoTrips.kickers, [13, 12]);

  const threePairs = evaluateBestHand(['As', 'Ah', 'Ks', 'Kh', 'Qs', 'Qh', 'Jd']);
  assert.equal(threePairs.categoryKey, 'two_pair');
  assert.deepEqual(threePairs.kickers, [14, 13, 12]); // Queen beats Jack kicker!

  const quadsTrips = evaluateBestHand(['As', 'Ah', 'Ad', 'Ac', 'Ks', 'Kh', 'Kd']);
  assert.equal(quadsTrips.categoryKey, 'four_of_a_kind');
  assert.deepEqual(quadsTrips.kickers, [14, 13]);

  const boardOnly1 = evaluateBestHand(['Js', 'Jd', 'Ks', 'Kd', 'Qs', 'Qd', 'Ah']);
  const boardOnly2 = evaluateBestHand(['2c', '3d', 'Ks', 'Kd', 'Qs', 'Qd', 'Ah']);
  assert.equal(boardOnly1.score, boardOnly2.score); // Counterfeited JJ plays KKQQA

  // Cross-check fastEvalIndices against brute-force C(7,5)=21 over 500 seeded hands
  const rng = createSeededRng(987654);
  for (let i = 0; i < 500; i += 1) {
    const hand7 = rng.shuffle(FULL_DECK).slice(0, 7);
    const slow = evaluateBestHand(hand7).score;
    const fast = fastEvalIndices(hand7.map((c) => CARD_TO_INDEX[c]));
    assert.equal(fast, slow, `Mismatch on 7-card hand ${hand7.join(' ')}`);
  }
});

test('Split pots and Poker TDA Rule 20 odd chip distribution (left of button)', () => {
  // Case 1: 2-way tie with 1 odd chip from folded SB (dealer=1 -> seat 0 left of button wins odd chip)
  const deck1 = buildRiggedDeck({
    seats: 3,
    dealer: 1,
    holeCardsBySeat: {
      0: ['2c', '3d'],
      1: ['4h', '5c'],
      2: ['6d', '7c'],
    },
    board: ['As', 'Ks', 'Qs', 'Js', 'Ts'], // Playing the board: Royal Flush
  });
  let s1 = holdem.create({
    seats: 3,
    options: { stacks: [200, 200, 200], smallBlind: 5, bigBlind: 10, dealer: 1, deck: deck1 },
  });
  s1 = holdem.apply(s1, 1, 'call');  // UTG/BTN calls 10
  s1 = holdem.apply(s1, 2, 'fold');  // SB folds (5 dead chips!)
  s1 = holdem.apply(s1, 0, 'check'); // BB checks
  for (let street = 0; street < 3; street += 1) {
    s1 = holdem.apply(s1, 0, 'check');
    s1 = holdem.apply(s1, 1, 'check');
  }
  const out1 = holdem.outcome(s1);
  assert.ok(out1 !== null);
  assert.deepEqual(out1.winners, [0, 1]);
  assert.equal(out1.potTotal, 25);
  assert.deepEqual(out1.pots[0].oddChipWinners, [0]);
  assert.deepEqual(out1.scores, [203, 202, 195]);
  assert.equal(out1.scores.reduce((a, b) => a + b, 0), 600);

  // Case 2: 3-way tie with 2 odd chips (dealer=2 -> seats 0 and 1 receive the 2 odd chips)
  const deck2 = buildRiggedDeck({
    seats: 4,
    dealer: 2,
    holeCardsBySeat: {
      0: ['2c', '3d'],
      1: ['4h', '5c'],
      2: ['6d', '7c'],
      3: ['8h', '9c'],
    },
    board: ['As', 'Ks', 'Qs', 'Js', 'Ts'],
  });
  let s2 = holdem.create({
    seats: 4,
    options: { stacks: [100, 100, 100, 100], smallBlind: 5, bigBlind: 10, dealer: 2, deck: deck2 },
  });
  s2 = holdem.apply(s2, 1, 'call');  // UTG calls 10
  s2 = holdem.apply(s2, 2, 'call');  // BTN calls 10
  s2 = holdem.apply(s2, 3, 'fold');  // SB folds (5 dead chips!)
  s2 = holdem.apply(s2, 0, 'check'); // BB checks
  for (let street = 0; street < 3; street += 1) {
    s2 = holdem.apply(s2, 0, 'check');
    s2 = holdem.apply(s2, 1, 'check');
    s2 = holdem.apply(s2, 2, 'check');
  }
  const out2 = holdem.outcome(s2);
  assert.deepEqual(out2.winners, [0, 1, 2]);
  assert.equal(out2.potTotal, 35);
  assert.deepEqual(out2.pots[0].oddChipWinners, [0, 1]);
  assert.deepEqual(out2.scores, [102, 102, 101, 95]);
  assert.equal(out2.scores.reduce((a, b) => a + b, 0), 400);
});

test('Strict privacy isolation across active play, spectator view, fold win, burns, and showdown', () => {
  const burns = ['5s', '6h', 'Kd'];
  const deck = buildRiggedDeck({
    seats: 3,
    dealer: 0,
    holeCardsBySeat: {
      0: ['As', 'Kh'],
      1: ['Qd', 'Jc'],
      2: ['7s', '2d'],
    },
    board: ['Tc', '9h', '4d', '3s', '8c'],
    burns,
  });
  const s0 = holdem.create({
    seats: 3,
    options: { stacks: [500, 500, 500], smallBlind: 10, bigBlind: 20, dealer: 0, deck },
  });

  // Preflop: seat 0 sees ONLY own hand; no other hole cards, no future board cards, no burns/deck/stub
  const v0 = holdem.observe(s0, 0);
  const v0Json = JSON.stringify(v0);
  assert.deepEqual(v0.hand, ['As', 'Kh']);
  assert.deepEqual(v0.board, []);
  for (const hidden of ['Qd', 'Jc', '7s', '2d', 'Tc', '9h', '4d', '3s', '8c', ...burns]) {
    assert.equal(v0Json.includes(hidden), false, `Seat 0 view leaked card ${hidden}`);
  }
  assert.equal(v0Json.includes('boardDeck'), false);
  assert.equal(v0Json.includes('burnCards'), false);
  assert.equal(v0Json.includes('stub'), false);

  // Spectator view: sees NO hole cards, NO burn cards, and NO unrevealed board cards
  const vSpec = holdem.observe(s0, null);
  const vSpecJson = JSON.stringify(vSpec);
  assert.equal(vSpec.hand, null);
  for (const p of vSpec.table.players) {
    assert.equal(p.cards, null);
  }
  for (const hidden of ['As', 'Kh', 'Qd', 'Jc', '7s', '2d', 'Tc', '9h', '4d', '3s', '8c', ...burns]) {
    assert.equal(vSpecJson.includes(hidden), false, `Spectator view leaked card ${hidden}`);
  }

  // Fold win: winner's unshown cards and all mucked cards remain private to other seats & spectators!
  assert.deepEqual(holdem.actors(s0), [0]);
  let sFold = holdem.apply(s0, 0, 'raise:100');
  sFold = holdem.apply(sFold, 1, 'fold');
  sFold = holdem.apply(sFold, 2, 'fold');
  const foldOut = holdem.outcome(sFold);
  assert.ok(foldOut !== null);
  assert.equal(foldOut.showdown, false);
  assert.deepEqual(foldOut.winners, [0]);
  assert.deepEqual(foldOut.scores, [530, 490, 480]);

  const v0AfterFold = JSON.stringify(holdem.observe(sFold, 0));
  const v1AfterFold = JSON.stringify(holdem.observe(sFold, 1));
  const v2AfterFold = JSON.stringify(holdem.observe(sFold, 2));
  const vSpecAfterFold = JSON.stringify(holdem.observe(sFold, null));
  for (const mucked of ['Qd', 'Jc', '7s', '2d', ...burns]) {
    assert.equal(v0AfterFold.includes(mucked), false, `Winner leaked mucked/burn ${mucked}`);
  }
  for (const hidden of ['As', 'Kh', '7s', '2d', ...burns]) {
    assert.equal(v1AfterFold.includes(hidden), false, `Seat 1 leaked ${hidden} after fold win`);
  }
  for (const hidden of ['As', 'Kh', 'Qd', 'Jc', ...burns]) {
    assert.equal(v2AfterFold.includes(hidden), false, `Seat 2 leaked ${hidden} after fold win`);
  }
  for (const hidden of ['As', 'Kh', 'Qd', 'Jc', '7s', '2d', 'Tc', '9h', '4d', '3s', '8c', ...burns]) {
    assert.equal(vSpecAfterFold.includes(hidden), false, `Spectator leaked ${hidden} after fold win`);
  }

  // Multi-handed (4-seat) postflop fold win: observers never see mucked holdings or winner's unshown cards
  const multiBurns = ['Tc', '6d', '3s'];
  const multiDeck = buildRiggedDeck({
    seats: 4,
    dealer: 0,
    holeCardsBySeat: {
      0: ['As', 'Ah'],
      1: ['Ks', 'Kh'],
      2: ['Qs', 'Qh'],
      3: ['Js', 'Jh'],
    },
    board: ['9c', '8d', '4s', '2c', '7h'],
    burns: multiBurns,
  });
  let sMulti = holdem.create({
    seats: 4,
    options: { stacks: [500, 500, 500, 500], smallBlind: 10, bigBlind: 20, dealer: 0, deck: multiDeck },
  });
  sMulti = holdem.apply(sMulti, 3, 'fold'); // UTG mucks
  sMulti = holdem.apply(sMulti, 0, 'call'); // BTN calls
  sMulti = holdem.apply(sMulti, 1, 'call'); // SB calls
  sMulti = holdem.apply(sMulti, 2, 'check'); // BB checks -> flop (1 burn consumed)
  assert.equal(sMulti.street, 'flop');
  assert.deepEqual(sMulti.burnCards, ['Tc']);
  sMulti = holdem.apply(sMulti, 1, 'check');
  sMulti = holdem.apply(sMulti, 2, 'raise:40');
  sMulti = holdem.apply(sMulti, 0, 'fold'); // BTN mucks
  sMulti = holdem.apply(sMulti, 1, 'fold'); // SB mucks -> BB wins by fold on flop
  assert.equal(holdem.outcome(sMulti).showdown, false);
  assert.deepEqual(holdem.outcome(sMulti).winners, [2]);
  assert.equal(holdem.outcome(sMulti).scores.reduce((a, b) => a + b, 0), 2000);
  const vMultiSpec = JSON.stringify(holdem.observe(sMulti, null));
  for (const hidden of ['As', 'Ah', 'Ks', 'Kh', 'Qs', 'Qh', 'Js', 'Jh', '2c', '7h', ...multiBurns]) {
    assert.equal(vMultiSpec.includes(hidden), false, `4-handed spectator leaked ${hidden}`);
  }
  const vMultiSeat3 = JSON.stringify(holdem.observe(sMulti, 3));
  for (const hidden of ['As', 'Ah', 'Ks', 'Kh', 'Qs', 'Qh', '2c', '7h', ...multiBurns]) {
    assert.equal(vMultiSeat3.includes(hidden), false, `4-handed folded seat 3 leaked ${hidden}`);
  }

  // Showdown with 1 folded player: contenders 0 & 1 shown, folded seat 2 and all burns stay private!
  let sShow = holdem.apply(s0, 0, 'raise:60');
  sShow = holdem.apply(sShow, 1, 'call');
  sShow = holdem.apply(sShow, 2, 'fold'); // Seat 2 folds!
  for (let street = 0; street < 3; street += 1) {
    for (const viewer of [0, 1, 2, null]) {
      const json = JSON.stringify(holdem.observe(sShow, viewer));
      for (const b of burns) {
        assert.equal(json.includes(b), false, `Street ${sShow.street} viewer ${viewer} leaked burn ${b}`);
      }
    }
    sShow = holdem.apply(sShow, 1, 'check');
    sShow = holdem.apply(sShow, 0, 'check');
  }
  assert.equal(holdem.outcome(sShow).showdown, true);
  const vSpecShow = holdem.observe(sShow, null);
  assert.deepEqual(vSpecShow.table.players[0].cards, ['As', 'Kh']);
  assert.deepEqual(vSpecShow.table.players[1].cards, ['Qd', 'Jc']);
  assert.equal(vSpecShow.table.players[2].cards, null);
  const vSpecShowJson = JSON.stringify(vSpecShow);
  for (const hidden of ['7s', '2d', ...burns]) {
    assert.equal(vSpecShowJson.includes(hidden), false, `Showdown spectator leaked ${hidden}`);
  }

  // Tampered observe seat IDs must throw
  assert.throws(() => holdem.observe(s0, -1));
  assert.throws(() => holdem.observe(s0, 3));
  assert.throws(() => holdem.observe(s0, '0'));
  assert.throws(() => holdem.observe(s0, undefined));
});

test('Illegal actions, immutability, and resolveAction open parameter domain', () => {
  const s0 = holdem.create({
    seats: 3,
    rng: createSeededRng(55),
    options: { stacks: [500, 500, 500], smallBlind: 10, bigBlind: 20, dealer: 0 },
  });
  const snapshotBefore = JSON.stringify(s0);

  // Wrong seat
  assert.throws(() => holdem.apply(s0, 1, 'call'));
  assert.throws(() => holdem.apply(s0, 2, 'check'));
  // Illegal facing bet
  assert.throws(() => holdem.apply(s0, 0, 'check'));
  // Malformed action IDs
  assert.throws(() => holdem.apply(s0, 0, ''));
  assert.throws(() => holdem.apply(s0, 0, 'allin'));
  assert.throws(() => holdem.apply(s0, 0, 'bet:40'));
  assert.throws(() => holdem.apply(s0, 0, 'raise:0'));
  assert.throws(() => holdem.apply(s0, 0, 'raise:-20'));
  assert.throws(() => holdem.apply(s0, 0, 'raise:40.5'));
  assert.throws(() => holdem.apply(s0, 0, 'raise:35'));   // Below min raise 40
  assert.throws(() => holdem.apply(s0, 0, 'raise:600'));  // Exceeds stack 500

  // resolveAction supports flexible open-domain inputs and outputs canonical IDs
  const r1 = holdem.resolveAction(s0, 0, { type: 'raise', toAmount: 77 });
  assert.equal(r1.id, 'raise:77');
  assert.equal(r1.toAmount, 77);
  const r2 = holdem.resolveAction(s0, 0, 'allin');
  assert.equal(r2.id, 'raise:500');
  assert.equal(r2.allIn, true);
  assert.throws(() => holdem.resolveAction(s0, 0, { type: 'raise', toAmount: 35 }));

  // Applying a legal non-preset custom raise works and never mutates input state
  const s1 = holdem.apply(s0, 0, r1.id);
  assert.equal(JSON.stringify(s0), snapshotBefore);
  assert.equal(s1.currentBet, 77);

  // Fold when check is available is rejected; acting after hand completion is rejected
  let sBB = holdem.apply(s0, 0, 'call');
  sBB = holdem.apply(sBB, 1, 'call');
  assert.throws(() => holdem.apply(sBB, 2, 'fold'));
  assert.throws(() => holdem.apply(sBB, 2, 'call'));

  let done = holdem.apply(s0, 0, 'fold');
  done = holdem.apply(done, 1, 'fold');
  assert.ok(holdem.outcome(done) !== null);
  assert.throws(() => holdem.apply(done, 2, 'check'));
});

test('Visible signals, calibrated & uncalibrated evaluate(), and deterministic bot', () => {
  // Heads-up river facing all-in -> exact 990-combo calibrated evaluation
  const deckNuts = buildRiggedDeck({
    seats: 2,
    dealer: 0,
    holeCardsBySeat: { 0: ['As', 'Ks'], 1: ['Qc', 'Qd'] },
    board: ['Qs', 'Js', 'Ts', '4d', '2c'],
  });
  let s = holdem.create({
    seats: 2,
    options: { stacks: [300, 300], smallBlind: 10, bigBlind: 20, dealer: 0, deck: deckNuts },
  });
  s = holdem.apply(s, 0, 'call');
  s = holdem.apply(s, 1, 'check');
  // Check flop & turn
  s = holdem.apply(s, 1, 'check');
  s = holdem.apply(s, 0, 'check');
  s = holdem.apply(s, 1, 'check');
  s = holdem.apply(s, 0, 'check');
  // River: seat 1 shoves all-in 280 -> seat 0 faces fold/call ONLY with Royal Flush!
  s = holdem.apply(s, 1, 'raise:280');

  const viewNuts = holdem.observe(s, 0);
  const legalNuts = holdem.legal(s, 0);
  assert.deepEqual(
    legalNuts.map((a) => a.id),
    ['fold', 'call'],
  );

  // Signals check
  const sig = holdem.signals(viewNuts, legalNuts);
  for (const [k, v] of Object.entries(sig)) {
    assert.ok(typeof v === 'number' && Number.isFinite(v), `Signal ${k} must be finite number`);
  }
  assert.equal(sig.streetIndex, 3);
  assert.equal(sig.madeHandCategory, 8);
  assert.equal(sig.handEquity, 1);

  // Calibrated exact evaluation (budget >= 990)
  const evalCal = holdem.evaluate(viewNuts, legalNuts, 990);
  assert.equal(evalCal.calibrated, true);
  assert.equal(evalCal.exact, true);
  assert.equal(evalCal.samples, 990);
  assert.equal(evalCal.uncertainty, 0);
  assert.equal(evalCal.handEquity, 1);
  assert.equal(evalCal.bestAction, 'call');
  assert.ok(evalCal.values.call > evalCal.values.fold);
  assert.ok(evalCal.evChips.call > 0);

  // Uncalibrated low-sample evaluation (budget: 10 -> lowConfidence & uncalibrated)
  const evalLow = holdem.evaluate(viewNuts, legalNuts, 10);
  assert.equal(evalLow.calibrated, false);
  assert.equal(evalLow.exact, false);
  assert.equal(evalLow.samples, 10);
  assert.equal(evalLow.lowConfidence, true);
  assert.ok(evalLow.uncertainty > 0);

  // Determinism: identical view + budget yields identical output
  const evalCalAgain = holdem.evaluate(viewNuts, legalNuts, 990);
  assert.deepEqual(evalCalAgain, evalCal);

  // River air facing all-in -> fold strictly beats call
  const deckAir = buildRiggedDeck({
    seats: 2,
    dealer: 0,
    holeCardsBySeat: { 0: ['7c', '2d'], 1: ['Ah', 'Kh'] },
    board: ['As', 'Ks', 'Qs', 'Jh', '9h'],
  });
  let sAir = holdem.create({
    seats: 2,
    options: { stacks: [300, 300], smallBlind: 10, bigBlind: 20, dealer: 0, deck: deckAir },
  });
  sAir = holdem.apply(sAir, 0, 'call');
  sAir = holdem.apply(sAir, 1, 'check');
  sAir = holdem.apply(sAir, 1, 'check');
  sAir = holdem.apply(sAir, 0, 'check');
  sAir = holdem.apply(sAir, 1, 'check');
  sAir = holdem.apply(sAir, 0, 'check');
  sAir = holdem.apply(sAir, 1, 'raise:280');

  const viewAir = holdem.observe(sAir, 0);
  const legalAir = holdem.legal(sAir, 0);
  const evalAir = holdem.evaluate(viewAir, legalAir, 990);
  assert.equal(evalAir.calibrated, true);
  assert.equal(evalAir.bestAction, 'fold');
  assert.ok(evalAir.values.fold > evalAir.values.call);
  assert.equal(holdem.bot(viewAir, legalAir, 'expert'), 'fold');
  assert.equal(holdem.bot(viewNuts, legalNuts, 'expert'), 'call');

  // Spectator view signals never crash
  const specSig = holdem.signals(holdem.observe(s, null), []);
  assert.equal(typeof specSig.pot, 'number');
});

test('Full seeded matches, chip conservation, JSON serializability, and exact replay determinism', () => {
  for (const fixture of SEEDED_MATCH_FIXTURES) {
    const run1 = playSeededBotHand(fixture);
    const run2 = playSeededBotHand(fixture);

    assert.ok(run1.outcome !== null, `${fixture.name} must terminate`);
    assert.deepEqual(holdem.actors(run1.finalState), []);
    assert.deepEqual(run1.trace, run2.trace, `${fixture.name} bot trace must be deterministic`);
    assert.deepEqual(run1.outcome, run2.outcome, `${fixture.name} outcome must be deterministic`);

    // Verify exact chip conservation
    const startTotal = run1.outcome.startingStacks.reduce((a, b) => a + b, 0);
    const endTotal = run1.outcome.scores.reduce((a, b) => a + b, 0);
    const netSum = run1.outcome.netChips.reduce((a, b) => a + b, 0);
    assert.equal(endTotal, startTotal, `${fixture.name} chip conservation`);
    assert.equal(netSum, 0, `${fixture.name} zero-sum netChips`);

    // Independent replay from initial seed + trace reproduces identical final JSON state
    let replayed = holdem.create({
      seats: fixture.seats,
      rng: createSeededRng(fixture.seed),
      options: fixture.options,
    });
    for (const step of run1.trace) {
      replayed = holdem.apply(replayed, step.seat, step.actionId);
      // Confirm JSON round-trip integrity at every step
      replayed = JSON.parse(JSON.stringify(replayed));
    }
    assert.deepEqual(holdem.outcome(replayed), run1.outcome);
  }
});

test('Single-table freezeout tournament hooks: TDA 34B heads-up transition, 2/3/7-seat rotation, recovery, idempotency, and simultaneous-bust ties', () => {
  // Blind schedule helper check
  assert.equal(getBlindLevel(1, DEFAULT_BLIND_SCHEDULE).level, 1);
  assert.equal(getBlindLevel(6, DEFAULT_BLIND_SCHEDULE).level, 1);
  assert.equal(getBlindLevel(7, DEFAULT_BLIND_SCHEDULE).level, 2);
  assert.equal(getBlindLevel(999, DEFAULT_BLIND_SCHEDULE).level, 10);

  // Next dealer helper skips eliminated seats in multi-way & backward-compatible 2-arg calls
  assert.equal(nextDealerSeat(0, [100, 0, 0, 200, 300]), 3);
  assert.equal(nextDealerSeat(3, [100, 0, 0, 200, 0]), 0);

  // Poker TDA Rule 34B (2024): 3-handed (BTN=0, SB=1, BB=2) -> BTN 0 busts, SB 1 & BB 2 survive.
  // Previous BB (seat 2) MUST become BTN/SB so seat 2 does NOT pay consecutive big blinds!
  const deckBtnBust = buildRiggedDeck({
    seats: 3,
    dealer: 0,
    holeCardsBySeat: {
      0: ['Kd', 'Qd'],
      1: ['As', 'Ah'],
      2: ['7c', '2s'],
    },
    board: ['Ac', '9h', '5d', '3s', '8c'],
  });
  let tourney3 = createTournamentState({
    seats: 3,
    stacks: [100, 500, 500],
    dealer: 0,
    id: 'tda-34b-btn0-bust',
  });
  const hand1Cfg = prepareNextHandOptions(tourney3);
  assert.equal(hand1Cfg.options.dealer, 0);
  assert.equal(hand1Cfg.position.smallBlindSeat, 1);
  assert.equal(hand1Cfg.position.bigBlindSeat, 2);

  let h1 = holdem.create({
    seats: hand1Cfg.seats,
    options: { ...hand1Cfg.options, deck: deckBtnBust },
  });
  h1 = holdem.apply(h1, 0, 'raise:100'); // BTN0 shoves all-in
  h1 = holdem.apply(h1, 1, 'call');      // SB1 calls
  h1 = holdem.apply(h1, 2, 'fold');      // BB2 folds -> auto runout, BTN0 busts!
  const h1Out = holdem.outcome(h1);
  assert.deepEqual(h1Out.scores, [0, 620, 480]);
  assert.deepEqual(h1Out.newlyEliminated, [0]);
  assert.equal(h1Out.dealer, 0);
  assert.equal(h1Out.smallBlindSeat, 1);
  assert.equal(h1Out.bigBlindSeat, 2);
  // Authoritative next-hand positions: seat 2 becomes BTN/SB, seat 1 posts BB!
  assert.equal(h1Out.nextDealer, 2);
  assert.equal(h1Out.nextSmallBlindSeat, 2);
  assert.equal(h1Out.nextBigBlindSeat, 1);
  assert.equal(h1Out.nextPosition.isHeadsUp, true);
  assert.equal(h1Out.nextPosition.firstPreflopActor, 2);
  assert.equal(nextDealerSeat(0, [0, 620, 480], { bigBlindSeat: 2 }), 2);

  // Tournament service consumes outcome and prepares exact TDA 34B heads-up Hand 2
  tourney3 = recordHandOutcome(tourney3, h1Out, 1);
  assert.equal(tourney3.nextDealer, 2);
  assert.equal(tourney3.nextPosition.smallBlindSeat, 2);
  assert.equal(tourney3.nextPosition.bigBlindSeat, 1);
  const hand2Cfg = prepareNextHandOptions(tourney3);
  assert.equal(hand2Cfg.options.dealer, 2);
  let h2 = holdem.create({
    seats: hand2Cfg.seats,
    rng: createSeededRng(3402),
    options: hand2Cfg.options,
  });
  assert.equal(h2.isHeadsUp, true);
  assert.equal(h2.dealer, 2);
  assert.equal(h2.smallBlindSeat, 2);
  assert.equal(h2.bigBlindSeat, 1);
  assert.notEqual(h2.bigBlindSeat, h1.bigBlindSeat); // Seat 2 did NOT pay consecutive BBs!
  assert.deepEqual(holdem.actors(h2), [2]); // Heads-up BTN/SB acts first preflop

  // Other 3-handed -> HU single-bust transitions & 7-seat -> HU multi-bust transition
  const sbBustPos = computeNextHandPositions({
    prevDealer: 0,
    prevSmallBlindSeat: 1,
    prevBigBlindSeat: 2,
    stacks: [600, 0, 500],
  });
  assert.equal(sbBustPos.dealer, 2);
  assert.equal(sbBustPos.smallBlindSeat, 2);
  assert.equal(sbBustPos.bigBlindSeat, 0);

  const bbBustPos = computeNextHandPositions({
    prevDealer: 0,
    prevSmallBlindSeat: 1,
    prevBigBlindSeat: 2,
    stacks: [600, 500, 0],
  });
  assert.equal(bbBustPos.dealer, 1);
  assert.equal(bbBustPos.smallBlindSeat, 1);
  assert.equal(bbBustPos.bigBlindSeat, 0);

  // 7-seat (BTN=3, SB=4, BB=5) -> 5 players bust, only SB4 & BB5 survive: BB5 must become BTN/SB!
  const sevenToHuPos = computeNextHandPositions({
    prevDealer: 3,
    prevSmallBlindSeat: 4,
    prevBigBlindSeat: 5,
    stacks: [0, 0, 0, 0, 3500, 3500, 0],
  });
  assert.equal(sevenToHuPos.isHeadsUp, true);
  assert.equal(sevenToHuPos.dealer, 5);
  assert.equal(sevenToHuPos.smallBlindSeat, 5);
  assert.equal(sevenToHuPos.bigBlindSeat, 4);

  const fastSchedule = [
    { level: 1, smallBlind: 10, bigBlind: 20, ante: 0, hands: 2 },
    { level: 2, smallBlind: 25, bigBlind: 50, ante: 5, hands: 2 },
    { level: 3, smallBlind: 50, bigBlind: 100, ante: 10, hands: 2 },
    { level: 4, smallBlind: 100, bigBlind: 200, ante: 25, hands: null },
  ];

  // Full freezeout tournaments across 2, 3, and 7 seats: verify chip conservation,
  // authoritative nextDealer continuity, and ZERO consecutive big blinds for any surviving seat!
  for (const cfg of [
    { seats: 2, startingStack: 200, seed: 2024, levels: ['hard', 'medium'] },
    { seats: 3, startingStack: 200, seed: 3036, levels: ['expert', 'medium', 'easy'] },
    {
      seats: 7,
      startingStack: 200,
      seed: 7077,
      levels: ['expert', 'hard', 'medium', 'easy', 'medium', 'hard', 'easy'],
    },
  ]) {
    const { tournament, handSummaries } = playSeededTournament({
      seats: cfg.seats,
      startingStack: cfg.startingStack,
      seed: cfg.seed,
      blindSchedule: fastSchedule,
      levels: cfg.levels,
      maxHands: 300,
    });
    const expectedTotal = cfg.seats * cfg.startingStack;
    assert.equal(tournament.finished, true, `${cfg.seats}-seat tournament must finish`);
    assert.ok(Number.isInteger(tournament.champion));
    assert.equal(tournament.stacks[tournament.champion], expectedTotal);
    assert.equal(tournament.stacks.reduce((a, b) => a + b, 0), expectedTotal);
    assert.equal(tournament.standings.length, cfg.seats);
    assert.equal(tournament.standings[0].seat, tournament.champion);
    assert.equal(tournament.standings[0].rank, 1);
    assert.ok(handSummaries.length >= 1);
    assert.equal(prepareNextHandOptions(tournament), null);

    for (let i = 1; i < handSummaries.length; i += 1) {
      const prev = handSummaries[i - 1];
      const curr = handSummaries[i];
      assert.equal(
        curr.dealer,
        prev.nextDealer,
        `${cfg.seats}-seat hand ${curr.handNumber} must honor authoritative nextDealer`,
      );
      if (prev.scores[prev.bigBlindSeat] > 0) {
        assert.notEqual(
          curr.bigBlindSeat,
          prev.bigBlindSeat,
          `${cfg.seats}-seat hand ${curr.handNumber}: seat ${prev.bigBlindSeat} paid consecutive big blinds!`,
        );
      }
    }
  }

  // Mid-tournament serialization recovery & duplicate hand outcome idempotency
  let t = createTournamentState({
    seats: 3,
    stacks: [300, 300, 300],
    blindSchedule: fastSchedule,
    dealer: 0,
  });
  const cfg1 = prepareNextHandOptions(t);
  const res1 = playSeededBotHand({
    seats: cfg1.seats,
    seed: 888,
    options: cfg1.options,
  });
  t = recordHandOutcome(t, res1.outcome, 1);
  const afterHand1 = JSON.parse(JSON.stringify(t));
  // Duplicate submission of hand 1 must be a pure idempotent no-op
  const duplicateSubmit = recordHandOutcome(afterHand1, res1.outcome, 1);
  assert.deepEqual(duplicateSubmit, afterHand1);

  // Simultaneous multi-bust tie-breaking (larger starting stack ranks higher; equal stacks tie)
  const tDiff = createTournamentState({ seats: 3, stacks: [500, 200, 100], dealer: 0 });
  const tDiffEnd = recordHandOutcome(
    tDiff,
    { winners: [0], scores: [800, 0, 0], reason: 'test' },
    1,
  );
  assert.equal(tDiffEnd.finished, true);
  assert.equal(tDiffEnd.champion, 0);
  assert.deepEqual(
    tDiffEnd.standings.map((r) => [r.seat, r.rank]),
    [
      [0, 1],
      [1, 2], // Larger starting stack (200) finishes 2nd
      [2, 3], // Smaller starting stack (100) finishes 3rd
    ],
  );

  const tTie = createTournamentState({ seats: 3, stacks: [500, 150, 150], dealer: 0 });
  const tTieEnd = recordHandOutcome(
    tTie,
    { winners: [0], scores: [800, 0, 0], reason: 'test' },
    1,
  );
  assert.deepEqual(
    tTieEnd.standings.map((r) => [r.seat, r.rank]),
    [
      [0, 1],
      [1, 2], // Equal starting stack (150) shares tied 2nd place
      [2, 2],
    ],
  );
});

test('botContract, publicOptions, and file-driven JSON tactics (bot-sample.json)', () => {
  const sampleRaw = readFileSync(new URL('./bot-sample.json', import.meta.url), 'utf8');
  const sampleProfile = JSON.parse(sampleRaw);
  assert.equal(sampleProfile.version, 1);
  assert.equal(sampleProfile.game, HOLDEM_ID);
  assert.ok(Array.isArray(sampleProfile.rules) && sampleProfile.rules.length > 0);
  assert.deepEqual(sampleProfile, SAMPLE_BOT_PROFILE);
  assert.deepEqual(botContract.sampleProfile, sampleProfile);

  // Live shared botContract.actions and botContract.signals MUST be arrays of string IDs,
  // with Chinese labels in actionLabels / signalLabels and rich descriptors exposed separately.
  assert.ok(Array.isArray(botContract.signals) && botContract.signals.length > 0);
  assert.ok(Array.isArray(botContract.actions) && botContract.actions.length > 0);
  for (const sigId of botContract.signals) {
    assert.equal(typeof sigId, 'string');
    assert.ok(sigId.length > 0);
    assert.equal(typeof botContract.signalLabels[sigId], 'string');
    assert.ok(botContract.signalLabels[sigId].length > 0);
  }
  for (const actId of botContract.actions) {
    assert.equal(typeof actId, 'string');
    assert.ok(actId.length > 0);
    assert.equal(typeof botContract.actionLabels[actId], 'string');
    assert.ok(botContract.actionLabels[actId].length > 0);
  }

  const contractSignalIds = new Set(botContract.signals);
  const contractActionIds = new Set(botContract.actions);
  const contractOps = new Set(botContract.operators);
  assert.equal(contractSignalIds.size, botContract.signals.length);
  assert.equal(contractActionIds.size, botContract.actions.length);
  assert.deepEqual(Object.keys(botContract.signalLabels), botContract.signals);
  assert.deepEqual(Object.keys(botContract.actionLabels), botContract.actions);
  assert.deepEqual(
    botContract.signalDescriptors.map((s) => s.id),
    botContract.signals,
  );
  assert.deepEqual(
    botContract.actionDescriptors.map((a) => a.id),
    botContract.actions,
  );
  assert.deepEqual(botContract.operators, ['eq', 'gte', 'gt', 'lt', 'lte']);

  // Every rule in bot-sample.json references valid contract signals, operators, and actions
  assert.ok(contractActionIds.has(sampleProfile.fallback));
  for (const rule of sampleProfile.rules) {
    assert.ok(contractActionIds.has(rule.action), `Unknown rule action ${rule.action}`);
    const atoms = Array.isArray(rule.when?.all) ? rule.when.all : [rule.when];
    assert.ok(atoms.length >= 1 && atoms.length <= 4);
    for (const cond of atoms) {
      assert.ok(contractSignalIds.has(cond.signal), `Unknown rule signal ${cond.signal}`);
      assert.ok(contractOps.has(cond.op), `Unknown rule op ${cond.op}`);
      assert.ok(typeof cond.value === 'number' && Number.isFinite(cond.value));
    }
  }

  // Fixed preflop AA scenario: verify signals() parity with botContract and contrasting JSON tactics
  const deckAA = buildRiggedDeck({
    seats: 3,
    dealer: 0,
    holeCardsBySeat: {
      0: ['As', 'Ah'],
      1: ['Kd', 'Qc'],
      2: ['7s', '2d'],
    },
    board: ['9c', '8d', '4s', '2h', 'Jc'],
  });
  const sAA = holdem.create({
    seats: 3,
    options: { stacks: [500, 500, 500], smallBlind: 10, bigBlind: 20, dealer: 0, deck: deckAA },
  });
  const viewAA = holdem.observe(sAA, 0);
  const legalAA = holdem.legal(sAA, 0);
  const emittedSignals = holdem.signals(viewAA, legalAA);

  for (const sigId of botContract.signals) {
    assert.ok(
      Object.prototype.hasOwnProperty.call(emittedSignals, sigId),
      `signals() missing contracted key ${sigId}`,
    );
    assert.ok(
      typeof emittedSignals[sigId] === 'number' && Number.isFinite(emittedSignals[sigId]),
      `signals().${sigId} must be finite number`,
    );
  }
  assert.deepEqual(Object.keys(emittedSignals).sort(), [...botContract.signals].sort());

  // Imported tight-aggressive bot-sample.json raises 3BB (raise:60);
  // native richer-schema passive profile continues to work and limps (call)
  const passiveProfile = {
    id: 'holdem-passive-v1',
    name: '德州被动跟注测试策略',
    version: '1.0.0',
    game: 'holdem',
    level: 'easy',
    rules: [
      {
        id: 'always-call',
        when: [{ signal: 'canCall', op: 'eq', value: 1 }],
        action: 'call',
      },
    ],
    fallback: 'check',
  };
  const tagChoice = holdem.bot(viewAA, legalAA, sampleProfile);
  const passiveChoice = holdem.bot(viewAA, legalAA, passiveProfile);
  assert.equal(tagChoice, 'raise:60');
  assert.equal(passiveChoice, 'call');
  assert.notEqual(tagChoice, passiveChoice);
  assert.equal(holdem.bot(viewAA, legalAA, sampleProfile), tagChoice); // Deterministic

  // Malformed / out-of-bounds profile rules safely fall back to a valid legal action
  const badProfile = {
    game: 'holdem',
    level: 'medium',
    rules: [
      { when: [{ signal: 'nonexistent', op: 'eq', value: 1 }], action: 'fold' },
      { when: [{ signal: 'canCheck', op: 'badop', value: 1 }], action: 'check' },
      { when: { all: [] }, action: 'fold' },
      { when: {}, action: 'fold' },
      { when: [], action: 'check' }, // Illegal while facing bet -> must skip!
    ],
    fallback: 'ev',
  };
  const fallbackChoice = holdem.bot(viewAA, legalAA, badProfile);
  assert.ok(legalAA.some((a) => a.id === fallbackChoice));
});

test('Platform v1 parseBotProfile compatibility, token-to-legal-action mapping, and observed triggered choices', () => {
  const ALLOWED_TOP_KEYS = new Set(['version', 'name', 'game', 'intelligence', 'fallback', 'rules']);
  const ALLOWED_RULE_KEYS = new Set(['when', 'action']);
  const ALLOWED_ATOM_KEYS = new Set(['signal', 'op', 'value']);
  const ALLOWED_OPS = new Set(['eq', 'gte', 'gt', 'lt', 'lte']);

  function assertExactKeys(obj, allowed, label) {
    assert.ok(obj && typeof obj === 'object' && !Array.isArray(obj), `${label} must be a plain object`);
    for (const k of Object.keys(obj)) {
      assert.ok(allowed.has(k), `${label} has disallowed extra key "${k}"`);
    }
  }

  function validatePlatformAtom(atom, signalSet, label) {
    assertExactKeys(atom, ALLOWED_ATOM_KEYS, label);
    assert.equal(typeof atom.signal, 'string', `${label}.signal must be string`);
    assert.ok(signalSet.has(atom.signal), `${label}.signal "${atom.signal}" not in botContract.signals`);
    assert.ok(ALLOWED_OPS.has(atom.op), `${label}.op "${atom.op}" not allowed by platform v1`);
    assert.ok(
      typeof atom.value === 'number' && Number.isFinite(atom.value),
      `${label}.value must be finite number`,
    );
  }

  function parsePlatformBotProfileV1(profile, contract) {
    const signalSet = new Set(contract.signals);
    const actionSet = new Set(contract.actions);
    assertExactKeys(profile, ALLOWED_TOP_KEYS, 'profile');
    assert.equal(profile.version, 1, 'profile.version must be exact integer 1');
    assert.ok(typeof profile.name === 'string' && profile.name.trim().length > 0, 'profile.name required');
    assert.equal(profile.game, contract.game, 'profile.game mismatch');
    assert.ok(
      Number.isInteger(profile.intelligence) && profile.intelligence >= 1 && profile.intelligence <= 10,
      'profile.intelligence must be integer 1..10',
    );
    assert.ok(
      typeof profile.fallback === 'string' && actionSet.has(profile.fallback),
      `profile.fallback "${profile.fallback}" must be an actual action in botContract.actions`,
    );
    assert.ok(Array.isArray(profile.rules), 'profile.rules must be an array');
    for (let i = 0; i < profile.rules.length; i += 1) {
      const rule = profile.rules[i];
      assertExactKeys(rule, ALLOWED_RULE_KEYS, `rules[${i}]`);
      assert.ok(
        typeof rule.action === 'string' && actionSet.has(rule.action),
        `rules[${i}].action "${rule.action}" not in botContract.actions`,
      );
      assert.ok(
        rule.when && typeof rule.when === 'object' && !Array.isArray(rule.when),
        `rules[${i}].when must be an object (atom or { all }), not an array`,
      );
      const whenKeys = Object.keys(rule.when);
      if (whenKeys.length === 1 && whenKeys[0] === 'all') {
        assert.ok(
          Array.isArray(rule.when.all) && rule.when.all.length >= 1 && rule.when.all.length <= 4,
          `rules[${i}].when.all must have 1..4 atoms`,
        );
        for (let j = 0; j < rule.when.all.length; j += 1) {
          validatePlatformAtom(rule.when.all[j], signalSet, `rules[${i}].when.all[${j}]`);
        }
      } else {
        validatePlatformAtom(rule.when, signalSet, `rules[${i}].when`);
      }
    }
    return profile;
  }

  function matchPlatformActionToken(legalActions, token) {
    return (
      legalActions.find(
        (a) =>
          a.id === token ||
          a.action === token ||
          a.type === token ||
          a.tag === token ||
          (Array.isArray(a.tags) && a.tags.includes(token)),
      ) ?? null
    );
  }

  function evalPlatformAtom(sig, atom) {
    const actual = sig[atom.signal];
    if (typeof actual !== 'number' || !Number.isFinite(actual)) return false;
    if (atom.op === 'eq') return Math.abs(actual - atom.value) <= 1e-9;
    if (atom.op === 'gte') return actual >= atom.value;
    if (atom.op === 'gt') return actual > atom.value;
    if (atom.op === 'lt') return actual < atom.value;
    if (atom.op === 'lte') return actual <= atom.value;
    return false;
  }

  function runPlatformBotProfile(profile, view, legalActions) {
    const sig = holdem.signals(view, legalActions);
    for (let i = 0; i < profile.rules.length; i += 1) {
      const rule = profile.rules[i];
      const atoms = Array.isArray(rule.when.all) ? rule.when.all : [rule.when];
      if (!atoms.every((atom) => evalPlatformAtom(sig, atom))) {
        continue;
      }
      const matched = matchPlatformActionToken(legalActions, rule.action);
      if (matched) {
        return { ruleIndex: i, token: rule.action, actionId: matched.id, usedFallback: false };
      }
    }
    const fb = matchPlatformActionToken(legalActions, profile.fallback);
    return {
      ruleIndex: -1,
      token: profile.fallback,
      actionId: fb ? fb.id : null,
      usedFallback: true,
    };
  }

  // 1. Both bot-sample.json and exported SAMPLE_BOT_PROFILE / botContract.sampleProfile pass strict v1 validation
  const sampleFromFile = JSON.parse(
    readFileSync(new URL('./bot-sample.json', import.meta.url), 'utf8'),
  );
  parsePlatformBotProfileV1(sampleFromFile, botContract);
  parsePlatformBotProfileV1(SAMPLE_BOT_PROFILE, botContract);
  parsePlatformBotProfileV1(botContract.sampleProfile, botContract);

  // Confirm the strict validator rejects extra keys, version strings, array when, >4 atoms, and fallback:'ev'
  assert.throws(() => parsePlatformBotProfileV1({ ...sampleFromFile, id: 'extra' }, botContract));
  assert.throws(() => parsePlatformBotProfileV1({ ...sampleFromFile, style: 'tight-aggressive' }, botContract));
  assert.throws(() => parsePlatformBotProfileV1({ ...sampleFromFile, level: 'hard' }, botContract));
  assert.throws(() => parsePlatformBotProfileV1({ ...sampleFromFile, version: '1.0.0' }, botContract));
  assert.throws(() => parsePlatformBotProfileV1({ ...sampleFromFile, fallback: 'ev' }, botContract));
  assert.throws(() =>
    parsePlatformBotProfileV1(
      {
        ...sampleFromFile,
        rules: [{ when: [{ signal: 'canCheck', op: 'eq', value: 1 }], action: 'check' }],
      },
      botContract,
    ),
  );
  assert.throws(() =>
    parsePlatformBotProfileV1(
      {
        ...sampleFromFile,
        rules: [
          {
            when: {
              all: [
                { signal: 'facingBet', op: 'eq', value: 1 },
                { signal: 'equityEdge', op: 'lt', value: -0.08 },
                { signal: 'hasFlushDraw', op: 'eq', value: 0 },
                { signal: 'hasStraightDraw', op: 'eq', value: 0 },
                { signal: 'canFold', op: 'eq', value: 1 },
              ],
            },
            action: 'fold',
          },
        ],
      },
      botContract,
    ),
  );

  // 2. Every declared tactical token maps to a concrete legal action via id/action/type/tag/tags
  const coveredTokens = new Set();

  // Case A: Preflop AA facing BB -> Rule 0 ('raise:half-pot') triggers 'raise:60'
  const deckPreflopAA = buildRiggedDeck({
    seats: 3,
    dealer: 0,
    holeCardsBySeat: { 0: ['As', 'Ah'], 1: ['Kd', 'Qc'], 2: ['7s', '2d'] },
    board: ['9c', '8d', '4s', '2h', 'Jc'],
  });
  const sPreflopAA = holdem.create({
    seats: 3,
    options: { stacks: [500, 500, 500], smallBlind: 10, bigBlind: 20, dealer: 0, deck: deckPreflopAA },
  });
  const legalPreflopAA = holdem.legal(sPreflopAA, 0);
  for (const tok of ['fold', 'call', 'raise:min', 'raise:half-pot', 'raise:pot', 'raise:all-in']) {
    const m = matchPlatformActionToken(legalPreflopAA, tok);
    assert.ok(m !== null, `Token "${tok}" must map to a legal action preflop`);
    coveredTokens.add(tok);
  }
  assert.equal(matchPlatformActionToken(legalPreflopAA, 'raise:min').id, 'raise:40');
  assert.equal(matchPlatformActionToken(legalPreflopAA, 'raise:half-pot').id, 'raise:60');
  assert.equal(matchPlatformActionToken(legalPreflopAA, 'raise:pot').id, 'raise:70');
  assert.equal(matchPlatformActionToken(legalPreflopAA, 'raise:all-in').id, 'raise:500');

  const obsPreflop = runPlatformBotProfile(sampleFromFile, holdem.observe(sPreflopAA, 0), legalPreflopAA);
  assert.equal(obsPreflop.ruleIndex, 0);
  assert.equal(obsPreflop.token, 'raise:half-pot');
  assert.equal(obsPreflop.actionId, 'raise:60');
  assert.equal(holdem.bot(holdem.observe(sPreflopAA, 0), legalPreflopAA, sampleFromFile), 'raise:60');
  assert.equal(holdem.apply(sPreflopAA, 0, obsPreflop.actionId).currentBet, 60);

  // Case B: Short-stack preflop (stack=50, 3BB/pot clamp to all-in -> all raise tokens still resolve)
  const sShortAA = holdem.create({
    seats: 3,
    options: { stacks: [50, 500, 500], smallBlind: 10, bigBlind: 20, dealer: 0, deck: deckPreflopAA },
  });
  const legalShortAA = holdem.legal(sShortAA, 0);
  assert.equal(matchPlatformActionToken(legalShortAA, 'raise:min').id, 'raise:40');
  assert.equal(matchPlatformActionToken(legalShortAA, 'raise:half-pot').id, 'raise:50');
  assert.equal(matchPlatformActionToken(legalShortAA, 'raise:pot').id, 'raise:50');
  assert.equal(matchPlatformActionToken(legalShortAA, 'raise:all-in').id, 'raise:50');
  const obsShort = runPlatformBotProfile(sampleFromFile, holdem.observe(sShortAA, 0), legalShortAA);
  assert.equal(obsShort.ruleIndex, 0);
  assert.equal(obsShort.actionId, 'raise:50');
  assert.equal(holdem.bot(holdem.observe(sShortAA, 0), legalShortAA, sampleFromFile), 'raise:50');

  // Case C: Limped heads-up flop (burn card preserved; half-pot overlaps min bet):
  // Seat 1 (72o on AA9) triggers single-atom Rule 5 -> 'check';
  // Seat 0 (quad Aces on AA9) triggers 4-atom Rule 1 ('raise:pot') -> 'raise:40'.
  const deckQuadsFlop = buildRiggedDeck({
    seats: 2,
    dealer: 0,
    holeCardsBySeat: { 0: ['As', 'Ah'], 1: ['7c', '2d'] },
    board: ['Ad', 'Ac', '9s', '4h', '3d'],
  });
  let sFlop = holdem.create({
    seats: 2,
    options: { stacks: [500, 500], smallBlind: 10, bigBlind: 20, dealer: 0, deck: deckQuadsFlop },
  });
  sFlop = holdem.apply(sFlop, 0, 'call');
  sFlop = holdem.apply(sFlop, 1, 'check');
  assert.equal(sFlop.street, 'flop');
  assert.equal(sFlop.burnCards.length, 1);

  const legalFlop1 = holdem.legal(sFlop, 1);
  for (const tok of ['check', 'raise:min', 'raise:half-pot', 'raise:pot', 'raise:all-in']) {
    const m = matchPlatformActionToken(legalFlop1, tok);
    assert.ok(m !== null, `Token "${tok}" must map to a legal action on limped flop`);
    coveredTokens.add(tok);
  }
  assert.equal(matchPlatformActionToken(legalFlop1, 'raise:min').id, 'raise:20');
  assert.equal(matchPlatformActionToken(legalFlop1, 'raise:half-pot').id, 'raise:20');
  assert.equal(matchPlatformActionToken(legalFlop1, 'raise:pot').id, 'raise:40');

  const obsFlopCheck = runPlatformBotProfile(sampleFromFile, holdem.observe(sFlop, 1), legalFlop1);
  assert.equal(obsFlopCheck.ruleIndex, 5);
  assert.equal(obsFlopCheck.token, 'check');
  assert.equal(obsFlopCheck.actionId, 'check');
  assert.equal(holdem.bot(holdem.observe(sFlop, 1), legalFlop1, sampleFromFile), 'check');

  sFlop = holdem.apply(sFlop, 1, obsFlopCheck.actionId);
  const legalFlop0 = holdem.legal(sFlop, 0);
  const obsFlopPot = runPlatformBotProfile(sampleFromFile, holdem.observe(sFlop, 0), legalFlop0);
  assert.equal(obsFlopPot.ruleIndex, 1);
  assert.equal(obsFlopPot.token, 'raise:pot');
  assert.equal(obsFlopPot.actionId, 'raise:40');
  assert.equal(holdem.bot(holdem.observe(sFlop, 0), legalFlop0, sampleFromFile), 'raise:40');
  assert.equal(holdem.apply(sFlop, 0, obsFlopPot.actionId).currentBet, 40);

  // Case D: River negative-odds fold (Rule 3) + all-in call maps 'raise:all-in' token via tags
  const deckRiverAir = buildRiggedDeck({
    seats: 2,
    dealer: 0,
    holeCardsBySeat: { 0: ['7c', '2d'], 1: ['Ah', 'Kh'] },
    board: ['As', 'Ks', 'Qs', 'Jh', '9h'],
  });
  let sRiverAir = holdem.create({
    seats: 2,
    options: { stacks: [300, 300], smallBlind: 10, bigBlind: 20, dealer: 0, deck: deckRiverAir },
  });
  sRiverAir = holdem.apply(sRiverAir, 0, 'call');
  sRiverAir = holdem.apply(sRiverAir, 1, 'check');
  sRiverAir = holdem.apply(sRiverAir, 1, 'check');
  sRiverAir = holdem.apply(sRiverAir, 0, 'check');
  sRiverAir = holdem.apply(sRiverAir, 1, 'check');
  sRiverAir = holdem.apply(sRiverAir, 0, 'check');
  sRiverAir = holdem.apply(sRiverAir, 1, 'raise:280');
  const legalRiverAir = holdem.legal(sRiverAir, 0);
  assert.equal(matchPlatformActionToken(legalRiverAir, 'raise:all-in').id, 'call');
  const obsRiverFold = runPlatformBotProfile(sampleFromFile, holdem.observe(sRiverAir, 0), legalRiverAir);
  assert.equal(obsRiverFold.ruleIndex, 3);
  assert.equal(obsRiverFold.token, 'fold');
  assert.equal(obsRiverFold.actionId, 'fold');
  assert.equal(holdem.bot(holdem.observe(sRiverAir, 0), legalRiverAir, sampleFromFile), 'fold');

  // Case E: River Royal Flush facing all-in -> Rule 4 triggers 'call'
  const deckRiverNuts = buildRiggedDeck({
    seats: 2,
    dealer: 0,
    holeCardsBySeat: { 0: ['As', 'Ks'], 1: ['Qc', 'Qd'] },
    board: ['Qs', 'Js', 'Ts', '4d', '2c'],
  });
  let sRiverNuts = holdem.create({
    seats: 2,
    options: { stacks: [300, 300], smallBlind: 10, bigBlind: 20, dealer: 0, deck: deckRiverNuts },
  });
  sRiverNuts = holdem.apply(sRiverNuts, 0, 'call');
  sRiverNuts = holdem.apply(sRiverNuts, 1, 'check');
  sRiverNuts = holdem.apply(sRiverNuts, 1, 'check');
  sRiverNuts = holdem.apply(sRiverNuts, 0, 'check');
  sRiverNuts = holdem.apply(sRiverNuts, 1, 'check');
  sRiverNuts = holdem.apply(sRiverNuts, 0, 'check');
  sRiverNuts = holdem.apply(sRiverNuts, 1, 'raise:280');
  const legalRiverNuts = holdem.legal(sRiverNuts, 0);
  const obsRiverCall = runPlatformBotProfile(sampleFromFile, holdem.observe(sRiverNuts, 0), legalRiverNuts);
  assert.equal(obsRiverCall.ruleIndex, 4);
  assert.equal(obsRiverCall.token, 'call');
  assert.equal(obsRiverCall.actionId, 'call');
  assert.equal(holdem.bot(holdem.observe(sRiverNuts, 0), legalRiverNuts, sampleFromFile), 'call');

  // Confirm 100% of declared botContract.actions mapped to concrete legal actions
  for (const declaredToken of botContract.actions) {
    assert.ok(coveredTokens.has(declaredToken), `Declared token "${declaredToken}" never mapped`);
  }
});
