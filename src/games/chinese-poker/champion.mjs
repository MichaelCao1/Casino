/**
 * 十三水（十三点）竞技场高强度纯函数决策器（Neon Champion v1.0.0）。
 *
 * 设计原则与边界约束：
 * - 严格纯函数：无跨局可变状态、不访问真实时钟/Math.random、不触碰隐藏手牌/文件系统/网络。
 * - 仅消费本席可见的 13 张手牌、桌人数（2–4）、公开桌规（allowNaturals / royalties / scoopBonus）
 *   与当前合法动作列表 legal，永远返回 legal 中真实存在的动作 ID 字符串（空列表返回 null）。
 * - 座位对称不变性：随机抽样种子不依赖席位编号，同手牌同桌规下任意席位决策完全一致。
 * - 固定有界预算：
 *   1. 对全部合法动作解析精确 3/5/5 牌型、倒水标记、加分与特殊牌型（过滤倒水动作，确保零倒水）。
 *   2. 使用 39 张未知牌池的三分整副对偶分块（Antithetic Block Partitioning）与公共随机数（CRN），
 *      在精确零和计分（含单边胜墩加分、单对打枪 ×2、4 人全垒打 ×4 与 11 项特殊报道）下评估所有候选。
 *   3. 模拟对手采用分层 24 尾墩覆盖的校准十三水求解器（75% 校准强度模型 + 25% 现行基线启发模型），
 *      兼顾最强离线求解器与现行 L10 基线的对手分布稳健性。
 *   4. 两阶段配对差分精炼：阶段一全候选评估后，仅对与领跑者处于配对标准误窗口内的接近候选追加阶段二样本。
 */

import {
  RANK_VALUES,
  SUIT_ORDER,
  createStandardDeck,
  parseCardId,
  sortCardIds,
  createSeededRng,
} from './cards.mjs';
import {
  eval5SortedStrength,
  eval3SortedStrength,
  strengthCategory,
  getLaneRoyalty,
  evaluateArrangement,
  checkNaturalCode,
} from './evaluator.mjs';

export const CHAMPION_ID = 'chinese-poker-neon-champion';
export const CHAMPION_VERSION = '1.0.0';
const CHAMPION_SEED_TAG = 'cp-neon-champion-v1';

const MAX_MC_CANDIDATES = 18;
const MAX_STAGE2_CONTENDERS = 4;

// 标准 52 张牌编码表：cardCode = (rankValue << 2) | suitOrder（降序即规范牌序）
const STANDARD_DECK_IDS = Object.freeze(createStandardDeck());
const STANDARD_DECK_CODES = Object.freeze(
  STANDARD_DECK_IDS.map((cid) => (RANK_VALUES[cid[0]] << 2) | SUIT_ORDER[cid[1]])
);

// 特殊牌型三顺子/三同花顺精确模式表（与 evaluator.mjs 严格一致）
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

// 预计算高牌查找表（消除内层循环 Math.pow，保证单调性与校准精度）
const CALIBRATED_FRONT_HIGH_BASE = Object.freeze([
  0, 0, 0.01, 0.015, 0.02, 0.03, 0.045, 0.065, 0.09, 0.12, 0.155, 0.2, 0.265, 0.345, 0.435,
]);

const BASELINE_FRONT_HIGH_POW = Object.freeze(
  Array.from({ length: 15 }, (_, r) => (r >= 2 ? Math.pow((r - 2) / 12, 1.55) : 0))
);

/** 计算 5 位二进制掩码中属于目标花色掩码的牌张数（popcount <= 5）。 */
function popcount13(bits) {
  let x = bits;
  let c = 0;
  while (x !== 0) {
    x &= x - 1;
    c += 1;
  }
  return c;
}

/** 从可见观察对象提取规范排序后的 13 张本人手牌 ID（严格不读取任何他席数据）。 */
function extractOwnHandIds(observation) {
  if (!observation || typeof observation !== 'object') return null;
  const raw =
    Array.isArray(observation.handIds) && observation.handIds.length === 13
      ? observation.handIds
      : Array.isArray(observation.hand) && observation.hand.length === 13
        ? observation.hand
        : null;
  if (!raw) return null;

  try {
    const parsed = raw.map(parseCardId);
    const unique = new Set(parsed);
    if (unique.size !== 13) return null;
    return sortCardIds(parsed);
  } catch {
    return null;
  }
}

/** 归一化公开桌规配置。 */
function extractOptions(observation) {
  const opts = observation?.options;
  return {
    allowNaturals: opts?.allowNaturals !== false,
    royalties: opts?.royalties !== false,
    scoopBonus: opts?.scoopBonus !== false,
  };
}

/** 归一化席位数（2..4）。 */
function extractSeats(observation) {
  const s = observation?.seats;
  if (Number.isInteger(s) && s >= 2 && s <= 4) return s;
  const len = observation?.table?.players?.length;
  if (Number.isInteger(len) && len >= 2 && len <= 4) return len;
  return 2;
}

/** 根据等级解析固定有界的确定性运算预算（不读取时钟）。 */
function resolveBudget(level) {
  let lv = 10;
  if (typeof level === 'number' && Number.isFinite(level)) {
    lv = Math.max(1, Math.min(10, Math.round(level)));
  } else if (typeof level === 'string') {
    const lower = level.trim().toLowerCase();
    if (lower === 'easy' || lower === 'low' || lower === 'beginner') lv = 2;
    else if (lower === 'normal' || lower === 'medium' || lower === 'mid') lv = 5;
    else if (lower === 'hard' || lower === 'high') lv = 8;
    else if (lower === 'master' || lower === 'expert' || lower === 'pro' || lower === 'champion') lv = 10;
    else {
      const n = Number(lower);
      if (Number.isFinite(n)) lv = Math.max(1, Math.min(10, Math.round(n)));
    }
  }

  if (lv >= 10) {
    return { stage1Shuffles: 150, stage2Shuffles: 120, oppBackLimit: 24 };
  }
  if (lv >= 6) {
    return { stage1Shuffles: 96, stage2Shuffles: 64, oppBackLimit: 20 };
  }
  return { stage1Shuffles: 48, stage2Shuffles: 24, oppBackLimit: 16 };
}

/**
 * 校准版十三水单墩静态胜率估计（对标强 13 张三墩分布，牌型与踢脚严格单调）：
 * - 修正原版高估尾墩两对/三条/顺子及低估头墩对子与高牌 A 的系统性偏差。
 */
function calibratedFrontProb(strF) {
  const cat = (strF >>> 20) & 0xf;
  const t1 = (strF >>> 16) & 0xf;
  const t2 = (strF >>> 12) & 0xf;
  if (cat === 0) {
    const t3 = (strF >>> 8) & 0xf;
    return (
      CALIBRATED_FRONT_HIGH_BASE[t1] +
      ((t2 - 2) / 11) * 0.045 +
      ((t3 - 2) / 10) * 0.008
    );
  }
  if (cat === 1) {
    return 0.505 + (t1 - 2) * 0.0365 + ((t2 - 2) / 12) * 0.026;
  }
  return 0.98 + ((t1 - 2) / 12) * 0.0195;
}

function calibratedMiddleProb(strM) {
  const cat = (strM >>> 20) & 0xf;
  const t1 = (strM >>> 16) & 0xf;
  const t2 = (strM >>> 12) & 0xf;
  const n1 = (t1 - 2) / 12;
  const n2 = t2 >= 2 ? (t2 - 2) / 12 : 0;
  switch (cat) {
    case 0:
      return 0.004 + 0.018 * n1;
    case 1:
      return 0.03 + 0.195 * n1 + 0.012 * n2;
    case 2:
      return 0.26 + 0.34 * n1 + 0.024 * n2;
    case 3:
      return 0.645 + 0.125 * n1 + 0.005 * n2;
    case 4:
      return 0.785 + ((t1 - 5) / 9) * 0.08;
    case 5:
      return 0.872 + 0.068 * n1 + 0.004 * n2;
    case 6:
      return 0.95 + 0.038 * n1 + 0.002 * n2;
    case 7:
      return 0.992 + 0.006 * n1;
    default:
      return 0.9985 + ((t1 - 5) / 9) * 0.0014;
  }
}

function calibratedBackProb(strB) {
  const cat = (strB >>> 20) & 0xf;
  const t1 = (strB >>> 16) & 0xf;
  const t2 = (strB >>> 12) & 0xf;
  const n1 = (t1 - 2) / 12;
  const n2 = t2 >= 2 ? (t2 - 2) / 12 : 0;
  switch (cat) {
    case 0:
      return 0.001 + 0.006 * n1;
    case 1:
      return 0.01 + 0.035 * n1;
    case 2:
      return 0.05 + 0.11 * n1 + 0.008 * n2;
    case 3:
      return 0.18 + 0.115 * n1 + 0.005 * n2;
    case 4:
      return 0.315 + ((t1 - 5) / 9) * 0.16;
    case 5:
      return 0.49 + 0.22 * n1 + 0.015 * n2;
    case 6:
      return 0.74 + 0.2 * n1 + 0.012 * n2;
    case 7:
      return 0.96 + 0.03 * n1;
    default:
      return 0.992 + ((t1 - 5) / 9) * 0.0079;
  }
}

/** 校准版静态期望净水数（无对象分配，含加分、打枪 ×2 与 4 人全垒打 ×4 近似项）。 */
function calibratedStaticEv(strF, strM, strB, royaltiesEnabled, scoopBonusEnabled, isFourSeat) {
  const pF = calibratedFrontProb(strF);
  const pM = calibratedMiddleProb(strM);
  const pB = calibratedBackProb(strB);

  let rF = 0;
  let rM = 0;
  let rB = 0;
  if (royaltiesEnabled) {
    const cF = (strF >>> 20) & 0xf;
    const cM = (strM >>> 20) & 0xf;
    const cB = (strB >>> 20) & 0xf;
    if (cF === 3) rF = 2;
    if (cM === 6) rM = 1;
    else if (cM === 7) rM = 7;
    else if (cM === 8) rM = 9;
    if (cB === 7) rB = 3;
    else if (cB === 8) rB = 4;
  }

  const oppLossF = royaltiesEnabled ? 1.04 : 1.0;
  const oppLossM = royaltiesEnabled ? 1.07 : 1.0;
  const oppLossB = royaltiesEnabled ? 1.15 : 1.0;

  let ev =
    pF * (1 + rF) - (1 - pF) * oppLossF +
    pM * (1 + rM) - (1 - pM) * oppLossM +
    pB * (1 + rB) - (1 - pB) * oppLossB;

  if (scoopBonusEnabled) {
    const winAll = pF * pM * pB;
    const loseAll = (1 - pF) * (1 - pM) * (1 - pB);
    const totalWinPts = 3 + rF + rM + rB;
    const loseScoopPts = royaltiesEnabled ? 3.35 : 3.0;
    ev += winAll * totalWinPts - loseAll * loseScoopPts;
    if (isFourSeat) {
      ev += winAll * winAll * winAll * totalWinPts * 2.0;
    }
  }
  return ev;
}

/** 与现有 presets.mjs 静态模型同构的无分配高速评分（用于对手分布混合）。 */
function baselineStyleEv(strF, strM, strB, royaltiesEnabled, scoopBonusEnabled) {
  const cF = (strF >>> 20) & 0xf;
  const t1F = (strF >>> 16) & 0xf;
  const t2F = (strF >>> 12) & 0xf;
  const n1F = (t1F - 2) / 12;
  const n2F = t2F >= 2 ? (t2F - 2) / 12 : 0;
  let pF;
  if (cF === 0) pF = 0.04 + 0.3 * BASELINE_FRONT_HIGH_POW[t1F] + 0.04 * n2F;
  else if (cF === 1) pF = 0.44 + 0.48 * n1F + 0.03 * n2F;
  else pF = 0.965 + 0.034 * n1F;

  const cM = (strM >>> 20) & 0xf;
  const t1M = (strM >>> 16) & 0xf;
  const t2M = (strM >>> 12) & 0xf;
  const n1M = (t1M - 2) / 12;
  const n2M = t2M >= 2 ? (t2M - 2) / 12 : 0;
  let pM;
  switch (cM) {
    case 0: pM = 0.015 + 0.055 * n1M; break;
    case 1: pM = 0.09 + 0.22 * n1M + 0.02 * n2M; break;
    case 2: pM = 0.34 + 0.24 * n1M + 0.05 * n2M; break;
    case 3: pM = 0.65 + 0.13 * n1M; break;
    case 4: pM = 0.8 + 0.065 * ((t1M - 5) / 9); break;
    case 5: pM = 0.87 + 0.06 * n1M + 0.01 * n2M; break;
    case 6: pM = 0.94 + 0.045 * n1M; break;
    case 7: pM = 0.988 + 0.008 * n1M; break;
    default: pM = 0.997 + 0.0028 * ((t1M - 5) / 9); break;
  }

  const cB = (strB >>> 20) & 0xf;
  const t1B = (strB >>> 16) & 0xf;
  const t2B = (strB >>> 12) & 0xf;
  const n1B = (t1B - 2) / 12;
  const n2B = t2B >= 2 ? (t2B - 2) / 12 : 0;
  let pB;
  switch (cB) {
    case 0: pB = 0.005 + 0.02 * n1B; break;
    case 1: pB = 0.03 + 0.07 * n1B; break;
    case 2: pB = 0.11 + 0.14 * n1B + 0.03 * n2B; break;
    case 3: pB = 0.29 + 0.13 * n1B; break;
    case 4: pB = 0.44 + 0.16 * ((t1B - 5) / 9); break;
    case 5: pB = 0.61 + 0.16 * n1B + 0.02 * n2B; break;
    case 6: pB = 0.79 + 0.14 * n1B; break;
    case 7: pB = 0.945 + 0.04 * n1B; break;
    default: pB = 0.988 + 0.0115 * ((t1B - 5) / 9); break;
  }

  let rF = 0;
  let rM = 0;
  let rB = 0;
  if (royaltiesEnabled) {
    if (cF === 3) rF = 2;
    if (cM === 6) rM = 1;
    else if (cM === 7) rM = 7;
    else if (cM === 8) rM = 9;
    if (cB === 7) rB = 3;
    else if (cB === 8) rB = 4;
  }

  let ev =
    pF * (1 + rF) - (1 - pF) * 1.03 +
    pM * (1 + rM) - (1 - pM) * 1.08 +
    pB * (1 + rB) - (1 - pB) * 1.12;

  if (scoopBonusEnabled) {
    const winAll = pF * pM * pB;
    const loseAll = (1 - pF) * (1 - pM) * (1 - pB);
    ev += winAll * (3 + rF + rM + rB) - loseAll * 3.35;
  }
  return ev;
}

// ---------------------------------------------------------------------------
// 无分配高速特殊牌型检测器（与 evaluator.mjs 11 项精确等价）
// ---------------------------------------------------------------------------

function canTakePat(counts, pat) {
  for (let i = 0; i < pat.length; i += 1) {
    if (counts[pat[i]] <= 0) return false;
  }
  return true;
}

function addPat(counts, pat, delta) {
  for (let i = 0; i < pat.length; i += 1) {
    counts[pat[i]] += delta;
  }
}

function exactPat(counts, pat) {
  for (let i = 0; i < pat.length; i += 1) {
    if (counts[pat[i]] !== 1) return false;
  }
  return true;
}

function hasThreeStraightsCounts(counts) {
  for (let i = 0; i < STRAIGHT_5_PATTERNS.length; i += 1) {
    const p1 = STRAIGHT_5_PATTERNS[i];
    if (!canTakePat(counts, p1)) continue;
    addPat(counts, p1, -1);
    for (let j = i; j < STRAIGHT_5_PATTERNS.length; j += 1) {
      const p2 = STRAIGHT_5_PATTERNS[j];
      if (!canTakePat(counts, p2)) continue;
      addPat(counts, p2, -1);
      for (let k = 0; k < STRAIGHT_3_PATTERNS.length; k += 1) {
        if (exactPat(counts, STRAIGHT_3_PATTERNS[k])) {
          addPat(counts, p2, 1);
          addPat(counts, p1, 1);
          return true;
        }
      }
      addPat(counts, p2, 1);
    }
    addPat(counts, p1, 1);
  }
  return false;
}

function suitIsStraightFlushPartition(ranks13, suits13, suitVal, count, scratch) {
  scratch.fill(0);
  for (let i = 0; i < 13; i += 1) {
    if (suits13[i] === suitVal) {
      scratch[ranks13[i]] += 1;
    }
  }
  if (count === 3) {
    for (let k = 0; k < STRAIGHT_3_PATTERNS.length; k += 1) {
      if (exactPat(scratch, STRAIGHT_3_PATTERNS[k])) return true;
    }
    return false;
  }
  if (count === 5) {
    for (let i = 0; i < STRAIGHT_5_PATTERNS.length; i += 1) {
      if (exactPat(scratch, STRAIGHT_5_PATTERNS[i])) return true;
    }
    return false;
  }
  if (count === 8) {
    for (let i = 0; i < STRAIGHT_5_PATTERNS.length; i += 1) {
      const p5 = STRAIGHT_5_PATTERNS[i];
      if (!canTakePat(scratch, p5)) continue;
      addPat(scratch, p5, -1);
      for (let k = 0; k < STRAIGHT_3_PATTERNS.length; k += 1) {
        if (exactPat(scratch, STRAIGHT_3_PATTERNS[k])) return true;
      }
      addPat(scratch, p5, 1);
    }
    return false;
  }
  if (count === 10) {
    for (let i = 0; i < STRAIGHT_5_PATTERNS.length; i += 1) {
      const p1 = STRAIGHT_5_PATTERNS[i];
      if (!canTakePat(scratch, p1)) continue;
      addPat(scratch, p1, -1);
      for (let j = i; j < STRAIGHT_5_PATTERNS.length; j += 1) {
        if (exactPat(scratch, STRAIGHT_5_PATTERNS[j])) return true;
      }
      addPat(scratch, p1, 1);
    }
    return false;
  }
  if (count === 13) {
    return hasThreeStraightsCounts(scratch);
  }
  return false;
}

/**
 * 精确检测 13 张整数牌的最高优先级特殊牌型。
 * 返回打包整数 (rank << 8) | points，无特殊牌型返回 0。
 */
function detectNaturalPacked(ranks13, suits13, rankCounts, suitCounts, scratchCounts) {
  rankCounts.fill(0);
  suitCounts.fill(0);
  let royalCount = 0;
  let minRank = 14;
  let maxRank = 2;

  for (let i = 0; i < 13; i += 1) {
    const r = ranks13[i];
    rankCounts[r] += 1;
    suitCounts[suits13[i]] += 1;
    if (r >= 11) royalCount += 1;
    if (r < minRank) minRank = r;
    if (r > maxRank) maxRank = r;
  }

  let distinctRanks = 0;
  let pairCount = 0;
  let tripCount = 0;
  let quadCount = 0;
  let maxRankCount = 0;
  for (let r = 2; r <= 14; r += 1) {
    const c = rankCounts[r];
    if (c > 0) {
      distinctRanks += 1;
      if (c > maxRankCount) maxRankCount = c;
      if (c === 2) pairCount += 1;
      else if (c === 3) tripCount += 1;
      else if (c === 4) quadCount += 1;
    }
  }

  let maxSuit = 0;
  let flushShapeOk = true;
  for (let s = 0; s < 4; s += 1) {
    const c = suitCounts[s];
    if (c > maxSuit) maxSuit = c;
    if (c !== 0 && c !== 3 && c !== 5 && c !== 8 && c !== 10 && c !== 13) {
      flushShapeOk = false;
    }
  }

  // 11: 至尊青龙 / 10: 一条龙
  if (distinctRanks === 13) {
    return maxSuit === 13 ? (11 << 8) | 26 : (10 << 8) | 13;
  }
  // 9: 十二皇族
  if (royalCount >= 12) {
    return (9 << 8) | 12;
  }
  // 8: 三同花顺
  if (flushShapeOk) {
    let allSf = true;
    for (let s = 0; s < 4; s += 1) {
      const c = suitCounts[s];
      if (c > 0 && !suitIsStraightFlushPartition(ranks13, suits13, s, c, scratchCounts)) {
        allSf = false;
        break;
      }
    }
    if (allSf) return (8 << 8) | 10;
  }
  // 7: 三分天下
  if (quadCount === 3) {
    return (7 << 8) | 10;
  }
  // 6: 全大
  if (minRank >= 8) {
    return (6 << 8) | 8;
  }
  // 5: 全小
  if (maxRank <= 8) {
    return (5 << 8) | 8;
  }
  // 4: 四套三条
  if (tripCount === 4) {
    return (4 << 8) | 6;
  }
  // 3: 三顺子（必要条件：无铁支、至少 5 种点数、5 与 10 合计不少于 2 张）
  if (maxRankCount <= 3 && distinctRanks >= 5 && rankCounts[5] + rankCounts[10] >= 2) {
    scratchCounts.set(rankCounts);
    if (hasThreeStraightsCounts(scratchCounts)) {
      return (3 << 8) | 4;
    }
  }
  // 2: 三同花
  if (flushShapeOk) {
    return (2 << 8) | 3;
  }
  // 1: 六对半（严格 6 对 + 1 单）
  if (pairCount === 6 && distinctRanks === 7) {
    return (1 << 8) | 3;
  }
  return 0;
}

// ---------------------------------------------------------------------------
// 精确零和单对比较（与 scoring.mjs 完全等价，零对象分配）
// 返回打包整数 (netA << 2) | (scoopCode + 1)，其中 scoopCode ∈ {-1, 0, +1}
// ---------------------------------------------------------------------------

function compareCompactPacked(a, b, royaltiesEnabled, scoopBonusEnabled) {
  // 1. 特殊牌型报道优先
  if (a.kind === 1 || b.kind === 1) {
    let netA = 0;
    if (a.kind === 1 && b.kind === 1) {
      if (a.natRank > b.natRank) netA = a.natPoints;
      else if (b.natRank > a.natRank) netA = -b.natPoints;
    } else if (a.kind === 1) {
      netA = a.natPoints;
    } else {
      netA = -b.natPoints;
    }
    return (netA << 2) | 1; // scoop = 0
  }

  // 2. 双倒水互免
  if (a.foul && b.foul) {
    return 1; // netA = 0, scoop = 0
  }

  // 3. 单方倒水
  if (a.foul !== b.foul) {
    if (!a.foul) {
      const sub = 3 + (royaltiesEnabled ? a.rF + a.rM + a.rB : 0);
      const netA = scoopBonusEnabled ? sub * 2 : sub;
      return (netA << 2) | 2; // scoop = +1
    }
    const sub = 3 + (royaltiesEnabled ? b.rF + b.rM + b.rB : 0);
    const netA = scoopBonusEnabled ? -(sub * 2) : -sub;
    return (netA << 2) | 0; // scoop = -1
  }

  // 4. 双方正常三墩逐墩比牌
  let sub = 0;
  let winsA = 0;
  let winsB = 0;

  if (a.strF > b.strF) {
    winsA += 1;
    sub += 1 + (royaltiesEnabled ? a.rF : 0);
  } else if (a.strF < b.strF) {
    winsB += 1;
    sub -= 1 + (royaltiesEnabled ? b.rF : 0);
  }

  if (a.strM > b.strM) {
    winsA += 1;
    sub += 1 + (royaltiesEnabled ? a.rM : 0);
  } else if (a.strM < b.strM) {
    winsB += 1;
    sub -= 1 + (royaltiesEnabled ? b.rM : 0);
  }

  if (a.strB > b.strB) {
    winsA += 1;
    sub += 1 + (royaltiesEnabled ? a.rB : 0);
  } else if (a.strB < b.strB) {
    winsB += 1;
    sub -= 1 + (royaltiesEnabled ? b.rB : 0);
  }

  if (winsA === 3) {
    const netA = scoopBonusEnabled ? sub * 2 : sub;
    return (netA << 2) | 2; // scoop = +1
  }
  if (winsB === 3) {
    const netA = scoopBonusEnabled ? sub * 2 : sub;
    return (netA << 2) | 0; // scoop = -1
  }
  return (sub << 2) | 1; // scoop = 0
}

// ---------------------------------------------------------------------------
// 高速模拟对手摆牌求解器（分层 24 尾墩 + 中墩同花保留 + 无 GC 压力）
// ---------------------------------------------------------------------------

function createWorkspace() {
  return {
    cards13: new Int32Array(13),
    ranks13: new Int32Array(13),
    suits13: new Int32Array(13),
    rankCounts: new Int32Array(15),
    suitCounts: new Int32Array(4),
    scratchCounts: new Int32Array(15),
    masks: new Int32Array(1287),
    strengths: new Int32Array(1287),
    coreMinIdx: new Int32Array(144),
    coreMaxIdx: new Int32Array(144),
    flushMinSuit: new Int32Array(4),
    flushMaxSuit: new Int32Array(4),
    sfMaxSuit: new Int32Array(4),
    backIndices: new Int32Array(40),
    usedStamp: new Int32Array(1287),
    stamp: 0,
    rem: new Int32Array(8),
  };
}

/** 填充 outEntry 为给定 13 张整数牌的最佳模拟对手摆墩或特殊报道。 */
function solveOpponentFast(
  sourceCodes,
  offset,
  ws,
  outEntry,
  options,
  isFourSeat,
  oppBackLimit,
  useBaselineStyle
) {
  const {
    cards13,
    ranks13,
    suits13,
    rankCounts,
    suitCounts,
    scratchCounts,
    masks,
    strengths,
    coreMinIdx,
    coreMaxIdx,
    flushMinSuit,
    flushMaxSuit,
    sfMaxSuit,
    backIndices,
    usedStamp,
    rem,
  } = ws;

  // 拷贝 13 张牌并做降序插入排序（按 cardCode 降序即点数降序、花色降序）
  for (let i = 0; i < 13; i += 1) {
    const v = sourceCodes[offset + i];
    let j = i - 1;
    while (j >= 0 && cards13[j] < v) {
      cards13[j + 1] = cards13[j];
      j -= 1;
    }
    cards13[j + 1] = v;
  }

  suitCounts.fill(0);
  for (let i = 0; i < 13; i += 1) {
    const code = cards13[i];
    ranks13[i] = code >>> 2;
    const s = code & 3;
    suits13[i] = s;
    suitCounts[s] += 1;
  }

  // 检测是否存在可成中墩同花的主花色掩码（用于葫芦/铁支尾墩保留同花张）
  let dominantFlushSuit = -1;
  for (let s = 0; s < 4; s += 1) {
    if (suitCounts[s] >= 5) {
      if (dominantFlushSuit === -1 || suitCounts[s] > suitCounts[dominantFlushSuit]) {
        dominantFlushSuit = s;
      }
    }
  }
  let dominantSuitMask = 0;
  if (dominantFlushSuit !== -1) {
    for (let i = 0; i < 13; i += 1) {
      if (suits13[i] === dominantFlushSuit) {
        dominantSuitMask |= 1 << i;
      }
    }
  }

  // 1. 一次性扫描 C(13, 5) = 1,287 组 5 张牌并按牌型分层收集核心尾墩代表
  coreMinIdx.fill(-1);
  coreMaxIdx.fill(-1);
  flushMinSuit.fill(-1);
  flushMaxSuit.fill(-1);
  sfMaxSuit.fill(-1);

  let idx = 0;
  let globalBestIdx = 0;
  let globalBestStr = -1;

  for (let a = 0; a <= 8; a += 1) {
    const ra = ranks13[a];
    const sa = suits13[a];
    const ma = 1 << a;
    for (let b = a + 1; b <= 9; b += 1) {
      const rb = ranks13[b];
      const sab = sa === suits13[b];
      const mab = ma | (1 << b);
      for (let c = b + 1; c <= 10; c += 1) {
        const rc = ranks13[c];
        const sabc = sab && sa === suits13[c];
        const mabc = mab | (1 << c);
        for (let d = c + 1; d <= 11; d += 1) {
          const rd = ranks13[d];
          const sabcd = sabc && sa === suits13[d];
          const mabcd = mabc | (1 << d);
          for (let e = d + 1; e <= 12; e += 1) {
            const re = ranks13[e];
            const sameSuit = sabcd && sa === suits13[e];
            const mask = mabcd | (1 << e);
            const str = eval5SortedStrength(ra, rb, rc, rd, re, sameSuit);
            masks[idx] = mask;
            strengths[idx] = str;

            if (str > globalBestStr) {
              globalBestStr = str;
              globalBestIdx = idx;
            }

            const cat = (str >>> 20) & 0xf;
            const t1 = (str >>> 16) & 0xf;
            const key = cat === 0 ? 0 : (cat << 4) | t1;

            const prevMin = coreMinIdx[key];
            if (prevMin === -1 || str < strengths[prevMin]) {
              coreMinIdx[key] = idx;
            } else if (
              str === strengths[prevMin] &&
              dominantSuitMask !== 0 &&
              cat >= 6 &&
              popcount13(mask & dominantSuitMask) < popcount13(masks[prevMin] & dominantSuitMask)
            ) {
              coreMinIdx[key] = idx;
            }

            const prevMax = coreMaxIdx[key];
            if (prevMax === -1 || str > strengths[prevMax]) {
              coreMaxIdx[key] = idx;
            } else if (
              str === strengths[prevMax] &&
              dominantSuitMask !== 0 &&
              cat >= 6 &&
              popcount13(mask & dominantSuitMask) < popcount13(masks[prevMax] & dominantSuitMask)
            ) {
              coreMaxIdx[key] = idx;
            }

            if (cat === 5) {
              const fm = flushMinSuit[sa];
              if (fm === -1 || str < strengths[fm]) flushMinSuit[sa] = idx;
              const fx = flushMaxSuit[sa];
              if (fx === -1 || str > strengths[fx]) flushMaxSuit[sa] = idx;
            } else if (cat === 8) {
              const sx = sfMaxSuit[sa];
              if (sx === -1 || str > strengths[sx]) sfMaxSuit[sa] = idx;
            }

            idx += 1;
          }
        }
      }
    }
  }

  // 2. 按牌型分层挑选多样化尾墩（兼顾高牌型低踢脚、多花色同花及拆尾保中/保头）
  ws.stamp += 1;
  const curStamp = ws.stamp;
  let backCount = 0;

  const pushBack = (candIdx) => {
    if (candIdx < 0 || usedStamp[candIdx] === curStamp || backCount >= oppBackLimit) return false;
    usedStamp[candIdx] = curStamp;
    backIndices[backCount] = candIdx;
    backCount += 1;
    return true;
  };

  // 全局最强 5 张牌必然保证至少存在一组不倒水合法拆牌
  pushBack(globalBestIdx);

  // 同花顺 (cat=8)
  for (let s = 0; s < 4; s += 1) pushBack(sfMaxSuit[s]);
  // 铁支 (cat=7) 与 葫芦 (cat=6)
  for (let cat = 7; cat >= 6 && backCount < oppBackLimit; cat -= 1) {
    let added = 0;
    const cap = cat === 7 ? 4 : 6;
    for (let t1 = 14; t1 >= 2 && added < cap && backCount < oppBackLimit; t1 -= 1) {
      const k = (cat << 4) | t1;
      if (pushBack(coreMinIdx[k])) added += 1;
      if (added < cap && pushBack(coreMaxIdx[k])) added += 1;
    }
  }
  // 同花 (cat=5)：优先覆盖全部可用花色的最低/最高同花
  {
    let added = 0;
    for (let s = 0; s < 4 && added < 6 && backCount < oppBackLimit; s += 1) {
      if (pushBack(flushMinSuit[s])) added += 1;
      if (added < 6 && pushBack(flushMaxSuit[s])) added += 1;
    }
    for (let t1 = 14; t1 >= 7 && added < 6 && backCount < oppBackLimit; t1 -= 1) {
      const k = (5 << 4) | t1;
      if (pushBack(coreMinIdx[k])) added += 1;
    }
  }
  // 顺子 (cat=4)
  {
    let added = 0;
    for (let t1 = 14; t1 >= 5 && added < 5 && backCount < oppBackLimit; t1 -= 1) {
      if (pushBack(coreMinIdx[(4 << 4) | t1])) added += 1;
    }
  }
  // 三条 (cat=3)、两对 (cat=2)、一对 (cat=1)
  for (let cat = 3; cat >= 1 && backCount < oppBackLimit; cat -= 1) {
    let added = 0;
    const cap = cat === 2 ? 6 : 4;
    for (let t1 = 14; t1 >= 2 && added < cap && backCount < oppBackLimit; t1 -= 1) {
      const k = (cat << 4) | t1;
      if (pushBack(coreMinIdx[k])) added += 1;
      if (added < cap && pushBack(coreMaxIdx[k])) added += 1;
    }
  }
  // 高牌 (cat=0)
  pushBack(coreMaxIdx[0]);
  pushBack(coreMinIdx[0]);

  // 3. 在候选尾墩下穷举剩余 8 张牌的全部 C(8,5) = 56 组中/头合法拆分
  const royaltiesEnabled = options.royalties;
  const scoopBonusEnabled = options.scoopBonus;
  let bestEv = -1e9;
  let bestStrF = 0;
  let bestStrM = 0;
  let bestStrB = 0;

  for (let bi = 0; bi < backCount; bi += 1) {
    const bIdx = backIndices[bi];
    const maskB = masks[bIdx];
    const strB = strengths[bIdx];

    let rc = 0;
    for (let k = 0; k < 13; k += 1) {
      if ((maskB & (1 << k)) === 0) {
        rem[rc] = k;
        rc += 1;
      }
    }

    for (let a = 0; a <= 3; a += 1) {
      const ia = rem[a];
      const ra = ranks13[ia];
      const sa = suits13[ia];
      for (let b = a + 1; b <= 4; b += 1) {
        const ib = rem[b];
        const rb = ranks13[ib];
        const sab = sa === suits13[ib];
        for (let c = b + 1; c <= 5; c += 1) {
          const ic = rem[c];
          const rcRank = ranks13[ic];
          const sabc = sab && sa === suits13[ic];
          for (let d = c + 1; d <= 6; d += 1) {
            const id = rem[d];
            const rd = ranks13[id];
            const sabcd = sabc && sa === suits13[id];
            for (let e = d + 1; e <= 7; e += 1) {
              const ie = rem[e];
              const re = ranks13[ie];
              const sameSuit = sabcd && sa === suits13[ie];
              const strM = eval5SortedStrength(ra, rb, rcRank, rd, re, sameSuit);
              if (strM > strB) continue;

              // 余下 3 张按索引升序（点数降序）组成头墩
              let f0 = -1;
              let f1 = -1;
              let f2 = -1;
              for (let p = 0; p < 8; p += 1) {
                if (p === a || p === b || p === c || p === d || p === e) continue;
                if (f0 === -1) f0 = rem[p];
                else if (f1 === -1) f1 = rem[p];
                else f2 = rem[p];
              }

              const strF = eval3SortedStrength(ranks13[f0], ranks13[f1], ranks13[f2]);
              if (strF > strM) continue;

              const ev = useBaselineStyle
                ? baselineStyleEv(strF, strM, strB, royaltiesEnabled, scoopBonusEnabled)
                : calibratedStaticEv(
                    strF,
                    strM,
                    strB,
                    royaltiesEnabled,
                    scoopBonusEnabled,
                    isFourSeat
                  );
              if (ev > bestEv) {
                bestEv = ev;
                bestStrF = strF;
                bestStrM = strM;
                bestStrB = strB;
              }
            }
          }
        }
      }
    }
  }

  // 4. 若开启特殊牌型，检查是否直接报道优于常规摆墩
  if (options.allowNaturals) {
    const natPacked = detectNaturalPacked(ranks13, suits13, rankCounts, suitCounts, scratchCounts);
    if (natPacked !== 0) {
      const natRank = natPacked >>> 8;
      const natPoints = natPacked & 0xff;
      if (natPoints >= bestEv + 0.15) {
        outEntry.kind = 1;
        outEntry.foul = false;
        outEntry.natRank = natRank;
        outEntry.natPoints = natPoints;
        outEntry.strF = 0;
        outEntry.strM = 0;
        outEntry.strB = 0;
        outEntry.rF = 0;
        outEntry.rM = 0;
        outEntry.rB = 0;
        return;
      }
    }
  }

  outEntry.kind = 0;
  outEntry.foul = false;
  outEntry.natRank = 0;
  outEntry.natPoints = 0;
  outEntry.strF = bestStrF;
  outEntry.strM = bestStrM;
  outEntry.strB = bestStrB;
  outEntry.rF = getLaneRoyalty('front', strengthCategory(bestStrF), royaltiesEnabled);
  outEntry.rM = getLaneRoyalty('middle', strengthCategory(bestStrM), royaltiesEnabled);
  outEntry.rB = getLaneRoyalty('back', strengthCategory(bestStrB), royaltiesEnabled);
}

// ---------------------------------------------------------------------------
// 候选合法动作解析与无泄漏兜底
// ---------------------------------------------------------------------------

/** 将合法动作项解析为精确紧凑候选结构，严格校验属于本席 13 张手牌。 */
function parseLegalCandidate(actionItem, ownHandIds, ownHandSet, options, isFourSeat) {
  const actionId = typeof actionItem === 'string' ? actionItem : actionItem?.id;
  if (typeof actionId !== 'string' || !actionId) return null;

  if (actionId.startsWith('natural:')) {
    if (!options.allowNaturals) return null;
    const code = actionId.slice('natural:'.length).trim().toUpperCase();
    const nat = checkNaturalCode(ownHandIds, code);
    if (!nat) return null;
    return {
      actionId,
      kind: 1,
      foul: false,
      natRank: nat.rank,
      natPoints: nat.points,
      strF: 0,
      strM: 0,
      strB: 0,
      rF: 0,
      rM: 0,
      rB: 0,
      totalRoyalty: nat.points,
      staticEv: nat.points - 0.08,
    };
  }

  if (actionId.startsWith('set:')) {
    const parts = actionId.slice('set:'.length).split('|');
    if (parts.length !== 3) return null;
    try {
      const splitLane = (s) =>
        s
          .split(/[,\s]+/)
          .map((t) => t.trim())
          .filter(Boolean)
          .map(parseCardId);
      const front = splitLane(parts[0]);
      const middle = splitLane(parts[1]);
      const back = splitLane(parts[2]);
      if (front.length !== 3 || middle.length !== 5 || back.length !== 5) return null;

      const seen = new Set();
      for (const cid of front) {
        if (!ownHandSet.has(cid) || seen.has(cid)) return null;
        seen.add(cid);
      }
      for (const cid of middle) {
        if (!ownHandSet.has(cid) || seen.has(cid)) return null;
        seen.add(cid);
      }
      for (const cid of back) {
        if (!ownHandSet.has(cid) || seen.has(cid)) return null;
        seen.add(cid);
      }
      if (seen.size !== 13) return null;

      const arr = evaluateArrangement(front, middle, back, options);
      const staticEv = arr.foul
        ? -100
        : calibratedStaticEv(
            arr.front.strength,
            arr.middle.strength,
            arr.back.strength,
            options.royalties,
            options.scoopBonus,
            isFourSeat
          );
      return {
        actionId,
        kind: 0,
        foul: arr.foul,
        natRank: 0,
        natPoints: 0,
        strF: arr.front.strength,
        strM: arr.middle.strength,
        strB: arr.back.strength,
        rF: arr.front.royalty,
        rM: arr.middle.royalty,
        rB: arr.back.royalty,
        totalRoyalty: arr.totalRoyalty,
        staticEv,
      };
    } catch {
      return null;
    }
  }

  return null;
}

/** 当候选动作数超过上限时，保留所有特殊报道与多样化高静态期望子集（固定有界）。 */
function selectBoundedCandidates(candidates) {
  if (candidates.length <= MAX_MC_CANDIDATES) {
    return candidates;
  }

  const chosen = [];
  const chosenSet = new Set();
  const add = (c) => {
    if (!c || chosenSet.has(c.actionId) || chosen.length >= MAX_MC_CANDIDATES) return;
    chosenSet.add(c.actionId);
    chosen.push(c);
  };

  for (const c of candidates) {
    if (c.kind === 1) add(c);
  }

  const byStatic = [...candidates].sort((a, b) => {
    if (b.staticEv !== a.staticEv) return b.staticEv - a.staticEv;
    return a.actionId.localeCompare(b.actionId);
  });

  // 保留静态期望前 14 名 + 头墩/中墩/加分极值代表
  const primaryCount = Math.min(14, byStatic.length);
  for (let i = 0; i < primaryCount; i += 1) {
    add(byStatic[i]);
  }

  let bestFront = null;
  let bestMid = null;
  let bestRoyalty = null;
  for (const c of byStatic) {
    if (c.kind !== 0) continue;
    if (!bestFront || c.strF > bestFront.strF) bestFront = c;
    if (!bestMid || c.strM > bestMid.strM) bestMid = c;
    if (!bestRoyalty || c.totalRoyalty > bestRoyalty.totalRoyalty) bestRoyalty = c;
  }
  add(bestFront);
  add(bestMid);
  add(bestRoyalty);

  for (let i = primaryCount; i < byStatic.length && chosen.length < MAX_MC_CANDIDATES; i += 1) {
    add(byStatic[i]);
  }
  return chosen;
}

/** 信息不足时的确定性合法兜底（不调用慢基线，除非完全缺失手牌且基线返回合法动作）。 */
function safeFallback(validItems, validIdSet, context) {
  if (typeof context?.baseline === 'function') {
    try {
      const baseChoice = context.baseline();
      if (typeof baseChoice === 'string' && validIdSet.has(baseChoice)) {
        return baseChoice;
      }
    } catch {
      // 忽略基线异常，改用静态合法兜底
    }
  }

  let best = validItems[0];
  let bestScore = -Infinity;
  for (const item of validItems) {
    if (item && typeof item === 'object') {
      if (item.foul === true) continue;
      const sc = typeof item.heuristicEv === 'number' && Number.isFinite(item.heuristicEv) ? item.heuristicEv : 0;
      if (sc > bestScore) {
        bestScore = sc;
        best = item;
      }
    }
  }
  return typeof best === 'string' ? best : best.id;
}

/** 本地整型数组 Fisher-Yates 原地洗牌（仅操作局部工作副本）。 */
function shuffleInt32InPlace(arr, rng) {
  for (let i = arr.length - 1; i > 0; i -= 1) {
    const j = rng.int(i + 1);
    const tmp = arr[i];
    arr[i] = arr[j];
    arr[j] = tmp;
  }
}

/** 构造空对手结算槽位（循环复用，零 GC 分配）。 */
function createOppSlot() {
  return {
    kind: 0,
    foul: false,
    natRank: 0,
    natPoints: 0,
    strF: 0,
    strM: 0,
    strB: 0,
    rF: 0,
    rM: 0,
    rB: 0,
  };
}

/** 在 4 人含全垒打对局中预计算是否存在已打枪其余两家的对手（返回 0/1/2 或 -1）。 */
function findFourSeatHomerunThreat(opp0, opp1, opp2, royaltiesEnabled, scoopBonusEnabled) {
  const p01 = compareCompactPacked(opp0, opp1, royaltiesEnabled, scoopBonusEnabled);
  const s01 = (p01 & 3) - 1; // +1: opp0 scoops opp1, -1: opp1 scoops opp0
  const p02 = compareCompactPacked(opp0, opp2, royaltiesEnabled, scoopBonusEnabled);
  const s02 = (p02 & 3) - 1;
  if (s01 === 1 && s02 === 1) return 0;

  const p12 = compareCompactPacked(opp1, opp2, royaltiesEnabled, scoopBonusEnabled);
  const s12 = (p12 & 3) - 1;
  if (s01 === -1 && s12 === 1) return 1;
  if (s02 === -1 && s12 === -1) return 2;
  return -1;
}

/** 计算单个候选在当前 3 副对偶未知手牌上的精确净水数观测值。 */
function scoreCandidateAgainstTriple(
  cand,
  opp0,
  opp1,
  opp2,
  hrThreatOpp,
  exactFourSeatHomerun,
  blockScale,
  royaltiesEnabled,
  scoopBonusEnabled
) {
  const p0 = compareCompactPacked(cand, opp0, royaltiesEnabled, scoopBonusEnabled);
  const p1 = compareCompactPacked(cand, opp1, royaltiesEnabled, scoopBonusEnabled);
  const p2 = compareCompactPacked(cand, opp2, royaltiesEnabled, scoopBonusEnabled);

  const n0 = p0 >> 2;
  const n1 = p1 >> 2;
  const n2 = p2 >> 2;

  if (!exactFourSeatHomerun) {
    return (n0 + n1 + n2) * blockScale;
  }

  let total = n0 + n1 + n2;
  const s0 = (p0 & 3) - 1;
  const s1 = (p1 & 3) - 1;
  const s2 = (p2 & 3) - 1;

  if (s0 === 1 && s1 === 1 && s2 === 1) {
    // 己方同时打枪全部三家 -> 触发 4 人全垒打（打枪后收益再 ×2，总计 ×4）
    total += total;
  } else if (hrThreatOpp === 0 && s0 === -1) {
    // 对手 0 打枪其余两家且打枪己方 -> 对手 0 全垒打，己方对其失分翻倍
    total += n0;
  } else if (hrThreatOpp === 1 && s1 === -1) {
    total += n1;
  } else if (hrThreatOpp === 2 && s2 === -1) {
    total += n2;
  }
  return total;
}

/**
 * 十三水高强度纯函数决策入口。
 *
 * @param {object} observation - 当前席位脱敏观察视图（仅含己方 13 张牌与公开桌规）
 * @param {Array} legal - 真实合法动作对象数组 [{ id, label, ... }, ...]
 * @param {object} [context={}] - 可选上下文 { game, level, baseline }
 * @returns {string|null} 选中的合法动作 ID，空合法集返回 null
 */
export function chooseChampion(observation, legal, context = {}) {
  if (!Array.isArray(legal) || legal.length === 0) {
    return null;
  }

  const validItems = [];
  const validIdSet = new Set();
  for (let i = 0; i < legal.length; i += 1) {
    const item = legal[i];
    const id = typeof item === 'string' ? item : item?.id;
    if (typeof id === 'string' && id.length > 0 && !validIdSet.has(id)) {
      validIdSet.add(id);
      validItems.push(item);
    }
  }

  if (validItems.length === 0) return null;
  if (validItems.length === 1) {
    const only = validItems[0];
    return typeof only === 'string' ? only : only.id;
  }

  const ownHandIds = extractOwnHandIds(observation);
  if (!ownHandIds) {
    return safeFallback(validItems, validIdSet, context);
  }

  const seats = extractSeats(observation);
  const options = extractOptions(observation);
  const isFourSeat = seats === 4;
  const exactFourSeatHomerun = isFourSeat && options.scoopBonus;
  const blockScale = (seats - 1) / 3;
  const ownHandSet = new Set(ownHandIds);

  // 解析全部合法动作，优先保留全部非倒水候选
  const parsedAll = [];
  const parsedNonFoul = [];
  for (let i = 0; i < validItems.length; i += 1) {
    const cand = parseLegalCandidate(validItems[i], ownHandIds, ownHandSet, options, isFourSeat);
    if (cand) {
      parsedAll.push(cand);
      if (!cand.foul) parsedNonFoul.push(cand);
    }
  }

  if (parsedAll.length === 0) {
    return safeFallback(validItems, validIdSet, context);
  }

  const activePool = parsedNonFoul.length > 0 ? parsedNonFoul : parsedAll;
  if (activePool.length === 1) {
    return activePool[0].actionId;
  }

  const candidates = selectBoundedCandidates(activePool);
  const candCount = candidates.length;
  const { stage1Shuffles, stage2Shuffles, oppBackLimit } = resolveBudget(context?.level);

  // 构造 39 张未知牌编码池（严格仅由 52 - 己方 13 张决定）
  const unseenCodes = new Int32Array(39);
  let uIdx = 0;
  for (let i = 0; i < 52; i += 1) {
    if (!ownHandSet.has(STANDARD_DECK_IDS[i])) {
      unseenCodes[uIdx] = STANDARD_DECK_CODES[i];
      uIdx += 1;
    }
  }

  // 座位无关的确定性种子：相同手牌、人数与公开桌规在任意席位产生完全相同的抽样序列
  const seedKey = [
    CHAMPION_SEED_TAG,
    seats,
    ownHandIds.join(','),
    options.allowNaturals ? 1 : 0,
    options.royalties ? 1 : 0,
    options.scoopBonus ? 1 : 0,
    stage1Shuffles,
    stage2Shuffles,
  ].join('|');
  const rng = createSeededRng(seedKey);

  const ws = createWorkspace();
  const opp0 = createOppSlot();
  const opp1 = createOppSlot();
  const opp2 = createOppSlot();

  // 阶段一：全候选公共随机数 + 三分对偶未知牌抽样，记录每块得分以计算配对标准误
  const sums = new Float64Array(candCount);
  const stage1Matrix = new Float64Array(stage1Shuffles * candCount);

  for (let s = 0; s < stage1Shuffles; s += 1) {
    shuffleInt32InPlace(unseenCodes, rng);
    // 75% 校准强对手模型 + 25% 现行基线启发模型，兼顾多类对手分布稳健性
    const useBaselineStyle = (s & 3) === 3;
    solveOpponentFast(unseenCodes, 0, ws, opp0, options, isFourSeat, oppBackLimit, useBaselineStyle);
    solveOpponentFast(unseenCodes, 13, ws, opp1, options, isFourSeat, oppBackLimit, useBaselineStyle);
    solveOpponentFast(unseenCodes, 26, ws, opp2, options, isFourSeat, oppBackLimit, useBaselineStyle);

    const hrThreatOpp = exactFourSeatHomerun
      ? findFourSeatHomerunThreat(opp0, opp1, opp2, options.royalties, options.scoopBonus)
      : -1;

    const rowOffset = s * candCount;
    for (let c = 0; c < candCount; c += 1) {
      const val = scoreCandidateAgainstTriple(
        candidates[c],
        opp0,
        opp1,
        opp2,
        hrThreatOpp,
        exactFourSeatHomerun,
        blockScale,
        options.royalties,
        options.scoopBonus
      );
      stage1Matrix[rowOffset + c] = val;
      sums[c] += val;
    }
  }

  // 找出阶段一领跑者
  let leaderIdx = 0;
  for (let c = 1; c < candCount; c += 1) {
    if (
      sums[c] > sums[leaderIdx] ||
      (sums[c] === sums[leaderIdx] && candidates[c].staticEv > candidates[leaderIdx].staticEv)
    ) {
      leaderIdx = c;
    }
  }

  // 基于配对差分标准误筛选进入阶段二精炼的接近候选
  const closeList = [];
  const leaderMean = sums[leaderIdx] / stage1Shuffles;
  for (let c = 0; c < candCount; c += 1) {
    if (c === leaderIdx) continue;
    const diffMean = leaderMean - sums[c] / stage1Shuffles;
    let diffSqSum = 0;
    for (let s = 0; s < stage1Shuffles; s += 1) {
      const rowOffset = s * candCount;
      const d = stage1Matrix[rowOffset + leaderIdx] - stage1Matrix[rowOffset + c];
      const centered = d - diffMean;
      diffSqSum += centered * centered;
    }
    const pairedSE =
      stage1Shuffles > 1 ? Math.sqrt(diffSqSum / (stage1Shuffles * (stage1Shuffles - 1))) : 0;
    const threshold = Math.max(0.28, 2.25 * pairedSE);
    if (diffMean <= threshold) {
      closeList.push({ idx: c, diffMean });
    }
  }

  // 阶段二：若存在接近候选，在相同扩展随机流上追加固定有界样本精炼排序
  let finalPoolIndices = [leaderIdx];
  if (closeList.length > 0 && stage2Shuffles > 0) {
    closeList.sort((a, b) => a.diffMean - b.diffMean || a.idx - b.idx);
    const take = Math.min(MAX_STAGE2_CONTENDERS - 1, closeList.length);
    for (let i = 0; i < take; i += 1) {
      finalPoolIndices.push(closeList[i].idx);
    }

    for (let s = 0; s < stage2Shuffles; s += 1) {
      shuffleInt32InPlace(unseenCodes, rng);
      const useBaselineStyle = ((stage1Shuffles + s) & 3) === 3;
      solveOpponentFast(unseenCodes, 0, ws, opp0, options, isFourSeat, oppBackLimit, useBaselineStyle);
      solveOpponentFast(unseenCodes, 13, ws, opp1, options, isFourSeat, oppBackLimit, useBaselineStyle);
      solveOpponentFast(unseenCodes, 26, ws, opp2, options, isFourSeat, oppBackLimit, useBaselineStyle);

      const hrThreatOpp = exactFourSeatHomerun
        ? findFourSeatHomerunThreat(opp0, opp1, opp2, options.royalties, options.scoopBonus)
        : -1;

      for (let k = 0; k < finalPoolIndices.length; k += 1) {
        const cIdx = finalPoolIndices[k];
        sums[cIdx] += scoreCandidateAgainstTriple(
          candidates[cIdx],
          opp0,
          opp1,
          opp2,
          hrThreatOpp,
          exactFourSeatHomerun,
          blockScale,
          options.royalties,
          options.scoopBonus
        );
      }
    }
  }

  // 在最终候选池中按总期望净水数最高者决胜（严格确定性平局打破）
  let bestIdx = finalPoolIndices[0];
  for (let k = 1; k < finalPoolIndices.length; k += 1) {
    const cIdx = finalPoolIndices[k];
    const diff = sums[cIdx] - sums[bestIdx];
    if (diff > 1e-9) {
      bestIdx = cIdx;
    } else if (Math.abs(diff) <= 1e-9) {
      const a = candidates[cIdx];
      const b = candidates[bestIdx];
      if (
        a.staticEv > b.staticEv ||
        (a.staticEv === b.staticEv && a.totalRoyalty > b.totalRoyalty) ||
        (a.staticEv === b.staticEv &&
          a.totalRoyalty === b.totalRoyalty &&
          a.actionId < b.actionId)
      ) {
        bestIdx = cIdx;
      }
    }
  }

  return candidates[bestIdx].actionId;
}

export default chooseChampion;
