import {
  FULL_DECK,
  evaluateBestHand,
  evaluateFiveCards,
  formatCardZh,
  validateDeck,
} from './evaluator.mjs';
import {
  buildPots,
  clockwiseOrderFromButton,
  resolveShowdownPots,
} from './pots.mjs';
import {
  SAMPLE_BOT_PROFILE,
  bot,
  botContract,
  evaluate,
  resolveTacticAction,
  signals,
} from './bot.mjs';

export const HOLDEM_ID = 'holdem';
export const HOLDEM_TITLE = '德州扑克';
export const HOLDEM_CATEGORY = 'cards';
export const HOLDEM_VERSION = '1.0.0';
export const HOLDEM_RULES_VERSION = 'poker-tda-2024';
export const MIN_SEATS = 2;
export const MAX_SEATS = 7;
export const DEFAULT_STARTING_STACK = 1000;
export const DEFAULT_SMALL_BLIND = 10;
export const DEFAULT_BIG_BLIND = 20;

const STREETS = ['preflop', 'flop', 'turn', 'river'];
const STREET_LABELS_ZH = {
  preflop: '翻牌前',
  flop: '翻牌圈',
  turn: '转牌圈',
  river: '河牌圈',
  complete: '已结束',
};

export const DEFAULT_BLIND_SCHEDULE = Object.freeze([
  Object.freeze({ level: 1, smallBlind: 10, bigBlind: 20, ante: 0, hands: 6 }),
  Object.freeze({ level: 2, smallBlind: 15, bigBlind: 30, ante: 0, hands: 6 }),
  Object.freeze({ level: 3, smallBlind: 25, bigBlind: 50, ante: 0, hands: 6 }),
  Object.freeze({ level: 4, smallBlind: 50, bigBlind: 100, ante: 10, hands: 6 }),
  Object.freeze({ level: 5, smallBlind: 75, bigBlind: 150, ante: 15, hands: 6 }),
  Object.freeze({ level: 6, smallBlind: 100, bigBlind: 200, ante: 25, hands: 6 }),
  Object.freeze({ level: 7, smallBlind: 150, bigBlind: 300, ante: 30, hands: 6 }),
  Object.freeze({ level: 8, smallBlind: 200, bigBlind: 400, ante: 50, hands: 6 }),
  Object.freeze({ level: 9, smallBlind: 300, bigBlind: 600, ante: 75, hands: 6 }),
  Object.freeze({ level: 10, smallBlind: 500, bigBlind: 1000, ante: 100, hands: null }),
]);

export const publicOptions = Object.freeze({
  schemaVersion: '1.0.0',
  game: HOLDEM_ID,
  defaults: Object.freeze({
    startingStack: DEFAULT_STARTING_STACK,
    smallBlind: DEFAULT_SMALL_BLIND,
    bigBlind: DEFAULT_BIG_BLIND,
    ante: 0,
    dealer: 0,
  }),
  fields: Object.freeze([
    Object.freeze({
      key: 'startingStack',
      aliases: Object.freeze(['startingStacks', 'stacks', 'initialStack', 'stack']),
      type: 'integer',
      label: '初始筹码',
      description: '每位玩家开局的虚拟筹码数（锦标赛可按座位数组传入 stacks）',
      default: DEFAULT_STARTING_STACK,
      min: 20,
      max: 1000000,
      step: 50,
    }),
    Object.freeze({
      key: 'smallBlind',
      aliases: Object.freeze(['blinds']),
      type: 'integer',
      label: '小盲注',
      description: '每手牌小盲位强制投入的筹码数',
      default: DEFAULT_SMALL_BLIND,
      min: 1,
      max: 50000,
      step: 5,
    }),
    Object.freeze({
      key: 'bigBlind',
      aliases: Object.freeze(['blinds']),
      type: 'integer',
      label: '大盲注',
      description: '每手牌大盲位强制投入的筹码数（须大于等于小盲注）',
      default: DEFAULT_BIG_BLIND,
      min: 2,
      max: 100000,
      step: 10,
    }),
    Object.freeze({
      key: 'ante',
      aliases: Object.freeze(['blinds']),
      type: 'integer',
      label: '前注',
      description: '每位有效玩家开局前额外投入底池的筹码数（默认 0）',
      default: 0,
      min: 0,
      max: 25000,
      step: 5,
    }),
    Object.freeze({
      key: 'dealer',
      aliases: Object.freeze(['button', 'dealerSeat', 'buttonSeat']),
      type: 'integer',
      label: '庄家位',
      description: '起始庄家按钮（Button）所在座位号（0 至 seats - 1）',
      default: 0,
      min: 0,
      max: MAX_SEATS - 1,
      step: 1,
    }),
  ]),
  presets: Object.freeze([
    Object.freeze({
      id: 'standard-100bb',
      label: '标准深筹（10/20，1000 筹码）',
      options: Object.freeze({ startingStack: 1000, smallBlind: 10, bigBlind: 20, ante: 0 }),
    }),
    Object.freeze({
      id: 'turbo-50bb',
      label: '快速锦标赛（10/20，500 筹码）',
      options: Object.freeze({ startingStack: 500, smallBlind: 10, bigBlind: 20, ante: 0 }),
    }),
    Object.freeze({
      id: 'ante-deep',
      label: '前注桌（25/50/5，1500 筹码）',
      options: Object.freeze({ startingStack: 1500, smallBlind: 25, bigBlind: 50, ante: 5 }),
    }),
  ]),
});

/**
 * Deterministic fallback PRNG (SplitMix32 + unbiased rejection sampling).
 * Used ONLY if caller omits rng when invoking create(). Never reads Math.random or Date.now.
 */
function createFallbackRng(seedInput = 1) {
  let state = (Number(seedInput) >>> 0) || 0x9e3779b9;
  function nextU32() {
    state = (state + 0x9e3779b9) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 16), 0x85ebca6b) >>> 0;
    t = Math.imul(t ^ (t >>> 13), 0xc2b2ae35) >>> 0;
    return (t ^ (t >>> 16)) >>> 0;
  }
  function int(n) {
    if (!Number.isInteger(n) || n <= 0) {
      throw new RangeError(`rng.int(n) requires positive integer n, got ${n}`);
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

function shuffleDeckWithRng(rng, seedFallback) {
  const base = FULL_DECK.slice();
  if (rng && typeof rng.shuffle === 'function') {
    const shuffled = rng.shuffle(base);
    return validateDeck(shuffled);
  }
  if (rng && typeof rng.int === 'function') {
    for (let i = base.length - 1; i > 0; i -= 1) {
      const j = rng.int(i + 1);
      if (!Number.isInteger(j) || j < 0 || j > i) {
        throw new RangeError(`rng.int(${i + 1}) returned out-of-range value ${j}`);
      }
      const tmp = base[i];
      base[i] = base[j];
      base[j] = tmp;
    }
    return validateDeck(base);
  }
  const fallback = createFallbackRng(seedFallback);
  return validateDeck(fallback.shuffle(base));
}

function assertPositiveInt(value, name) {
  if (!Number.isInteger(value) || value <= 0) {
    throw new RangeError(`${name} must be a positive integer, got ${value}`);
  }
  return value;
}

function assertNonNegativeInt(value, name) {
  if (!Number.isInteger(value) || value < 0) {
    throw new RangeError(`${name} must be a non-negative integer, got ${value}`);
  }
  return value;
}

function resolveBlinds(options = {}) {
  const blindsOpt = options.blinds;
  let sb = options.smallBlind;
  let bb = options.bigBlind;
  let ante = options.ante;

  if (Array.isArray(blindsOpt)) {
    if (sb === undefined && blindsOpt.length >= 1) sb = blindsOpt[0];
    if (bb === undefined && blindsOpt.length >= 2) bb = blindsOpt[1];
    if (ante === undefined && blindsOpt.length >= 3) ante = blindsOpt[2];
  } else if (blindsOpt && typeof blindsOpt === 'object') {
    if (sb === undefined) sb = blindsOpt.small ?? blindsOpt.smallBlind ?? blindsOpt.sb;
    if (bb === undefined) bb = blindsOpt.big ?? blindsOpt.bigBlind ?? blindsOpt.bb;
    if (ante === undefined) ante = blindsOpt.ante;
  }

  if (sb === undefined && bb === undefined) {
    sb = DEFAULT_SMALL_BLIND;
    bb = DEFAULT_BIG_BLIND;
  } else if (sb !== undefined && bb === undefined) {
    assertPositiveInt(sb, 'smallBlind');
    bb = sb * 2;
  } else if (sb === undefined && bb !== undefined) {
    assertPositiveInt(bb, 'bigBlind');
    sb = Math.max(1, Math.floor(bb / 2));
  }

  assertPositiveInt(sb, 'smallBlind');
  assertPositiveInt(bb, 'bigBlind');
  if (bb < sb) {
    throw new RangeError(`bigBlind (${bb}) must be >= smallBlind (${sb})`);
  }

  const resolvedAnte = ante === undefined ? 0 : assertNonNegativeInt(ante, 'ante');
  return { smallBlind: sb, bigBlind: bb, ante: resolvedAnte };
}

function resolveStacks(seatCount, options = {}) {
  const stackSpec =
    options.stacks ??
    options.startingStacks ??
    options.startingStack ??
    options.initialStack ??
    options.stack ??
    DEFAULT_STARTING_STACK;

  if (Array.isArray(stackSpec)) {
    if (stackSpec.length !== seatCount) {
      throw new RangeError(
        `stacks length (${stackSpec.length}) must match seats (${seatCount})`,
      );
    }
    return stackSpec.map((v, i) => assertNonNegativeInt(v, `stacks[${i}]`));
  }
  const single = assertPositiveInt(stackSpec, 'startingStack');
  return Array.from({ length: seatCount }, () => single);
}

function findNextSeatClockwise(seatCount, fromSeat, predicate) {
  for (let offset = 1; offset <= seatCount; offset += 1) {
    const candidate = (fromSeat + offset) % seatCount;
    if (predicate(candidate)) {
      return candidate;
    }
  }
  return null;
}

function cloneState(state) {
  return {
    ...state,
    board: state.board.slice(),
    burnCards: state.burnCards.slice(),
    stub: state.stub.slice(),
    players: state.players.map((p) => ({
      ...p,
      holeCards: p.holeCards.slice(),
    })),
    history: state.history.slice(),
    showdownHands: state.showdownHands ? { ...state.showdownHands } : null,
    outcome: state.outcome ? JSON.parse(JSON.stringify(state.outcome)) : null,
    tournament: state.tournament ? { ...state.tournament } : null,
  };
}

/**
 * Poker TDA Rules (2024) 38 / 39:
 * Burn 1 hidden card from the top of the stub immediately before dealing
 * the flop (3 community cards), turn (1 card), and river (1 card).
 */
function dealStreetFromStub(state, nextStreet) {
  if (nextStreet === 'flop') {
    if (state.stub.length < 4) {
      throw new Error('Insufficient cards in stub to burn and deal flop');
    }
    state.burnCards.push(state.stub.shift());
    state.board.push(state.stub.shift(), state.stub.shift(), state.stub.shift());
  } else if (nextStreet === 'turn' || nextStreet === 'river') {
    if (state.stub.length < 2) {
      throw new Error(`Insufficient cards in stub to burn and deal ${nextStreet}`);
    }
    state.burnCards.push(state.stub.shift());
    state.board.push(state.stub.shift());
  }
}

function getNotFoldedPlayers(state) {
  return state.players.filter((p) => p.inHand && !p.folded);
}

function countOpponentsWithChips(state, seat) {
  let count = 0;
  for (const p of state.players) {
    if (p.seat !== seat && p.inHand && !p.folded && !p.allIn && p.stack > 0) {
      count += 1;
    }
  }
  return count;
}

function maxOtherStreetBet(state, seat) {
  let maxBet = 0;
  for (const p of state.players) {
    if (p.seat !== seat && p.inHand && !p.folded && p.streetBet > maxBet) {
      maxBet = p.streetBet;
    }
  }
  return maxBet;
}

function getEffectiveTargetBet(state, seat) {
  const oppWithChips = countOpponentsWithChips(state, seat);
  if (oppWithChips > 0) {
    return state.currentBet;
  }
  return Math.min(state.currentBet, maxOtherStreetBet(state, seat));
}

function playerNeedsToAct(state, seat) {
  const p = state.players[seat];
  if (!p || !p.inHand || p.folded || p.allIn || p.stack <= 0) {
    return false;
  }
  const oppWithChips = countOpponentsWithChips(state, seat);
  if (oppWithChips > 0) {
    return !p.hasActed || p.streetBet < state.currentBet;
  }
  const target = Math.min(state.currentBet, maxOtherStreetBet(state, seat));
  return p.streetBet < target;
}

function playerHasRaisingRights(state, seat) {
  const p = state.players[seat];
  if (!p || !p.inHand || p.folded || p.allIn || p.stack <= 0) {
    return false;
  }
  if (countOpponentsWithChips(state, seat) === 0) {
    return false;
  }
  const target = getEffectiveTargetBet(state, seat);
  const toCall = Math.max(0, target - p.streetBet);
  if (p.stack <= toCall) {
    return false;
  }
  if (!p.hasActed) {
    return true;
  }
  // Poker TDA Rule 47: action reopens for a player who already acted iff
  // cumulative raises since their last action reach at least one full raise.
  return state.currentBet - p.actedAtBet >= state.lastFullRaiseSize;
}

function getMinFullRaiseTo(state) {
  if (state.currentBet === 0) {
    return state.bigBlind;
  }
  return state.currentBet + state.lastFullRaiseSize;
}

function postChips(state, seat, amount, kind) {
  const p = state.players[seat];
  const actual = Math.min(p.stack, Math.max(0, amount));
  if (actual <= 0) {
    return 0;
  }
  p.stack -= actual;
  p.totalCommitted += actual;
  if (kind !== 'ante') {
    p.streetBet += actual;
  }
  if (p.stack === 0) {
    p.allIn = true;
  }
  state.pot += actual;
  state.history.push({
    type: kind,
    street: state.street,
    seat,
    amount: actual,
    streetBet: p.streetBet,
    stack: p.stack,
    pot: state.pot,
    allIn: p.allIn,
  });
  return actual;
}

function returnUncalledStreetBet(state) {
  let maxBet = 0;
  let maxCount = 0;
  let maxSeat = -1;
  for (const p of state.players) {
    if (p.streetBet > maxBet) {
      maxBet = p.streetBet;
      maxCount = 1;
      maxSeat = p.seat;
    } else if (p.streetBet === maxBet && maxBet > 0) {
      maxCount += 1;
    }
  }
  if (maxBet <= 0 || maxCount !== 1 || maxSeat < 0) {
    return 0;
  }
  let secondMax = 0;
  for (const p of state.players) {
    if (p.seat !== maxSeat && p.streetBet > secondMax) {
      secondMax = p.streetBet;
    }
  }
  const uncalled = maxBet - secondMax;
  if (uncalled <= 0) {
    return 0;
  }
  const p = state.players[maxSeat];
  p.streetBet -= uncalled;
  p.totalCommitted -= uncalled;
  p.stack += uncalled;
  p.allIn = p.stack === 0 && p.inHand && !p.folded;
  state.pot -= uncalled;
  state.history.push({
    type: 'uncalled_return',
    street: state.street,
    seat: maxSeat,
    amount: uncalled,
    stack: p.stack,
    pot: state.pot,
  });
  return uncalled;
}

function finalizeHandByFold(state, winnerSeat) {
  returnUncalledStreetBet(state);
  const pots = buildPots(state.players);
  const totalWon = pots.reduce((sum, pot) => sum + pot.amount, 0);
  const payouts = Array.from({ length: state.seats }, () => 0);
  payouts[winnerSeat] = totalWon;
  state.players[winnerSeat].stack += totalWon;

  const resolvedPots = pots.map((pot) => ({
    index: pot.index,
    name: pot.name,
    label: pot.label,
    amount: pot.amount,
    eligible: pot.eligible.slice(),
    winners: [winnerSeat],
    share: pot.amount,
    remainder: 0,
    oddChipWinners: [],
    payouts: { [winnerSeat]: pot.amount },
  }));

  const finalStacks = state.players.map((p) => p.stack);
  const startingStacks = state.players.map((p) => p.startingStack);
  const netChips = finalStacks.map((s, i) => s - startingStacks[i]);
  const eliminated = state.players.filter((p) => p.stack === 0).map((p) => p.seat);
  const newlyEliminated = state.players
    .filter((p) => p.startingStack > 0 && p.stack === 0)
    .map((p) => p.seat);

  state.phase = 'complete';
  state.street = 'complete';
  state.turn = null;
  state.showdown = false;
  state.showdownHands = null;
  state.pot = 0;

  const nextPosition = computeNextHandPositions({
    prevDealer: state.dealer,
    prevSmallBlindSeat: state.smallBlindSeat,
    prevBigBlindSeat: state.bigBlindSeat,
    stacks: finalStacks,
  });

  const reason = `其余玩家弃牌，${winnerSeat}号位赢得底池 ${totalWon}`;
  state.outcome = {
    winners: [winnerSeat],
    scores: finalStacks,
    reason,
    potTotal: totalWon,
    pots: resolvedPots,
    payouts,
    netChips,
    startingStacks,
    finalStacks,
    eliminated,
    newlyEliminated,
    showdown: false,
    handRanks: {},
    dealer: state.dealer,
    smallBlindSeat: state.smallBlindSeat,
    bigBlindSeat: state.bigBlindSeat,
    nextDealer: nextPosition.dealer,
    nextSmallBlindSeat: nextPosition.smallBlindSeat,
    nextBigBlindSeat: nextPosition.bigBlindSeat,
    nextPosition,
  };
  state.history.push({
    type: 'hand_complete',
    showdown: false,
    winners: [winnerSeat],
    payouts,
    scores: finalStacks,
    reason,
  });
}

function finalizeHandByShowdown(state) {
  // Defensive guard: ensure all 3 hidden burns + 5 community cards are dealt before showdown.
  if (state.board.length === 0) {
    dealStreetFromStub(state, 'flop');
  }
  if (state.board.length === 3) {
    dealStreetFromStub(state, 'turn');
  }
  if (state.board.length === 4) {
    dealStreetFromStub(state, 'river');
  }

  const contenders = getNotFoldedPlayers(state);
  const handResults = {};
  const showdownHands = {};
  for (const p of contenders) {
    const evaluated = evaluateBestHand([...p.holeCards, ...state.board]);
    handResults[p.seat] = evaluated;
    showdownHands[p.seat] = {
      seat: p.seat,
      holeCards: p.holeCards.slice(),
      bestCards: evaluated.bestCards.slice(),
      category: evaluated.category,
      categoryKey: evaluated.categoryKey,
      categoryName: evaluated.categoryName,
      score: evaluated.score,
    };
  }

  const pots = buildPots(state.players);
  const { resolvedPots, payouts, winners } = resolveShowdownPots({
    pots,
    handResults,
    dealerSeat: state.dealer,
    seatCount: state.seats,
  });

  for (let s = 0; s < state.seats; s += 1) {
    state.players[s].stack += payouts[s];
  }

  const potTotal = pots.reduce((sum, pot) => sum + pot.amount, 0);
  const finalStacks = state.players.map((p) => p.stack);
  const startingStacks = state.players.map((p) => p.startingStack);
  const netChips = finalStacks.map((s, i) => s - startingStacks[i]);
  const eliminated = state.players.filter((p) => p.stack === 0).map((p) => p.seat);
  const newlyEliminated = state.players
    .filter((p) => p.startingStack > 0 && p.stack === 0)
    .map((p) => p.seat);

  state.phase = 'complete';
  state.street = 'complete';
  state.turn = null;
  state.showdown = true;
  state.showdownHands = showdownHands;
  state.pot = 0;

  let reason;
  if (winners.length === 1) {
    const w = winners[0];
    reason = `摊牌结算：${w}号位以${handResults[w].categoryName}赢得底池 ${potTotal}`;
  } else if (resolvedPots.length === 1) {
    const label = winners.map((w) => `${w}号位`).join('、');
    const handName = handResults[winners[0]].categoryName;
    reason = `摊牌平分底池：${label}同以${handName}平分 ${potTotal}`;
  } else {
    const summary = resolvedPots
      .map((rp) => {
        const wText = rp.winners.map((w) => `${w}号位`).join('、');
        return `${rp.label}(${rp.amount})归${wText}`;
      })
      .join('；');
    reason = `多池摊牌结算：${summary}`;
  }

  const nextPosition = computeNextHandPositions({
    prevDealer: state.dealer,
    prevSmallBlindSeat: state.smallBlindSeat,
    prevBigBlindSeat: state.bigBlindSeat,
    stacks: finalStacks,
  });

  state.outcome = {
    winners,
    scores: finalStacks,
    reason,
    potTotal,
    pots: resolvedPots,
    payouts,
    netChips,
    startingStacks,
    finalStacks,
    eliminated,
    newlyEliminated,
    showdown: true,
    handRanks: showdownHands,
    dealer: state.dealer,
    smallBlindSeat: state.smallBlindSeat,
    bigBlindSeat: state.bigBlindSeat,
    nextDealer: nextPosition.dealer,
    nextSmallBlindSeat: nextPosition.smallBlindSeat,
    nextBigBlindSeat: nextPosition.bigBlindSeat,
    nextPosition,
  };

  state.history.push({
    type: 'showdown',
    board: state.board.slice(),
    winners,
    payouts,
    scores: finalStacks,
    pots: resolvedPots,
    reason,
  });
}

function advanceStreetOrFinish(state) {
  returnUncalledStreetBet(state);

  const notFolded = getNotFoldedPlayers(state);
  if (notFolded.length === 1) {
    finalizeHandByFold(state, notFolded[0].seat);
    return;
  }

  for (const p of state.players) {
    p.streetBet = 0;
    p.hasActed = false;
    p.actedAtBet = null;
  }
  state.currentBet = 0;
  state.lastFullRaiseSize = state.bigBlind;

  const streetIndex = STREETS.indexOf(state.street);
  if (streetIndex === -1 || streetIndex === STREETS.length - 1) {
    finalizeHandByShowdown(state);
    return;
  }

  const nextStreet = STREETS[streetIndex + 1];
  state.street = nextStreet;
  state.phase = nextStreet;

  // Burn 1 hidden card from stub immediately before flop, turn, or river (TDA 2024 Rules 38/39).
  dealStreetFromStub(state, nextStreet);

  state.history.push({
    type: 'deal_board',
    street: nextStreet,
    board: state.board.slice(),
    pot: state.pot,
  });

  const playableWithChips = notFolded.filter((p) => !p.allIn && p.stack > 0);
  if (playableWithChips.length <= 1) {
    // All-in runout: deal remaining streets automatically to showdown.
    advanceStreetOrFinish(state);
    return;
  }

  // Postflop first actor is first non-folded player with chips clockwise from dealer.
  state.turn = findNextSeatClockwise(
    state.seats,
    state.dealer,
    (s) => playerNeedsToAct(state, s),
  );
  if (state.turn === null) {
    advanceStreetOrFinish(state);
  }
}

function buildRaisePresets(state, seat) {
  const p = state.players[seat];
  const target = getEffectiveTargetBet(state, seat);
  const toCall = Math.max(0, target - p.streetBet);
  const maxRaiseTo = p.streetBet + p.stack;
  const minFullRaiseTo = getMinFullRaiseTo(state);
  const minLegalRaiseTo = Math.min(minFullRaiseTo, maxRaiseTo);

  const candidates = [];
  const byToAmount = new Map();

  function attachTag(action, token) {
    if (action && !action.tags.includes(token)) {
      action.tags.push(token);
    }
  }

  function addPreset(toAmount, preset) {
    const rounded = Math.round(toAmount);
    if (!Number.isInteger(rounded)) return null;
    if (rounded < minFullRaiseTo && rounded !== maxRaiseTo) return null;
    if (rounded > maxRaiseTo || rounded <= state.currentBet) return null;
    const isAllIn = rounded === maxRaiseTo;
    const resolvedPreset = isAllIn ? 'all-in' : preset;
    const tacticId =
      resolvedPreset === 'three-bb' ? 'raise:half-pot' : `raise:${resolvedPreset}`;
    const existing = byToAmount.get(rounded);
    if (existing) {
      attachTag(existing, tacticId);
      return existing;
    }
    const isOpeningBet = state.currentBet === 0;
    const label = isAllIn
      ? `全下 ${rounded}`
      : isOpeningBet
        ? `下注 ${rounded}`
        : `加注至 ${rounded}`;
    const action = {
      id: `raise:${rounded}`,
      type: 'raise',
      subtype: isAllIn ? 'allin' : isOpeningBet ? 'bet' : 'raise',
      tacticId,
      tag: tacticId,
      tags: [tacticId],
      label,
      amount: rounded - p.streetBet,
      toAmount: rounded,
      minTo: minLegalRaiseTo,
      maxTo: maxRaiseTo,
      allIn: isAllIn,
      preset: resolvedPreset,
    };
    byToAmount.set(rounded, action);
    candidates.push(action);
    return action;
  }

  // Minimum legal raise / bet
  if (minFullRaiseTo < maxRaiseTo) {
    addPreset(minFullRaiseTo, 'min');
  }

  // Half-pot or 3x BB sizing
  const potAfterCall = state.pot + toCall;
  let halfPotTarget;
  if (state.street === 'preflop' && state.currentBet === state.bigBlind) {
    halfPotTarget = state.bigBlind * 3;
    if (halfPotTarget > minFullRaiseTo && halfPotTarget < maxRaiseTo) {
      addPreset(halfPotTarget, 'three-bb');
    }
  } else {
    halfPotTarget =
      state.currentBet + Math.max(state.lastFullRaiseSize, Math.round(potAfterCall * 0.5));
    if (halfPotTarget > minFullRaiseTo && halfPotTarget < maxRaiseTo) {
      addPreset(halfPotTarget, 'half-pot');
    }
  }

  // Full pot-sized raise
  const potRaiseTarget = state.currentBet + Math.max(state.lastFullRaiseSize, potAfterCall);
  if (potRaiseTarget > minFullRaiseTo && potRaiseTarget < maxRaiseTo) {
    addPreset(potRaiseTarget, 'pot');
  }

  // Always include all-in option
  const allInAction = addPreset(maxRaiseTo, 'all-in');

  candidates.sort((a, b) => a.toAmount - b.toAmount);

  // Ensure every declared raise tactical token maps to a concrete legal raise via tags
  if (candidates.length > 0) {
    const minAction = candidates[0];
    const maxAction = allInAction ?? candidates[candidates.length - 1];
    if (!candidates.some((a) => a.tags.includes('raise:min'))) {
      attachTag(minAction, 'raise:min');
    }
    if (!candidates.some((a) => a.tags.includes('raise:half-pot'))) {
      const clampedHalf = Math.min(maxRaiseTo, Math.max(minLegalRaiseTo, Math.round(halfPotTarget)));
      const targetAction =
        byToAmount.get(clampedHalf) ??
        (halfPotTarget >= maxRaiseTo ? maxAction : minAction);
      attachTag(targetAction, 'raise:half-pot');
    }
    if (!candidates.some((a) => a.tags.includes('raise:pot'))) {
      const clampedPot = Math.min(maxRaiseTo, Math.max(minLegalRaiseTo, Math.round(potRaiseTarget)));
      const targetAction =
        byToAmount.get(clampedPot) ??
        (potRaiseTarget >= maxRaiseTo ? maxAction : minAction);
      attachTag(targetAction, 'raise:pot');
    }
    if (!candidates.some((a) => a.tags.includes('raise:all-in'))) {
      attachTag(maxAction, 'raise:all-in');
    }
  }

  return candidates;
}

function assertValidState(state) {
  if (!state || typeof state !== 'object' || state.kind !== HOLDEM_ID) {
    throw new TypeError('Invalid holdem state object');
  }
}

export function create({ seats, rng, options = {} } = {}) {
  const opts = options && typeof options === 'object' ? options : {};

  let seatCount = seats;
  if (seatCount === undefined) {
    if (Array.isArray(opts.stacks)) {
      seatCount = opts.stacks.length;
    } else if (Array.isArray(opts.startingStacks)) {
      seatCount = opts.startingStacks.length;
    } else {
      throw new RangeError(`seats must be an integer between ${MIN_SEATS} and ${MAX_SEATS}`);
    }
  }
  if (!Number.isInteger(seatCount) || seatCount < MIN_SEATS || seatCount > MAX_SEATS) {
    throw new RangeError(
      `seats must be an integer between ${MIN_SEATS} and ${MAX_SEATS}, got ${seatCount}`,
    );
  }

  const startingStacks = resolveStacks(seatCount, opts);
  const { smallBlind, bigBlind, ante } = resolveBlinds(opts);

  const activeSeats = [];
  for (let s = 0; s < seatCount; s += 1) {
    if (startingStacks[s] > 0) {
      activeSeats.push(s);
    }
  }
  if (activeSeats.length < MIN_SEATS) {
    throw new RangeError(
      `At least ${MIN_SEATS} seats must have positive starting stacks, got ${activeSeats.length}`,
    );
  }

  const rawDealer =
    opts.dealer ?? opts.button ?? opts.dealerSeat ?? opts.buttonSeat ?? activeSeats[0];
  if (!Number.isInteger(rawDealer) || rawDealer < 0 || rawDealer >= seatCount) {
    throw new RangeError(`dealer/button must be an integer in [0, ${seatCount - 1}], got ${rawDealer}`);
  }

  const isHeadsUp = activeSeats.length === 2;
  let dealer = rawDealer;
  if (isHeadsUp) {
    const prevBB = opts.prevBigBlindSeat;
    const explicitDealerProvided =
      opts.dealer !== undefined ||
      opts.button !== undefined ||
      opts.dealerSeat !== undefined ||
      opts.buttonSeat !== undefined;
    if (
      !explicitDealerProvided &&
      Number.isInteger(prevBB) &&
      prevBB >= 0 &&
      prevBB < seatCount
    ) {
      // Poker TDA Rule 34B: ensure previous big blind does not pay consecutive big blinds.
      const nextBB = findNextSeatClockwise(seatCount, prevBB, (s) => startingStacks[s] > 0);
      dealer = findNextSeatClockwise(seatCount, nextBB, (s) => startingStacks[s] > 0);
    } else if (startingStacks[dealer] <= 0) {
      if (Number.isInteger(prevBB) && prevBB >= 0 && prevBB < seatCount) {
        // Poker TDA Rule 34B: dead button transitioning to heads-up avoids consecutive big blinds.
        const nextBB = findNextSeatClockwise(seatCount, prevBB, (s) => startingStacks[s] > 0);
        dealer = findNextSeatClockwise(seatCount, nextBB, (s) => startingStacks[s] > 0);
      } else {
        // Poker TDA Rule 34B: heads-up places button/SB on one of the two active seats.
        dealer = findNextSeatClockwise(seatCount, dealer, (s) => startingStacks[s] > 0);
      }
    }
  }

  let smallBlindSeat;
  let bigBlindSeat;
  if (isHeadsUp) {
    smallBlindSeat = dealer;
    bigBlindSeat = findNextSeatClockwise(seatCount, dealer, (s) => startingStacks[s] > 0);
  } else {
    smallBlindSeat = findNextSeatClockwise(seatCount, dealer, (s) => startingStacks[s] > 0);
    bigBlindSeat = findNextSeatClockwise(seatCount, smallBlindSeat, (s) => startingStacks[s] > 0);
  }

  const deck =
    opts.deck !== undefined
      ? validateDeck(opts.deck)
      : shuffleDeckWithRng(rng, opts.seed ?? 1);

  const handNumber =
    opts.handNumber === undefined ? 1 : assertPositiveInt(opts.handNumber, 'handNumber');
  const blindLevel =
    opts.blindLevel === undefined ? 1 : assertPositiveInt(opts.blindLevel, 'blindLevel');

  const players = Array.from({ length: seatCount }, (_, seat) => {
    const stack = startingStacks[seat];
    const inHand = stack > 0;
    return {
      seat,
      startingStack: stack,
      stack,
      streetBet: 0,
      totalCommitted: 0,
      inHand,
      eliminated: !inHand,
      folded: !inHand,
      allIn: false,
      hasActed: false,
      actedAtBet: null,
      holeCards: [],
    };
  });

  // Deal 2 hole cards one at a time clockwise starting immediately left of the button.
  // In both heads-up (BB first, BTN/SB last) and multi-way (SB first, BTN last),
  // the button receives the last card. Remaining cards stay in the hidden stub until
  // each street burns 1 card and reveals flop/turn/river (Poker TDA 2024 Rules 38/39).
  const dealOrder = clockwiseOrderFromButton(activeSeats, dealer, seatCount);
  let cursor = 0;
  for (let round = 0; round < 2; round += 1) {
    for (const seat of dealOrder) {
      players[seat].holeCards.push(deck[cursor]);
      cursor += 1;
    }
  }
  const stub = deck.slice(cursor);

  const state = {
    kind: HOLDEM_ID,
    version: HOLDEM_VERSION,
    rulesVersion: HOLDEM_RULES_VERSION,
    seats: seatCount,
    handNumber,
    blindLevel,
    dealer,
    smallBlindSeat,
    bigBlindSeat,
    smallBlind,
    bigBlind,
    ante,
    isHeadsUp,
    phase: 'preflop',
    street: 'preflop',
    pot: 0,
    currentBet: bigBlind,
    lastFullRaiseSize: bigBlind,
    turn: null,
    board: [],
    burnCards: [],
    stub,
    players,
    history: [
      {
        type: 'hand_start',
        handNumber,
        blindLevel,
        seats: seatCount,
        dealer,
        smallBlindSeat,
        bigBlindSeat,
        smallBlind,
        bigBlind,
        ante,
        startingStacks: startingStacks.slice(),
      },
    ],
    showdown: false,
    showdownHands: null,
    outcome: null,
    tournament: opts.tournament ? { ...opts.tournament } : null,
  };

  // Post antes clockwise from left of button
  if (ante > 0) {
    for (const seat of dealOrder) {
      postChips(state, seat, ante, 'ante');
    }
  }

  // Post blinds
  postChips(state, smallBlindSeat, smallBlind, 'small_blind');
  postChips(state, bigBlindSeat, bigBlind, 'big_blind');

  // Determine preflop first actor:
  // Heads-up: Button/SB acts first preflop.
  // Multi-way: first active seat clockwise from Big Blind (UTG).
  const firstSearchAnchor = isHeadsUp ? bigBlindSeat : bigBlindSeat;
  const firstActor = findNextSeatClockwise(
    seatCount,
    firstSearchAnchor,
    (s) => playerNeedsToAct(state, s),
  );

  if (firstActor === null) {
    // Everyone is already all-in on blinds/antes, or sole funded player covers short all-in BB.
    advanceStreetOrFinish(state);
  } else {
    state.turn = firstActor;
  }

  return state;
}

export function actors(state) {
  assertValidState(state);
  if (state.phase === 'complete' || state.turn === null) {
    return [];
  }
  return [state.turn];
}

export function legal(state, seat) {
  assertValidState(state);
  if (!Number.isInteger(seat) || seat < 0 || seat >= state.seats) {
    throw new RangeError(`seat must be an integer in [0, ${state.seats - 1}], got ${seat}`);
  }
  if (state.phase === 'complete' || state.turn !== seat) {
    return [];
  }
  const p = state.players[seat];
  if (!p.inHand || p.folded || p.allIn || p.stack <= 0) {
    return [];
  }

  const target = getEffectiveTargetBet(state, seat);
  const toCall = Math.max(0, target - p.streetBet);
  const actions = [];

  if (toCall === 0) {
    actions.push({
      id: 'check',
      type: 'check',
      tacticId: 'check',
      tag: 'check',
      tags: ['check'],
      label: '过牌',
      amount: 0,
      toAmount: p.streetBet,
      allIn: false,
    });
  } else {
    const callAmount = Math.min(p.stack, toCall);
    const isAllInCall = callAmount === p.stack;
    actions.push({
      id: 'fold',
      type: 'fold',
      tacticId: 'fold',
      tag: 'fold',
      tags: ['fold'],
      label: '弃牌',
      amount: 0,
      toAmount: p.streetBet,
      allIn: false,
    });
    actions.push({
      id: 'call',
      type: 'call',
      tacticId: 'call',
      tag: 'call',
      tags: isAllInCall ? ['call', 'raise:all-in'] : ['call'],
      label: isAllInCall ? `全下跟注 ${callAmount}` : `跟注 ${callAmount}`,
      amount: callAmount,
      toAmount: p.streetBet + callAmount,
      allIn: isAllInCall,
    });
  }

  if (playerHasRaisingRights(state, seat)) {
    actions.push(...buildRaisePresets(state, seat));
  }

  return actions;
}

export function resolveAction(state, seat, input) {
  assertValidState(state);
  if (!Number.isInteger(seat) || seat < 0 || seat >= state.seats) {
    throw new RangeError(`seat must be an integer in [0, ${state.seats - 1}], got ${seat}`);
  }
  if (state.phase === 'complete') {
    throw new Error('Hand is already complete');
  }
  if (state.turn !== seat) {
    throw new Error(`Not seat ${seat}'s turn (current turn is seat ${state.turn})`);
  }

  const p = state.players[seat];
  const target = getEffectiveTargetBet(state, seat);
  const toCall = Math.max(0, target - p.streetBet);
  const maxRaiseTo = p.streetBet + p.stack;
  const minFullRaiseTo = getMinFullRaiseTo(state);
  const canRaise = playerHasRaisingRights(state, seat);

  let rawType = null;
  let requestedTo = null;

  if (typeof input === 'string') {
    const trimmed = input;
    if (trimmed === 'fold' || trimmed === 'check' || trimmed === 'call' || trimmed === 'allin') {
      rawType = trimmed;
    } else {
      const m = /^(raise|bet):([1-9]\d*)$/.exec(trimmed);
      if (!m) {
        throw new Error(`Invalid action format: ${JSON.stringify(input)}`);
      }
      rawType = 'raise';
      requestedTo = Number(m[2]);
    }
  } else if (input && typeof input === 'object') {
    if (typeof input.id === 'string') {
      return resolveAction(state, seat, input.id);
    }
    const t = input.type ?? input.action;
    if (t === 'fold' || t === 'check' || t === 'call' || t === 'allin') {
      rawType = t;
    } else if (t === 'raise' || t === 'bet') {
      rawType = 'raise';
      if (input.toAmount !== undefined || input.to !== undefined) {
        requestedTo = input.toAmount ?? input.to;
      } else if (input.amount !== undefined) {
        if (!Number.isInteger(input.amount) || input.amount <= 0) {
          throw new Error(`Raise/bet amount must be a positive integer, got ${input.amount}`);
        }
        requestedTo = p.streetBet + input.amount;
      } else {
        throw new Error('Raise/bet input must specify toAmount, to, or amount');
      }
    } else {
      throw new Error(`Unknown action type: ${JSON.stringify(t)}`);
    }
  } else {
    throw new Error(`Action input must be a string or object, got ${typeof input}`);
  }

  if (rawType === 'allin') {
    if (p.stack <= toCall) {
      rawType = 'call';
    } else if (canRaise) {
      rawType = 'raise';
      requestedTo = maxRaiseTo;
    } else {
      throw new Error('Raising is not allowed (raising rights locked or opponents all-in)');
    }
  }

  if (rawType === 'check') {
    if (toCall > 0) {
      throw new Error(`Cannot check when facing a bet of ${toCall}`);
    }
    return {
      id: 'check',
      type: 'check',
      label: '过牌',
      amount: 0,
      toAmount: p.streetBet,
      allIn: false,
    };
  }

  if (rawType === 'fold') {
    if (toCall === 0) {
      throw new Error('Cannot fold when check is available');
    }
    return {
      id: 'fold',
      type: 'fold',
      label: '弃牌',
      amount: 0,
      toAmount: p.streetBet,
      allIn: false,
    };
  }

  if (rawType === 'call') {
    if (toCall === 0) {
      throw new Error('Cannot call when there is no bet to call; use check');
    }
    const callAmount = Math.min(p.stack, toCall);
    const isAllInCall = callAmount === p.stack;
    return {
      id: 'call',
      type: 'call',
      label: isAllInCall ? `全下跟注 ${callAmount}` : `跟注 ${callAmount}`,
      amount: callAmount,
      toAmount: p.streetBet + callAmount,
      allIn: isAllInCall,
    };
  }

  if (rawType === 'raise') {
    if (!canRaise) {
      throw new Error('Raising is not legal for this seat right now');
    }
    if (!Number.isInteger(requestedTo) || requestedTo <= 0) {
      throw new Error(`Raise target must be a positive integer, got ${requestedTo}`);
    }
    if (requestedTo <= state.currentBet) {
      throw new Error(
        `Raise target (${requestedTo}) must exceed current bet (${state.currentBet})`,
      );
    }
    if (requestedTo > maxRaiseTo) {
      throw new Error(
        `Raise target (${requestedTo}) exceeds player maximum (${maxRaiseTo})`,
      );
    }
    const isAllIn = requestedTo === maxRaiseTo;
    if (!isAllIn && requestedTo < minFullRaiseTo) {
      throw new Error(
        `Raise target (${requestedTo}) is below minimum raise (${minFullRaiseTo})`,
      );
    }
    const isOpeningBet = state.currentBet === 0;
    return {
      id: `raise:${requestedTo}`,
      type: 'raise',
      subtype: isAllIn ? 'allin' : isOpeningBet ? 'bet' : 'raise',
      label: isAllIn
        ? `全下 ${requestedTo}`
        : isOpeningBet
          ? `下注 ${requestedTo}`
          : `加注至 ${requestedTo}`,
      amount: requestedTo - p.streetBet,
      toAmount: requestedTo,
      minTo: Math.min(minFullRaiseTo, maxRaiseTo),
      maxTo: maxRaiseTo,
      allIn: isAllIn,
    };
  }

  throw new Error(`Unsupported action: ${JSON.stringify(input)}`);
}

export function apply(state, seat, actionId) {
  assertValidState(state);
  if (typeof actionId !== 'string' || actionId.length === 0) {
    throw new Error('actionId must be a non-empty string');
  }
  if (actionId === 'allin' || actionId.startsWith('bet:')) {
    throw new Error(`Use canonical action id (fold, check, call, raise:<amount>), got ${actionId}`);
  }
  const resolved = resolveAction(state, seat, actionId);
  const next = cloneState(state);
  const p = next.players[seat];

  if (resolved.type === 'fold') {
    p.folded = true;
    p.hasActed = true;
    p.actedAtBet = next.currentBet;
    next.history.push({
      type: 'fold',
      street: next.street,
      seat,
      pot: next.pot,
    });
  } else if (resolved.type === 'check') {
    p.hasActed = true;
    p.actedAtBet = next.currentBet;
    next.history.push({
      type: 'check',
      street: next.street,
      seat,
      pot: next.pot,
    });
  } else if (resolved.type === 'call') {
    const added = Math.min(p.stack, resolved.amount);
    p.stack -= added;
    p.streetBet += added;
    p.totalCommitted += added;
    p.hasActed = true;
    p.actedAtBet = next.currentBet;
    if (p.stack === 0) {
      p.allIn = true;
    }
    next.pot += added;
    next.history.push({
      type: 'call',
      street: next.street,
      seat,
      amount: added,
      toAmount: p.streetBet,
      stack: p.stack,
      pot: next.pot,
      allIn: p.allIn,
    });
  } else if (resolved.type === 'raise') {
    const prevCurrentBet = next.currentBet;
    const added = resolved.toAmount - p.streetBet;
    p.stack -= added;
    p.streetBet = resolved.toAmount;
    p.totalCommitted += added;
    p.hasActed = true;
    p.actedAtBet = resolved.toAmount;
    if (p.stack === 0) {
      p.allIn = true;
    }
    next.pot += added;

    const raiseDelta = resolved.toAmount - prevCurrentBet;
    const isFullRaise =
      prevCurrentBet === 0
        ? resolved.toAmount >= next.bigBlind
        : raiseDelta >= next.lastFullRaiseSize;

    if (isFullRaise) {
      next.lastFullRaiseSize = prevCurrentBet === 0 ? resolved.toAmount : raiseDelta;
    }
    next.currentBet = resolved.toAmount;

    next.history.push({
      type: resolved.subtype === 'bet' ? 'bet' : 'raise',
      street: next.street,
      seat,
      amount: added,
      toAmount: resolved.toAmount,
      stack: p.stack,
      pot: next.pot,
      allIn: p.allIn,
      fullRaise: isFullRaise,
    });
  }

  // Check immediate win by fold
  const notFolded = getNotFoldedPlayers(next);
  if (notFolded.length === 1) {
    finalizeHandByFold(next, notFolded[0].seat);
    return next;
  }

  // Find next player who needs to act clockwise from current seat
  const nextTurn = findNextSeatClockwise(
    next.seats,
    seat,
    (s) => playerNeedsToAct(next, s),
  );

  if (nextTurn === null) {
    advanceStreetOrFinish(next);
  } else {
    next.turn = nextTurn;
  }

  return next;
}

export function outcome(state) {
  assertValidState(state);
  if (state.phase !== 'complete' || !state.outcome) {
    return null;
  }
  return JSON.parse(JSON.stringify(state.outcome));
}

export function observe(state, seat) {
  assertValidState(state);
  if (seat !== null) {
    if (!Number.isInteger(seat) || seat < 0 || seat >= state.seats) {
      throw new RangeError(
        `observe seat must be null or integer in [0, ${state.seats - 1}], got ${seat}`,
      );
    }
  }

  const isComplete = state.phase === 'complete';
  const livePots = isComplete
    ? state.outcome.pots.map((rp) => ({
        index: rp.index,
        name: rp.name,
        label: rp.label,
        amount: rp.amount,
        eligible: rp.eligible.slice(),
      }))
    : buildPots(state.players).map((pot) => ({
        index: pot.index,
        name: pot.name,
        label: pot.label,
        amount: pot.amount,
        eligible: pot.eligible.slice(),
      }));

  const viewerPlayer = seat !== null ? state.players[seat] : null;
  const hand =
    seat === null
      ? null
      : viewerPlayer.inHand
        ? viewerPlayer.holeCards.slice()
        : [];

  let toCall = 0;
  let minRaiseTo = null;
  if (!isComplete && seat !== null && state.turn === seat) {
    const target = getEffectiveTargetBet(state, seat);
    toCall = Math.max(0, target - viewerPlayer.streetBet);
    if (playerHasRaisingRights(state, seat)) {
      const maxTo = viewerPlayer.streetBet + viewerPlayer.stack;
      minRaiseTo = Math.min(getMinFullRaiseTo(state), maxTo);
    }
  }

  const players = state.players.map((p) => {
    const isOwner = seat !== null && p.seat === seat;
    const isRevealedAtShowdown = isComplete && state.showdown && p.inHand && !p.folded;
    const canSeeCards = (isOwner && p.inHand) || isRevealedAtShowdown;
    return {
      seat: p.seat,
      stack: p.stack,
      startingStack: p.startingStack,
      streetBet: p.streetBet,
      totalCommitted: p.totalCommitted,
      inHand: p.inHand,
      eliminated: p.eliminated,
      folded: p.folded,
      allIn: p.allIn,
      hasActed: p.hasActed,
      isDealer: p.seat === state.dealer,
      isSmallBlind: p.seat === state.smallBlindSeat,
      isBigBlind: p.seat === state.bigBlindSeat,
      cardCount: p.holeCards.length,
      cards: canSeeCards ? p.holeCards.slice() : null,
      showdownHand: isRevealedAtShowdown && state.showdownHands
        ? {
            ...state.showdownHands[p.seat],
            holeCards: state.showdownHands[p.seat].holeCards.slice(),
            bestCards: state.showdownHands[p.seat].bestCards.slice(),
          }
        : null,
    };
  });

  // Sanitized history: never leaks hidden cards, burn cards, or deck state.
  const recentEvents = state.history.map((ev) => ({ ...ev }));

  const deckRemaining = state.stub.length;

  let message;
  if (isComplete) {
    message = state.outcome.reason;
  } else {
    const streetZh = STREET_LABELS_ZH[state.street] ?? state.street;
    const turnToCall =
      state.turn !== null
        ? Math.max(0, getEffectiveTargetBet(state, state.turn) - state.players[state.turn].streetBet)
        : 0;
    const boardText =
      state.board.length > 0
        ? `，公共牌 ${state.board.map(formatCardZh).join(' ')}`
        : '';
    message = `${streetZh}：轮到${state.turn}号位行动，底池 ${state.pot}${
      turnToCall > 0 ? `，需跟注 ${turnToCall}` : '，可过牌'
    }${boardText}`;
  }

  return {
    kind: HOLDEM_ID,
    version: state.version,
    rulesVersion: state.rulesVersion,
    seat,
    handNumber: state.handNumber,
    blindLevel: state.blindLevel,
    phase: state.phase,
    street: state.street,
    turn: state.turn,
    board: state.board.slice(),
    hand,
    table: {
      seats: state.seats,
      dealer: state.dealer,
      button: state.dealer,
      smallBlindSeat: state.smallBlindSeat,
      bigBlindSeat: state.bigBlindSeat,
      smallBlind: state.smallBlind,
      bigBlind: state.bigBlind,
      ante: state.ante,
      isHeadsUp: state.isHeadsUp,
      street: state.street,
      phase: state.phase,
      pot: state.pot,
      pots: livePots,
      currentBet: state.currentBet,
      lastFullRaiseSize: state.lastFullRaiseSize,
      minRaiseTo,
      toCall,
      turn: state.turn,
      deckRemaining,
      players,
    },
    recentEvents,
    outcome: isComplete ? outcome(state) : null,
    message,
  };
}

// ============================================================================
// Tournament Hooks (Single-Table Freezeout 2-7 Seats)
// ============================================================================

export function getBlindLevel(handNumber, schedule = DEFAULT_BLIND_SCHEDULE) {
  const num = assertPositiveInt(handNumber, 'handNumber');
  if (!Array.isArray(schedule) || schedule.length === 0) {
    throw new RangeError('blindSchedule must be a non-empty array');
  }
  let consumed = 0;
  for (let i = 0; i < schedule.length; i += 1) {
    const entry = schedule[i];
    const span = entry.hands;
    if (span === null || span === undefined || i === schedule.length - 1) {
      return {
        level: entry.level ?? i + 1,
        smallBlind: entry.smallBlind,
        bigBlind: entry.bigBlind,
        ante: entry.ante ?? 0,
      };
    }
    consumed += span;
    if (num <= consumed) {
      return {
        level: entry.level ?? i + 1,
        smallBlind: entry.smallBlind,
        bigBlind: entry.bigBlind,
        ante: entry.ante ?? 0,
      };
    }
  }
  const last = schedule[schedule.length - 1];
  return {
    level: last.level ?? schedule.length,
    smallBlind: last.smallBlind,
    bigBlind: last.bigBlind,
    ante: last.ante ?? 0,
  };
}

function resolveTablePositions(stacks, dealerInput, prevBigBlindSeat = null) {
  const n = stacks.length;
  const activeSeats = [];
  for (let s = 0; s < n; s += 1) {
    if (stacks[s] > 0) {
      activeSeats.push(s);
    }
  }
  const baseDealer =
    Number.isInteger(dealerInput) && dealerInput >= 0 && dealerInput < n
      ? dealerInput
      : activeSeats[0] ?? 0;

  if (activeSeats.length < MIN_SEATS) {
    const sole = activeSeats[0] ?? baseDealer;
    return {
      activeSeats,
      isHeadsUp: false,
      dealer: sole,
      button: sole,
      smallBlindSeat: null,
      bigBlindSeat: null,
      firstPreflopActor: null,
      canContinue: false,
    };
  }

  const isHeadsUp = activeSeats.length === 2;
  let dealer = baseDealer;
  let smallBlindSeat;
  let bigBlindSeat;

  if (isHeadsUp) {
    if (
      Number.isInteger(prevBigBlindSeat) &&
      prevBigBlindSeat >= 0 &&
      prevBigBlindSeat < n
    ) {
      // Poker TDA Rule 34B (2024): moving to or continuing heads-up adjusts button
      // placement so the previous big blind never posts consecutive big blinds.
      bigBlindSeat = findNextSeatClockwise(n, prevBigBlindSeat, (s) => stacks[s] > 0);
      dealer = findNextSeatClockwise(n, bigBlindSeat, (s) => stacks[s] > 0);
    } else {
      if (stacks[dealer] <= 0) {
        dealer = findNextSeatClockwise(n, dealer, (s) => stacks[s] > 0);
      }
      bigBlindSeat = findNextSeatClockwise(n, dealer, (s) => stacks[s] > 0);
    }
    smallBlindSeat = dealer;
  } else {
    smallBlindSeat = findNextSeatClockwise(n, dealer, (s) => stacks[s] > 0);
    bigBlindSeat = findNextSeatClockwise(n, smallBlindSeat, (s) => stacks[s] > 0);
  }

  const firstPreflopActor = isHeadsUp
    ? dealer
    : findNextSeatClockwise(n, bigBlindSeat, (s) => stacks[s] > 0);

  return {
    activeSeats,
    isHeadsUp,
    dealer,
    button: dealer,
    smallBlindSeat,
    bigBlindSeat,
    firstPreflopActor,
    canContinue: true,
  };
}

/**
 * Authoritative next-hand dealer & blind position calculator for tournament services.
 * Enforces Poker TDA Rule 34B (2024) when reducing from multi-way to heads-up
 * (e.g. BTN0 busts and SB1/BB2 survive -> BB2 becomes BTN/SB and SB1 becomes BB).
 */
export function computeNextHandPositions({
  prevDealer,
  prevBigBlindSeat = null,
  prevSmallBlindSeat = null,
  stacks,
} = {}) {
  if (!Array.isArray(stacks) || stacks.length < MIN_SEATS) {
    throw new RangeError('stacks must be an array of seat stacks');
  }
  const n = stacks.length;
  const activeSeats = [];
  for (let s = 0; s < n; s += 1) {
    if (stacks[s] > 0) {
      activeSeats.push(s);
    }
  }
  const baseDealer =
    Number.isInteger(prevDealer) && prevDealer >= 0 && prevDealer < n ? prevDealer : 0;

  if (activeSeats.length < MIN_SEATS) {
    const sole = activeSeats[0] ?? baseDealer;
    return {
      activeSeats,
      isHeadsUp: false,
      dealer: sole,
      button: sole,
      smallBlindSeat: null,
      bigBlindSeat: null,
      firstPreflopActor: null,
      canContinue: false,
    };
  }

  const hasPrevBB =
    Number.isInteger(prevBigBlindSeat) && prevBigBlindSeat >= 0 && prevBigBlindSeat < n;

  if (activeSeats.length === 2) {
    if (hasPrevBB) {
      return resolveTablePositions(stacks, baseDealer, prevBigBlindSeat);
    }
    const nextDealer = findNextSeatClockwise(n, baseDealer, (s) => stacks[s] > 0);
    return resolveTablePositions(stacks, nextDealer, null);
  }

  const nextDealer = findNextSeatClockwise(n, baseDealer, (s) => stacks[s] > 0);
  return resolveTablePositions(stacks, nextDealer, null);
}

export function nextDealerSeat(prevDealer, stacks, prevContext = null) {
  if (!Array.isArray(stacks) || stacks.length < MIN_SEATS) {
    throw new RangeError('stacks must be an array of seat stacks');
  }
  let prevBigBlindSeat = null;
  let prevSmallBlindSeat = null;
  if (Number.isInteger(prevContext)) {
    prevBigBlindSeat = prevContext;
  } else if (prevContext && typeof prevContext === 'object') {
    const bb = prevContext.bigBlindSeat ?? prevContext.prevBigBlindSeat;
    const sb = prevContext.smallBlindSeat ?? prevContext.prevSmallBlindSeat;
    if (Number.isInteger(bb)) prevBigBlindSeat = bb;
    if (Number.isInteger(sb)) prevSmallBlindSeat = sb;
  }
  const pos = computeNextHandPositions({
    prevDealer,
    prevBigBlindSeat,
    prevSmallBlindSeat,
    stacks,
  });
  return pos.dealer;
}

export function createTournamentState({
  seats,
  startingStack = DEFAULT_STARTING_STACK,
  stacks,
  blindSchedule = DEFAULT_BLIND_SCHEDULE,
  dealer = 0,
  id = 'holdem-freezeout',
} = {}) {
  const seatCount = seats ?? (Array.isArray(stacks) ? stacks.length : null);
  if (!Number.isInteger(seatCount) || seatCount < MIN_SEATS || seatCount > MAX_SEATS) {
    throw new RangeError(
      `Tournament seats must be an integer between ${MIN_SEATS} and ${MAX_SEATS}`,
    );
  }
  const resolvedStacks = resolveStacks(seatCount, { stacks, startingStack });
  const activeCount = resolvedStacks.filter((s) => s > 0).length;
  if (activeCount < MIN_SEATS) {
    throw new RangeError('Tournament requires at least 2 seats with positive chips');
  }
  if (!Number.isInteger(dealer) || dealer < 0 || dealer >= seatCount) {
    throw new RangeError(`Initial dealer must be in [0, ${seatCount - 1}]`);
  }

  const normalizedSchedule = blindSchedule.map((lvl, idx) => ({
    level: lvl.level ?? idx + 1,
    smallBlind: assertPositiveInt(lvl.smallBlind, `blindSchedule[${idx}].smallBlind`),
    bigBlind: assertPositiveInt(lvl.bigBlind, `blindSchedule[${idx}].bigBlind`),
    ante: lvl.ante === undefined ? 0 : assertNonNegativeInt(lvl.ante, `blindSchedule[${idx}].ante`),
    hands: lvl.hands === null || lvl.hands === undefined ? null : assertPositiveInt(lvl.hands, `blindSchedule[${idx}].hands`),
  }));

  const initialEliminations = [];
  for (let s = 0; s < seatCount; s += 1) {
    if (resolvedStacks[s] === 0) {
      initialEliminations.push({
        seat: s,
        eliminatedHand: 0,
        startingStackBeforeBust: 0,
      });
    }
  }

  const initialDealer =
    resolvedStacks[dealer] > 0 ? dealer : nextDealerSeat(dealer, resolvedStacks);
  const initialPosition = resolveTablePositions(resolvedStacks, initialDealer, null);

  return {
    id,
    game: HOLDEM_ID,
    format: 'single-table-freezeout',
    seats: seatCount,
    totalChips: resolvedStacks.reduce((a, b) => a + b, 0),
    stacks: resolvedStacks,
    handNumber: 0,
    nextDealer: initialPosition.dealer,
    nextPosition: initialPosition,
    lastDealer: null,
    lastSmallBlindSeat: null,
    lastBigBlindSeat: null,
    blindSchedule: normalizedSchedule,
    eliminations: initialEliminations,
    completedHands: [],
    finished: false,
    champion: null,
    standings: null,
  };
}

export function prepareNextHandOptions(tournamentState) {
  if (!tournamentState || tournamentState.finished) {
    return null;
  }
  const active = tournamentState.stacks.filter((s) => s > 0);
  if (active.length <= 1) {
    return null;
  }
  const handNumber = tournamentState.handNumber + 1;
  const blinds = getBlindLevel(handNumber, tournamentState.blindSchedule);
  const position =
    tournamentState.nextPosition &&
    tournamentState.nextPosition.canContinue &&
    tournamentState.stacks[tournamentState.nextPosition.dealer] > 0
      ? tournamentState.nextPosition
      : resolveTablePositions(
          tournamentState.stacks,
          tournamentState.stacks[tournamentState.nextDealer] > 0
            ? tournamentState.nextDealer
            : nextDealerSeat(
                tournamentState.nextDealer,
                tournamentState.stacks,
                tournamentState.lastBigBlindSeat,
              ),
          tournamentState.lastBigBlindSeat,
        );
  const dealer = position.dealer;

  return {
    seats: tournamentState.seats,
    position: {
      ...position,
      activeSeats: position.activeSeats.slice(),
    },
    options: {
      stacks: tournamentState.stacks.slice(),
      startingStacks: tournamentState.stacks.slice(),
      dealer,
      button: dealer,
      smallBlind: blinds.smallBlind,
      bigBlind: blinds.bigBlind,
      ante: blinds.ante,
      blinds: {
        small: blinds.smallBlind,
        big: blinds.bigBlind,
        ante: blinds.ante,
      },
      handNumber,
      blindLevel: blinds.level,
      tournament: {
        id: tournamentState.id,
        handNumber,
        blindLevel: blinds.level,
      },
    },
  };
}

export function recordHandOutcome(tournamentState, handOutcome, handNumberOverride) {
  if (!tournamentState || typeof tournamentState !== 'object') {
    throw new TypeError('Invalid tournamentState');
  }
  if (!handOutcome || !Array.isArray(handOutcome.scores)) {
    throw new TypeError('Invalid handOutcome: missing scores');
  }
  if (handOutcome.scores.length !== tournamentState.seats) {
    throw new RangeError('handOutcome.scores length does not match tournament seats');
  }

  const targetHandNumber = handNumberOverride ?? tournamentState.handNumber + 1;
  // Idempotent guard: if this hand number was already recorded, return unchanged copy.
  if (tournamentState.completedHands.some((h) => h.handNumber === targetHandNumber)) {
    return JSON.parse(JSON.stringify(tournamentState));
  }
  if (tournamentState.finished) {
    throw new Error('Tournament is already finished');
  }

  const nextTotal = handOutcome.scores.reduce((a, b) => a + b, 0);
  if (nextTotal !== tournamentState.totalChips) {
    throw new Error(
      `Chip conservation violated: expected ${tournamentState.totalChips}, got ${nextTotal}`,
    );
  }

  const prevStacks = tournamentState.stacks;
  const newStacks = handOutcome.scores.slice();
  const newlyBusted = [];
  for (let s = 0; s < tournamentState.seats; s += 1) {
    if (prevStacks[s] > 0 && newStacks[s] === 0) {
      newlyBusted.push({
        seat: s,
        eliminatedHand: targetHandNumber,
        startingStackBeforeBust: prevStacks[s],
      });
    }
  }
  // Poker TDA simultaneous-elimination ranking: when multiple players bust in the same hand,
  // the smaller starting stack is eliminated earlier (worse rank); equal stacks tie.
  newlyBusted.sort(
    (a, b) => a.startingStackBeforeBust - b.startingStackBeforeBust || a.seat - b.seat,
  );

  const eliminations = [...tournamentState.eliminations, ...newlyBusted];
  const remaining = [];
  for (let s = 0; s < tournamentState.seats; s += 1) {
    if (newStacks[s] > 0) {
      remaining.push(s);
    }
  }

  const finished = remaining.length <= 1;
  const champion = finished && remaining.length === 1 ? remaining[0] : null;
  let standings = null;

  if (finished) {
    // Build final standings from 1st to Nth, handling simultaneous bust ties accurately.
    const ranked = [];
    if (champion !== null) {
      ranked.push({
        seat: champion,
        rank: 1,
        chips: newStacks[champion],
        eliminatedHand: null,
      });
    }
    const bustOrderDesc = eliminations.slice().reverse();
    let idx = 0;
    while (idx < bustOrderDesc.length) {
      const group = [bustOrderDesc[idx]];
      let j = idx + 1;
      while (
        j < bustOrderDesc.length &&
        bustOrderDesc[j].eliminatedHand === bustOrderDesc[idx].eliminatedHand &&
        bustOrderDesc[j].startingStackBeforeBust === bustOrderDesc[idx].startingStackBeforeBust
      ) {
        group.push(bustOrderDesc[j]);
        j += 1;
      }
      const rank = ranked.length + 1;
      group.sort((a, b) => a.seat - b.seat);
      for (const item of group) {
        ranked.push({
          seat: item.seat,
          rank,
          chips: 0,
          eliminatedHand: item.eliminatedHand,
        });
      }
      idx = j;
    }
    standings = ranked;
  }

  const prevPos =
    tournamentState.nextPosition ??
    resolveTablePositions(
      prevStacks,
      tournamentState.nextDealer,
      tournamentState.lastBigBlindSeat ?? null,
    );
  const playedDealer = Number.isInteger(handOutcome.dealer)
    ? handOutcome.dealer
    : prevPos.dealer;
  const playedSmallBlindSeat = Number.isInteger(handOutcome.smallBlindSeat)
    ? handOutcome.smallBlindSeat
    : prevPos.smallBlindSeat;
  const playedBigBlindSeat = Number.isInteger(handOutcome.bigBlindSeat)
    ? handOutcome.bigBlindSeat
    : prevPos.bigBlindSeat;

  const computedNextPosition = finished
    ? null
    : computeNextHandPositions({
        prevDealer: playedDealer,
        prevSmallBlindSeat: playedSmallBlindSeat,
        prevBigBlindSeat: playedBigBlindSeat,
        stacks: newStacks,
      });

  const nextDealer = finished
    ? tournamentState.nextDealer
    : computedNextPosition.dealer;

  return {
    ...tournamentState,
    stacks: newStacks,
    handNumber: targetHandNumber,
    nextDealer,
    nextPosition: computedNextPosition,
    lastDealer: playedDealer,
    lastSmallBlindSeat: playedSmallBlindSeat,
    lastBigBlindSeat: playedBigBlindSeat,
    eliminations,
    completedHands: [
      ...tournamentState.completedHands,
      {
        handNumber: targetHandNumber,
        dealer: playedDealer,
        smallBlindSeat: playedSmallBlindSeat,
        bigBlindSeat: playedBigBlindSeat,
        nextDealer,
        winners: handOutcome.winners.slice(),
        scores: newStacks.slice(),
        reason: handOutcome.reason,
      },
    ],
    finished,
    champion,
    standings,
  };
}

export {
  FULL_DECK,
  SAMPLE_BOT_PROFILE,
  evaluateBestHand,
  evaluateFiveCards,
  buildPots,
  resolveShowdownPots,
  bot,
  botContract,
  resolveTacticAction,
  signals,
  evaluate,
};

const holdemPlugin = {
  id: HOLDEM_ID,
  title: HOLDEM_TITLE,
  category: HOLDEM_CATEGORY,
  version: HOLDEM_VERSION,
  rulesVersion: HOLDEM_RULES_VERSION,
  minSeats: MIN_SEATS,
  maxSeats: MAX_SEATS,
  publicOptions,
  botContract,
  create,
  observe,
  actors,
  legal,
  resolveAction,
  apply,
  outcome,
  bot,
  signals,
  evaluate,
  tournament: {
    DEFAULT_BLIND_SCHEDULE,
    getBlindLevel,
    computeNextHandPositions,
    nextDealerSeat,
    createTournamentState,
    prepareNextHandOptions,
    recordHandOutcome,
  },
};

export default holdemPlugin;
