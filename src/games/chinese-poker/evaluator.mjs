/**
 * 十三水（十三点）牌型评估、倒水判定、加分表与特殊牌型（报道）精确检测器。
 *
 * 规则版本：chinese-poker.arena-house.v1（竞技场十三水具名规则版）
 * - 尾墩/中墩为标准 5 张扑克牌型（高牌 0 -> 同花顺 8，A-2-3-4-5 为最小顺子 5 高）。
 * - 头墩为 3 张扑克牌型（仅高牌 0、一对 1、三条 3，无 3 张顺子与 3 张同花）。
 * - 牌型比较不看花色，同点型为和墩（平手）。
 * - 合法不倒水要求：尾墩 >= 中墩 >= 头墩（中尾相等合法，严格倒挂判倒水）。
 */

import {
  RANK_VALUES,
  SUIT_INDEX,
  VALUE_TO_DISPLAY,
  sortCardIds,
  cardToViewObject,
} from './cards.mjs';

export const HAND_CATEGORIES = Object.freeze({
  HIGH_CARD: 0,
  ONE_PAIR: 1,
  TWO_PAIR: 2,
  THREE_OF_A_KIND: 3,
  STRAIGHT: 4,
  FLUSH: 5,
  FULL_HOUSE: 6,
  FOUR_OF_A_KIND: 7,
  STRAIGHT_FLUSH: 8,
});

export const CATEGORY_CODES = Object.freeze({
  0: 'HIGH_CARD',
  1: 'ONE_PAIR',
  2: 'TWO_PAIR',
  3: 'THREE_OF_A_KIND',
  4: 'STRAIGHT',
  5: 'FLUSH',
  6: 'FULL_HOUSE',
  7: 'FOUR_OF_A_KIND',
  8: 'STRAIGHT_FLUSH',
});

export const CATEGORY_NAMES_ZH = Object.freeze({
  0: '高牌',
  1: '一对',
  2: '两对',
  3: '三条',
  4: '顺子',
  5: '同花',
  6: '葫芦',
  7: '铁支',
  8: '同花顺',
});

/**
 * 特殊牌型（报道 / 免摆）定义表，按优先级从高到低排列。
 */
export const NATURALS = Object.freeze([
  Object.freeze({
    code: 'DRAGON_FLUSH',
    label: '至尊青龙',
    rank: 11,
    points: 26,
    description: '同花色 2 至 A 十三张顺子',
  }),
  Object.freeze({
    code: 'DRAGON',
    label: '一条龙',
    rank: 10,
    points: 13,
    description: '2 至 A 点数各一张（非全同花）',
  }),
  Object.freeze({
    code: 'TWELVE_ROYALS',
    label: '十二皇族',
    rank: 9,
    points: 12,
    description: '13 张牌中至少 12 张为 J、Q、K、A',
  }),
  Object.freeze({
    code: 'THREE_STRAIGHT_FLUSHES',
    label: '三同花顺',
    rank: 8,
    points: 10,
    description: '13 张牌可拆分为 3 张同花顺与两组 5 张同花顺',
  }),
  Object.freeze({
    code: 'THREE_QUADS',
    label: '三分天下',
    rank: 7,
    points: 10,
    description: '包含三组铁支（四条）与 1 张单牌',
  }),
  Object.freeze({
    code: 'ALL_BIG',
    label: '全大',
    rank: 6,
    points: 8,
    description: '全部 13 张牌点数均为 8 及以上（8–A）',
  }),
  Object.freeze({
    code: 'ALL_SMALL',
    label: '全小',
    rank: 5,
    points: 8,
    description: '全部 13 张牌点数均为 8 及以下（2–8）',
  }),
  Object.freeze({
    code: 'FOUR_TRIPS',
    label: '四套三条',
    rank: 4,
    points: 6,
    description: '包含四组三条与 1 张单牌',
  }),
  Object.freeze({
    code: 'THREE_STRAIGHTS',
    label: '三顺子',
    rank: 3,
    points: 4,
    description: '13 张牌可拆分为 3 张顺子与两组 5 张顺子',
  }),
  Object.freeze({
    code: 'THREE_FLUSHES',
    label: '三同花',
    rank: 2,
    points: 3,
    description: '13 张牌可拆分为 3 张同花与两组 5 张同花',
  }),
  Object.freeze({
    code: 'SIX_PAIRS_PLUS',
    label: '六对半',
    rank: 1,
    points: 3,
    description: '恰好包含 6 个不同点数的对子与 1 张单牌',
  }),
]);

export const NATURAL_BY_CODE = Object.freeze(
  Object.fromEntries(NATURALS.map((entry) => [entry.code, entry]))
);

/**
 * 快速无分配 5 张牌强度计算（输入必须已按点数降序排列：r0 >= r1 >= r2 >= r3 >= r4）。
 * 返回 24 位无符号整数强度键，可直接用数值大小比较任意 3 张与 5 张牌型。
 */
export function eval5SortedStrength(r0, r1, r2, r3, r4, sameSuit) {
  // 1. 铁支（四条）
  if (r0 === r3) {
    return (7 << 20) | (r0 << 16) | (r4 << 12);
  }
  if (r1 === r4) {
    return (7 << 20) | (r1 << 16) | (r0 << 12);
  }

  // 2. 葫芦
  if (r0 === r2 && r3 === r4) {
    return (6 << 20) | (r0 << 16) | (r3 << 12);
  }
  if (r0 === r1 && r2 === r4) {
    return (6 << 20) | (r2 << 16) | (r0 << 12);
  }

  // 3. 三条
  if (r0 === r2) {
    return (3 << 20) | (r0 << 16) | (r3 << 12) | (r4 << 8);
  }
  if (r1 === r3) {
    return (3 << 20) | (r1 << 16) | (r0 << 12) | (r4 << 8);
  }
  if (r2 === r4) {
    return (3 << 20) | (r2 << 16) | (r0 << 12) | (r1 << 8);
  }

  // 4. 两对
  if (r0 === r1 && r2 === r3) {
    return (2 << 20) | (r0 << 16) | (r2 << 12) | (r4 << 8);
  }
  if (r0 === r1 && r3 === r4) {
    return (2 << 20) | (r0 << 16) | (r3 << 12) | (r2 << 8);
  }
  if (r1 === r2 && r3 === r4) {
    return (2 << 20) | (r1 << 16) | (r3 << 12) | (r0 << 8);
  }

  // 5. 一对
  if (r0 === r1) {
    return (1 << 20) | (r0 << 16) | (r2 << 12) | (r3 << 8) | (r4 << 4);
  }
  if (r1 === r2) {
    return (1 << 20) | (r1 << 16) | (r0 << 12) | (r3 << 8) | (r4 << 4);
  }
  if (r2 === r3) {
    return (1 << 20) | (r2 << 16) | (r0 << 12) | (r1 << 8) | (r4 << 4);
  }
  if (r3 === r4) {
    return (1 << 20) | (r3 << 16) | (r0 << 12) | (r1 << 8) | (r2 << 4);
  }

  // 6. 五张点数全不相同：判断顺子 / 同花 / 同花顺 / 高牌
  let straightHigh = 0;
  if (r0 - r4 === 4) {
    straightHigh = r0;
  } else if (r0 === 14 && r1 === 5 && r4 === 2) {
    straightHigh = 5;
  }

  if (sameSuit) {
    if (straightHigh > 0) {
      return (8 << 20) | (straightHigh << 16);
    }
    return (5 << 20) | (r0 << 16) | (r1 << 12) | (r2 << 8) | (r3 << 4) | r4;
  }

  if (straightHigh > 0) {
    return (4 << 20) | (straightHigh << 16);
  }
  return (r0 << 16) | (r1 << 12) | (r2 << 8) | (r3 << 4) | r4;
}

/**
 * 快速无分配 3 张头墩强度计算（输入必须已按点数降序排列：r0 >= r1 >= r2）。
 * 头墩不计 3 张顺子与 3 张同花，仅高牌(0)、一对(1)、三条(3)。
 */
export function eval3SortedStrength(r0, r1, r2) {
  if (r0 === r2) {
    return (3 << 20) | (r0 << 16);
  }
  if (r0 === r1) {
    return (1 << 20) | (r0 << 16) | (r2 << 12);
  }
  if (r1 === r2) {
    return (1 << 20) | (r1 << 16) | (r0 << 12);
  }
  return (r0 << 16) | (r1 << 12) | (r2 << 8);
}

export function strengthCategory(strength) {
  return (strength >>> 20) & 0xf;
}

export function unpackStrength(strength) {
  return [
    (strength >>> 20) & 0xf,
    (strength >>> 16) & 0xf,
    (strength >>> 12) & 0xf,
    (strength >>> 8) & 0xf,
    (strength >>> 4) & 0xf,
    strength & 0xf,
  ];
}

function buildHandLabel(category, t1, t2, lane) {
  const r1 = VALUE_TO_DISPLAY[t1] || '';
  const r2 = VALUE_TO_DISPLAY[t2] || '';
  switch (category) {
    case 8:
      return t1 === 14 ? '皇家同花顺' : `同花顺(${r1}高)`;
    case 7:
      return `铁支(${r1})`;
    case 6:
      return `葫芦(${r1}带${r2})`;
    case 5:
      return `同花(${r1}高)`;
    case 4:
      return `顺子(${r1}高)`;
    case 3:
      return lane === 'front' ? `冲三(${r1})` : `三条(${r1})`;
    case 2:
      return `两对(${r1}/${r2})`;
    case 1:
      return `一对(${r1})`;
    default:
      return `高牌(${r1})`;
  }
}

/** 评估 5 张牌（中墩或尾墩）。 */
export function evaluateFiveCardHand(cardIds, lane = 'back') {
  if (!Array.isArray(cardIds) || cardIds.length !== 5) {
    throw new Error(`5 张牌评估需要 5 张牌，收到：${cardIds?.length}`);
  }
  const sorted = sortCardIds(cardIds);
  const r0 = RANK_VALUES[sorted[0][0]];
  const r1 = RANK_VALUES[sorted[1][0]];
  const r2 = RANK_VALUES[sorted[2][0]];
  const r3 = RANK_VALUES[sorted[3][0]];
  const r4 = RANK_VALUES[sorted[4][0]];
  const s0 = sorted[0][1];
  const sameSuit =
    s0 === sorted[1][1] &&
    s0 === sorted[2][1] &&
    s0 === sorted[3][1] &&
    s0 === sorted[4][1];

  const strength = eval5SortedStrength(r0, r1, r2, r3, r4, sameSuit);
  const [category, t1, t2, t3, t4, t5] = unpackStrength(strength);
  const isRoyalFlush = category === 8 && t1 === 14;

  return {
    lane,
    ids: sorted,
    category,
    handType: isRoyalFlush ? 'ROYAL_FLUSH' : CATEGORY_CODES[category],
    categoryName: isRoyalFlush ? '皇家同花顺' : CATEGORY_NAMES_ZH[category],
    label: buildHandLabel(category, t1, t2, lane),
    tiebreakers: [t1, t2, t3, t4, t5],
    strength,
    isRoyalFlush,
  };
}

/** 评估 3 张牌（头墩，不计 3 张顺子或 3 张同花）。 */
export function evaluateThreeCardHand(cardIds) {
  if (!Array.isArray(cardIds) || cardIds.length !== 3) {
    throw new Error(`头墩评估需要 3 张牌，收到：${cardIds?.length}`);
  }
  const sorted = sortCardIds(cardIds);
  const r0 = RANK_VALUES[sorted[0][0]];
  const r1 = RANK_VALUES[sorted[1][0]];
  const r2 = RANK_VALUES[sorted[2][0]];

  const strength = eval3SortedStrength(r0, r1, r2);
  const [category, t1, t2, t3] = unpackStrength(strength);

  return {
    lane: 'front',
    ids: sorted,
    category,
    handType: CATEGORY_CODES[category],
    categoryName: category === 3 ? '冲三' : CATEGORY_NAMES_ZH[category],
    label: buildHandLabel(category, t1, t2, 'front'),
    tiebreakers: [t1, t2, t3, 0, 0],
    strength,
    isRoyalFlush: false,
  };
}

/** 比较任意两手已评估牌型（支持 3v3、5v5 及 3v5 倒水校验），返回 -1 | 0 | 1。 */
export function compareHands(handA, handB) {
  if (handA.strength > handB.strength) return 1;
  if (handA.strength < handB.strength) return -1;
  return 0;
}

/**
 * 常规摆墩额外加分表（不含赢墩基础 1 水）：
 * - 头墩冲三：+2（赢墩共 3 水）
 * - 中墩葫芦：+1（赢墩共 2 水）
 * - 中墩铁支：+7（赢墩共 8 水）
 * - 中墩同花顺：+9（赢墩共 10 水）
 * - 尾墩铁支：+3（赢墩共 4 水）
 * - 尾墩同花顺：+4（赢墩共 5 水）
 */
export function getLaneRoyalty(lane, category, royaltiesEnabled = true) {
  if (!royaltiesEnabled) return 0;
  if (lane === 'front') {
    return category === 3 ? 2 : 0;
  }
  if (lane === 'middle') {
    if (category === 6) return 1;
    if (category === 7) return 7;
    if (category === 8) return 9;
    return 0;
  }
  if (lane === 'back') {
    if (category === 7) return 3;
    if (category === 8) return 4;
    return 0;
  }
  return 0;
}

/** 构造规范摆墩动作 ID："set:F1,F2,F3|M1,M2,M3,M4,M5|B1,B2,B3,B4,B5"。 */
export function formatSetActionId(frontIds, middleIds, backIds) {
  return `set:${sortCardIds(frontIds).join(',')}|${sortCardIds(middleIds).join(',')}|${sortCardIds(backIds).join(',')}`;
}

/** 完整评估一组 3/5/5 摆墩：牌型、加分、倒水判定及规范 ID。 */
export function evaluateArrangement(frontIds, middleIds, backIds, options = {}) {
  const royaltiesEnabled = options.royalties !== false;
  const frontEval = evaluateThreeCardHand(frontIds);
  const middleEval = evaluateFiveCardHand(middleIds, 'middle');
  const backEval = evaluateFiveCardHand(backIds, 'back');

  const frontRoyalty = getLaneRoyalty('front', frontEval.category, royaltiesEnabled);
  const middleRoyalty = getLaneRoyalty('middle', middleEval.category, royaltiesEnabled);
  const backRoyalty = getLaneRoyalty('back', backEval.category, royaltiesEnabled);

  const frontVsMiddle = compareHands(frontEval, middleEval);
  const middleVsBack = compareHands(middleEval, backEval);

  let foul = false;
  let foulReason = null;
  if (frontVsMiddle > 0 && middleVsBack > 0) {
    foul = true;
    foulReason = '头墩大于中墩且中墩大于尾墩（倒水）';
  } else if (frontVsMiddle > 0) {
    foul = true;
    foulReason = '头墩大于中墩（倒水）';
  } else if (middleVsBack > 0) {
    foul = true;
    foulReason = '中墩大于尾墩（倒水）';
  }

  const front = { ...frontEval, royalty: frontRoyalty };
  const middle = { ...middleEval, royalty: middleRoyalty };
  const back = { ...backEval, royalty: backRoyalty };
  const id = `set:${front.ids.join(',')}|${middle.ids.join(',')}|${back.ids.join(',')}`;
  const totalRoyalty = foul ? 0 : frontRoyalty + middleRoyalty + backRoyalty;
  const summary = `${front.label} / ${middle.label} / ${back.label}`;

  return {
    id,
    kind: 'set',
    front,
    middle,
    back,
    foul,
    foulReason,
    totalRoyalty,
    label: foul ? `倒水：${summary}` : summary,
  };
}

/** 为前端视图格式化单墩信息。 */
export function laneToView(laneEval) {
  return {
    ids: [...laneEval.ids],
    cards: laneEval.ids.map(cardToViewObject),
    category: laneEval.category,
    handType: laneEval.handType,
    categoryName: laneEval.categoryName,
    label: laneEval.label,
    royalty: laneEval.royalty,
    strength: laneEval.strength,
  };
}

// ---------------------------------------------------------------------------
// 特殊牌型（报道）精确检测
// ---------------------------------------------------------------------------

const STRAIGHT_5_PATTERNS = Object.freeze([
  [14, 13, 12, 11, 10],
  [13, 12, 11, 10, 9],
  [12, 11, 10, 9, 8],
  [11, 10, 9, 8, 7],
  [10, 9, 8, 7, 6],
  [9, 8, 7, 6, 5],
  [8, 7, 6, 5, 4],
  [7, 6, 5, 4, 3],
  [6, 5, 4, 3, 2],
  [14, 5, 4, 3, 2],
]);

const STRAIGHT_3_PATTERNS = Object.freeze([
  [14, 13, 12],
  [13, 12, 11],
  [12, 11, 10],
  [11, 10, 9],
  [10, 9, 8],
  [9, 8, 7],
  [8, 7, 6],
  [7, 6, 5],
  [6, 5, 4],
  [5, 4, 3],
  [4, 3, 2],
  [14, 3, 2],
]);

function canTakePattern(counts, pattern) {
  for (let i = 0; i < pattern.length; i += 1) {
    if (counts[pattern[i]] <= 0) return false;
  }
  return true;
}

function applyPattern(counts, pattern, delta) {
  for (let i = 0; i < pattern.length; i += 1) {
    counts[pattern[i]] += delta;
  }
}

function matchesExactPattern(counts, pattern) {
  for (let i = 0; i < pattern.length; i += 1) {
    if (counts[pattern[i]] !== 1) return false;
  }
  return true;
}

/** 精确查找 13 张牌拆分为 3+5+5 三顺子的点数分组，若不存在返回 null。 */
function findThreeStraightPatterns(rankCounts) {
  const counts = [...rankCounts];
  for (let i = 0; i < STRAIGHT_5_PATTERNS.length; i += 1) {
    const p1 = STRAIGHT_5_PATTERNS[i];
    if (!canTakePattern(counts, p1)) continue;
    applyPattern(counts, p1, -1);

    for (let j = i; j < STRAIGHT_5_PATTERNS.length; j += 1) {
      const p2 = STRAIGHT_5_PATTERNS[j];
      if (!canTakePattern(counts, p2)) continue;
      applyPattern(counts, p2, -1);

      for (let k = 0; k < STRAIGHT_3_PATTERNS.length; k += 1) {
        const p3 = STRAIGHT_3_PATTERNS[k];
        if (matchesExactPattern(counts, p3)) {
          return { frontRanks: p3, middleRanks: p2, backRanks: p1 };
        }
      }

      applyPattern(counts, p2, 1);
    }

    applyPattern(counts, p1, 1);
  }
  return null;
}

/** 对单一花色的牌检查是否能按目标长度列表（如 [3]、[5]、[5,3]、[5,5]、[5,5,3]）拆成同花顺。 */
function partitionSuitIntoStraights(suitCards, lengths) {
  const counts = new Array(15).fill(0);
  const rankToCard = new Array(15).fill(null);
  for (const cid of suitCards) {
    const rv = RANK_VALUES[cid[0]];
    counts[rv] += 1;
    rankToCard[rv] = cid;
  }

  const pickCards = (pattern) => sortCardIds(pattern.map((rv) => rankToCard[rv]));

  if (lengths.length === 1 && lengths[0] === 3) {
    for (const p of STRAIGHT_3_PATTERNS) {
      if (matchesExactPattern(counts, p)) return [pickCards(p)];
    }
    return null;
  }
  if (lengths.length === 1 && lengths[0] === 5) {
    for (const p of STRAIGHT_5_PATTERNS) {
      if (matchesExactPattern(counts, p)) return [pickCards(p)];
    }
    return null;
  }
  if (lengths.length === 2 && lengths[0] === 5 && lengths[1] === 3) {
    for (const p5 of STRAIGHT_5_PATTERNS) {
      if (!canTakePattern(counts, p5)) continue;
      applyPattern(counts, p5, -1);
      for (const p3 of STRAIGHT_3_PATTERNS) {
        if (matchesExactPattern(counts, p3)) {
          return [pickCards(p5), pickCards(p3)];
        }
      }
      applyPattern(counts, p5, 1);
    }
    return null;
  }
  if (lengths.length === 2 && lengths[0] === 5 && lengths[1] === 5) {
    for (let i = 0; i < STRAIGHT_5_PATTERNS.length; i += 1) {
      const p1 = STRAIGHT_5_PATTERNS[i];
      if (!canTakePattern(counts, p1)) continue;
      applyPattern(counts, p1, -1);
      for (let j = i; j < STRAIGHT_5_PATTERNS.length; j += 1) {
        const p2 = STRAIGHT_5_PATTERNS[j];
        if (matchesExactPattern(counts, p2)) {
          return [pickCards(p1), pickCards(p2)];
        }
      }
      applyPattern(counts, p1, 1);
    }
    return null;
  }
  if (lengths.length === 3) {
    const res = findThreeStraightPatterns(counts);
    if (!res) return null;
    return [pickCards(res.backRanks), pickCards(res.middleRanks), pickCards(res.frontRanks)];
  }
  return null;
}

/** 精确检测三同花顺，并返回可展示的 { front, middle, back } 分组，否则返回 null。 */
function findThreeStraightFlushes(cards) {
  const bySuit = [[], [], [], []];
  for (const cid of cards) {
    bySuit[SUIT_INDEX[cid[1]]].push(cid);
  }
  const nonEmpty = bySuit.filter((arr) => arr.length > 0);
  const lens = nonEmpty.map((arr) => arr.length).sort((a, b) => b - a);
  const key = lens.join(',');
  if (key !== '13' && key !== '10,3' && key !== '8,5' && key !== '5,5,3') {
    return null;
  }

  const groups3 = [];
  const groups5 = [];
  for (const suitCards of nonEmpty) {
    const n = suitCards.length;
    if (n === 3) {
      const part = partitionSuitIntoStraights(suitCards, [3]);
      if (!part) return null;
      groups3.push(part[0]);
    } else if (n === 5) {
      const part = partitionSuitIntoStraights(suitCards, [5]);
      if (!part) return null;
      groups5.push(part[0]);
    } else if (n === 8) {
      const part = partitionSuitIntoStraights(suitCards, [5, 3]);
      if (!part) return null;
      groups5.push(part[0]);
      groups3.push(part[1]);
    } else if (n === 10) {
      const part = partitionSuitIntoStraights(suitCards, [5, 5]);
      if (!part) return null;
      groups5.push(part[0], part[1]);
    } else if (n === 13) {
      const part = partitionSuitIntoStraights(suitCards, [5, 5, 3]);
      if (!part) return null;
      groups5.push(part[0], part[1]);
      groups3.push(part[2]);
    } else {
      return null;
    }
  }

  if (groups3.length !== 1 || groups5.length !== 2) return null;
  const e0 = evaluateFiveCardHand(groups5[0], 'back');
  const e1 = evaluateFiveCardHand(groups5[1], 'back');
  const [back, middle] = e0.strength >= e1.strength ? [groups5[0], groups5[1]] : [groups5[1], groups5[0]];
  return { front: groups3[0], middle, back };
}

/** 检测三同花并返回展示分组，否则返回 null。 */
function findThreeFlushes(cards) {
  const bySuit = [[], [], [], []];
  for (const cid of cards) {
    bySuit[SUIT_INDEX[cid[1]]].push(cid);
  }
  const nonEmpty = bySuit
    .filter((arr) => arr.length > 0)
    .map((arr) => sortCardIds(arr));
  const lens = nonEmpty.map((arr) => arr.length).sort((a, b) => b - a);
  const key = lens.join(',');
  if (key !== '13' && key !== '10,3' && key !== '8,5' && key !== '5,5,3') {
    return null;
  }

  let front = null;
  const fives = [];
  for (const suitCards of nonEmpty) {
    if (suitCards.length === 3) {
      front = suitCards;
    } else if (suitCards.length === 5) {
      fives.push(suitCards);
    } else if (suitCards.length === 8) {
      fives.push(suitCards.slice(0, 5));
      front = suitCards.slice(5, 8);
    } else if (suitCards.length === 10) {
      fives.push(suitCards.slice(0, 5), suitCards.slice(5, 10));
    } else if (suitCards.length === 13) {
      fives.push(suitCards.slice(0, 5), suitCards.slice(5, 10));
      front = suitCards.slice(10, 13);
    }
  }

  if (!front || fives.length !== 2) return null;
  const e0 = evaluateFiveCardHand(fives[0], 'back');
  const e1 = evaluateFiveCardHand(fives[1], 'back');
  const [back, middle] = e0.strength >= e1.strength ? [fives[0], fives[1]] : [fives[1], fives[0]];
  return { front, middle, back };
}

/** 检测三顺子并返回展示分组，否则返回 null。 */
function findThreeStraights(cards) {
  const rankCounts = new Array(15).fill(0);
  const byRank = Array.from({ length: 15 }, () => []);
  for (const cid of sortCardIds(cards)) {
    const rv = RANK_VALUES[cid[0]];
    rankCounts[rv] += 1;
    byRank[rv].push(cid);
  }
  const match = findThreeStraightPatterns(rankCounts);
  if (!match) return null;

  const take = (pattern) => sortCardIds(pattern.map((rv) => byRank[rv].shift()));
  const back = take(match.backRanks);
  const middle = take(match.middleRanks);
  const front = take(match.frontRanks);
  return { front, middle, back };
}

/** 检验 13 张手牌是否满足指定的特殊牌型代码，满足返回详细对象，否则返回 null。 */
export function checkNaturalCode(cardIds, code) {
  const def = NATURAL_BY_CODE[code];
  if (!def || !Array.isArray(cardIds) || cardIds.length !== 13) {
    return null;
  }

  const sorted = sortCardIds(cardIds);
  const rankCounts = new Array(15).fill(0);
  const suitCounts = [0, 0, 0, 0];
  let royalCount = 0;
  let allBig = true;
  let allSmall = true;

  for (const cid of sorted) {
    const rv = RANK_VALUES[cid[0]];
    rankCounts[rv] += 1;
    suitCounts[SUIT_INDEX[cid[1]]] += 1;
    if (rv >= 11) royalCount += 1;
    if (rv < 8) allBig = false;
    if (rv > 8) allSmall = false;
  }

  const nonZeroCounts = rankCounts.filter((c) => c > 0).sort((a, b) => b - a);
  const all13Distinct = nonZeroCounts.length === 13;
  const allSameSuit = suitCounts.some((c) => c === 13);

  let partition = null;
  let matched = false;

  switch (code) {
    case 'DRAGON_FLUSH':
      matched = all13Distinct && allSameSuit;
      if (matched) {
        partition = {
          back: sorted.slice(0, 5),
          middle: sorted.slice(5, 10),
          front: sorted.slice(10, 13),
        };
      }
      break;
    case 'DRAGON':
      matched = all13Distinct && !allSameSuit;
      if (matched) {
        partition = {
          back: sorted.slice(0, 5),
          middle: sorted.slice(5, 10),
          front: sorted.slice(10, 13),
        };
      }
      break;
    case 'TWELVE_ROYALS':
      matched = royalCount >= 12;
      break;
    case 'THREE_STRAIGHT_FLUSHES':
      partition = findThreeStraightFlushes(sorted);
      matched = partition !== null;
      break;
    case 'THREE_QUADS':
      matched =
        nonZeroCounts.length === 4 &&
        nonZeroCounts[0] === 4 &&
        nonZeroCounts[1] === 4 &&
        nonZeroCounts[2] === 4 &&
        nonZeroCounts[3] === 1;
      break;
    case 'ALL_BIG':
      matched = allBig;
      break;
    case 'ALL_SMALL':
      matched = allSmall;
      break;
    case 'FOUR_TRIPS':
      matched =
        nonZeroCounts.length === 5 &&
        nonZeroCounts[0] === 3 &&
        nonZeroCounts[1] === 3 &&
        nonZeroCounts[2] === 3 &&
        nonZeroCounts[3] === 3 &&
        nonZeroCounts[4] === 1;
      break;
    case 'THREE_STRAIGHTS':
      partition = findThreeStraights(sorted);
      matched = partition !== null;
      break;
    case 'THREE_FLUSHES':
      partition = findThreeFlushes(sorted);
      matched = partition !== null;
      break;
    case 'SIX_PAIRS_PLUS':
      matched =
        nonZeroCounts.length === 7 &&
        nonZeroCounts[0] === 2 &&
        nonZeroCounts[5] === 2 &&
        nonZeroCounts[6] === 1;
      break;
    default:
      matched = false;
  }

  if (!matched) return null;

  return {
    code: def.code,
    label: def.label,
    rank: def.rank,
    points: def.points,
    description: def.description,
    partition,
  };
}

/** 返回 13 张手牌可触发的最高优先级特殊牌型，无则返回 null。 */
export function detectNatural(cardIds) {
  for (const def of NATURALS) {
    const hit = checkNaturalCode(cardIds, def.code);
    if (hit) return hit;
  }
  return null;
}
