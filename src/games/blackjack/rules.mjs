/**
 * Classic 6-Deck S17 Blackjack — Core Constants, Card Logic, PRNG, and Validation.
 * Pure ESM, zero external dependencies, deterministic & JSON-serializable.
 */

export const GAME_ID = 'blackjack';
export const GAME_TITLE = '二十一点';
export const GAME_CATEGORY = 'cards';
export const GAME_VERSION = '1.0.0';
export const MIN_SEATS = 1;
export const MAX_SEATS = 7;

export const MAX_HANDS_PER_SEAT = 4; // Up to 3 splits per round
export const MAX_SESSION_HANDS = 200;
export const MAX_SAFE_CHIPS = 1_000_000_000;

export const SUITS = Object.freeze(['S', 'H', 'D', 'C']);
export const SUIT_SYMBOLS = Object.freeze({
  S: '♠',
  H: '♥',
  D: '♦',
  C: '♣',
});

export const RANKS = Object.freeze([
  'A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K',
]);

export const DEFAULT_OPTIONS = Object.freeze({
  hands: 10,
  startingChips: 1000,
  minBet: 10,
  maxBet: 200,
  decks: 6,
  penetration: 0.75,
});

/**
 * Publicly safe numeric options exposed to untrusted match-creation callers.
 * Trusted per-seat stack overrides (`startingStacks` / `stacks`) are respected
 * at `create()` for tournaments and server callers, but intentionally excluded here.
 */
export const PUBLIC_OPTIONS = Object.freeze([
  'hands',
  'maxHands',
  'rounds',
  'startingChips',
  'minBet',
  'maxBet',
  'decks',
  'penetration',
]);

export const RESULT_LABELS = Object.freeze({
  blackjack: '天然21胜',
  win: '胜',
  push: '平局',
  lose: '负',
  bust: '爆牌负',
});

export const SEAT_RESULT_LABELS = Object.freeze({
  win: '胜',
  loss: '负',
  draw: '平',
});

export const BOT_CONTRACT = Object.freeze({
  signals: Object.freeze([
    'isBetting',
    'isPlaying',
    'handValue',
    'isSoft',
    'handCards',
    'isPair',
    'pairValue',
    'dealerUpValue',
    'canDouble',
    'canSplit',
    'fromSplit',
    'chips',
    'currentBet',
    'minBet',
    'maxBet',
    'handsRemaining',
    'trueCount',
    'runningCount',
    'shoePenetration',
    'chipLead',
    'bustRisk',
  ]),
  actions: Object.freeze([
    'bet_min',
    'bet_2x',
    'bet_5x',
    'bet_10x',
    'bet_max',
    'hit',
    'stand',
    'double',
    'split',
  ]),
  signalLabels: Object.freeze({
    isBetting: '是否处于下注阶段',
    isPlaying: '是否处于行牌阶段',
    handValue: '当前手牌点数',
    isSoft: '当前是否为软牌（含按11计的A）',
    handCards: '当前手牌张数',
    isPair: '是否为可分对子（同点数两张）',
    pairValue: '对子单牌点数（A为11）',
    dealerUpValue: '庄家明牌点数（A为11）',
    canDouble: '当前是否可加倍',
    canSplit: '当前是否可分牌',
    fromSplit: '当前手牌是否来自分牌',
    chips: '当前剩余可用筹码',
    currentBet: '当前手牌已下注额',
    minBet: '牌桌最低下注额',
    maxBet: '牌桌最高下注额',
    handsRemaining: '剩余局数（含本手）',
    trueCount: '公开牌面 Hi-Lo 真数',
    runningCount: '公开牌面 Hi-Lo 流水数',
    shoePenetration: '牌靴已发比例',
    chipLead: '相对领先对手（或初始筹码）的筹码差',
    bustRisk: '要牌一次立即爆牌的公开余牌概率',
  }),
  actionLabels: Object.freeze({
    bet_min: '底注',
    bet_2x: '2倍注',
    bet_5x: '5倍注',
    bet_10x: '10倍注',
    bet_max: '满注',
    hit: '要牌',
    stand: '停牌',
    double: '加倍',
    split: '分牌',
  }),
});

export function round2(n) {
  return Math.round(n * 100) / 100;
}

export function round3(n) {
  return Math.round(n * 1000) / 1000;
}

export function round4(n) {
  return Math.round(n * 10000) / 10000;
}

/**
 * Classifies a seat's overall result against the dealer from actual net chips.
 * Returns strictly `'win'`, `'loss'`, or `'draw'`.
 */
export function classifySeatNetResult(net) {
  const rounded = round2(net);
  if (rounded > 0) return 'win';
  if (rounded < 0) return 'loss';
  return 'draw';
}

/**
 * Pip point value of a card rank (Ace = 11, 10/J/Q/K = 10, 2..9 = face value).
 */
export function cardPointValue(rank) {
  if (rank === 'A') return 11;
  if (rank === 'K' || rank === 'Q' || rank === 'J' || rank === '10') return 10;
  return Number(rank);
}

/**
 * Numeric bucket 1..10 for EV DP math (Ace = 1, 2..9 = 2..9, 10/J/Q/K = 10).
 */
export function cardValueBucket(rank) {
  if (rank === 'A') return 1;
  if (rank === 'K' || rank === 'Q' || rank === 'J' || rank === '10') return 10;
  return Number(rank);
}

/**
 * Standard Hi-Lo card counting delta: 2-6 => +1, 7-9 => 0, 10/J/Q/K/A => -1.
 */
export function hiloDelta(rank) {
  const v = cardValueBucket(rank);
  if (v >= 2 && v <= 6) return 1;
  if (v >= 7 && v <= 9) return 0;
  return -1;
}

export function formatCardLabel(card) {
  return `${SUIT_SYMBOLS[card.suit] ?? card.suit}${card.rank}`;
}

export function publicCard(card) {
  return {
    id: card.id,
    deck: card.deck,
    suit: card.suit,
    rank: card.rank,
    value: cardPointValue(card.rank),
    label: formatCardLabel(card),
  };
}

/**
 * Builds an unshuffled multi-deck shoe with unique per-card entity IDs.
 */
export function createFreshShoe(decks = DEFAULT_OPTIONS.decks) {
  const cards = [];
  for (let deck = 0; deck < decks; deck += 1) {
    for (const suit of SUITS) {
      for (const rank of RANKS) {
        cards.push({
          id: `d${deck}-${suit}-${rank}`,
          deck,
          suit,
          rank,
        });
      }
    }
  }
  return cards;
}

/**
 * Evaluates a blackjack hand with exact multi-Ace handling.
 * A 2-card 21 after splitting is regular 21 (isBlackjack = false), NOT a 3:2 natural.
 */
export function evaluateHand(cards, fromSplit = false) {
  let total = 0;
  let acesAsEleven = 0;
  let hardSum = 0;

  for (const card of cards) {
    if (card.rank === 'A') {
      total += 11;
      acesAsEleven += 1;
      hardSum += 1;
    } else {
      const val = cardPointValue(card.rank);
      total += val;
      hardSum += val;
    }
  }

  while (total > 21 && acesAsEleven > 0) {
    total -= 10;
    acesAsEleven -= 1;
  }

  const isBust = total > 21;
  const isSoft = !isBust && acesAsEleven > 0;
  const isBlackjack = !fromSplit && cards.length === 2 && total === 21;

  return {
    total,
    isSoft,
    isBust,
    isBlackjack,
    hardSum,
  };
}

/**
 * Classic casino blackjack allows splitting any two cards of equal point value
 * (including 10-J, Q-K, A-A, etc.).
 */
export function canSplitCards(cards) {
  if (!Array.isArray(cards) || cards.length !== 2) return false;
  return cardPointValue(cards[0].rank) === cardPointValue(cards[1].rank);
}

/**
 * Resolves the authority-supplied dedicated `'deal'` random fork when `rng.forDomain`
 * is provided (matching `src/server/random.mjs` domain isolation), falling back to
 * `rng` only for plain `{ int, shuffle }` test harnesses without `forDomain`.
 * Never falls back to unscoped `rng.int` (`'game'` domain) when `forDomain` exists.
 */
export function resolveDealRng(rng) {
  if (!rng || typeof rng !== 'object') {
    throw new Error('Invalid rng: expected object with int(n) and shuffle(array), or forDomain("deal")');
  }
  const dealRng = typeof rng.forDomain === 'function' ? rng.forDomain('deal') : rng;
  if (!dealRng || typeof dealRng.int !== 'function' || typeof dealRng.shuffle !== 'function') {
    throw new Error('Invalid deal rng: expected object with int(n) and shuffle(array)');
  }
  return dealRng;
}

/**
 * Extracts a 128-bit JSON-serializable private PRNG state [a, b, c, d] from the
 * dedicated deal random fork (`resolveDealRng(rng)`).
 * Uses only `dealRng.int(0x10000)` so any valid unbiased `int(n)` stream works safely
 * without ever touching unscoped `'game'` or `'bot'` RNG domains.
 */
export function createPrngFromRng(dealRng) {
  if (!dealRng || typeof dealRng.int !== 'function') {
    throw new Error('Invalid deal rng: expected int(n) function');
  }
  const words = [];
  for (let i = 0; i < 4; i += 1) {
    const hi = dealRng.int(0x10000);
    const lo = dealRng.int(0x10000);
    if (
      !Number.isInteger(hi) || hi < 0 || hi >= 0x10000
      || !Number.isInteger(lo) || lo < 0 || lo >= 0x10000
    ) {
      throw new RangeError('Invalid deal rng.int(0x10000) return value');
    }
    words.push((((hi << 16) | lo) >>> 0));
  }
  // Guard against degenerate all-zero seed from simplistic test mocks
  if (words[0] === 0 && words[1] === 0 && words[2] === 0 && words[3] === 0) {
    words[0] = 0x9e3779b9;
    words[1] = 0x85ebca6b;
    words[2] = 0xc2b2ae35;
    words[3] = 1;
  }
  // Warm up sfc32 state so even low-entropy mock seeds diffuse across all 4 words
  let cur = words;
  for (let i = 0; i < 12; i += 1) {
    cur = nextU32(cur).prng;
  }
  return cur;
}

/**
 * Pure sfc32 step returning { value: uint32, prng: [a,b,c,d] }.
 */
function nextU32(prng) {
  let a = prng[0] >>> 0;
  let b = prng[1] >>> 0;
  let c = prng[2] >>> 0;
  let d = prng[3] >>> 0;
  const t = (a + b) | 0;
  a = b ^ (b >>> 9);
  b = (c + (c << 3)) | 0;
  c = (c << 21) | (c >>> 11);
  d = (d + 1) | 0;
  const out = (t + d) | 0;
  c = (c + out) | 0;
  return {
    value: out >>> 0,
    prng: [a >>> 0, b >>> 0, c >>> 0, d >>> 0],
  };
}

/**
 * Unbiased rejection-sampled integer in [0, n) using the private PRNG stream.
 */
function nextInt(prng, n) {
  if (n <= 1) return { value: 0, prng: prng.slice() };
  const range = 0x100000000;
  const limit = range - (range % n);
  let cur = prng;
  while (true) {
    const step = nextU32(cur);
    cur = step.prng;
    if (step.value < limit) {
      return { value: step.value % n, prng: cur };
    }
  }
}

/**
 * Pure unbiased Fisher-Yates shuffle returning a NEW array and updated PRNG state.
 */
export function shuffleWithPrng(items, prng) {
  const arr = items.slice();
  let cur = prng.slice();
  for (let i = arr.length - 1; i > 0; i -= 1) {
    const step = nextInt(cur, i + 1);
    cur = step.prng;
    const j = step.value;
    const tmp = arr[i];
    arr[i] = arr[j];
    arr[j] = tmp;
  }
  return { items: arr, prng: cur };
}

/**
 * Validates seat count and public options, normalizing tournament stack configurations.
 */
export function validateAndNormalizeOptions(seats, rawOptions) {
  if (!Number.isInteger(seats) || seats < MIN_SEATS || seats > MAX_SEATS) {
    throw new Error(`Invalid seats: expected integer in [${MIN_SEATS}, ${MAX_SEATS}], got ${seats}`);
  }

  const opts = rawOptions == null ? {} : rawOptions;
  if (typeof opts !== 'object' || Array.isArray(opts)) {
    throw new Error('Invalid options: expected plain object');
  }

  const handsRaw = opts.hands !== undefined
    ? opts.hands
    : (opts.maxHands !== undefined
      ? opts.maxHands
      : (opts.rounds !== undefined ? opts.rounds : DEFAULT_OPTIONS.hands));
  if (!Number.isInteger(handsRaw) || handsRaw < 1 || handsRaw > MAX_SESSION_HANDS) {
    throw new Error(`Invalid hands option: expected integer in [1, ${MAX_SESSION_HANDS}], got ${handsRaw}`);
  }

  const decks = opts.decks !== undefined ? opts.decks : DEFAULT_OPTIONS.decks;
  if (!Number.isInteger(decks) || decks < 1 || decks > 8) {
    throw new Error(`Invalid decks option: expected integer in [1, 8], got ${decks}`);
  }

  const penetration = opts.penetration !== undefined ? opts.penetration : DEFAULT_OPTIONS.penetration;
  if (typeof penetration !== 'number' || !Number.isFinite(penetration) || penetration < 0.2 || penetration > 0.9) {
    throw new Error(`Invalid penetration option: expected number in [0.2, 0.9], got ${penetration}`);
  }

  const minBet = opts.minBet !== undefined ? opts.minBet : DEFAULT_OPTIONS.minBet;
  if (!Number.isInteger(minBet) || minBet < 1 || minBet > MAX_SAFE_CHIPS) {
    throw new Error(`Invalid minBet option: expected integer in [1, ${MAX_SAFE_CHIPS}], got ${minBet}`);
  }

  const defaultMaxBet = Math.min(MAX_SAFE_CHIPS, Math.max(DEFAULT_OPTIONS.maxBet, minBet * 20));
  const maxBet = opts.maxBet !== undefined ? opts.maxBet : defaultMaxBet;
  if (!Number.isInteger(maxBet) || maxBet < minBet || maxBet > MAX_SAFE_CHIPS) {
    throw new Error(`Invalid maxBet option: expected integer in [${minBet}, ${MAX_SAFE_CHIPS}], got ${maxBet}`);
  }

  // Starting stacks priority: trusted startingStacks > trusted stacks > public startingChips > default
  let startingStacks;
  if (opts.startingStacks !== undefined || opts.stacks !== undefined) {
    const stackInput = opts.startingStacks !== undefined ? opts.startingStacks : opts.stacks;
    if (Array.isArray(stackInput)) {
      if (stackInput.length !== seats) {
        throw new Error(`Invalid startingStacks length: expected ${seats}, got ${stackInput.length}`);
      }
      startingStacks = stackInput.map((val, idx) => {
        if (typeof val !== 'number' || !Number.isFinite(val) || val < 0 || val > MAX_SAFE_CHIPS) {
          throw new Error(`Invalid stack at seat ${idx}: expected finite number in [0, ${MAX_SAFE_CHIPS}], got ${val}`);
        }
        return round2(val);
      });
    } else if (typeof stackInput === 'number' && Number.isFinite(stackInput) && stackInput >= 0 && stackInput <= MAX_SAFE_CHIPS) {
      const unified = round2(stackInput);
      startingStacks = Array.from({ length: seats }, () => unified);
    } else if (stackInput && typeof stackInput === 'object') {
      startingStacks = [];
      for (let i = 0; i < seats; i += 1) {
        const key = String(i);
        if (!Object.prototype.hasOwnProperty.call(stackInput, key)) {
          throw new Error(`Invalid startingStacks/stacks map: missing seat ${i}`);
        }
        const val = stackInput[key];
        if (typeof val !== 'number' || !Number.isFinite(val) || val < 0 || val > MAX_SAFE_CHIPS) {
          throw new Error(`Invalid stack at seat ${i}: expected finite number in [0, ${MAX_SAFE_CHIPS}], got ${val}`);
        }
        startingStacks.push(round2(val));
      }
    } else {
      throw new Error('Invalid startingStacks/stacks option');
    }
  } else {
    const chipsInput = opts.startingChips !== undefined
      ? opts.startingChips
      : DEFAULT_OPTIONS.startingChips;
    if (typeof chipsInput !== 'number' || !Number.isFinite(chipsInput) || chipsInput < 0 || chipsInput > MAX_SAFE_CHIPS) {
      throw new Error(`Invalid startingChips option: expected finite number in [0, ${MAX_SAFE_CHIPS}], got ${chipsInput}`);
    }
    const unified = round2(chipsInput);
    startingStacks = Array.from({ length: seats }, () => unified);
  }

  return {
    hands: handsRaw,
    decks,
    penetration,
    minBet,
    maxBet,
    startingStacks,
  };
}

/**
 * Generates strictly ordered, deduplicated canonical betting actions for a seat.
 *
 * Small-stack clamp & all-in behavior:
 * - Eliminated seats (`chips <= 0`) have no legal betting actions (`[]`).
 * - When `0 < chips < minBet`, the opening wager clamps to the seat's full
 *   remaining stack as a single all-in action (`bet_min`, `allIn: true`, `clamped: true`).
 * - When `minBet <= chips < maxBet`, higher bet tiers `>= chips` are omitted and
 *   `bet_max` clamps to the full remaining stack (`allIn: true`, `clamped: true`).
 */
export function computeLegalBetActions(chips, minBet, maxBet) {
  const available = round2(chips);
  if (!Number.isFinite(available) || available <= 0) return [];

  const maxAllowed = round2(Math.min(maxBet, available));
  if (maxAllowed <= 0) return [];

  if (maxAllowed < minBet) {
    return [
      {
        id: 'bet_min',
        label: `全下 ${maxAllowed}`,
        kind: 'bet',
        amount: maxAllowed,
        allIn: true,
        clamped: true,
        description: `可用筹码 ${maxAllowed} 低于最低下注 ${minBet}，按剩余筹码全下`,
      },
    ];
  }

  const minIsAllIn = maxAllowed === minBet && available === minBet;
  const actions = [
    {
      id: 'bet_min',
      label: minIsAllIn ? `全下 ${minBet}` : `底注 ${minBet}`,
      kind: 'bet',
      amount: minBet,
      allIn: minIsAllIn,
      clamped: false,
      description: minIsAllIn
        ? `将剩余 ${minBet} 筹码全部作为底注下注`
        : `下注最低额 ${minBet} 筹码`,
    },
  ];

  let lastAmount = minBet;
  const tiers = [
    ['bet_2x', '2倍注', minBet * 2],
    ['bet_5x', '5倍注', minBet * 5],
    ['bet_10x', '10倍注', minBet * 10],
  ];

  for (const [id, title, amt] of tiers) {
    if (amt > lastAmount && amt < maxAllowed) {
      actions.push({
        id,
        label: `${title} ${amt}`,
        kind: 'bet',
        amount: amt,
        allIn: false,
        clamped: false,
        description: `下注 ${amt} 筹码`,
      });
      lastAmount = amt;
    }
  }

  if (maxAllowed > lastAmount) {
    const isAllIn = maxAllowed === available;
    const isClamped = available < maxBet;
    actions.push({
      id: 'bet_max',
      label: `${isAllIn ? '全下' : '满注'} ${maxAllowed}`,
      kind: 'bet',
      amount: maxAllowed,
      allIn: isAllIn,
      clamped: isClamped,
      description: isAllIn
        ? `将可用筹码 ${maxAllowed} 全部下注`
        : `下注最高额 ${maxAllowed} 筹码`,
    });
  }

  return actions;
}

/**
 * Computes strictly public card statistics from publicly revealed cards ONLY.
 * Never touches undealt shoe cards or the dealer's unrevealed hole card.
 */
export function computePublicShoeStats(decks, shoeLength, discard, players, dealer) {
  const totalCards = decks * 52;
  const seenValueCounts = {
    1: 0, 2: 0, 3: 0, 4: 0, 5: 0, 6: 0, 7: 0, 8: 0, 9: 0, 10: 0,
  };

  let seenCount = 0;
  let runningCount = 0;

  const recordVisible = (card) => {
    const bucket = cardValueBucket(card.rank);
    seenValueCounts[bucket] += 1;
    seenCount += 1;
    runningCount += hiloDelta(card.rank);
  };

  // Discarded cards from completed hands in the current shoe were all revealed at showdown
  for (const card of discard) {
    recordVisible(card);
  }

  // All player cards are dealt face-up in classic 6-deck shoe blackjack
  for (const player of players) {
    for (const hand of player.hands) {
      for (const card of hand.cards) {
        recordVisible(card);
      }
    }
  }

  // Dealer cards: ONLY upcard if hole card is hidden; all cards once revealed
  if (dealer.revealed) {
    for (const card of dealer.cards) {
      recordVisible(card);
    }
  } else if (dealer.cards.length > 0) {
    recordVisible(dealer.cards[0]);
  }

  const unseenValueCounts = {};
  for (let v = 1; v <= 10; v += 1) {
    const fullCount = v === 10 ? 16 * decks : 4 * decks;
    unseenValueCounts[v] = Math.max(0, fullCount - seenValueCounts[v]);
  }

  const unseenCount = Math.max(0, totalCards - seenCount);
  const decksRemaining = Math.max(0.5, unseenCount / 52);
  const trueCount = round2(runningCount / decksRemaining);

  return {
    seenCount,
    unseenCount,
    runningCount,
    trueCount,
    seenValueCounts,
    unseenValueCounts,
    penetration: round3((totalCards - shoeLength) / totalCards),
  };
}
