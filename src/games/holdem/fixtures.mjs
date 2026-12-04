import holdem, {
  FULL_DECK,
  createTournamentState,
  prepareNextHandOptions,
  recordHandOutcome,
} from './index.mjs';
import { clockwiseOrderFromButton } from './pots.mjs';

/**
 * Unbiased deterministic PRNG conforming to CONTRACT v1:
 * - rng.int(n): unbiased integer in [0, n) via rejection sampling
 * - rng.shuffle(array): returns a new Fisher-Yates shuffled array
 */
export function createSeededRng(seed = 1) {
  let state = (Number(seed) >>> 0) || 0x9e3779b9;

  function nextU32() {
    state = (state + 0x9e3779b9) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 16), 0x85ebca6b) >>> 0;
    t = Math.imul(t ^ (t >>> 13), 0xc2b2ae35) >>> 0;
    return (t ^ (t >>> 16)) >>> 0;
  }

  function int(n) {
    if (!Number.isInteger(n) || n <= 0) {
      throw new RangeError(`rng.int(n) requires a positive integer, got ${n}`);
    }
    const limit = Math.floor(0x100000000 / n) * n;
    let r = nextU32();
    while (r >= limit) {
      r = nextU32();
    }
    return r % n;
  }

  function shuffle(array) {
    const out = array.slice();
    for (let i = out.length - 1; i > 0; i -= 1) {
      const j = int(i + 1);
      const tmp = out[i];
      out[i] = out[j];
      out[j] = tmp;
    }
    return out;
  }

  return { int, shuffle };
}

/**
 * Construct a valid 52-card unique deck arranged so that standard dealing order
 * assigns the specified hole cards to each active seat, places 3 hidden burn cards
 * immediately before flop, turn, and river (Poker TDA 2024 Rules 38/39), and deals
 * `board` as the 5 community cards.
 */
export function buildRiggedDeck({
  seats,
  dealer = 0,
  stacks = null,
  holeCardsBySeat,
  board,
  burns = null,
}) {
  const activeSeats = [];
  for (let s = 0; s < seats; s += 1) {
    if (!stacks || stacks[s] > 0) {
      activeSeats.push(s);
    }
  }
  const effectiveDealer =
    activeSeats.length === 2 && stacks && stacks[dealer] <= 0
      ? clockwiseOrderFromButton(activeSeats, dealer, seats)[0]
      : dealer;
  const dealOrder = clockwiseOrderFromButton(activeSeats, effectiveDealer, seats);

  const used = new Set();
  const holeDeck = [];

  for (let round = 0; round < 2; round += 1) {
    for (const seat of dealOrder) {
      const pair = holeCardsBySeat[seat];
      if (!Array.isArray(pair) || pair.length !== 2) {
        throw new Error(`Missing 2 hole cards for active seat ${seat}`);
      }
      const card = pair[round];
      if (used.has(card)) {
        throw new Error(`Duplicate card in rigged deck: ${card}`);
      }
      used.add(card);
      holeDeck.push(card);
    }
  }

  if (!Array.isArray(board) || board.length !== 5) {
    throw new Error('Rigged deck requires exactly 5 board cards');
  }
  for (const card of board) {
    if (used.has(card)) {
      throw new Error(`Duplicate board card in rigged deck: ${card}`);
    }
    used.add(card);
  }

  const burnCards = [];
  if (burns !== null) {
    if (!Array.isArray(burns) || burns.length !== 3) {
      throw new Error('Rigged deck burns must contain exactly 3 cards when specified');
    }
    for (const card of burns) {
      if (used.has(card)) {
        throw new Error(`Duplicate burn card in rigged deck: ${card}`);
      }
      used.add(card);
      burnCards.push(card);
    }
  } else {
    for (const card of FULL_DECK) {
      if (!used.has(card)) {
        used.add(card);
        burnCards.push(card);
        if (burnCards.length === 3) break;
      }
    }
  }

  // Exact Poker TDA dealing sequence:
  // hole cards -> burn1 -> flop(3) -> burn2 -> turn(1) -> burn3 -> river(1) -> remaining stub
  const deck = [
    ...holeDeck,
    burnCards[0],
    board[0],
    board[1],
    board[2],
    burnCards[1],
    board[3],
    burnCards[2],
    board[4],
  ];

  for (const card of FULL_DECK) {
    if (!used.has(card)) {
      deck.push(card);
    }
  }

  return deck;
}

/**
 * Play a full seeded hand with deterministic bots and record complete replay trace.
 */
export function playSeededBotHand({
  seats = 6,
  seed = 202601,
  options = {},
  levels = null,
  maxSteps = 400,
}) {
  const rng = createSeededRng(seed);
  let state = holdem.create({ seats, rng, options });
  const trace = [];
  let steps = 0;

  while (holdem.outcome(state) === null) {
    if (steps >= maxSteps) {
      throw new Error(`Hand exceeded safety limit of ${maxSteps} actions`);
    }
    const acting = holdem.actors(state);
    if (acting.length !== 1) {
      throw new Error(`Expected exactly 1 active actor, got ${JSON.stringify(acting)}`);
    }
    const seat = acting[0];
    const view = holdem.observe(state, seat);
    const legalActions = holdem.legal(state, seat);
    const level = Array.isArray(levels) ? levels[seat] ?? 'medium' : levels ?? 'medium';
    const actionId = holdem.bot(view, legalActions, level);
    trace.push({ step: steps, seat, street: state.street, actionId });
    state = holdem.apply(state, seat, actionId);
    steps += 1;
  }

  return {
    seed,
    seats,
    options,
    trace,
    finalState: state,
    outcome: holdem.outcome(state),
  };
}

/**
 * Play a full seeded single-table freezeout tournament using tournament hooks.
 */
export function playSeededTournament({
  seats = 4,
  startingStack = 300,
  seed = 777,
  levels = null,
  blindSchedule = undefined,
  maxHands = 250,
}) {
  let tourney = createTournamentState({
    seats,
    startingStack,
    blindSchedule,
    dealer: 0,
    id: `freezeout-seed-${seed}`,
  });
  const handSummaries = [];

  while (!tourney.finished && tourney.handNumber < maxHands) {
    const nextCfg = prepareNextHandOptions(tourney);
    if (!nextCfg) break;
    const handSeed = (seed * 1009 + nextCfg.options.handNumber * 7919) >>> 0;
    const result = playSeededBotHand({
      seats: nextCfg.seats,
      seed: handSeed,
      options: nextCfg.options,
      levels,
    });
    tourney = recordHandOutcome(tourney, result.outcome, nextCfg.options.handNumber);
    handSummaries.push({
      handNumber: nextCfg.options.handNumber,
      blindLevel: nextCfg.options.blindLevel,
      dealer: result.outcome.dealer,
      smallBlindSeat: result.outcome.smallBlindSeat,
      bigBlindSeat: result.outcome.bigBlindSeat,
      nextDealer: result.outcome.nextDealer,
      smallBlind: nextCfg.options.smallBlind,
      bigBlind: nextCfg.options.bigBlind,
      winners: result.outcome.winners,
      scores: result.outcome.scores,
      actions: result.trace.length,
    });
  }

  return {
    tournament: tourney,
    handSummaries,
  };
}

export const SEEDED_MATCH_FIXTURES = Object.freeze([
  Object.freeze({
    name: 'heads-up-seeded-match',
    seats: 2,
    seed: 10001,
    options: { stacks: [1000, 1000], smallBlind: 10, bigBlind: 20, dealer: 0 },
    levels: ['hard', 'medium'],
  }),
  Object.freeze({
    name: 'six-max-seeded-match',
    seats: 6,
    seed: 202606,
    options: { startingStacks: [1000, 1000, 1000, 1000, 1000, 1000], blinds: { small: 10, big: 20 }, button: 2 },
    levels: ['expert', 'hard', 'medium', 'easy', 'medium', 'hard'],
  }),
  Object.freeze({
    name: 'seven-seat-deep-seeded-match',
    seats: 7,
    seed: 707070,
    options: { stacks: [1500, 1200, 900, 600, 1500, 1000, 800], smallBlind: 25, bigBlind: 50, ante: 5, dealer: 4 },
    levels: ['medium', 'hard', 'easy', 'expert', 'medium', 'hard', 'easy'],
  }),
]);
