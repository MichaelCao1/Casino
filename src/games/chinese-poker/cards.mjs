/**
 * 十三水（十三点）牌组、编码与纯确定性辅助工具。
 * 标准 52 张扑克牌（无大小王），规范牌 ID 为 "<点数><花色>"（例如 "AS", "TD", "2C"）。
 */

export const RANKS = Object.freeze(['2', '3', '4', '5', '6', '7', '8', '9', 'T', 'J', 'Q', 'K', 'A']);
export const SUITS = Object.freeze(['S', 'H', 'C', 'D']);

export const RANK_VALUES = Object.freeze({
  '2': 2,
  '3': 3,
  '4': 4,
  '5': 5,
  '6': 6,
  '7': 7,
  '8': 8,
  '9': 9,
  T: 10,
  J: 11,
  Q: 12,
  K: 13,
  A: 14,
});

export const VALUE_TO_RANK = Object.freeze({
  2: '2',
  3: '3',
  4: '4',
  5: '5',
  6: '6',
  7: '7',
  8: '8',
  9: '9',
  10: 'T',
  11: 'J',
  12: 'Q',
  13: 'K',
  14: 'A',
});

export const VALUE_TO_DISPLAY = Object.freeze({
  2: '2',
  3: '3',
  4: '4',
  5: '5',
  6: '6',
  7: '7',
  8: '8',
  9: '9',
  10: '10',
  11: 'J',
  12: 'Q',
  13: 'K',
  14: 'A',
});

/** 仅用于牌面展示与规范排序，不参与牌型大小比较（十三水同点不同花为和墩）。 */
export const SUIT_ORDER = Object.freeze({
  S: 3,
  H: 2,
  C: 1,
  D: 0,
});

export const SUIT_INDEX = Object.freeze({
  S: 0,
  H: 1,
  C: 2,
  D: 3,
});

export const SUIT_SYMBOLS = Object.freeze({
  S: '♠',
  H: '♥',
  C: '♣',
  D: '♦',
});

export const SUIT_NAMES_ZH = Object.freeze({
  S: '黑桃',
  H: '红桃',
  C: '梅花',
  D: '方片',
});

export const SUIT_COLORS = Object.freeze({
  S: 'black',
  H: 'red',
  C: 'black',
  D: 'red',
});

const UNICODE_SUIT_MAP = Object.freeze({
  '♠': 'S',
  '♥': 'H',
  '♣': 'C',
  '♦': 'D',
});

const STANDARD_DECK_LIST = Object.freeze(
  SUITS.flatMap((suit) => RANKS.map((rank) => `${rank}${suit}`))
);

const VALID_CARD_SET = new Set(STANDARD_DECK_LIST);

/** 返回全新的标准 52 张牌 ID 数组。 */
export function createStandardDeck() {
  return [...STANDARD_DECK_LIST];
}

export function isValidCardId(cardId) {
  return typeof cardId === 'string' && VALID_CARD_SET.has(cardId);
}

/**
 * 宽松解析人类或前端输入的牌面表示（支持 "AS"、"as"、"10h"、"♠A"、"A♠"、{id}、{rank,suit}），
 * 返回规范 2 字符牌 ID（如 "AS"、"TH"），非法输入抛错。
 */
export function parseCardId(input) {
  if (input && typeof input === 'object') {
    if (typeof input.id === 'string') {
      return parseCardId(input.id);
    }
    if (input.rank != null && input.suit != null) {
      return parseCardId(`${input.rank}${input.suit}`);
    }
    throw new Error('非法牌对象：缺少 id 或 rank/suit 字段');
  }
  if (typeof input !== 'string') {
    throw new Error(`非法牌表示：${String(input)}`);
  }
  let raw = input.trim();
  if (!raw) {
    throw new Error('空牌面输入');
  }

  // 处理 Unicode 花色符号（前缀或后缀）
  let suitChar = null;
  let rankPart = null;
  const firstSymbol = UNICODE_SUIT_MAP[raw[0]];
  const lastSymbol = UNICODE_SUIT_MAP[raw[raw.length - 1]];
  if (firstSymbol) {
    suitChar = firstSymbol;
    rankPart = raw.slice(1).trim().toUpperCase();
  } else if (lastSymbol) {
    suitChar = lastSymbol;
    rankPart = raw.slice(0, -1).trim().toUpperCase();
  } else {
    const upper = raw.toUpperCase();
    suitChar = upper[upper.length - 1];
    rankPart = upper.slice(0, -1);
  }

  if (rankPart === '10') {
    rankPart = 'T';
  }
  const canonical = `${rankPart}${suitChar}`;
  if (!VALID_CARD_SET.has(canonical)) {
    throw new Error(`无效扑克牌：${input}`);
  }
  return canonical;
}

export function getCardRankValue(cardId) {
  return RANK_VALUES[cardId[0]];
}

export function getCardSuit(cardId) {
  return cardId[1];
}

export function getCardSuitIndex(cardId) {
  return SUIT_INDEX[cardId[1]];
}

/** 比较两张牌的规范展示序：先按点数降序，再按花色 ♠>♥>♣>♦ 降序。 */
export function compareCardCanonical(a, b) {
  const rankDiff = RANK_VALUES[b[0]] - RANK_VALUES[a[0]];
  if (rankDiff !== 0) return rankDiff;
  return SUIT_ORDER[b[1]] - SUIT_ORDER[a[1]];
}

/** 返回按规范顺序（点数降序、花色降序）排序的新牌 ID 数组。 */
export function sortCardIds(cardIds) {
  return [...cardIds].sort(compareCardCanonical);
}

/** 将规范牌 ID 转为适合前端渲染器消费的只读展示对象。 */
export function cardToViewObject(cardId) {
  const rank = cardId[0];
  const suit = cardId[1];
  const rankValue = RANK_VALUES[rank];
  const displayRank = VALUE_TO_DISPLAY[rankValue];
  return {
    id: cardId,
    rank,
    displayRank,
    rankValue,
    suit,
    symbol: `${SUIT_SYMBOLS[suit]}${displayRank}`,
    label: `${SUIT_NAMES_ZH[suit]}${displayRank}`,
    color: SUIT_COLORS[suit],
  };
}

/**
 * 确定性 32 位字符串哈希（FNV-1a），仅用于根据可见信息派生动效/模拟种子。
 */
export function hashString32(text) {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/**
 * 纯确定性伪随机数生成器（Mulberry32 + 无模偏差 int + 返回新数组的 Fisher-Yates shuffle）。
 * 引擎运行期不调用系统时间或 Math.random()；仅在 evaluate 模拟未知牌与测试中按确定种子使用。
 */
export function createSeededRng(seed) {
  let state = (typeof seed === 'string' ? hashString32(seed) : (seed >>> 0)) || 0x9e3779b9;

  function nextUint32() {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return (t ^ (t >>> 14)) >>> 0;
  }

  function int(n) {
    if (!Number.isInteger(n) || n <= 0) {
      throw new Error(`rng.int 需要正整数上界，收到：${n}`);
    }
    if (n === 1) return 0;
    const limit = Math.floor(0x100000000 / n) * n;
    let r = nextUint32();
    while (r >= limit) {
      r = nextUint32();
    }
    return r % n;
  }

  function shuffle(array) {
    const out = [...array];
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

/** 使用外部 rng.int(n) 执行返回新数组的 Fisher-Yates 洗牌。 */
export function shuffleWithRng(array, rng) {
  if (typeof rng.shuffle === 'function') {
    return [...rng.shuffle([...array])];
  }
  const out = [...array];
  for (let i = out.length - 1; i > 0; i -= 1) {
    const j = rng.int(i + 1);
    const tmp = out[i];
    out[i] = out[j];
    out[j] = tmp;
  }
  return out;
}
