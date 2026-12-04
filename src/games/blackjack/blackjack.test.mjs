import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import blackjack from './index.mjs';
import { ESTIMATOR_VERSION } from './evaluator.mjs';
import { classifySeatNetResult, evaluateHand, round2 } from './rules.mjs';
import { openRandom, randomProtocol } from '../../server/random.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const golden = JSON.parse(fs.readFileSync(path.join(__dirname, 'golden.json'), 'utf8'));

/**
 * Deterministic seeded PRNG matching CONTRACT.md:
 * - int(n): unbiased integer in [0, n)
 * - shuffle(array): returns a NEW array, never mutates input
 */
function makeSeededRng(seed = 123456789) {
  let state = seed >>> 0;
  function nextU32() {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return (t ^ (t >>> 14)) >>> 0;
  }
  function int(n) {
    if (!Number.isInteger(n) || n <= 0) throw new Error(`Invalid int bound: ${n}`);
    if (n === 1) return 0;
    const range = 0x100000000;
    const limit = range - (range % n);
    while (true) {
      const v = nextU32();
      if (v < limit) return v % n;
    }
  }
  function shuffle(array) {
    const copy = array.slice();
    for (let i = copy.length - 1; i > 0; i -= 1) {
      const j = int(i + 1);
      const tmp = copy[i];
      copy[i] = copy[j];
      copy[j] = tmp;
    }
    return copy;
  }
  return { int, shuffle };
}

/**
 * Deterministic test RNG that places exact "SUIT-RANK" cards at the top of the new shuffled array.
 */
function makeRiggedShoeRng(topSpecs, fallbackSeed = 2026) {
  const base = makeSeededRng(fallbackSeed);
  return {
    int: (n) => base.int(n),
    shuffle(array) {
      const pool = array.slice();
      const front = [];
      for (const spec of topSpecs) {
        const dash = spec.indexOf('-');
        const suit = spec.slice(0, dash);
        const rank = spec.slice(dash + 1);
        const idx = pool.findIndex((c) => c.suit === suit && c.rank === rank);
        if (idx === -1) {
          throw new Error(`Rigged card spec "${spec}" not available in remaining shoe pool`);
        }
        front.push(pool[idx]);
        pool.splice(idx, 1);
      }
      return [...front, ...pool];
    },
  };
}

/**
 * Verifies exact card conservation (decks * 52 unique card IDs across shoe, discard, dealer, players).
 */
function assertCardConservation(state) {
  const ids = [];
  for (const c of state.shoe) ids.push(c.id);
  for (const c of state.discard) ids.push(c.id);
  for (const c of state.dealer.cards) ids.push(c.id);
  for (const p of state.players) {
    for (const h of p.hands) {
      for (const c of h.cards) ids.push(c.id);
    }
  }
  assert.equal(ids.length, state.totalCards, 'Total card count must equal decks * 52');
  const unique = new Set(ids);
  assert.equal(unique.size, state.totalCards, 'Every card entity ID in shoe+table+discard must be unique');
}

/**
 * Verifies exact chip ledger conservation between all player seats and the House.
 */
function assertChipConservation(state) {
  const playerNet = state.players.reduce((acc, p) => acc + (p.chips - p.startingChips), 0);
  const locked = state.phase === 'finished'
    ? 0
    : state.players.reduce((acc, p) => acc + p.hands.reduce((hAcc, h) => hAcc + h.bet, 0), 0);
  assert.equal(
    Math.round((state.houseNet + playerNet + locked) * 100) / 100,
    0,
    `Chip conservation violated: houseNet=${state.houseNet}, playerNet=${playerNet}, locked=${locked}`,
  );
}

/**
 * Verifies observe(state, seat) never exposes shoe cards, private PRNG, or unrevealed dealer hole card.
 */
function assertPrivacy(state) {
  const viewers = [null, ...state.players.map((p) => p.seat)];
  const hiddenHoleId = (!state.dealer.revealed && state.dealer.cards.length >= 2)
    ? state.dealer.cards[1].id
    : null;

  for (const seat of viewers) {
    const view = blackjack.observe(state, seat);
    const json = JSON.stringify(view);
    assert.equal(json.includes('shoeRng'), false, 'Observation must never include shoeRng');
    if (hiddenHoleId) {
      assert.equal(json.includes(hiddenHoleId), false, 'Observation must never leak unrevealed dealer hole card ID');
      assert.equal(view.table.dealer.holeCardHidden, true);
      assert.equal(view.table.dealer.total, null);
    }
    for (const card of state.shoe) {
      assert.equal(json.includes(card.id), false, `Observation leaked undealt shoe card ${card.id}`);
    }
  }
}

/**
 * Verifies full per-seat score accounting consistency between `outcome(state)`,
 * `handResults`, and rendered `observe(state, seat)` views.
 */
function assertRenderedOutcomeConsistency(state, out, label = '') {
  const prefix = label ? `[${label}] ` : '';
  assert.ok(out !== null, `${prefix}outcome must be non-null at finish`);
  assert.equal(out.scoreMode, 'stacks', `${prefix}outcome.scoreMode must be 'stacks'`);
  assert.equal(out.scores.length, state.seats, `${prefix}scores length mismatch`);
  assert.equal(out.startingStacks.length, state.seats, `${prefix}startingStacks length mismatch`);
  assert.equal(out.finalStacks.length, state.seats, `${prefix}finalStacks length mismatch`);
  assert.equal(out.netChips.length, state.seats, `${prefix}netChips length mismatch`);
  assert.equal(out.netProfits.length, state.seats, `${prefix}netProfits length mismatch`);
  assert.equal(out.seatResults.length, state.seats, `${prefix}seatResults length mismatch`);
  assert.deepEqual(out.finalStacks, out.scores, `${prefix}finalStacks must equal scores`);
  assert.deepEqual(out.netProfits, out.netChips, `${prefix}netProfits must match netChips`);

  const spectatorView = blackjack.observe(state, null);
  assert.equal(spectatorView.phase, 'finished', `${prefix}spectator view phase must be finished`);
  assert.equal(spectatorView.table.houseNet, out.houseNet, `${prefix}rendered houseNet mismatch`);

  let totalNet = 0;
  for (let i = 0; i < state.seats; i += 1) {
    const expectedNet = round2(out.finalStacks[i] - out.startingStacks[i]);
    assert.equal(out.netChips[i], expectedNet, `${prefix}seat ${i} netChips must equal final - starting`);
    assert.equal(
      out.seatResults[i],
      classifySeatNetResult(expectedNet),
      `${prefix}seat ${i} seatResults must reflect net against dealer`,
    );

    const handNetSum = round2(out.handResults.reduce((acc, hr) => acc + hr.seats[i].net, 0));
    assert.equal(handNetSum, out.netChips[i], `${prefix}seat ${i} handResults net sum must equal netChips`);

    assert.equal(spectatorView.table.seats[i].startingChips, out.startingStacks[i], `${prefix}rendered seat ${i} startingChips mismatch`);
    assert.equal(spectatorView.table.seats[i].chips, out.finalStacks[i], `${prefix}rendered seat ${i} final chips mismatch`);
    assert.equal(spectatorView.table.seats[i].netProfit, out.netChips[i], `${prefix}rendered seat ${i} netProfit mismatch`);

    const seatView = blackjack.observe(state, i);
    assert.equal(seatView.hand.chips, out.finalStacks[i], `${prefix}seat ${i} own hand view chips mismatch`);
    assert.equal(seatView.hand.startingChips, out.startingStacks[i], `${prefix}seat ${i} own hand view startingChips mismatch`);

    totalNet = round2(totalNet + out.netChips[i]);
  }

  for (const hr of out.handResults) {
    for (const sr of hr.seats) {
      assert.equal(sr.seatResult, classifySeatNetResult(sr.net), `${prefix}per-hand seatResult mismatch`);
    }
  }

  assert.equal(round2(out.houseNet + totalNet), 0, `${prefix}houseNet + sum(netChips) must equal 0`);
}

/**
 * Runs a match to completion using blackjack.bot() while verifying invariants at every step.
 */
function runBotMatch(seats, options, seed = 777, level = 'normal', checkEveryStep = true) {
  const rng = makeSeededRng(seed);
  let state = blackjack.create({ seats, rng, options });
  let steps = 0;

  while (blackjack.outcome(state) === null) {
    steps += 1;
    assert.ok(steps < 5000, 'Match exceeded safety step limit (must be finite)');
    const active = blackjack.actors(state);
    assert.equal(active.length, 1, 'Ongoing state must have exactly one acting seat');
    const seat = active[0];
    const view = blackjack.observe(state, seat);
    const legalActions = blackjack.legal(state, seat);
    assert.ok(legalActions.length > 0, 'Active seat must have at least one legal action');

    if (checkEveryStep) {
      assertCardConservation(state);
      assertChipConservation(state);
      assertPrivacy(state);
    }

    const chosen = blackjack.bot(view, legalActions, level);
    assert.ok(
      legalActions.some((a) => a.id === chosen),
      `Bot returned illegal action "${chosen}"`,
    );
    state = blackjack.apply(state, seat, chosen);
  }

  assert.deepEqual(blackjack.actors(state), []);
  assertCardConservation(state);
  assertChipConservation(state);
  assertPrivacy(state);

  const out = blackjack.outcome(state);
  assertRenderedOutcomeConsistency(state, out, `runBotMatch(seats=${seats},seed=${seed})`);
  return { state, outcome: out, steps };
}

test('contract metadata, publicOptions, and botContract exports are complete', () => {
  assert.equal(blackjack.id, 'blackjack');
  assert.equal(blackjack.title, '二十一点');
  assert.equal(blackjack.minSeats, 1);
  assert.equal(blackjack.maxSeats, 7);

  assert.ok(Array.isArray(blackjack.publicOptions), 'publicOptions must be an array of safe public option keys');
  for (const key of ['hands', 'maxHands', 'rounds', 'startingChips', 'minBet', 'maxBet', 'decks', 'penetration']) {
    assert.ok(blackjack.publicOptions.includes(key), `publicOptions missing safe numeric option "${key}"`);
  }
  assert.equal(blackjack.publicOptions.includes('stacks'), false, 'trusted per-seat stacks must not be exposed in publicOptions');
  assert.equal(blackjack.publicOptions.includes('startingStacks'), false, 'trusted per-seat startingStacks must not be exposed in publicOptions');

  assert.ok(Array.isArray(blackjack.botContract.signals) && blackjack.botContract.signals.length >= 15);
  assert.ok(Array.isArray(blackjack.botContract.actions) && blackjack.botContract.actions.length === 9);
  for (const sig of blackjack.botContract.signals) {
    assert.equal(typeof blackjack.botContract.signalLabels[sig], 'string');
    assert.ok(blackjack.botContract.signalLabels[sig].length > 0);
  }
  for (const act of blackjack.botContract.actions) {
    assert.equal(typeof blackjack.botContract.actionLabels[act], 'string');
    assert.ok(blackjack.botContract.actionLabels[act].length > 0);
  }

  for (const fn of ['create', 'observe', 'actors', 'legal', 'apply', 'outcome', 'bot', 'signals', 'evaluate']) {
    assert.equal(typeof blackjack[fn], 'function');
  }
});

test('seat count and option boundary validation rejects invalid configs and supports 1–7 seats', () => {
  const rng = makeSeededRng(1);
  for (const badSeats of [0, -1, 8, 1.5, '2', null, undefined, NaN]) {
    assert.throws(() => blackjack.create({ seats: badSeats, rng }));
  }

  assert.throws(() => blackjack.create({ seats: 2, rng: null }));
  assert.throws(() => blackjack.create({ seats: 2, rng: { int: () => 0 } }));
  assert.throws(() => blackjack.create({ seats: 2, rng, options: { hands: 0 } }));
  assert.throws(() => blackjack.create({ seats: 2, rng, options: { hands: -3 } }));
  assert.throws(() => blackjack.create({ seats: 2, rng, options: { hands: 201 } }));
  assert.throws(() => blackjack.create({ seats: 2, rng, options: { hands: 1.5 } }));
  assert.throws(() => blackjack.create({ seats: 2, rng, options: { hands: '1' } }));
  assert.throws(() => blackjack.create({ seats: 2, rng, options: { hands: null } }));
  assert.throws(() => blackjack.create({ seats: 2, rng, options: { hands: NaN } }));
  assert.throws(() => blackjack.create({ seats: 2, rng, options: { decks: 0 } }));
  assert.throws(() => blackjack.create({ seats: 2, rng, options: { decks: 9 } }));
  assert.throws(() => blackjack.create({ seats: 2, rng, options: { minBet: 0 } }));
  assert.throws(() => blackjack.create({ seats: 2, rng, options: { minBet: 50, maxBet: 20 } }));
  assert.throws(() => blackjack.create({ seats: 2, rng, options: { penetration: 0.1 } }));
  assert.throws(() => blackjack.create({ seats: 2, rng, options: { penetration: 0.95 } }));
  assert.throws(() => blackjack.create({ seats: 2, rng, options: { startingChips: [1000, 10] } }));
  assert.throws(() => blackjack.create({ seats: 2, rng, options: { startingChips: -10 } }));
  assert.throws(() => blackjack.create({ seats: 2, rng, options: { startingStacks: [100] } }));
  assert.throws(() => blackjack.create({ seats: 2, rng, options: { stacks: [100, -5] } }));
  assert.throws(() => blackjack.create({ seats: 2, rng, options: { stacks: { '0': 100 } } }));

  for (let seats = 1; seats <= 7; seats += 1) {
    const { outcome } = runBotMatch(seats, { hands: 4 }, 100 + seats, 'normal', false);
    assert.equal(outcome.scores.length, seats);
    assert.equal(outcome.handsPlayed, 4);
    assert.equal(outcome.handResults.length, 4);
    assert.equal(typeof outcome.reason, 'string');
    assert.ok(outcome.reason.length > 0);
  }
});

test('rng.shuffle returns a new array contract is respected without relying on in-place mutation', () => {
  let receivedInput = null;
  let returnedOutput = null;
  const customRng = {
    int: () => 7,
    shuffle(arr) {
      receivedInput = arr;
      // Return reversed NEW array without mutating input array
      returnedOutput = arr.slice().reverse();
      return returnedOutput;
    },
  };

  const state = blackjack.create({ seats: 1, rng: customRng, options: { decks: 1, hands: 1 } });
  assert.ok(receivedInput !== null && returnedOutput !== null);
  assert.notEqual(receivedInput[0].id, returnedOutput[0].id);
  // Engine MUST use the returned array, not the unmutated input array
  assert.equal(state.shoe[0].id, returnedOutput[0].id);
  assert.equal(state.shoe[state.shoe.length - 1].id, returnedOutput[returnedOutput.length - 1].id);
});

test('golden fixtures from golden.json all pass exact settlement and rule checks', () => {
  for (const fx of golden.fixtures) {
    const rng = makeRiggedShoeRng(fx.topCards);
    let state = blackjack.create({ seats: fx.seats, rng, options: fx.options });
    assertCardConservation(state);
    assertChipConservation(state);
    assertPrivacy(state);

    for (const step of fx.actions) {
      assert.deepEqual(blackjack.actors(state), [step.seat], `[${fx.id}] unexpected acting seat`);
      state = blackjack.apply(state, step.seat, step.action);
      assertCardConservation(state);
      assertChipConservation(state);
      assertPrivacy(state);
    }

    const out = blackjack.outcome(state);
    assert.ok(out !== null, `[${fx.id}] match should be finished`);
    assert.deepEqual(blackjack.actors(state), []);
    assertRenderedOutcomeConsistency(state, out, fx.id);
    assert.deepEqual(out.scores, fx.expected.scores, `[${fx.id}] scores mismatch`);
    assert.deepEqual(out.winners, fx.expected.winners, `[${fx.id}] winners mismatch`);
    assert.equal(out.houseNet, fx.expected.houseNet, `[${fx.id}] houseNet mismatch`);

    if (fx.expected.scoreMode !== undefined) {
      assert.equal(out.scoreMode, fx.expected.scoreMode, `[${fx.id}] scoreMode mismatch`);
    }
    if (fx.expected.startingStacks !== undefined) {
      assert.deepEqual(out.startingStacks, fx.expected.startingStacks, `[${fx.id}] startingStacks mismatch`);
    }
    if (fx.expected.finalStacks !== undefined) {
      assert.deepEqual(out.finalStacks, fx.expected.finalStacks, `[${fx.id}] finalStacks mismatch`);
    }
    if (fx.expected.netChips !== undefined) {
      assert.deepEqual(out.netChips, fx.expected.netChips, `[${fx.id}] netChips mismatch`);
      assert.deepEqual(out.netProfits, fx.expected.netChips, `[${fx.id}] netProfits mismatch`);
    }
    if (fx.expected.outcomeSeatResults !== undefined) {
      assert.deepEqual(out.seatResults, fx.expected.outcomeSeatResults, `[${fx.id}] outcome.seatResults mismatch`);
    }

    const hr = out.handResults[0];
    if (fx.expected.dealerTotal !== undefined) {
      assert.equal(hr.dealer.total, fx.expected.dealerTotal, `[${fx.id}] dealerTotal mismatch`);
    }
    if (fx.expected.dealerCardCount !== undefined) {
      assert.equal(hr.dealer.cards.length, fx.expected.dealerCardCount, `[${fx.id}] dealerCardCount mismatch`);
    }
    if (fx.expected.dealerIsSoft !== undefined) {
      assert.equal(hr.dealer.isSoft, fx.expected.dealerIsSoft, `[${fx.id}] dealerIsSoft mismatch`);
    }
    if (fx.expected.dealerIsBust !== undefined) {
      assert.equal(hr.dealer.isBust, fx.expected.dealerIsBust, `[${fx.id}] dealerIsBust mismatch`);
    }
    if (fx.expected.dealerIsBlackjack !== undefined) {
      assert.equal(hr.dealer.isBlackjack, fx.expected.dealerIsBlackjack, `[${fx.id}] dealerIsBlackjack mismatch`);
    }
    if (fx.expected.hand0Result !== undefined) {
      assert.equal(hr.seats[0].hands[0].result, fx.expected.hand0Result, `[${fx.id}] hand0Result mismatch`);
    }
    if (fx.expected.hand0Total !== undefined) {
      assert.equal(hr.seats[0].hands[0].total, fx.expected.hand0Total, `[${fx.id}] hand0Total mismatch`);
    }
    if (fx.expected.hand0Net !== undefined) {
      assert.equal(hr.seats[0].hands[0].net, fx.expected.hand0Net, `[${fx.id}] hand0Net mismatch`);
    }
    if (fx.expected.hand0IsBlackjack !== undefined) {
      assert.equal(hr.seats[0].hands[0].isBlackjack, fx.expected.hand0IsBlackjack, `[${fx.id}] hand0IsBlackjack mismatch`);
    }
    if (fx.expected.handResults !== undefined) {
      assert.deepEqual(
        hr.seats[0].hands.map((h) => h.result),
        fx.expected.handResults,
        `[${fx.id}] split handResults mismatch`,
      );
    }
    if (fx.expected.handNets !== undefined) {
      assert.deepEqual(
        hr.seats[0].hands.map((h) => h.net),
        fx.expected.handNets,
        `[${fx.id}] split handNets mismatch`,
      );
    }
    if (fx.expected.seatResults !== undefined) {
      assert.deepEqual(
        hr.seats.map((s) => s.hands[0].result),
        fx.expected.seatResults,
        `[${fx.id}] seatResults mismatch`,
      );
    }
  }
});

test('multi-Ace evaluation handles soft, hard, non-natural 21, and bust accurately', () => {
  const mk = (ranks) => ranks.map((rank, i) => ({ id: `t-${i}`, deck: 0, suit: 'S', rank }));
  assert.deepEqual(evaluateHand(mk(['A', 'A'])), {
    total: 12, isSoft: true, isBust: false, isBlackjack: false, hardSum: 2,
  });
  assert.deepEqual(evaluateHand(mk(['A', 'A', 'A'])), {
    total: 13, isSoft: true, isBust: false, isBlackjack: false, hardSum: 3,
  });
  assert.deepEqual(evaluateHand(mk(['A', 'A', '9'])), {
    total: 21, isSoft: true, isBust: false, isBlackjack: false, hardSum: 11,
  });
  assert.deepEqual(evaluateHand(mk(['A', 'A', '9', 'K'])), {
    total: 21, isSoft: false, isBust: false, isBlackjack: false, hardSum: 21,
  });
  assert.deepEqual(evaluateHand(mk(['A', 'A', '10', 'K'])), {
    total: 22, isSoft: false, isBust: true, isBlackjack: false, hardSum: 22,
  });
  assert.equal(evaluateHand(mk(['A', 'K']), false).isBlackjack, true);
  assert.equal(evaluateHand(mk(['A', 'K']), true).isBlackjack, false);
});

test('split and double boundaries: equal-value 10s, max 4 hands cap, no resplit Aces, insufficient chips, 3-card double', () => {
  // 1. Equal-value 10-point cards (K + Q) can split
  {
    const rng = makeRiggedShoeRng(['S-K', 'H-6', 'D-Q', 'C-10']);
    let s = blackjack.create({ seats: 1, rng, options: { hands: 1 } });
    s = blackjack.apply(s, 0, 'bet_10x');
    const legalIds = blackjack.legal(s, 0).map((a) => a.id);
    assert.ok(legalIds.includes('split'));
    assert.ok(legalIds.includes('double'));
  }

  // 2. Resplit caps strictly at 4 hands per seat
  {
    const rng = makeRiggedShoeRng([
      'S-8', 'H-6', 'D-8', 'C-10',
      'H-8', 'C-8',
      'S-8', 'D-8',
      'H-8', 'C-8',
    ]);
    let s = blackjack.create({ seats: 1, rng, options: { hands: 1, startingChips: 1000 } });
    s = blackjack.apply(s, 0, 'bet_10x');
    s = blackjack.apply(s, 0, 'split'); // 2 hands
    assert.equal(s.players[0].hands.length, 2);
    s = blackjack.apply(s, 0, 'split'); // 3 hands
    assert.equal(s.players[0].hands.length, 3);
    s = blackjack.apply(s, 0, 'split'); // 4 hands
    assert.equal(s.players[0].hands.length, 4);
    // Even though Hand 0 is still [8, 8] and player has 600 chips, 5th hand split is forbidden
    const legalIds = blackjack.legal(s, 0).map((a) => a.id);
    assert.equal(legalIds.includes('split'), false);
    assert.throws(() => blackjack.apply(s, 0, 'split'));
  }

  // 3. Split Aces drawing another Ace cannot resplit and auto-stands immediately
  {
    const rng = makeRiggedShoeRng(['S-A', 'H-9', 'D-A', 'C-8', 'H-A', 'C-7']);
    let s = blackjack.create({ seats: 1, rng, options: { hands: 1 } });
    s = blackjack.apply(s, 0, 'bet_10x');
    s = blackjack.apply(s, 0, 'split');
    assert.ok(blackjack.outcome(s) !== null, 'Split Aces should auto-stand both hands and finish immediately');
    assert.equal(s.players[0].hands.length, 2);
    assert.equal(evaluateHand(s.players[0].hands[0].cards, true).total, 12);
    assert.equal(blackjack.observe(s, 0).hand.hands[0].total, 12);
  }

  // 4. Insufficient chips disables both double and split
  {
    const rng = makeRiggedShoeRng(['S-8', 'H-6', 'D-8', 'C-10']);
    let s = blackjack.create({ seats: 1, rng, options: { hands: 1, startingChips: 15, minBet: 10 } });
    s = blackjack.apply(s, 0, 'bet_min'); // chips remaining = 5 < 10
    const legalIds = blackjack.legal(s, 0).map((a) => a.id);
    assert.deepEqual(legalIds, ['hit', 'stand']);
    assert.throws(() => blackjack.apply(s, 0, 'double'));
    assert.throws(() => blackjack.apply(s, 0, 'split'));
  }

  // 5. Double disallowed on 3+ cards and split disallowed on non-pair
  {
    const rng = makeRiggedShoeRng(['S-5', 'H-6', 'D-4', 'C-10', 'H-2']);
    let s = blackjack.create({ seats: 1, rng, options: { hands: 1 } });
    s = blackjack.apply(s, 0, 'bet_10x');
    assert.equal(blackjack.legal(s, 0).map((a) => a.id).includes('split'), false);
    assert.throws(() => blackjack.apply(s, 0, 'split'));
    s = blackjack.apply(s, 0, 'hit'); // [5, 4, 2] = 11 (3 cards)
    assert.deepEqual(blackjack.legal(s, 0).map((a) => a.id), ['hit', 'stand']);
    assert.throws(() => blackjack.apply(s, 0, 'double'));
  }
});

test('when all players bust, dealer reveals hole card without drawing extra cards', () => {
  const rng = makeRiggedShoeRng(['S-10', 'D-10', 'H-6', 'C-6', 'S-6', 'C-10', 'H-9', 'D-9']);
  let s = blackjack.create({ seats: 2, rng, options: { hands: 1 } });
  s = blackjack.apply(s, 0, 'bet_10x');
  s = blackjack.apply(s, 1, 'bet_10x');
  s = blackjack.apply(s, 0, 'hit'); // 16 + 9 = 25 bust
  s = blackjack.apply(s, 1, 'hit'); // 16 + 9 = 25 bust
  const out = blackjack.outcome(s);
  assert.ok(out !== null);
  assert.equal(out.handResults[0].dealer.cards.length, 2, 'Dealer should not draw when all players busted');
  assert.equal(out.handResults[0].dealer.total, 16);
  assert.deepEqual(out.scores, [900, 900]);
  assert.equal(out.houseNet, 200);
});

test('no insurance/surrender and illegal action, wrong seat, and post-finish calls throw', () => {
  const rng = makeRiggedShoeRng(['S-10', 'D-9', 'H-A', 'C-6', 'S-8', 'C-5', 'S-4']);
  let s = blackjack.create({ seats: 2, rng, options: { hands: 1 } });

  // Wrong seat & wrong phase actions
  assert.throws(() => blackjack.apply(s, 1, 'bet_min'));
  assert.throws(() => blackjack.apply(s, -1, 'bet_min'));
  assert.throws(() => blackjack.apply(s, null, 'bet_min'));
  assert.throws(() => blackjack.apply(s, 0, 'hit'));
  assert.throws(() => blackjack.apply(s, 0, 'insurance'));
  assert.throws(() => blackjack.observe(s, -1));
  assert.throws(() => blackjack.observe(s, 2));
  assert.throws(() => blackjack.observe(s, '0'));

  s = blackjack.apply(s, 0, 'bet_min');
  s = blackjack.apply(s, 1, 'bet_min');

  // Playing against dealer Ace upcard: no insurance, no surrender, no betting actions
  assert.equal(blackjack.observe(s, 0).table.dealer.upcard.rank, 'A');
  const legalIds = blackjack.legal(s, 0).map((a) => a.id);
  assert.equal(legalIds.includes('insurance'), false);
  assert.equal(legalIds.includes('surrender'), false);
  assert.throws(() => blackjack.apply(s, 0, 'insurance'));
  assert.throws(() => blackjack.apply(s, 0, 'surrender'));
  assert.throws(() => blackjack.apply(s, 0, 'bet_min'));
  assert.throws(() => blackjack.apply(s, 1, 'stand'));

  s = blackjack.apply(s, 0, 'stand');
  s = blackjack.apply(s, 1, 'stand');
  assert.ok(blackjack.outcome(s) !== null);
  assert.throws(() => blackjack.apply(s, 0, 'stand'));
  assert.throws(() => blackjack.apply(s, 0, 'bet_min'));
});

test('shoe cut card triggers between-hand reshuffle in full 6-deck shoe and resets public counts', () => {
  const rng = makeSeededRng(424242);
  let state = blackjack.create({ seats: 7, rng, options: { hands: 25, decks: 6, penetration: 0.75 } });
  let sawCutCard = false;
  let sawReshuffle = false;

  while (blackjack.outcome(state) === null) {
    assertCardConservation(state);
    assertChipConservation(state);

    const view = blackjack.observe(state, null);
    if (view.shoe.cutCardReached) sawCutCard = true;
    if (view.phase === 'betting' && view.shoe.reshuffledBeforeHand && state.players.every((p) => !p.betPlaced)) {
      sawReshuffle = true;
      assert.equal(view.shoe.remainingCount, 312);
      assert.equal(view.shoe.discardCount, 0);
      assert.equal(view.shoe.runningCount, 0);
      assert.equal(view.shoe.seenCount, 0);
      assert.equal(view.shoe.cutCardReached, false);
      assert.ok(view.shoe.shoeNumber >= 2);
    }

    const seat = blackjack.actors(state)[0];
    const seatView = blackjack.observe(state, seat);
    const legalActions = blackjack.legal(state, seat);
    const action = blackjack.bot(seatView, legalActions, 'normal');
    state = blackjack.apply(state, seat, action);
  }

  assert.equal(sawCutCard, true, '6-deck 7-seat 25-hand session should cross 75% cut card');
  assert.equal(sawReshuffle, true, 'Shoe should reshuffle cleanly between hands after crossing cut card');
  assert.ok(state.reshuffleCount >= 1);
});

test('emergency mid-hand reshuffle on 1-deck 7-seat table preserves 100% card conservation', () => {
  const ordered52 = [
    // Hand 1 (16 cards): 7 seats all get 20, dealer gets 17 -> 16 cards discarded
    'S-K', 'H-K', 'D-K', 'C-K', 'S-Q', 'H-Q', 'D-Q', 'S-10',
    'C-Q', 'S-J', 'H-J', 'D-J', 'C-J', 'H-10', 'D-10', 'S-7',
    // Hand 2 (16 cards): 7 seats stand, dealer gets Soft 18 -> 32 cards discarded, 20 remain (> cutCard 5)
    'C-10', 'S-9', 'H-9', 'D-9', 'C-9', 'S-8', 'H-8', 'H-7',
    'D-8', 'C-8', 'D-7', 'C-7', 'S-6', 'H-6', 'D-6', 'S-A',
    // Hand 3 (20 remaining cards): 16 dealt + 4 left (C-5, H-A, D-A, C-A)
    'S-2', 'H-2', 'D-2', 'C-2', 'S-3', 'H-3', 'D-3', 'C-6',
    'C-3', 'S-4', 'H-4', 'D-4', 'C-4', 'H-5', 'D-5', 'S-5',
    'C-5', 'H-A', 'D-A', 'C-A',
  ];

  const rng = makeRiggedShoeRng(ordered52);
  let s = blackjack.create({ seats: 7, rng, options: { decks: 1, penetration: 0.9, hands: 3 } });

  // Hand 1: all bet_min and stand
  for (let i = 0; i < 7; i += 1) s = blackjack.apply(s, i, 'bet_min');
  for (let i = 0; i < 7; i += 1) s = blackjack.apply(s, i, 'stand');
  assert.equal(s.discard.length, 16);
  assert.equal(s.shoe.length, 36);
  assertCardConservation(s);

  // Hand 2: all bet_min and stand
  for (let i = 0; i < 7; i += 1) s = blackjack.apply(s, i, 'bet_min');
  for (let i = 0; i < 7; i += 1) s = blackjack.apply(s, i, 'stand');
  assert.equal(s.discard.length, 32);
  assert.equal(s.shoe.length, 20);
  assertCardConservation(s);

  // Hand 3: deal leaves 4 cards in shoe; hits exhaust shoe mid-hand and trigger emergency reshuffle of discard only
  for (let i = 0; i < 7; i += 1) s = blackjack.apply(s, i, 'bet_min');
  assert.equal(s.shoe.length, 4);
  s = blackjack.apply(s, 0, 'hit'); // draws C-5 -> 10 (3 left)
  s = blackjack.apply(s, 0, 'hit'); // draws H-A -> 21 auto-stands (2 left)
  s = blackjack.apply(s, 1, 'hit'); // draws D-A -> soft 17 (1 left)
  s = blackjack.apply(s, 1, 'hit'); // draws C-A -> soft 18 (0 left)
  assert.equal(s.shoe.length, 0);
  s = blackjack.apply(s, 1, 'hit'); // triggers emergency reshuffle of the 32 discard cards!
  assert.ok(s.history.some((e) => e.type === 'emergency_reshuffle'));
  assertCardConservation(s);

  // Finish remaining turns cleanly
  while (blackjack.outcome(s) === null) {
    const seat = blackjack.actors(s)[0];
    s = blackjack.apply(s, seat, 'stand');
    assertCardConservation(s);
    assertChipConservation(s);
  }
});

test('JSON roundtrip determinism and state immutability hold on every step', () => {
  const rngA = makeSeededRng(998877);
  const rngB = makeSeededRng(998877);
  let stateDirect = blackjack.create({ seats: 3, rng: rngA, options: { hands: 5 } });
  let stateRoundtrip = JSON.parse(JSON.stringify(blackjack.create({ seats: 3, rng: rngB, options: { hands: 5 } })));

  while (blackjack.outcome(stateDirect) === null) {
    const seat = blackjack.actors(stateDirect)[0];
    assert.deepEqual(blackjack.actors(stateRoundtrip), [seat]);

    const viewDirect = blackjack.observe(stateDirect, seat);
    const viewRoundtrip = blackjack.observe(stateRoundtrip, seat);
    assert.deepEqual(viewRoundtrip, viewDirect);

    const legalDirect = blackjack.legal(stateDirect, seat);
    const legalRoundtrip = blackjack.legal(stateRoundtrip, seat);
    assert.deepEqual(legalRoundtrip, legalDirect);

    const action = blackjack.bot(viewDirect, legalDirect, 'hard');
    const beforeSnapshot = JSON.stringify(stateDirect);

    // Branch another legal action if available to verify immutability of prior state
    if (legalDirect.length >= 2) {
      const alt = legalDirect.find((a) => a.id !== action);
      blackjack.apply(stateDirect, seat, alt.id);
      assert.equal(JSON.stringify(stateDirect), beforeSnapshot, 'apply() must not mutate input state');
    }

    stateDirect = blackjack.apply(stateDirect, seat, action);
    stateRoundtrip = JSON.parse(JSON.stringify(blackjack.apply(stateRoundtrip, seat, action)));
  }

  assert.deepEqual(blackjack.outcome(stateRoundtrip), blackjack.outcome(stateDirect));
});

test('tournament options.stacks, partial elimination, all-bust early termination, and zero starting stacks', () => {
  // 1. Partial elimination via options.stacks alias
  {
    const rng = makeRiggedShoeRng([
      // Hand 1: Seat 0 (stack 10) loses 10 -> 0 (eliminated on Hands 2 & 3)
      'S-10', 'D-10', 'C-10', 'H-10',
      'S-6', 'D-9', 'C-9', 'C-8',
      // Hand 2 (only seats 1 & 2 participate): 6 cards
      'S-10', 'D-10', 'H-10',
      'S-8', 'D-8', 'C-7',
      // Hand 3 (only seats 1 & 2 participate): 6 cards
      'S-10', 'D-10', 'H-10',
      'S-9', 'D-7', 'C-8',
    ]);
    let s = blackjack.create({ seats: 3, rng, options: { hands: 3, stacks: [10, 100, 100], minBet: 10 } });

    // Hand 1
    s = blackjack.apply(s, 0, 'bet_min');
    s = blackjack.apply(s, 1, 'bet_min');
    s = blackjack.apply(s, 2, 'bet_min');
    s = blackjack.apply(s, 0, 'stand'); // 16 vs 18 -> lose (-10 => 0)
    s = blackjack.apply(s, 1, 'stand'); // 19 vs 18 -> win (+10 => 110)
    s = blackjack.apply(s, 2, 'stand'); // 19 vs 18 -> win (+10 => 110)

    // Hand 2: Seat 0 skipped automatically!
    assert.deepEqual(blackjack.actors(s), [1]);
    assert.equal(blackjack.observe(s, 0).hand.eliminated, true);
    s = blackjack.apply(s, 1, 'bet_min');
    s = blackjack.apply(s, 2, 'bet_min');
    s = blackjack.apply(s, 1, 'stand'); // 18 vs 17 -> win (+10 => 120)
    s = blackjack.apply(s, 2, 'stand'); // 18 vs 17 -> win (+10 => 120)

    // Hand 3: Seat 0 still skipped
    assert.deepEqual(blackjack.actors(s), [1]);
    s = blackjack.apply(s, 1, 'bet_min');
    s = blackjack.apply(s, 2, 'bet_min');
    s = blackjack.apply(s, 1, 'stand'); // 19 vs 18 -> win (+10 => 130)
    s = blackjack.apply(s, 2, 'stand'); // 17 vs 18 -> lose (-10 => 110)

    const out = blackjack.outcome(s);
    assertRenderedOutcomeConsistency(s, out, 'partial-elimination');
    assert.equal(out.handResults.length, 3);
    assert.equal(out.handResults[1].seats[0].participated, false);
    assert.equal(out.handResults[2].seats[0].participated, false);
    assert.deepEqual(out.startingStacks, [10, 100, 100]);
    assert.deepEqual(out.scores, [0, 130, 110]);
    assert.deepEqual(out.finalStacks, [0, 130, 110]);
    assert.deepEqual(out.netChips, [-10, 30, 10]);
    assert.deepEqual(out.seatResults, ['loss', 'win', 'win']);
    assert.deepEqual(out.winners, [1]);
  }

  // 2. All players bust to 0 chips ends session early
  {
    const rng = makeRiggedShoeRng(['S-10', 'D-10', 'H-10', 'S-6', 'D-6', 'C-10']);
    let s = blackjack.create({ seats: 2, rng, options: { hands: 5, startingStacks: [10, 10], minBet: 10 } });
    s = blackjack.apply(s, 0, 'bet_min');
    s = blackjack.apply(s, 1, 'bet_min');
    s = blackjack.apply(s, 0, 'stand');
    s = blackjack.apply(s, 1, 'stand');
    const out = blackjack.outcome(s);
    assertRenderedOutcomeConsistency(s, out, 'all-bust-early');
    assert.equal(out.handsPlayed, 1);
    assert.deepEqual(out.scores, [0, 0]);
    assert.deepEqual(out.netChips, [-10, -10]);
    assert.deepEqual(out.seatResults, ['loss', 'loss']);
    assert.deepEqual(out.winners, []);
    assert.deepEqual(blackjack.actors(s), []);
  }

  // 3. All players starting at 0 chips finishes immediately on create
  {
    const rng = makeSeededRng(5);
    const s = blackjack.create({ seats: 2, rng, options: { startingStacks: [0, 0], minBet: 10 } });
    assert.deepEqual(blackjack.actors(s), []);
    const out = blackjack.outcome(s);
    assertRenderedOutcomeConsistency(s, out, 'zero-stacks');
    assert.equal(out.handsPlayed, 0);
    assert.deepEqual(out.startingStacks, [0, 0]);
    assert.deepEqual(out.finalStacks, [0, 0]);
    assert.deepEqual(out.scores, [0, 0]);
    assert.deepEqual(out.netChips, [0, 0]);
    assert.deepEqual(out.seatResults, ['draw', 'draw']);
    assert.deepEqual(out.winners, []);
  }

  // 4. Positive stack below minBet ([0, 5] with minBet 10) is NOT eliminated: Seat 0 skipped, Seat 1 clamps to all-in 5
  {
    const rng = makeRiggedShoeRng(['S-10', 'H-9', 'D-9', 'C-8']);
    let s = blackjack.create({ seats: 2, rng, options: { hands: 1, startingStacks: [0, 5], minBet: 10 } });
    assert.deepEqual(blackjack.actors(s), [1]);
    assert.equal(blackjack.observe(s, 0).hand.eliminated, true);
    assert.equal(blackjack.observe(s, 1).hand.eliminated, false);
    const legalSeat1 = blackjack.legal(s, 1);
    assert.equal(legalSeat1.length, 1);
    assert.equal(legalSeat1[0].id, 'bet_min');
    assert.equal(legalSeat1[0].amount, 5);
    assert.equal(legalSeat1[0].allIn, true);
    assert.equal(legalSeat1[0].clamped, true);

    s = blackjack.apply(s, 1, 'bet_min');
    assert.equal(blackjack.observe(s, 1).hand.chips, 0);
    s = blackjack.apply(s, 1, 'stand'); // 19 vs Dealer 17 -> win +5
    const out = blackjack.outcome(s);
    assertRenderedOutcomeConsistency(s, out, 'zero-and-small-stack');
    assert.equal(out.handsPlayed, 1);
    assert.equal(out.handResults[0].seats[0].participated, false);
    assert.equal(out.handResults[0].seats[1].participated, true);
    assert.deepEqual(out.startingStacks, [0, 5]);
    assert.deepEqual(out.finalStacks, [0, 10]);
    assert.deepEqual(out.scores, [0, 10]);
    assert.deepEqual(out.netChips, [0, 5]);
    assert.deepEqual(out.seatResults, ['draw', 'win']);
    assert.deepEqual(out.winners, [1]);
  }
});

test('privacy & zero-hidden-knowledge: identical public views with different hidden hole cards produce identical observe() and evaluate()', () => {
  // State A: dealer hole card is C-6 (total 16); State B: dealer hole card is D-9 (total 19)
  const rngA = makeRiggedShoeRng(['S-10', 'H-10', 'D-6', 'C-6', 'S-2', 'H-3'], 101);
  const rngB = makeRiggedShoeRng(['S-10', 'H-10', 'D-6', 'D-9', 'C-K', 'S-Q'], 202);

  let sA = blackjack.create({ seats: 1, rng: rngA, options: { hands: 2 } });
  let sB = blackjack.create({ seats: 1, rng: rngB, options: { hands: 2 } });
  sA = blackjack.apply(sA, 0, 'bet_10x');
  sB = blackjack.apply(sB, 0, 'bet_10x');

  assertPrivacy(sA);
  assertPrivacy(sB);

  const viewA = blackjack.observe(sA, 0);
  const viewB = blackjack.observe(sB, 0);
  assert.deepEqual(viewA, viewB, 'Public view must not differ based on hidden hole card or shoe order');

  const specA = blackjack.observe(sA, null);
  const specB = blackjack.observe(sB, null);
  assert.deepEqual(specA, specB, 'Spectator view must not differ based on hidden hole card or shoe order');

  const legalA = blackjack.legal(sA, 0);
  const legalB = blackjack.legal(sB, 0);
  const evalA = blackjack.evaluate(viewA, legalA, { samples: 200 });
  const evalB = blackjack.evaluate(viewB, legalB, { samples: 200 });
  assert.deepEqual(evalA, evalB, 'evaluate() must be strictly blind to hidden hole card and shoe');
});

test('visible statistics (Hi-Lo count, seen counts, seat stats) track only revealed cards and reset on reshuffle', () => {
  const rng = makeRiggedShoeRng(['S-10', 'H-5', 'D-6', 'C-K', 'S-4', 'H-2', 'D-3', 'C-4']);
  let s = blackjack.create({ seats: 1, rng, options: { hands: 2, decks: 6 } });
  s = blackjack.apply(s, 0, 'bet_10x');

  // Visible cards: S-10 (-1), D-6 (+1), dealer upcard H-5 (+1) => runningCount = +1 (hidden C-K NOT counted!)
  const midView = blackjack.observe(s, 0);
  assert.equal(midView.shoe.seenCount, 3);
  assert.equal(midView.shoe.unseenCount, 309);
  assert.equal(midView.shoe.runningCount, 1);
  assert.equal(midView.shoe.seenValueCounts[10], 1);
  assert.equal(midView.shoe.seenValueCounts[6], 1);
  assert.equal(midView.shoe.seenValueCounts[5], 1);

  // Stand -> Dealer reveals C-K (-1) => [5, K] = 15 -> hits S-4 (+1) => 19 -> Dealer wins
  s = blackjack.apply(s, 0, 'stand');
  const nextView = blackjack.observe(s, 0);
  // Hand 1 cards [S-10(-1), D-6(+1), H-5(+1), C-K(-1), S-4(+1)] => runningCount = +1, seenCount = 5
  assert.equal(nextView.shoe.seenCount, 5);
  assert.equal(nextView.shoe.runningCount, 1);
  assert.equal(nextView.shoe.discardCount, 5);
  assert.equal(nextView.table.seats[0].stats.handsPlayed, 1);
  assert.equal(nextView.table.seats[0].stats.losses, 1);
  assert.equal(nextView.table.seats[0].stats.netProfit, -100);
});

test('signals, honest evaluate() metrics, strategic dominance, and multi-level bot behavior', () => {
  // 1. Playing phase: Hard 11 vs Dealer 6 -> double > hit > stand; easy bot hits, normal/hard bot double
  {
    const rng = makeRiggedShoeRng(['S-6', 'H-6', 'D-5', 'C-10']);
    let s = blackjack.create({ seats: 1, rng, options: { hands: 1 } });
    s = blackjack.apply(s, 0, 'bet_10x');
    const view = blackjack.observe(s, 0);
    const legalActions = blackjack.legal(s, 0);
    const sig = blackjack.signals(view, legalActions);

    for (const key of blackjack.botContract.signals) {
      assert.equal(typeof sig[key], 'number', `signal "${key}" must be a number`);
      assert.ok(Number.isFinite(sig[key]), `signal "${key}" must be finite`);
    }
    assert.equal(sig.isPlaying, 1);
    assert.equal(sig.handValue, 11);
    assert.equal(sig.dealerUpValue, 6);
    assert.equal(sig.canDouble, 1);
    assert.equal(sig.bustRisk, 0);

    const ev = blackjack.evaluate(view, legalActions, { samples: 256 });
    assert.equal(ev.metric, 'expectedScore');
    assert.equal(ev.calibrated, false);
    assert.ok(typeof ev.samples === 'number' && ev.samples > 0);
    assert.equal(typeof ev.version, 'string');
    assert.ok(ev.values.double > ev.values.hit, 'Hard 11 vs 6: double EV must exceed hit EV');
    assert.ok(ev.values.hit > ev.values.stand, 'Hard 11 vs 6: hit EV must exceed stand EV');

    assert.equal(blackjack.bot(view, legalActions, 'easy'), 'hit');
    assert.equal(blackjack.bot(view, legalActions, 'normal'), 'double');
    assert.equal(blackjack.bot(view, legalActions, 'hard'), 'double');
  }

  // 2. Playing phase: [8, 8] vs Dealer 6 -> split > stand > hit; [10, 10] vs 6 -> stand > split
  {
    const rng8 = makeRiggedShoeRng(['S-8', 'H-6', 'D-8', 'C-10']);
    let s8 = blackjack.create({ seats: 1, rng: rng8, options: { hands: 1 } });
    s8 = blackjack.apply(s8, 0, 'bet_10x');
    const v8 = blackjack.observe(s8, 0);
    const l8 = blackjack.legal(s8, 0);
    const ev8 = blackjack.evaluate(v8, l8);
    assert.ok(ev8.values.split > ev8.values.stand);
    assert.ok(ev8.values.stand > ev8.values.hit);
    assert.equal(blackjack.bot(v8, l8, 'easy'), 'hit');
    assert.equal(blackjack.bot(v8, l8, 'hard'), 'split');

    const rng10 = makeRiggedShoeRng(['S-10', 'H-6', 'D-K', 'C-10']);
    let s10 = blackjack.create({ seats: 1, rng: rng10, options: { hands: 1 } });
    s10 = blackjack.apply(s10, 0, 'bet_10x');
    const v10 = blackjack.observe(s10, 0);
    const l10 = blackjack.legal(s10, 0);
    const ev10 = blackjack.evaluate(v10, l10);
    assert.ok(ev10.values.stand > ev10.values.split);
    assert.equal(blackjack.bot(v10, l10, 'hard'), 'stand');
  }

  // 3. Playing phase: [A, A] vs Dealer 6 -> split > hit, bustRisk === 0 (soft hand)
  {
    const rngA = makeRiggedShoeRng(['S-A', 'H-6', 'D-A', 'C-10']);
    let sA = blackjack.create({ seats: 1, rng: rngA, options: { hands: 1 } });
    sA = blackjack.apply(sA, 0, 'bet_10x');
    const vA = blackjack.observe(sA, 0);
    const lA = blackjack.legal(sA, 0);
    const sigA = blackjack.signals(vA, lA);
    assert.equal(sigA.isSoft, 1);
    assert.equal(sigA.bustRisk, 0);
    assert.equal(sigA.pairValue, 11);
    const evA = blackjack.evaluate(vA, lA);
    assert.ok(evA.values.split > evA.values.hit);
    assert.equal(blackjack.bot(vA, lA, 'hard'), 'split');
  }

  // 4. Betting phase: fresh 6-deck shoe favors bet_min (negative house edge);
  //    low-card-depleted shoe flips EV positive and favors bet_max!
  {
    const fresh = blackjack.create({ seats: 1, rng: makeSeededRng(12), options: { hands: 2, decks: 6 } });
    const freshView = blackjack.observe(fresh, 0);
    const freshLegal = blackjack.legal(fresh, 0);
    const freshEval = blackjack.evaluate(freshView, freshLegal);
    assert.equal(freshEval.metric, 'expectedScore');
    assert.ok(freshEval.actionEvUnits.bet_min < 0, 'Fresh 6-deck shoe must have negative player EV');
    assert.ok(freshEval.values.bet_min > freshEval.values.bet_max, 'Fresh shoe should prefer bet_min over bet_max');
    assert.equal(blackjack.bot(freshView, freshLegal, 'hard'), 'bet_min');

    // Deal 14 low cards (2..5) in Hand 1 of a 1-deck shoe so Hand 2 has rich high-card composition!
    const lowCardsHand1 = [
      'S-2', 'H-2', 'D-2', 'C-2', 'S-3', 'H-3',
      'D-3', 'C-3', 'S-4', 'H-4', 'D-4', 'C-4',
      'S-5', 'H-5',
    ];
    let rich = blackjack.create({
      seats: 5,
      rng: makeRiggedShoeRng(lowCardsHand1),
      options: { decks: 1, penetration: 0.85, hands: 2 },
    });
    for (let i = 0; i < 5; i += 1) rich = blackjack.apply(rich, i, 'bet_min');
    for (let i = 0; i < 5; i += 1) rich = blackjack.apply(rich, i, 'stand');

    const richView = blackjack.observe(rich, 0);
    const richLegal = blackjack.legal(rich, 0);
    assert.equal(richView.shoe.runningCount, 14);
    assert.ok(richView.shoe.trueCount > 15);

    const richEval = blackjack.evaluate(richView, richLegal);
    assert.ok(richEval.actionEvUnits.bet_min > 0, 'High-card-rich shoe must yield positive player EV');
    assert.ok(richEval.values.bet_max > richEval.values.bet_min, 'Positive-EV shoe should prefer bet_max over bet_min');
    assert.equal(blackjack.bot(richView, richLegal, 'hard'), 'bet_max');
  }
});

test('per-seat score accounting disambiguates positive final stacks ([1030,960] and [150,80]) and respects trusted stacks priority', () => {
  const deckOrder = ['S-A', 'D-6', 'H-7', 'S-K', 'D-5', 'C-K', 'C-4'];

  // 1. Default 1000 starting stack: raw scores [1030, 960] are both positive,
  //    yet seat 1 lost 40 against dealer => scoreMode='stacks', seatResults=['win', 'loss']
  {
    let s = blackjack.create({ seats: 2, rng: makeRiggedShoeRng(deckOrder), options: { hands: 1 } });
    s = blackjack.apply(s, 0, 'bet_2x');
    s = blackjack.apply(s, 1, 'bet_2x');
    s = blackjack.apply(s, 1, 'double');
    const out = blackjack.outcome(s);
    assertRenderedOutcomeConsistency(s, out, 'default-1030-960');
    assert.equal(out.scoreMode, 'stacks');
    assert.deepEqual(out.startingStacks, [1000, 1000]);
    assert.deepEqual(out.scores, [1030, 960]);
    assert.deepEqual(out.finalStacks, [1030, 960]);
    assert.deepEqual(out.netChips, [30, -40]);
    assert.deepEqual(out.netProfits, [30, -40]);
    assert.deepEqual(out.seatResults, ['win', 'loss']);
    assert.deepEqual(out.winners, [0]);
    assert.equal(out.houseNet, 10);
  }

  // 2. Trusted options.stacks / options.startingStacks (array, scalar, seat map) override default 1000
  const stackVariants = [
    { stacks: [120, 120], startingChips: 1000, hands: 1 },
    { startingStacks: [120, 120], stacks: [999, 999], hands: 1 },
    { stacks: 120, hands: 1 },
    { stacks: { '0': 120, '1': 120 }, hands: 1 },
  ];
  for (const [idx, opts] of stackVariants.entries()) {
    let s = blackjack.create({ seats: 2, rng: makeRiggedShoeRng(deckOrder), options: opts });
    s = blackjack.apply(s, 0, 'bet_2x');
    s = blackjack.apply(s, 1, 'bet_2x');
    s = blackjack.apply(s, 1, 'double');
    const out = blackjack.outcome(s);
    assertRenderedOutcomeConsistency(s, out, `trusted-stacks-variant-${idx}`);
    assert.equal(out.scoreMode, 'stacks');
    assert.deepEqual(out.startingStacks, [120, 120]);
    assert.deepEqual(out.scores, [150, 80]);
    assert.deepEqual(out.finalStacks, [150, 80]);
    assert.deepEqual(out.netChips, [30, -40]);
    assert.deepEqual(out.netProfits, [30, -40]);
    assert.deepEqual(out.seatResults, ['win', 'loss']);
    assert.deepEqual(out.winners, [0]);
    assert.equal(out.houseNet, 10);
  }
});

test('small starting stacks clamp opening bets to all-in, omit unaffordable tiers, and carry fractional balances cleanly', () => {
  // Verify exact legal bet actions across stack sizes [5, 7, 15, 120] with minBet=10, maxBet=200
  const rng = makeRiggedShoeRng([
    'S-A', 'D-10', 'C-10', 'H-10', 'S-9',
    'S-K', 'D-9', 'C-8', 'H-7', 'C-K',
  ]);
  let s = blackjack.create({
    seats: 4,
    rng,
    options: { hands: 1, stacks: [5, 7, 15, 120], minBet: 10, maxBet: 200 },
  });

  // Seat 0 (5 < minBet 10): single clamped all-in bet_min=5
  const l0 = blackjack.legal(s, 0);
  assert.deepEqual(l0.map((a) => [a.id, a.amount, a.allIn, a.clamped]), [['bet_min', 5, true, true]]);
  s = blackjack.apply(s, 0, 'bet_min');

  // Seat 1 (7 < minBet 10): single clamped all-in bet_min=7
  const l1 = blackjack.legal(s, 1);
  assert.deepEqual(l1.map((a) => [a.id, a.amount, a.allIn, a.clamped]), [['bet_min', 7, true, true]]);
  s = blackjack.apply(s, 1, 'bet_min');

  // Seat 2 (15): bet_min=10 and clamped all-in bet_max=15 (bet_2x=20 omitted)
  const l2 = blackjack.legal(s, 2);
  assert.deepEqual(l2.map((a) => [a.id, a.amount, a.allIn, a.clamped]), [
    ['bet_min', 10, false, false],
    ['bet_max', 15, true, true],
  ]);
  s = blackjack.apply(s, 2, 'bet_max');

  // Seat 3 (120): tiers up to 100 plus clamped all-in bet_max=120 (< maxBet 200)
  const l3 = blackjack.legal(s, 3);
  assert.deepEqual(l3.map((a) => [a.id, a.amount, a.allIn, a.clamped]), [
    ['bet_min', 10, false, false],
    ['bet_2x', 20, false, false],
    ['bet_5x', 50, false, false],
    ['bet_10x', 100, false, false],
    ['bet_max', 120, true, true],
  ]);
  s = blackjack.apply(s, 3, 'bet_max');

  // All-in seats have 0 remaining chips so cannot double/split
  assert.deepEqual(blackjack.legal(s, 1).map((a) => a.id), ['hit', 'stand']);
  s = blackjack.apply(s, 1, 'stand'); // 19 vs 19 -> push
  s = blackjack.apply(s, 2, 'stand'); // 18 vs 19 -> lose (-15)
  s = blackjack.apply(s, 3, 'stand'); // 17 vs 19 -> lose (-120)

  const out1 = blackjack.outcome(s);
  assertRenderedOutcomeConsistency(s, out1, 'small-stack-round1');
  assert.deepEqual(out1.startingStacks, [5, 7, 15, 120]);
  assert.deepEqual(out1.finalStacks, [12.5, 7, 0, 0]);
  assert.deepEqual(out1.netChips, [7.5, 0, -15, -120]);
  assert.deepEqual(out1.seatResults, ['win', 'draw', 'loss', 'loss']);
  assert.deepEqual(out1.winners, [0]);

  // Carry round 1 finalStacks ([12.5, 7, 0, 0]) into a second single-hand tournament match
  const rng2 = makeRiggedShoeRng(['S-10', 'D-10', 'H-9', 'S-9', 'D-8', 'C-9']);
  let s2 = blackjack.create({
    seats: 4,
    rng: rng2,
    options: { hands: 1, stacks: out1.finalStacks, minBet: 10, maxBet: 200 },
  });
  assert.deepEqual(blackjack.actors(s2), [0]);
  const r2l0 = blackjack.legal(s2, 0);
  assert.deepEqual(r2l0.map((a) => [a.id, a.amount, a.allIn, a.clamped]), [
    ['bet_min', 10, false, false],
    ['bet_max', 12.5, true, true],
  ]);
  s2 = blackjack.apply(s2, 0, 'bet_max'); // all-in 12.5
  assert.deepEqual(blackjack.actors(s2), [1]);
  s2 = blackjack.apply(s2, 1, 'bet_min'); // clamped all-in 7; seats 2 & 3 skipped automatically!
  s2 = blackjack.apply(s2, 0, 'stand'); // 19 vs 18 -> win +12.5 => 25
  s2 = blackjack.apply(s2, 1, 'stand'); // 18 vs 18 -> push 0 => 7

  const out2 = blackjack.outcome(s2);
  assertRenderedOutcomeConsistency(s2, out2, 'small-stack-round2-carryover');
  assert.deepEqual(out2.startingStacks, [12.5, 7, 0, 0]);
  assert.deepEqual(out2.finalStacks, [25, 7, 0, 0]);
  assert.deepEqual(out2.netChips, [12.5, 0, 0, 0]);
  assert.deepEqual(out2.seatResults, ['win', 'draw', 'draw', 'draw']);
  assert.equal(out2.handResults[0].seats[2].participated, false);
  assert.equal(out2.handResults[0].seats[3].participated, false);
  assert.deepEqual(out2.winners, [0]);
});

test('seeded tests against rendered outcomes: default multi-hand lifecycle, hands=1 tournament carry-over, and small-stack bots', () => {
  // 1. Default classic multi-hand session lifecycle (options omitted => hands=10, startingChips=1000)
  for (const [seats, seed] of [[1, 1201], [2, 1202], [4, 1203]]) {
    const runA = runBotMatch(seats, undefined, seed, 'normal', true);
    const runB = runBotMatch(seats, undefined, seed, 'normal', false);
    assert.equal(runA.state.options.hands, 10, 'Default session must keep classic 10-hand lifecycle');
    assert.deepEqual(runA.outcome.startingStacks, Array.from({ length: seats }, () => 1000));
    assert.ok(runA.outcome.handsPlayed >= 1 && runA.outcome.handsPlayed <= 10);
    assert.deepEqual(runA.outcome, runB.outcome, 'Same seed must render identical outcome');
    assert.deepEqual(
      blackjack.observe(runA.state, null),
      blackjack.observe(runB.state, null),
      'Same seed must render identical final spectator view',
    );
  }

  // 2. Tournament hands=1 lifecycle carrying seat balances from [120, 120, 120] across 5 seeded rounds
  let stacks = [120, 120, 120];
  let cumulativeNet = [0, 0, 0];
  for (let round = 0; round < 5; round += 1) {
    const hadActiveSeat = stacks.some((c) => c > 0);
    const { state, outcome } = runBotMatch(
      3,
      { hands: 1, stacks, minBet: 10, maxBet: 200 },
      4101 + round,
      'normal',
      true,
    );
    assert.equal(state.options.hands, 1);
    assert.equal(outcome.handsPlayed, hadActiveSeat ? 1 : 0);
    assert.deepEqual(outcome.startingStacks, stacks);
    assert.equal(outcome.scoreMode, 'stacks');
    assert.deepEqual(outcome.finalStacks, outcome.scores);

    for (let s = 0; s < 3; s += 1) {
      cumulativeNet[s] = round2(cumulativeNet[s] + outcome.netChips[s]);
      assert.equal(round2(120 + cumulativeNet[s]), outcome.finalStacks[s]);
    }
    stacks = outcome.finalStacks.slice();
  }

  // 3. Seeded small starting stacks ([5, 8, 12] with minBet=10) run multi-hand sessions cleanly via clamped all-in
  for (const seed of [5101, 5102, 5103]) {
    const { outcome } = runBotMatch(
      3,
      { hands: 5, stacks: [5, 8, 12], minBet: 10, maxBet: 200 },
      seed,
      'hard',
      true,
    );
    assert.equal(outcome.scoreMode, 'stacks');
    assert.deepEqual(outcome.startingStacks, [5, 8, 12]);
    assert.ok(outcome.handsPlayed >= 1 && outcome.handsPlayed <= 5);
    for (const chips of outcome.finalStacks) {
      assert.ok(chips >= 0, 'Final stacks must never be negative');
    }
  }
});

test('finite-shoe estimator transparently marks with-replacement DP approximate, uncalibrated, accurate version/units, and avoids split heuristic uncertainty', () => {
  assert.equal(blackjack.estimatorVersion, ESTIMATOR_VERSION);
  assert.equal(blackjack.evaluatorVersion, ESTIMATOR_VERSION);
  assert.equal(/exact/i.test(ESTIMATOR_VERSION), false, 'estimatorVersion must not claim exact finite-shoe evaluation');

  // 1. Finite-shoe regression: visible remaining {5, 7, 10} (3 each), dealer 6, player stands on 18,
  //    bet=10, uncommitted chips=90.
  //    Exact no-replacement EV = 90 + 10 * (1 + 5/84) = 100.5952380952...
  //    With-replacement DP estimate = 90 + 10 * (1 + 1/27) = 100.3704.
  const finiteShoeView = {
    kind: 'blackjack',
    version: blackjack.version,
    phase: 'playing',
    viewerSeat: 0,
    turnSeat: 0,
    turnHandIndex: 0,
    handNumber: 1,
    maxHands: 1,
    handsCompleted: 0,
    handsRemaining: 1,
    rules: { minBet: 10, maxBet: 200, decks: 1, dealerRule: 'S17', dealerPeeks: true },
    shoe: {
      shoeNumber: 1,
      decks: 1,
      totalCards: 52,
      remainingCount: 8,
      unseenCount: 9,
      seenCount: 43,
      runningCount: 0,
      trueCount: 0,
      penetration: 0.846,
      unseenValueCounts: {
        1: 0, 2: 0, 3: 0, 4: 0, 5: 3, 6: 0, 7: 3, 8: 0, 9: 0, 10: 3,
      },
    },
    table: {
      dealer: {
        revealed: false,
        holeCardHidden: true,
        cardCount: 2,
        upcard: { id: 'd0-H-6', deck: 0, suit: 'H', rank: '6', value: 6, label: '♥6' },
        cards: [
          { id: 'd0-H-6', deck: 0, suit: 'H', rank: '6', value: 6, label: '♥6' },
          { hidden: true, label: '暗牌' },
        ],
        visibleTotal: 6,
        visibleIsSoft: false,
        total: null,
        isSoft: null,
        isBust: false,
        isBlackjack: false,
      },
      seats: [
        {
          seat: 0,
          chips: 90,
          startingChips: 100,
          netProfit: -10,
          eliminated: false,
          betPlaced: true,
          currentBet: 10,
          activeHandIndex: 0,
          hands: [
            {
              handIndex: 0,
              cards: [
                { id: 'd0-S-10', deck: 0, suit: 'S', rank: '10', value: 10, label: '♠10' },
                { id: 'd0-D-8', deck: 0, suit: 'D', rank: '8', value: 8, label: '♦8' },
              ],
              total: 18,
              isSoft: false,
              isBust: false,
              isBlackjack: false,
              bet: 10,
              doubled: false,
              fromSplit: false,
              isSplitAces: false,
              status: 'playing',
            },
          ],
        },
      ],
      houseNet: 0,
    },
  };
  const finiteLegal = [
    { id: 'hit', label: '要牌', kind: 'play' },
    { id: 'stand', label: '停牌', kind: 'play' },
  ];

  const exactNoReplacementEv = 90 + 10 * (1 + 5 / 84);
  const finiteEval = blackjack.evaluate(finiteShoeView, finiteLegal);
  assert.equal(finiteEval.metric, 'expectedScore');
  assert.equal(finiteEval.values.stand, 100.3704);
  assert.equal(finiteEval.actionEvUnits.stand, 0.037);
  assert.equal(finiteEval.values.hit, 90);
  assert.ok(
    Math.abs(finiteEval.values.stand - exactNoReplacementEv) > 0.2,
    'With-replacement DP intentionally differs from exact finite-shoe no-replacement EV and must not claim exactness',
  );
  assert.equal(finiteEval.exact, false);
  assert.equal(finiteEval.approximate, true);
  assert.equal(finiteEval.calibrated, false);
  assert.equal(finiteEval.model, 'with-replacement-dp');
  assert.equal(finiteEval.sampling, 'with-replacement');
  assert.equal(finiteEval.estimatorVersion, ESTIMATOR_VERSION);
  assert.equal(finiteEval.evaluatorVersion, ESTIMATOR_VERSION);
  assert.equal(finiteEval.version, ESTIMATOR_VERSION);
  assert.equal(finiteEval.unit, 'chips');
  assert.deepEqual(finiteEval.units, {
    values: 'chips',
    actionEvUnits: 'bet_units',
    payoutStdChips: 'chips',
    samples: 'dp_transitions',
  });
  assert.equal(finiteEval.uncertainty, null);
  assert.equal(finiteEval.uncertaintyCalibrated, false);
  assert.equal(finiteEval.intervals, null);
  assert.equal(finiteEval.simultaneousIntervals, false);
  assert.equal(finiteEval.payoutStdChips.stand, 8.8114);
  assert.equal(finiteEval.payoutStdChips.hit, 0);

  // 2. Split pairs ([8, 8] and [A, A] vs Dealer 6): never present the 1.15 split heuristic as uncertainty
  for (const topCards of [['S-8', 'H-6', 'D-8', 'C-10'], ['S-A', 'H-6', 'D-A', 'C-10']]) {
    let s = blackjack.create({ seats: 1, rng: makeRiggedShoeRng(topCards), options: { hands: 1 } });
    s = blackjack.apply(s, 0, 'bet_10x');
    const view = blackjack.observe(s, 0);
    const legalActions = blackjack.legal(s, 0);
    const ev = blackjack.evaluate(view, legalActions);
    assert.equal(ev.exact, false);
    assert.equal(ev.approximate, true);
    assert.equal(ev.calibrated, false);
    assert.equal(ev.estimatorVersion, ESTIMATOR_VERSION);
    assert.equal(ev.uncertainty, null, 'Evaluator must not expose calibrated uncertainty or 1.15 split heuristic');
    assert.equal(ev.uncertaintyCalibrated, false);
    assert.equal(ev.intervals, null);
    assert.equal(ev.simultaneousIntervals, false);
    assert.equal(ev.payoutStdChips.split, null, 'Split payoutStdChips must be null rather than using an ad-hoc 1.15 multiplier');
    assert.equal(typeof ev.payoutStdChips.stand, 'number');
    assert.ok(ev.values.split > ev.values.hit);
  }

  // 3. Betting, empty-action, and incomplete-view fallback branches all report honest approximate metadata
  {
    const fresh = blackjack.create({ seats: 1, rng: makeSeededRng(33), options: { hands: 1 } });
    const betEv = blackjack.evaluate(blackjack.observe(fresh, 0), blackjack.legal(fresh, 0));
    assert.equal(betEv.exact, false);
    assert.equal(betEv.approximate, true);
    assert.equal(betEv.calibrated, false);
    assert.equal(betEv.estimatorVersion, ESTIMATOR_VERSION);
    assert.equal(betEv.unit, 'chips');
    assert.deepEqual(betEv.units, finiteEval.units);
    assert.equal(betEv.uncertainty, null);
    assert.equal(betEv.uncertaintyCalibrated, false);
    assert.equal(betEv.payoutStdChips.bet_min, null);

    const emptyEv = blackjack.evaluate(blackjack.observe(fresh, 0), []);
    assert.equal(emptyEv.exact, false);
    assert.equal(emptyEv.approximate, true);
    assert.equal(emptyEv.calibrated, false);
    assert.equal(emptyEv.estimatorVersion, ESTIMATOR_VERSION);
    assert.equal(emptyEv.uncertainty, null);

    const fallbackEv = blackjack.evaluate({ phase: 'unknown' }, [{ id: 'stand', label: '停牌' }]);
    assert.equal(fallbackEv.exact, false);
    assert.equal(fallbackEv.approximate, true);
    assert.equal(fallbackEv.calibrated, false);
    assert.equal(fallbackEv.model, 'neutral-baseline');
    assert.equal(fallbackEv.estimatorVersion, ESTIMATOR_VERSION);
    assert.equal(fallbackEv.uncertainty, null);
    assert.equal(fallbackEv.payoutStdChips.stand, null);
  }
});

test('dedicated deal RNG fork isolates shoe/reshuffle order from unrelated game/bot draws and keeps restored shoes deterministic', () => {
  const seedHex = '0123456789abcdef'.repeat(4);
  const context = { id: 'bj-rng-domain-isolation', game: 'blackjack', seats: 4, version: blackjack.version };
  const options = { decks: 1, penetration: 0.3, hands: 10, startingChips: 1000, minBet: 10, maxBet: 200 };

  function playAndCaptureShoes(rng, scriptedActions = null) {
    let state = blackjack.create({ seats: 4, rng, options });
    const shoes = [state.shoe.map((c) => c.id)];
    const actions = [];
    const checkpoints = [];
    let lastShoeNumber = state.shoeNumber;
    let stepIdx = 0;

    while (blackjack.outcome(state) === null) {
      assertCardConservation(state);
      assertChipConservation(state);
      const seat = blackjack.actors(state)[0];
      const legalActions = blackjack.legal(state, seat);
      const action = scriptedActions
        ? scriptedActions[stepIdx].action
        : blackjack.bot(blackjack.observe(state, seat), legalActions, 'normal');

      if (scriptedActions) {
        assert.equal(seat, scriptedActions[stepIdx].seat);
      }

      const prevSnapshot = JSON.stringify(state);
      actions.push({ seat, action });
      state = blackjack.apply(state, seat, action);
      stepIdx += 1;

      if (state.shoeNumber !== lastShoeNumber) {
        const shoeIndex = shoes.length;
        shoes.push(state.shoe.map((c) => c.id));
        checkpoints.push({
          shoeIndex,
          shoeNumber: state.shoeNumber,
          stepBefore: stepIdx - 1,
          jsonBefore: prevSnapshot,
          stepAfter: stepIdx,
          jsonAfter: JSON.stringify(state),
        });
        lastShoeNumber = state.shoeNumber;
      }
    }

    const out = blackjack.outcome(state);
    assertRenderedOutcomeConsistency(state, out, 'deal-domain-isolation');
    return { state, outcome: out, shoes, actions, checkpoints };
  }

  // 1. Clean baseline run with authority openRandom (arena-match-rng-v2)
  const cleanOpen = openRandom(seedHex, context, randomProtocol);
  const cleanRun = playAndCaptureShoes(cleanOpen.rng);
  assert.ok(
    cleanRun.shoes.length >= 3,
    `Expected at least 3 shoes (initial + >=2 reshuffles), got ${cleanRun.shoes.length}`,
  );
  assert.notDeepEqual(cleanRun.shoes[0], cleanRun.shoes[1], 'Shoe #2 must differ from Shoe #1');
  assert.notDeepEqual(cleanRun.shoes[1], cleanRun.shoes[2], 'Shoe #3 must differ from Shoe #2');

  // 2. Unrelated draws on unscoped game.int, game, bot, seats, and simulation MUST NOT alter any shoe order
  const noisyOpen = openRandom(seedHex, context, randomProtocol);
  for (let i = 0; i < 25; i += 1) {
    noisyOpen.rng.int(10000);
    noisyOpen.rng.forDomain('game').int(0x10000);
    noisyOpen.rng.forDomain('bot').int(1000);
    noisyOpen.rng.forDomain('seats').int(7);
    noisyOpen.rng.forDomain('simulation').int(500);
  }
  noisyOpen.rng.forDomain('bot').shuffle([1, 2, 3, 4, 5, 6, 7]);
  noisyOpen.rng.forDomain('game').shuffle(['a', 'b', 'c', 'd']);

  const noisyRun = playAndCaptureShoes(noisyOpen.rng);
  assert.deepEqual(
    noisyRun.shoes,
    cleanRun.shoes,
    'Unrelated game/bot/seats/simulation draws must not alter initial or reshuffled shoe order',
  );
  assert.deepEqual(noisyRun.actions, cleanRun.actions);
  assert.deepEqual(noisyRun.outcome, cleanRun.outcome);
  assert.deepEqual(noisyRun.outcome.seatResults, cleanRun.outcome.seatResults);

  // 3. Reverse isolation: blackjack.create() must never call unscoped game.int or consume non-deal domains
  const refOpen = openRandom(seedHex, context, randomProtocol);
  const refGameDraws = Array.from({ length: 16 }, () => refOpen.rng.int(0x10000));
  const refBotDraws = Array.from({ length: 16 }, () => refOpen.rng.forDomain('bot').int(0x10000));
  const refSeatsDraws = Array.from({ length: 8 }, () => refOpen.rng.forDomain('seats').int(7));
  const refSimDraws = Array.from({ length: 8 }, () => refOpen.rng.forDomain('simulation').int(1000));

  const strictOpen = openRandom(seedHex, context, randomProtocol);
  let gameIntTouched = false;
  const guardedRng = {
    int(bound) {
      gameIntTouched = true;
      throw new Error(`Unexpected call to unscoped game.int(${bound}) during blackjack.create()`);
    },
    shuffle(arr) {
      return strictOpen.rng.shuffle(arr);
    },
    forDomain(name) {
      if (name !== 'deal') {
        throw new Error(`Unexpected domain "${name}" requested by blackjack.create()`);
      }
      return strictOpen.rng.forDomain(name);
    },
  };
  const strictState = blackjack.create({ seats: 4, rng: guardedRng, options });
  assert.equal(gameIntTouched, false, 'blackjack.create() must never consume unscoped game.int');
  assert.deepEqual(strictState.shoe.map((c) => c.id), cleanRun.shoes[0]);

  const afterGameDraws = Array.from({ length: 16 }, () => strictOpen.rng.int(0x10000));
  const afterBotDraws = Array.from({ length: 16 }, () => strictOpen.rng.forDomain('bot').int(0x10000));
  const afterSeatsDraws = Array.from({ length: 8 }, () => strictOpen.rng.forDomain('seats').int(7));
  const afterSimDraws = Array.from({ length: 8 }, () => strictOpen.rng.forDomain('simulation').int(1000));
  assert.deepEqual(afterGameDraws, refGameDraws, 'blackjack.create() must leave game domain untouched');
  assert.deepEqual(afterBotDraws, refBotDraws, 'blackjack.create() must leave bot domain untouched');
  assert.deepEqual(afterSeatsDraws, refSeatsDraws, 'blackjack.create() must leave seats domain untouched');
  assert.deepEqual(afterSimDraws, refSimDraws, 'blackjack.create() must leave simulation domain untouched');

  // 4. Repeated restored shoes remain deterministic (both full seed replay and JSON snapshot restore across reshuffles)
  const seedReplayOpen = openRandom(seedHex, context, randomProtocol);
  const seedReplayRun = playAndCaptureShoes(seedReplayOpen.rng, cleanRun.actions);
  assert.deepEqual(seedReplayRun.shoes, cleanRun.shoes, 'Seed replay must restore all repeated shoes identically');
  assert.deepEqual(seedReplayRun.outcome, cleanRun.outcome);

  assert.ok(cleanRun.checkpoints.length >= 2, 'Expected at least 2 reshuffle checkpoints');
  for (const cp of cleanRun.checkpoints) {
    let sBefore = JSON.parse(cp.jsonBefore);
    const shoesFromBefore = [];
    let prevNum = sBefore.shoeNumber;
    for (let i = cp.stepBefore; i < cleanRun.actions.length; i += 1) {
      const { seat, action } = cleanRun.actions[i];
      sBefore = blackjack.apply(sBefore, seat, action);
      if (sBefore.shoeNumber !== prevNum) {
        shoesFromBefore.push(sBefore.shoe.map((c) => c.id));
        prevNum = sBefore.shoeNumber;
      }
    }
    assert.deepEqual(
      shoesFromBefore,
      cleanRun.shoes.slice(cp.shoeIndex),
      `Restoring JSON state before Shoe #${cp.shoeNumber} must reproduce every subsequent shoe identically`,
    );
    assert.deepEqual(blackjack.outcome(sBefore), cleanRun.outcome);

    let sAfter = JSON.parse(cp.jsonAfter);
    const shoesFromAfter = [sAfter.shoe.map((c) => c.id)];
    prevNum = sAfter.shoeNumber;
    for (let i = cp.stepAfter; i < cleanRun.actions.length; i += 1) {
      const { seat, action } = cleanRun.actions[i];
      sAfter = blackjack.apply(sAfter, seat, action);
      if (sAfter.shoeNumber !== prevNum) {
        shoesFromAfter.push(sAfter.shoe.map((c) => c.id));
        prevNum = sAfter.shoeNumber;
      }
    }
    assert.deepEqual(
      shoesFromAfter,
      cleanRun.shoes.slice(cp.shoeIndex),
      `Restoring JSON state after Shoe #${cp.shoeNumber} must reproduce Shoe #${cp.shoeNumber} and all later shoes identically`,
    );
    assert.deepEqual(blackjack.outcome(sAfter), cleanRun.outcome);
  }

  // 5. Legacy arena-match-rng-v1 protocol compatibility remains deterministic
  const legacyA = blackjack.create({
    seats: 2,
    rng: openRandom(seedHex, context, 'arena-match-rng-v1').rng,
    options: { hands: 3, decks: 1 },
  });
  const legacyB = blackjack.create({
    seats: 2,
    rng: openRandom(seedHex, context, 'arena-match-rng-v1').rng,
    options: { hands: 3, decks: 1 },
  });
  assert.deepEqual(legacyA.shoe, legacyB.shoe);
  assert.deepEqual(legacyA.shoeRng, legacyB.shoeRng);
});
