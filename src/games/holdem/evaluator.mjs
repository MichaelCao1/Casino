export const SUITS = Object.freeze(['s', 'h', 'd', 'c']);
export const RANKS = Object.freeze([
  '2',
  '3',
  '4',
  '5',
  '6',
  '7',
  '8',
  '9',
  'T',
  'J',
  'Q',
  'K',
  'A',
]);

export const RANK_VALUE = Object.freeze({
  2: 2,
  3: 3,
  4: 4,
  5: 5,
  6: 6,
  7: 7,
  8: 8,
  9: 9,
  T: 10,
  J: 11,
  Q: 12,
  K: 13,
  A: 14,
});

const SUIT_SYMBOL_ZH = Object.freeze({
  s: '♠',
  h: '♥',
  d: '♦',
  c: '♣',
});

export const CATEGORY_KEYS = Object.freeze([
  'high_card',
  'one_pair',
  'two_pair',
  'three_of_a_kind',
  'straight',
  'flush',
  'full_house',
  'four_of_a_kind',
  'straight_flush',
]);

export const CATEGORY_NAMES_ZH = Object.freeze([
  '高牌',
  '一对',
  '两对',
  '三条',
  '顺子',
  '同花',
  '葫芦',
  '四条',
  '同花顺',
]);

const _indexToCard = [];
const _cardToIndex = {};
for (let r = 0; r < RANKS.length; r += 1) {
  for (let s = 0; s < SUITS.length; s += 1) {
    const code = `${RANKS[r]}${SUITS[s]}`;
    const idx = (r << 2) | s;
    _indexToCard[idx] = code;
    _cardToIndex[code] = idx;
  }
}

export const INDEX_TO_CARD = Object.freeze(_indexToCard);
export const CARD_TO_INDEX = Object.freeze(_cardToIndex);
export const FULL_DECK = Object.freeze(_indexToCard.slice());

const WHEEL_MASK = (1 << 14) | (1 << 5) | (1 << 4) | (1 << 3) | (1 << 2);

export function isValidCard(card) {
  return typeof card === 'string' && Object.prototype.hasOwnProperty.call(CARD_TO_INDEX, card);
}

export function validateDeck(deck) {
  if (!Array.isArray(deck) || deck.length !== 52) {
    throw new RangeError(`Deck must contain exactly 52 cards, got ${deck?.length}`);
  }
  const seen = new Set();
  for (let i = 0; i < 52; i += 1) {
    const c = deck[i];
    if (!isValidCard(c)) {
      throw new RangeError(`Invalid card at index ${i}: ${JSON.stringify(c)}`);
    }
    if (seen.has(c)) {
      throw new RangeError(`Duplicate card in deck: ${c}`);
    }
    seen.add(c);
  }
  return deck.slice();
}

export function formatCardZh(card) {
  if (!isValidCard(card)) {
    return String(card);
  }
  const rank = card[0] === 'T' ? '10' : card[0];
  return `${SUIT_SYMBOL_ZH[card[1]]}${rank}`;
}

function findStraightHigh(rankMask) {
  for (let high = 14; high >= 6; high -= 1) {
    const windowMask = 0x1f << (high - 4);
    if ((rankMask & windowMask) === windowMask) {
      return high;
    }
  }
  if ((rankMask & WHEEL_MASK) === WHEEL_MASK) {
    return 5;
  }
  return 0;
}

function packScore(category, k0 = 0, k1 = 0, k2 = 0, k3 = 0, k4 = 0) {
  return (category << 20) | (k0 << 16) | (k1 << 12) | (k2 << 8) | (k3 << 4) | k4;
}

/**
 * Ultra-fast exact numeric evaluator for 5, 6, or 7 cards given as indices 0..51.
 * Bit-for-bit identical scores to C(n,5) evaluation via evaluateFiveCards.
 */
export function fastEvalIndices(indices) {
  const len = indices.length;
  const counts = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
  const suitCounts = [0, 0, 0, 0];
  const suitMasks = [0, 0, 0, 0];
  let allMask = 0;

  for (let i = 0; i < len; i += 1) {
    const c = indices[i];
    const rank = (c >> 2) + 2;
    const suit = c & 3;
    const bit = 1 << rank;
    counts[rank] += 1;
    allMask |= bit;
    suitCounts[suit] += 1;
    suitMasks[suit] |= bit;
  }

  let flushSuit = -1;
  for (let s = 0; s < 4; s += 1) {
    if (suitCounts[s] >= 5) {
      flushSuit = s;
      break;
    }
  }

  // 8: Straight Flush
  if (flushSuit !== -1) {
    const sfHigh = findStraightHigh(suitMasks[flushSuit]);
    if (sfHigh > 0) {
      return packScore(8, sfHigh);
    }
  }

  let quad = 0;
  let trips1 = 0;
  let trips2 = 0;
  let pair1 = 0;
  let pair2 = 0;

  for (let r = 14; r >= 2; r -= 1) {
    const cnt = counts[r];
    if (cnt === 4) {
      quad = r;
    } else if (cnt === 3) {
      if (trips1 === 0) trips1 = r;
      else if (trips2 === 0) trips2 = r;
    } else if (cnt === 2) {
      if (pair1 === 0) pair1 = r;
      else if (pair2 === 0) pair2 = r;
    }
  }

  // 7: Four of a Kind
  if (quad > 0) {
    let kicker = 0;
    for (let r = 14; r >= 2; r -= 1) {
      if (r !== quad && counts[r] >= 1) {
        kicker = r;
        break;
      }
    }
    return packScore(7, quad, kicker);
  }

  // 6: Full House
  if (trips1 > 0 && (trips2 > 0 || pair1 > 0)) {
    const fullPair = trips2 > pair1 ? trips2 : pair1;
    return packScore(6, trips1, fullPair);
  }

  // 5: Flush
  if (flushSuit !== -1) {
    const fMask = suitMasks[flushSuit];
    let f0 = 0;
    let f1 = 0;
    let f2 = 0;
    let f3 = 0;
    let f4 = 0;
    let found = 0;
    for (let r = 14; r >= 2; r -= 1) {
      if ((fMask & (1 << r)) !== 0) {
        if (found === 0) f0 = r;
        else if (found === 1) f1 = r;
        else if (found === 2) f2 = r;
        else if (found === 3) f3 = r;
        else {
          f4 = r;
          break;
        }
        found += 1;
      }
    }
    return packScore(5, f0, f1, f2, f3, f4);
  }

  // 4: Straight
  const stHigh = findStraightHigh(allMask);
  if (stHigh > 0) {
    return packScore(4, stHigh);
  }

  // 3: Three of a Kind
  if (trips1 > 0) {
    let k0 = 0;
    let k1 = 0;
    for (let r = 14; r >= 2; r -= 1) {
      if (r !== trips1 && counts[r] >= 1) {
        if (k0 === 0) k0 = r;
        else {
          k1 = r;
          break;
        }
      }
    }
    return packScore(3, trips1, k0, k1);
  }

  // 2: Two Pair
  if (pair1 > 0 && pair2 > 0) {
    let kicker = 0;
    for (let r = 14; r >= 2; r -= 1) {
      if (r !== pair1 && r !== pair2 && counts[r] >= 1) {
        kicker = r;
        break;
      }
    }
    return packScore(2, pair1, pair2, kicker);
  }

  // 1: One Pair
  if (pair1 > 0) {
    let k0 = 0;
    let k1 = 0;
    let k2 = 0;
    for (let r = 14; r >= 2; r -= 1) {
      if (r !== pair1 && counts[r] >= 1) {
        if (k0 === 0) k0 = r;
        else if (k1 === 0) k1 = r;
        else {
          k2 = r;
          break;
        }
      }
    }
    return packScore(1, pair1, k0, k1, k2);
  }

  // 0: High Card
  let h0 = 0;
  let h1 = 0;
  let h2 = 0;
  let h3 = 0;
  let h4 = 0;
  let found = 0;
  for (let r = 14; r >= 2; r -= 1) {
    if ((allMask & (1 << r)) !== 0) {
      if (found === 0) h0 = r;
      else if (found === 1) h1 = r;
      else if (found === 2) h2 = r;
      else if (found === 3) h3 = r;
      else {
        h4 = r;
        break;
      }
      found += 1;
    }
  }
  return packScore(0, h0, h1, h2, h3, h4);
}

/**
 * Exact evaluation of a 5-card hand with canonical sorted cards and Chinese category name.
 */
export function evaluateFiveCards(cards5) {
  if (!Array.isArray(cards5) || cards5.length !== 5) {
    throw new RangeError(`evaluateFiveCards expects 5 cards, got ${cards5?.length}`);
  }
  const seen = new Set();
  const parsed = cards5.map((code) => {
    if (!isValidCard(code)) {
      throw new RangeError(`Invalid card: ${JSON.stringify(code)}`);
    }
    if (seen.has(code)) {
      throw new RangeError(`Duplicate card in 5-card hand: ${code}`);
    }
    seen.add(code);
    return {
      code,
      rank: RANK_VALUE[code[0]],
      suit: code[1],
    };
  });

  const isFlush = parsed.every((c) => c.suit === parsed[0].suit);
  const countsMap = new Map();
  let rankMask = 0;
  for (const c of parsed) {
    countsMap.set(c.rank, (countsMap.get(c.rank) ?? 0) + 1);
    rankMask |= 1 << c.rank;
  }

  const straightHigh = findStraightHigh(rankMask);
  const groups = Array.from(countsMap.entries()).sort((a, b) => b[1] - a[1] || b[0] - a[0]);

  let category;
  let kickers;
  let sortedCards;

  if (isFlush && straightHigh > 0) {
    category = 8;
    kickers = [straightHigh];
    sortedCards = sortStraightCards(parsed, straightHigh);
  } else if (groups[0][1] === 4) {
    category = 7;
    kickers = [groups[0][0], groups[1][0]];
    sortedCards = sortByGroups(parsed, groups);
  } else if (groups[0][1] === 3 && groups[1][1] === 2) {
    category = 6;
    kickers = [groups[0][0], groups[1][0]];
    sortedCards = sortByGroups(parsed, groups);
  } else if (isFlush) {
    category = 5;
    sortedCards = parsed.slice().sort((a, b) => b.rank - a.rank).map((c) => c.code);
    kickers = parsed.map((c) => c.rank).sort((a, b) => b - a);
  } else if (straightHigh > 0) {
    category = 4;
    kickers = [straightHigh];
    sortedCards = sortStraightCards(parsed, straightHigh);
  } else if (groups[0][1] === 3) {
    category = 3;
    kickers = [groups[0][0], groups[1][0], groups[2][0]];
    sortedCards = sortByGroups(parsed, groups);
  } else if (groups[0][1] === 2 && groups[1][1] === 2) {
    category = 2;
    kickers = [groups[0][0], groups[1][0], groups[2][0]];
    sortedCards = sortByGroups(parsed, groups);
  } else if (groups[0][1] === 2) {
    category = 1;
    kickers = [groups[0][0], groups[1][0], groups[2][0], groups[3][0]];
    sortedCards = sortByGroups(parsed, groups);
  } else {
    category = 0;
    sortedCards = parsed.slice().sort((a, b) => b.rank - a.rank).map((c) => c.code);
    kickers = parsed.map((c) => c.rank).sort((a, b) => b - a);
  }

  const score = packScore(
    category,
    kickers[0] ?? 0,
    kickers[1] ?? 0,
    kickers[2] ?? 0,
    kickers[3] ?? 0,
    kickers[4] ?? 0,
  );
  const isRoyal = category === 8 && straightHigh === 14;

  return {
    score,
    category,
    categoryKey: isRoyal ? 'royal_flush' : CATEGORY_KEYS[category],
    categoryName: isRoyal ? '皇家同花顺' : CATEGORY_NAMES_ZH[category],
    kickers,
    cards: sortedCards,
  };
}

function sortStraightCards(parsed, straightHigh) {
  if (straightHigh === 5) {
    // Wheel A-2-3-4-5 ordered 5,4,3,2,A
    const order = [5, 4, 3, 2, 14];
    return order.map((r) => parsed.find((c) => c.rank === r).code);
  }
  return parsed
    .slice()
    .sort((a, b) => b.rank - a.rank)
    .map((c) => c.code);
}

function sortByGroups(parsed, groups) {
  const rankPriority = new Map();
  groups.forEach(([rank], idx) => rankPriority.set(rank, idx));
  return parsed
    .slice()
    .sort((a, b) => rankPriority.get(a.rank) - rankPriority.get(b.rank) || b.rank - a.rank)
    .map((c) => c.code);
}

/**
 * Exact N-choose-5 evaluator (supports 5, 6, or 7 cards, e.g., 7 choose 5 = 21 combinations).
 */
export function evaluateBestHand(cards) {
  if (!Array.isArray(cards) || cards.length < 5 || cards.length > 7) {
    throw new RangeError(`evaluateBestHand expects 5 to 7 cards, got ${cards?.length}`);
  }
  const seen = new Set();
  for (const c of cards) {
    if (!isValidCard(c)) {
      throw new RangeError(`Invalid card: ${JSON.stringify(c)}`);
    }
    if (seen.has(c)) {
      throw new RangeError(`Duplicate card in hand: ${c}`);
    }
    seen.add(c);
  }

  const n = cards.length;
  let best = null;
  for (let i = 0; i < n - 4; i += 1) {
    for (let j = i + 1; j < n - 3; j += 1) {
      for (let k = j + 1; k < n - 2; k += 1) {
        for (let l = k + 1; l < n - 1; l += 1) {
          for (let m = l + 1; m < n; m += 1) {
            const candidate = evaluateFiveCards([
              cards[i],
              cards[j],
              cards[k],
              cards[l],
              cards[m],
            ]);
            if (!best || candidate.score > best.score) {
              best = candidate;
            }
          }
        }
      }
    }
  }

  return {
    score: best.score,
    category: best.category,
    categoryKey: best.categoryKey,
    categoryName: best.categoryName,
    kickers: best.kickers,
    bestCards: best.cards,
  };
}

/**
 * Analytical preflop strength score normalized to [0, 1] (Chen formula basis).
 */
export function preflopHandStrength(holeCards) {
  if (!Array.isArray(holeCards) || holeCards.length !== 2) {
    return 0.5;
  }
  const [c1, c2] = holeCards;
  if (!isValidCard(c1) || !isValidCard(c2)) {
    return 0.5;
  }
  const r1 = RANK_VALUE[c1[0]];
  const r2 = RANK_VALUE[c2[0]];
  const high = Math.max(r1, r2);
  const low = Math.min(r1, r2);
  const suited = c1[1] === c2[1];
  const pair = r1 === r2;

  function baseRankScore(r) {
    if (r === 14) return 10;
    if (r === 13) return 8;
    if (r === 12) return 7;
    if (r === 11) return 6;
    return r / 2;
  }

  let chen = baseRankScore(high);
  if (pair) {
    chen = Math.max(5, chen * 2);
  }
  if (suited) {
    chen += 2;
  }
  const gap = high - low - 1;
  if (!pair) {
    if (gap === 1) chen -= 1;
    else if (gap === 2) chen -= 2;
    else if (gap === 3) chen -= 4;
    else if (gap >= 4) chen -= 5;

    if (gap <= 1 && high < 12) {
      chen += 1;
    }
  }

  // Chen typically ranges from -1 (72o) to 20 (AA). Normalize cleanly into [0.05, 1.0].
  const normalized = (chen + 2) / 22;
  return Math.max(0.05, Math.min(1, Number(normalized.toFixed(4))));
}

/**
 * Visible-information hand & board feature extractor (strictly uses own holeCards + revealed board).
 */
export function analyzeHandAndBoard(holeCards, board = []) {
  const hasHole = Array.isArray(holeCards) && holeCards.length === 2;
  const r1 = hasHole ? RANK_VALUE[holeCards[0][0]] : 0;
  const r2 = hasHole ? RANK_VALUE[holeCards[1][0]] : 0;
  const highCardRank = Math.max(r1, r2);
  const lowCardRank = Math.min(r1, r2);
  const isPocketPair = hasHole && r1 === r2 ? 1 : 0;
  const isSuited = hasHole && holeCards[0][1] === holeCards[1][1] ? 1 : 0;
  const rankGap = hasHole ? Math.abs(r1 - r2) : 99;
  const isConnected =
    hasHole && (rankGap <= 2 || (highCardRank === 14 && lowCardRank <= 3)) ? 1 : 0;
  const preflopStrength = hasHole ? preflopHandStrength(holeCards) : 0.5;

  // Board texture
  const boardRankCounts = new Map();
  const boardSuitCounts = { s: 0, h: 0, d: 0, c: 0 };
  let boardRankMask = 0;
  for (const c of board) {
    const r = RANK_VALUE[c[0]];
    boardRankCounts.set(r, (boardRankCounts.get(r) ?? 0) + 1);
    boardSuitCounts[c[1]] += 1;
    boardRankMask |= 1 << r;
  }
  const boardPaired = Array.from(boardRankCounts.values()).some((cnt) => cnt >= 2) ? 1 : 0;
  const boardFlushThreat = Math.max(
    boardSuitCounts.s,
    boardSuitCounts.h,
    boardSuitCounts.d,
    boardSuitCounts.c,
  );

  let boardConnectedness = 0;
  if (board.length >= 3) {
    for (let high = 14; high >= 5; high -= 1) {
      const mask = high === 5 ? WHEEL_MASK : 0x1f << (high - 4);
      const overlap = popcount(boardRankMask & mask);
      if (overlap >= 3) {
        boardConnectedness = Math.max(boardConnectedness, overlap / 5);
      }
    }
  }
  const boardWetness =
    board.length < 3
      ? 0
      : Math.min(
          1,
          Number(
            (
              (boardFlushThreat >= 3 ? 0.45 : boardFlushThreat === 2 ? 0.2 : 0) +
              boardConnectedness * 0.55 +
              (boardPaired ? 0.1 : 0)
            ).toFixed(4),
          ),
        );

  let madeCategory = isPocketPair ? 1 : 0;
  let hasFlushDraw = 0;
  let hasStraightDraw = 0;

  if (hasHole && board.length >= 3) {
    const allCards = [...holeCards, ...board];
    const evalRes = evaluateBestHand(allCards);
    madeCategory = evalRes.category;

    if (board.length < 5) {
      // Flush draw: exactly 4 cards of a suit using >= 1 hole card, not yet a made flush
      if (madeCategory < 5) {
        for (const s of SUITS) {
          const totalS = allCards.filter((c) => c[1] === s).length;
          const holeS = holeCards.filter((c) => c[1] === s).length;
          if (totalS === 4 && holeS >= 1) {
            hasFlushDraw = 1;
            break;
          }
        }
      }

      // Straight draw: adding one rank completes a straight not already made on board alone
      if (madeCategory < 4) {
        let allMask = boardRankMask | (1 << r1) | (1 << r2);
        let outs = 0;
        for (let addRank = 2; addRank <= 14; addRank += 1) {
          if ((allMask & (1 << addRank)) !== 0) continue;
          const withAdd = allMask | (1 << addRank);
          const boardWithAdd = boardRankMask | (1 << addRank);
          if (findStraightHigh(withAdd) > findStraightHigh(boardWithAdd)) {
            outs += 1;
          }
        }
        if (outs >= 1) {
          hasStraightDraw = 1;
        }
      }
    }
  }

  return {
    madeCategory,
    hasFlushDraw,
    hasStraightDraw,
    boardPaired,
    boardFlushThreat,
    boardWetness,
    isPocketPair,
    isSuited,
    isConnected,
    highCardRank,
    lowCardRank,
    preflopStrength,
  };
}

function popcount(x) {
  let v = x;
  let c = 0;
  while (v !== 0) {
    v &= v - 1;
    c += 1;
  }
  return c;
}
