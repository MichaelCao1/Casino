/**
 * 十三水（十三点）声明式战术信号、诚实蒙特卡洛估值器与分层级非全知 Bot。
 *
 * 严格约束：
 * - 仅消费观察视图 view（当前席位可见的 13 张手牌与公开桌规）和合法动作列表 legalActions。
 * - 不访问完整引擎 state，不偷看其他席位手牌，不读取系统时间或全局 Math.random()。
 * - evaluate 返回诚实的 expectedScore（预期净水数），显式标注 calibrated: false 与实际抽样数。
 */

import {
  RANK_VALUES,
  SUIT_INDEX,
  createStandardDeck,
  sortCardIds,
  parseCardId,
  createSeededRng,
} from './cards.mjs';
import {
  evaluateArrangement,
  checkNaturalCode,
  detectNatural,
} from './evaluator.mjs';
import { settleTable } from './scoring.mjs';
import { fastArrangeForSimulation, scoreArrangementStrengths } from './presets.mjs';

export const EVAL_VERSION = 'chinese-poker.mc-eval.v1';

export const botContract = Object.freeze({
  signals: Object.freeze([
    'opponents',
    'hasNatural',
    'naturalPoints',
    'pairCount',
    'tripCount',
    'quadCount',
    'maxSuitCount',
    'flushPotential',
    'straightPotential',
    'highCardCount',
    'bestExpectedScore',
    'bestFrontScore',
    'bestMiddleScore',
    'bestBackScore',
    'maxRoyalty',
    'presetCount',
  ]),
  actions: Object.freeze([
    'balanced',
    'front_heavy',
    'middle_heavy',
    'back_heavy',
    'royalty_max',
    'defensive',
    'declare_natural',
  ]),
  signalLabels: Object.freeze({
    opponents: '对手人数',
    hasNatural: '是否持特殊牌型（0/1）',
    naturalPoints: '特殊牌型每家水数',
    pairCount: '手牌对子组数',
    tripCount: '手牌三条组数',
    quadCount: '手牌四条组数',
    maxSuitCount: '最多同花张数',
    flushPotential: '同花潜力度（0–1）',
    straightPotential: '顺子潜力度（0–1）',
    highCardCount: '大牌张数（J/Q/K/A）',
    bestExpectedScore: '最优预设静态综合分（0–100）',
    bestFrontScore: '头墩最强相对强度（0–1）',
    bestMiddleScore: '中墩最强相对强度（0–1）',
    bestBackScore: '尾墩最强相对强度（0–1）',
    maxRoyalty: '最高可用摆墩加分',
    presetCount: '可选预设数量',
  }),
  actionLabels: Object.freeze({
    balanced: '均衡稳健摆牌',
    front_heavy: '强头保头（冲三/大对头墩）',
    middle_heavy: '强中抢分（中墩压制）',
    back_heavy: '稳尾保底（尾墩做大）',
    royalty_max: '加分优先（最大化摆墩额外水数）',
    defensive: '防打枪保守（均摊三墩下限）',
    declare_natural: '特殊牌型直接报道',
  }),
});

/** 从可见视图安全提取当前席位的 13 张规范牌 ID（无手牌返回 null）。 */
function extractVisibleHandIds(view) {
  if (!view || typeof view !== 'object') return null;
  if (Array.isArray(view.handIds) && view.handIds.length === 13) {
    return sortCardIds(view.handIds.map(parseCardId));
  }
  if (Array.isArray(view.hand) && view.hand.length === 13) {
    return sortCardIds(view.hand.map(parseCardId));
  }
  return null;
}

/** 计算手牌中连续不同点数的最大长度（含 A-2-3-4-5 顺子）并归一化到 0..1。 */
function computeStraightPotential(rankCounts) {
  let maxRun = 0;
  let cur = 0;
  for (let r = 2; r <= 14; r += 1) {
    if (rankCounts[r] > 0) {
      cur += 1;
      if (cur > maxRun) maxRun = cur;
    } else {
      cur = 0;
    }
  }
  // 检查 A-2-3-4-5 低顺潜力
  if (rankCounts[14] > 0) {
    let lowRun = 1;
    for (let r = 2; r <= 5; r += 1) {
      if (rankCounts[r] > 0) lowRun += 1;
      else break;
    }
    if (lowRun > maxRun) maxRun = lowRun;
  }
  return Math.round(Math.min(1, maxRun / 5) * 1000) / 1000;
}

/**
 * 为声明式战术文件提取可观察标量信号字典。
 * 键集合与 botContract.signals 严格一致，所有值均为有限数字。
 */
export function signals(view, actionList = []) {
  const actions = Array.isArray(actionList) ? actionList : [];
  const handIds = extractVisibleHandIds(view);
  const seats = Number.isInteger(view?.seats) ? view.seats : 2;
  const opponents = Math.max(1, seats - 1);

  if (!handIds) {
    return {
      opponents,
      hasNatural: 0,
      naturalPoints: 0,
      pairCount: 0,
      tripCount: 0,
      quadCount: 0,
      maxSuitCount: 0,
      flushPotential: 0,
      straightPotential: 0,
      highCardCount: 0,
      bestExpectedScore: 0,
      bestFrontScore: 0,
      bestMiddleScore: 0,
      bestBackScore: 0,
      maxRoyalty: 0,
      presetCount: actions.length,
    };
  }

  const rankCounts = new Array(15).fill(0);
  const suitCounts = [0, 0, 0, 0];
  let highCardCount = 0;

  for (const cid of handIds) {
    const rv = RANK_VALUES[cid[0]];
    rankCounts[rv] += 1;
    suitCounts[SUIT_INDEX[cid[1]]] += 1;
    if (rv >= 11) highCardCount += 1;
  }

  let pairCount = 0;
  let tripCount = 0;
  let quadCount = 0;
  for (let r = 2; r <= 14; r += 1) {
    if (rankCounts[r] === 2) pairCount += 1;
    else if (rankCounts[r] === 3) tripCount += 1;
    else if (rankCounts[r] === 4) quadCount += 1;
  }

  const maxSuitCount = Math.max(...suitCounts);
  const flushSuits = suitCounts.filter((c) => c >= 5).length;
  let flushPotential = 0;
  if (maxSuitCount >= 10 || flushSuits >= 2) flushPotential = 1;
  else if (maxSuitCount >= 5) flushPotential = 0.7;
  else if (maxSuitCount === 4) flushPotential = 0.25;

  const straightPotential = computeStraightPotential(rankCounts);

  const allowNaturals = view?.options?.allowNaturals !== false;
  const natural = allowNaturals ? (view?.naturalOption || detectNatural(handIds)) : null;
  const hasNatural = natural ? 1 : 0;
  const naturalPoints = natural ? natural.points : 0;

  let bestExpectedScore = 0;
  let bestFrontScore = 0;
  let bestMiddleScore = 0;
  let bestBackScore = 0;
  let maxRoyalty = 0;

  const signalOptions = {
    allowNaturals,
    royalties: view?.options?.royalties !== false,
    scoopBonus: view?.options?.scoopBonus !== false,
  };

  for (const act of actions) {
    const actId = typeof act === 'string' ? act : act?.id;
    const isNat = act?.kind === 'natural' || (typeof actId === 'string' && actId.startsWith('natural:'));
    if (typeof act?.heuristicScore === 'number') {
      if (act.heuristicScore > bestExpectedScore) bestExpectedScore = act.heuristicScore;
      if (!isNat) {
        if (typeof act?.laneScores?.front === 'number' && act.laneScores.front > bestFrontScore) {
          bestFrontScore = act.laneScores.front;
        }
        if (typeof act?.laneScores?.middle === 'number' && act.laneScores.middle > bestMiddleScore) {
          bestMiddleScore = act.laneScores.middle;
        }
        if (typeof act?.laneScores?.back === 'number' && act.laneScores.back > bestBackScore) {
          bestBackScore = act.laneScores.back;
        }
        if (typeof act?.totalRoyalty === 'number' && act.totalRoyalty > maxRoyalty) {
          maxRoyalty = act.totalRoyalty;
        }
      }
      continue;
    }

    // 兼容仅含 { id } 的精简动作列表，按可见动作本身即时补齐标量信号
    if (isNat && natural) {
      const natScore = Math.min(100, 65 + natural.points * 2);
      if (natScore > bestExpectedScore) bestExpectedScore = natScore;
    } else if (typeof actId === 'string' && actId.startsWith('set:')) {
      const parsed = candidateActionToEntry(actId, handIds, signalOptions);
      if (parsed && parsed.entry.kind === 'set' && !parsed.entry.foul) {
        const m = scoreArrangementStrengths(
          parsed.entry.front.strength,
          parsed.entry.middle.strength,
          parsed.entry.back.strength,
          signalOptions
        );
        const normScore = Math.max(0, Math.min(100, (m.ev + 5) * 8.5));
        if (normScore > bestExpectedScore) bestExpectedScore = normScore;
        if (m.pF > bestFrontScore) bestFrontScore = m.pF;
        if (m.pM > bestMiddleScore) bestMiddleScore = m.pM;
        if (m.pB > bestBackScore) bestBackScore = m.pB;
        if (parsed.entry.totalRoyalty > maxRoyalty) maxRoyalty = parsed.entry.totalRoyalty;
      }
    }
  }

  return {
    opponents,
    hasNatural,
    naturalPoints,
    pairCount,
    tripCount,
    quadCount,
    maxSuitCount,
    flushPotential,
    straightPotential,
    highCardCount,
    bestExpectedScore: Math.round(bestExpectedScore * 1000) / 1000,
    bestFrontScore: Math.round(bestFrontScore * 1000) / 1000,
    bestMiddleScore: Math.round(bestMiddleScore * 1000) / 1000,
    bestBackScore: Math.round(bestBackScore * 1000) / 1000,
    maxRoyalty,
    presetCount: actions.length,
  };
}

/** 将预算参数归一化为安全的蒙特卡洛抽样数（确定性，不读真实时钟）。 */
function resolveSampleCount(budget) {
  if (budget == null) return 24;
  if (typeof budget === 'number' && Number.isFinite(budget)) {
    if (budget <= 0) return 8;
    if (budget > 200) {
      return Math.min(64, Math.max(8, Math.floor(budget / 8)));
    }
    return Math.min(128, Math.max(4, Math.round(budget)));
  }
  if (typeof budget === 'object') {
    const direct = budget.samples ?? budget.rollouts ?? budget.iterations;
    if (typeof direct === 'number' && Number.isFinite(direct)) {
      return Math.min(128, Math.max(4, Math.round(direct)));
    }
    const ms = budget.ms ?? budget.timeMs;
    if (typeof ms === 'number' && Number.isFinite(ms)) {
      return Math.min(96, Math.max(8, Math.floor(ms / 4)));
    }
    if (budget.level != null) {
      const lv = normalizeLevel(budget.level);
      return [0, 8, 16, 32, 64][lv] || 24;
    }
  }
  return 24;
}

/** 将合法动作项解析为可供 settleTable 使用的候选条目（不依赖外部状态）。 */
function candidateActionToEntry(action, ownHandIds, options) {
  const actionId = typeof action === 'string' ? action : action?.id;
  if (typeof actionId !== 'string') return null;

  if (actionId.startsWith('natural:')) {
    const code = actionId.slice('natural:'.length).toUpperCase();
    const nat = checkNaturalCode(ownHandIds, code);
    if (!nat) return null;
    return {
      actionId,
      entry: {
        seat: 0,
        kind: 'natural',
        natural: nat,
        foul: false,
      },
    };
  }

  if (actionId.startsWith('set:')) {
    const parts = actionId.slice('set:'.length).split('|');
    if (parts.length !== 3) return null;
    try {
      const front = parts[0].split(',').map(parseCardId);
      const middle = parts[1].split(',').map(parseCardId);
      const back = parts[2].split(',').map(parseCardId);
      if (front.length !== 3 || middle.length !== 5 || back.length !== 5) {
        return null;
      }
      const arr = evaluateArrangement(front, middle, back, options);
      return {
        actionId,
        entry: {
          seat: 0,
          kind: 'set',
          front: arr.front,
          middle: arr.middle,
          back: arr.back,
          foul: arr.foul,
          foulReason: arr.foulReason,
          totalRoyalty: arr.totalRoyalty,
        },
      };
    } catch {
      return null;
    }
  }

  return null;
}

/**
 * 诚实蒙特卡洛动作估值器：
 * - 仅根据当前视图中的 13 张己方手牌，推导出剩余 39 张未知牌池。
 * - 使用公共随机数（CRN）为每组候选动作采样相同批次的随机对手手牌并模拟结算（含加分、打枪、全垒打与特殊牌型）。
 * - 返回 { metric: 'expectedScore', calibrated: false, samples, version, values, uncertainty }。
 */
export function evaluate(view, legalActions = [], budget = undefined) {
  const actions = Array.isArray(legalActions) ? legalActions : [];
  if (actions.length === 0) {
    return {
      metric: 'expectedScore',
      target: '预期净水数',
      calibrated: false,
      samples: 0,
      version: EVAL_VERSION,
      values: {},
      uncertainty: {},
    };
  }

  const handIds = extractVisibleHandIds(view);
  if (!handIds) {
    const values = {};
    const uncertainty = {};
    for (const act of actions) {
      const id = typeof act === 'string' ? act : act?.id;
      if (typeof id === 'string') {
        values[id] = 0;
        uncertainty[id] = 0;
      }
    }
    return {
      metric: 'expectedScore',
      target: '预期净水数',
      calibrated: false,
      samples: 0,
      version: EVAL_VERSION,
      values,
      uncertainty,
    };
  }

  const seats = Number.isInteger(view?.seats) && view.seats >= 2 && view.seats <= 4 ? view.seats : 2;
  const options = {
    allowNaturals: view?.options?.allowNaturals !== false,
    royalties: view?.options?.royalties !== false,
    scoopBonus: view?.options?.scoopBonus !== false,
  };

  const candidates = [];
  for (const act of actions) {
    const parsed = candidateActionToEntry(act, handIds, options);
    if (parsed) candidates.push(parsed);
  }

  if (candidates.length === 0) {
    return {
      metric: 'expectedScore',
      target: '预期净水数',
      calibrated: false,
      samples: 0,
      version: EVAL_VERSION,
      values: {},
      uncertainty: {},
    };
  }

  const ownSet = new Set(handIds);
  const unseenPool = createStandardDeck().filter((cid) => !ownSet.has(cid));
  const samples = resolveSampleCount(budget);
  const seedKey = [
    EVAL_VERSION,
    seats,
    view?.seat ?? 0,
    handIds.join(','),
    options.allowNaturals ? 1 : 0,
    options.royalties ? 1 : 0,
    options.scoopBonus ? 1 : 0,
    samples,
  ].join('|');
  const rng = createSeededRng(seedKey);

  const sums = new Float64Array(candidates.length);
  const sumSqs = new Float64Array(candidates.length);
  const oppCount = seats - 1;

  for (let s = 0; s < samples; s += 1) {
    const shuffledUnseen = rng.shuffle(unseenPool);
    const oppEntries = new Array(oppCount);
    for (let o = 0; o < oppCount; o += 1) {
      const oppCards = shuffledUnseen.slice(o * 13, (o + 1) * 13);
      oppEntries[o] = fastArrangeForSimulation(oppCards, o + 1, options);
    }

    for (let c = 0; c < candidates.length; c += 1) {
      const tableEntries = [candidates[c].entry, ...oppEntries];
      const settled = settleTable(tableEntries, options);
      const netScore = settled.scores[0];
      sums[c] += netScore;
      sumSqs[c] += netScore * netScore;
    }
  }

  const values = {};
  const uncertainty = {};
  for (let c = 0; c < candidates.length; c += 1) {
    const mean = sums[c] / samples;
    const variance = Math.max(0, sumSqs[c] / samples - mean * mean);
    const stderr = samples > 1 ? Math.sqrt(variance / (samples - 1)) : 0;
    values[candidates[c].actionId] = Math.round(mean * 1000) / 1000;
    uncertainty[candidates[c].actionId] = Math.round(stderr * 1000) / 1000;
  }

  return {
    metric: 'expectedScore',
    target: '预期净水数',
    calibrated: false,
    samples,
    version: EVAL_VERSION,
    values,
    uncertainty,
  };
}

function normalizeLevel(level) {
  if (typeof level === 'string') {
    const lower = level.trim().toLowerCase();
    if (lower === 'easy' || lower === 'beginner' || lower === 'low') return 1;
    if (lower === 'normal' || lower === 'medium' || lower === 'mid') return 2;
    if (lower === 'hard' || lower === 'high') return 3;
    if (lower === 'master' || lower === 'expert' || lower === 'pro') return 4;
    const parsed = Number(lower);
    if (Number.isFinite(parsed)) return Math.max(1, Math.min(4, Math.round(parsed)));
    return 2;
  }
  if (typeof level === 'number' && Number.isFinite(level)) {
    return Math.max(1, Math.min(4, Math.round(level)));
  }
  return 2;
}

/**
 * 默认非全知 Bot：仅接收该席可见投影 stateView 与合法动作列表 legalActions。
 * 智能等级真实映射到候选评估数与蒙特卡洛抽样预算：
 * - level 1 (easy): 静态启发（不运行蒙特卡洛，偏重尾墩直觉）
 * - level 2 (normal): 前 6 候选 × 12 次未知牌抽样
 * - level 3 (hard): 前 10 候选 × 28 次未知牌抽样
 * - level 4 (master): 全部候选 × 56 次未知牌抽样
 */
export function bot(stateView, legalActions, level = 2) {
  if (!Array.isArray(legalActions) || legalActions.length === 0) {
    throw new Error('Bot 未收到任何合法动作');
  }
  if (legalActions.length === 1) {
    return legalActions[0].id;
  }

  const tier = normalizeLevel(level);

  // Level 1：初学者静态启发（若有报道直接报道；否则偏好简单稳尾/基础方案，不做模拟）
  if (tier === 1) {
    const naturalAct = legalActions.find(
      (a) => a.kind === 'natural' || (typeof a.id === 'string' && a.id.startsWith('natural:'))
    );
    if (naturalAct) return naturalAct.id;
    const subset = legalActions.slice(0, Math.min(4, legalActions.length));
    const backPref = subset.find((a) => a.tag === 'back_heavy' || a.tags?.includes('back_heavy'));
    if (backPref) return backPref.id;
    return subset[subset.length - 1].id;
  }

  const configByTier = {
    2: { maxCandidates: 6, samples: 12 },
    3: { maxCandidates: 10, samples: 28 },
    4: { maxCandidates: legalActions.length, samples: 56 },
  };
  const { maxCandidates, samples } = configByTier[tier] || configByTier[2];

  const candidates = legalActions.slice(0, Math.min(maxCandidates, legalActions.length));
  const evalResult = evaluate(stateView, candidates, { samples });

  let bestAction = candidates[0];
  let bestVal = -Infinity;
  for (const act of candidates) {
    const v = evalResult.values[act.id];
    const score = typeof v === 'number' && Number.isFinite(v) ? v : -Infinity;
    if (
      score > bestVal ||
      (score === bestVal && (act.heuristicEv ?? 0) > (bestAction.heuristicEv ?? 0))
    ) {
      bestVal = score;
      bestAction = act;
    }
  }

  return bestAction.id;
}
