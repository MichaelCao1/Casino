/**
 * 十三水（十三点）真实感分层预设摆牌生成器与高速模拟摆牌求解器。
 *
 * 特性：
 * - 一次性扫描 C(13,5)=1287 组 5 张候选尾墩，按核心牌型+高低踢脚保底筛选多样化尾墩，
 *   再穷举剩余 8 张牌的全部 C(8,5)=56 组中墩与 3 张头墩，保证合法不倒水且覆盖关键拆牌策略。
 * - 为人类玩家和声明式战术 Bot 提供排序后的现实预设（均衡、强头、强中、稳尾、加分优先、防打枪保守等）。
 * - 为 evaluate 蒙特卡洛模拟提供零隐藏信息、无分配高速对手摆牌模型 fastArrange。
 */

import { RANK_VALUES, SUIT_INDEX, sortCardIds } from './cards.mjs';
import {
  eval5SortedStrength,
  eval3SortedStrength,
  strengthCategory,
  getLaneRoyalty,
  evaluateArrangement,
  detectNatural,
  laneToView,
} from './evaluator.mjs';

/**
 * 估计单墩对未知随机对手的静态胜率（0.01 – 0.999），按十三水经验分布校准量级。
 */
export function estimateLaneWinProb(lane, strength) {
  const cat = (strength >>> 20) & 0xf;
  const t1 = (strength >>> 16) & 0xf;
  const t2 = (strength >>> 12) & 0xf;
  const norm1 = (t1 - 2) / 12; // 0..1
  const norm2 = Math.max(0, (t2 - 2) / 12);

  if (lane === 'front') {
    if (cat === 0) return 0.04 + 0.30 * Math.pow(norm1, 1.55) + 0.04 * norm2;
    if (cat === 1) return 0.44 + 0.48 * norm1 + 0.03 * norm2;
    // cat === 3 冲三
    return 0.965 + 0.034 * norm1;
  }

  if (lane === 'middle') {
    switch (cat) {
      case 0:
        return 0.015 + 0.055 * norm1;
      case 1:
        return 0.09 + 0.22 * norm1 + 0.02 * norm2;
      case 2:
        return 0.34 + 0.24 * norm1 + 0.05 * norm2;
      case 3:
        return 0.65 + 0.13 * norm1;
      case 4:
        return 0.80 + 0.065 * ((t1 - 5) / 9);
      case 5:
        return 0.87 + 0.06 * norm1 + 0.01 * norm2;
      case 6:
        return 0.94 + 0.045 * norm1;
      case 7:
        return 0.988 + 0.008 * norm1;
      default:
        return 0.997 + 0.0028 * ((t1 - 5) / 9);
    }
  }

  // back lane
  switch (cat) {
    case 0:
      return 0.005 + 0.02 * norm1;
    case 1:
      return 0.03 + 0.07 * norm1;
    case 2:
      return 0.11 + 0.14 * norm1 + 0.03 * norm2;
    case 3:
      return 0.29 + 0.13 * norm1;
    case 4:
      return 0.44 + 0.16 * ((t1 - 5) / 9);
    case 5:
      return 0.61 + 0.16 * norm1 + 0.02 * norm2;
    case 6:
      return 0.79 + 0.14 * norm1;
    case 7:
      return 0.945 + 0.04 * norm1;
    default:
      return 0.988 + 0.0115 * ((t1 - 5) / 9);
  }
}

/**
 * 基于单墩估计胜率、加分与打枪风险计算静态期望单对手水数启发分。
 */
export function scoreArrangementStrengths(strF, strM, strB, options = {}) {
  const royaltiesEnabled = options.royalties !== false;
  const scoopBonusEnabled = options.scoopBonus !== false;

  const pF = estimateLaneWinProb('front', strF);
  const pM = estimateLaneWinProb('middle', strM);
  const pB = estimateLaneWinProb('back', strB);

  const rF = getLaneRoyalty('front', strengthCategory(strF), royaltiesEnabled);
  const rM = getLaneRoyalty('middle', strengthCategory(strM), royaltiesEnabled);
  const rB = getLaneRoyalty('back', strengthCategory(strB), royaltiesEnabled);

  const laneEv =
    pF * (1 + rF) - (1 - pF) * 1.03 +
    pM * (1 + rM) - (1 - pM) * 1.08 +
    pB * (1 + rB) - (1 - pB) * 1.12;

  let scoopEv = 0;
  if (scoopBonusEnabled) {
    const winAll = pF * pM * pB;
    const loseAll = (1 - pF) * (1 - pM) * (1 - pB);
    scoopEv = winAll * (3 + rF + rM + rB) - loseAll * 3.35;
  }

  return {
    ev: laneEv + scoopEv,
    pF,
    pM,
    pB,
    rF,
    rM,
    rB,
    totalRoyalty: rF + rM + rB,
  };
}

/** 预提取已规范排序的 13 张牌整数数组（点数降序），供极速枚举使用。 */
function prepareSorted13(cardIds) {
  const sorted = sortCardIds(cardIds);
  const ranks = new Int32Array(13);
  const suits = new Int32Array(13);
  for (let i = 0; i < 13; i += 1) {
    ranks[i] = RANK_VALUES[sorted[i][0]];
    suits[i] = SUIT_INDEX[sorted[i][1]];
  }
  return { sorted, ranks, suits };
}

/** 枚举 13 张牌的全部 1,287 组 5 张手牌，返回平行数组。 */
function enumerateAll5Hands(ranks, suits) {
  const masks = new Int32Array(1287);
  const strengths = new Int32Array(1287);
  let idx = 0;

  for (let a = 0; a <= 8; a += 1) {
    const ra = ranks[a];
    const sa = suits[a];
    const ma = 1 << a;
    for (let b = a + 1; b <= 9; b += 1) {
      const rb = ranks[b];
      const sab = sa === suits[b];
      const mab = ma | (1 << b);
      for (let c = b + 1; c <= 10; c += 1) {
        const rc = ranks[c];
        const sabc = sab && sa === suits[c];
        const mabc = mab | (1 << c);
        for (let d = c + 1; d <= 11; d += 1) {
          const rd = ranks[d];
          const sabcd = sabc && sa === suits[d];
          const mabcd = mabc | (1 << d);
          for (let e = d + 1; e <= 12; e += 1) {
            const re = ranks[e];
            const sameSuit = sabcd && sa === suits[e];
            masks[idx] = mabcd | (1 << e);
            strengths[idx] = eval5SortedStrength(ra, rb, rc, rd, re, sameSuit);
            idx += 1;
          }
        }
      }
    }
  }

  return { masks, strengths, count: idx };
}

/**
 * 从全部 1,287 组 5 张手中挑选多样化尾墩候选索引：
 * 对同一核心牌型同时保留最高踢脚与最低踢脚版本，避免浪费大牌当尾墩踢脚。
 */
function selectDiverseBackIndices(masks, strengths, count, maxTotal) {
  const coreMax = new Map();
  const coreMin = new Map();
  const byCategory = Array.from({ length: 9 }, () => []);

  for (let i = 0; i < count; i += 1) {
    const str = strengths[i];
    const cat = (str >>> 20) & 0xf;
    const t1 = (str >>> 16) & 0xf;
    const t2 = (str >>> 12) & 0xf;

    let coreKey;
    if (cat === 6 || cat === 2) {
      coreKey = (cat << 8) | (t1 << 4) | t2;
    } else if (cat === 5) {
      coreKey = (cat << 8) | t1;
    } else if (cat === 0) {
      coreKey = 0;
    } else {
      coreKey = (cat << 8) | t1;
    }

    const prevMax = coreMax.get(coreKey);
    if (prevMax === undefined || str > strengths[prevMax]) {
      coreMax.set(coreKey, i);
    }
    const prevMin = coreMin.get(coreKey);
    if (prevMin === undefined || str < strengths[prevMin]) {
      coreMin.set(coreKey, i);
    }

    if (byCategory[cat].length < 24) {
      byCategory[cat].push(i);
    }
  }

  const chosenSet = new Set();
  const chosen = [];
  const addIdx = (idx) => {
    if (idx === undefined || chosenSet.has(idx) || chosen.length >= maxTotal) return;
    chosenSet.add(idx);
    chosen.push(idx);
  };

  // 先按牌型从高到低收集核心低踢脚与高踢脚代表
  const entries = [...coreMin.entries()].sort((a, b) => b[0] - a[0]);
  for (const [key, minIdx] of entries) {
    addIdx(minIdx);
    addIdx(coreMax.get(key));
  }

  // 再补充各牌型内的前若干强牌（特别是同花、顺子、两对的不同花色/组合）
  for (let cat = 8; cat >= 0; cat -= 1) {
    const bucket = byCategory[cat];
    if (bucket.length === 0) continue;
    bucket.sort((i, j) => strengths[j] - strengths[i]);
    const take = cat >= 4 ? 5 : 3;
    for (let k = 0; k < Math.min(take, bucket.length); k += 1) {
      addIdx(bucket[k]);
    }
    if (bucket.length > take) {
      addIdx(bucket[bucket.length - 1]);
    }
  }

  return chosen;
}

/** 将 13 位掩码还原为牌 ID 数组（保持原规范降序）。 */
function maskToCardIds(sorted, mask) {
  const out = [];
  for (let i = 0; i < 13; i += 1) {
    if ((mask & (1 << i)) !== 0) {
      out.push(sorted[i]);
    }
  }
  return out;
}

const FULL_MASK_13 = (1 << 13) - 1;

/**
 * 遍历一组候选尾墩索引，在剩余 8 张牌上穷举全部 56 种合法（不倒水）中墩/头墩拆分。
 */
function scanBackCandidates(backIndices, masks, strengths, ranks, suits, options, onValid) {
  const rem = new Int32Array(8);

  for (let bi = 0; bi < backIndices.length; bi += 1) {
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
      const ra = ranks[ia];
      const sa = suits[ia];
      for (let b = a + 1; b <= 4; b += 1) {
        const ib = rem[b];
        const rb = ranks[ib];
        const sab = sa === suits[ib];
        for (let c = b + 1; c <= 5; c += 1) {
          const ic = rem[c];
          const rcRank = ranks[ic];
          const sabc = sab && sa === suits[ic];
          for (let d = c + 1; d <= 6; d += 1) {
            const id = rem[d];
            const rd = ranks[id];
            const sabcd = sabc && sa === suits[id];
            for (let e = d + 1; e <= 7; e += 1) {
              const ie = rem[e];
              const re = ranks[ie];
              const sameSuit = sabcd && sa === suits[ie];
              const strM = eval5SortedStrength(ra, rb, rcRank, rd, re, sameSuit);
              if (strM > strB) continue;

              // 余下 3 张为头墩（依然按索引升序即点数降序）
              let f0 = -1;
              let f1 = -1;
              let f2 = -1;
              for (let p = 0; p < 8; p += 1) {
                if (p === a || p === b || p === c || p === d || p === e) continue;
                if (f0 === -1) f0 = rem[p];
                else if (f1 === -1) f1 = rem[p];
                else f2 = rem[p];
              }

              const strF = eval3SortedStrength(ranks[f0], ranks[f1], ranks[f2]);
              if (strF > strM) continue;

              const maskM = (1 << ia) | (1 << ib) | (1 << ic) | (1 << id) | (1 << ie);
              const metrics = scoreArrangementStrengths(strF, strM, strB, options);
              onValid(maskB, maskM, strF, strM, strB, metrics);
            }
          }
        }
      }
    }
  }
}

const ARCHETYPE_LABELS = Object.freeze({
  balanced: '均衡稳健',
  front_heavy: '强头保头',
  middle_heavy: '强中抢分',
  back_heavy: '稳尾保底',
  royalty_max: '加分优先',
  defensive: '防打枪保守',
});

/**
 * 为指定 13 张手牌生成排序后的现实合法预设列表（用于 legal(state, seat)）。
 * 返回数组元素均附带规范 id、中文标签、战术 tag/tags、各墩评估与启发评分。
 */
export function generatePresets(cardIds, options = {}) {
  const allowNaturals = options.allowNaturals !== false;
  const maxNormalPresets = 10;
  const { sorted, ranks, suits } = prepareSorted13(cardIds);
  const { masks, strengths, count } = enumerateAll5Hands(ranks, suits);

  const primaryBackIndices = selectDiverseBackIndices(masks, strengths, count, 52);

  const bestArchetype = {
    balanced: null,
    front_heavy: null,
    middle_heavy: null,
    back_heavy: null,
    royalty_max: null,
    defensive: null,
  };
  const bestByStructure = new Map();

  const recordCandidate = (maskB, maskM, strF, strM, strB, metrics) => {
    const { ev, pF, pM, pB, rF, rM, rB, totalRoyalty } = metrics;
    const minP = Math.min(pF, pM, pB);
    const loseAll = (1 - pF) * (1 - pM) * (1 - pB);

    const scores = {
      balanced: ev,
      front_heavy: pF * 2.1 + rF * 0.95 + pM * 0.75 + pB * 0.55 + ev * 0.2,
      middle_heavy: pF * 0.55 + pM * 2.2 + rM * 0.95 + pB * 0.65 + ev * 0.2,
      back_heavy: pF * 0.45 + pM * 0.65 + pB * 2.3 + rB * 0.95 + ev * 0.2,
      royalty_max: totalRoyalty * 2.4 + ev * 0.65,
      defensive: minP * 2.8 - loseAll * 4.2 + ev * 0.55,
    };

    for (const key of Object.keys(bestArchetype)) {
      const cur = bestArchetype[key];
      const sc = scores[key];
      if (!cur || sc > cur.archetypeScore || (sc === cur.archetypeScore && ev > cur.ev)) {
        bestArchetype[key] = {
          maskB,
          maskM,
          strF,
          strM,
          strB,
          ev,
          pF,
          pM,
          pB,
          totalRoyalty,
          archetypeScore: sc,
        };
      }
    }

    const structKey =
      (strengthCategory(strF) << 8) |
      (strengthCategory(strM) << 4) |
      strengthCategory(strB);
    const prevStruct = bestByStructure.get(structKey);
    if (!prevStruct || ev > prevStruct.ev) {
      bestByStructure.set(structKey, {
        maskB,
        maskM,
        strF,
        strM,
        strB,
        ev,
        pF,
        pM,
        pB,
        totalRoyalty,
      });
    }
  };

  scanBackCandidates(primaryBackIndices, masks, strengths, ranks, suits, options, recordCandidate);

  // 保底回退：若多样化子集未命中合法拆分，扫描全部 1,287 组确保任意 13 张牌必有合法预设
  if (!bestArchetype.balanced) {
    const allIndices = Array.from({ length: count }, (_, i) => i);
    scanBackCandidates(allIndices, masks, strengths, ranks, suits, options, recordCandidate);
  }

  // 合并策略原型代表 + 多样化结构高分方案，按规范 actionId 去重
  const byId = new Map();

  const addEntry = (cand, primaryTag) => {
    if (!cand) return;
    const maskF = FULL_MASK_13 ^ cand.maskB ^ cand.maskM;
    const frontIds = maskToCardIds(sorted, maskF);
    const middleIds = maskToCardIds(sorted, cand.maskM);
    const backIds = maskToCardIds(sorted, cand.maskB);
    const evalArr = evaluateArrangement(frontIds, middleIds, backIds, options);
    if (evalArr.foul) return;

    const existing = byId.get(evalArr.id);
    if (existing) {
      if (primaryTag && !existing.tags.includes(primaryTag)) {
        existing.tags.push(primaryTag);
      }
      return;
    }

    const tags = primaryTag ? [primaryTag] : ['balanced'];
    const normalizedScore = Math.max(0, Math.min(100, Math.round((cand.ev + 5) * 8.5 * 10) / 10));

    byId.set(evalArr.id, {
      id: evalArr.id,
      kind: 'set',
      tag: tags[0],
      tags,
      styleLabel: ARCHETYPE_LABELS[tags[0]] || '备选方案',
      label: `[${ARCHETYPE_LABELS[tags[0]] || '备选'}] ${evalArr.label}`,
      summary: evalArr.label,
      front: laneToView(evalArr.front),
      middle: laneToView(evalArr.middle),
      back: laneToView(evalArr.back),
      foul: false,
      foulReason: null,
      totalRoyalty: evalArr.totalRoyalty,
      heuristicEv: Math.round(cand.ev * 1000) / 1000,
      heuristicScore: normalizedScore,
      laneScores: {
        front: Math.round(cand.pF * 1000) / 1000,
        middle: Math.round(cand.pM * 1000) / 1000,
        back: Math.round(cand.pB * 1000) / 1000,
      },
    });
  };

  // 按优先级注册 6 个战术原型
  const archetypeOrder = [
    'balanced',
    'front_heavy',
    'middle_heavy',
    'back_heavy',
    'royalty_max',
    'defensive',
  ];
  for (const tag of archetypeOrder) {
    addEntry(bestArchetype[tag], tag);
  }

  // 按静态期望分补足其他结构多样的现实预设
  const structList = [...bestByStructure.values()].sort((a, b) => b.ev - a.ev);
  for (const cand of structList) {
    if (byId.size >= maxNormalPresets) break;
    let inferredTag = 'balanced';
    if (cand.totalRoyalty >= 2) inferredTag = 'royalty_max';
    else if (cand.pF >= cand.pM && cand.pF >= cand.pB) inferredTag = 'front_heavy';
    else if (cand.pM >= cand.pB) inferredTag = 'middle_heavy';
    else inferredTag = 'back_heavy';
    addEntry(cand, inferredTag);
  }

  // 排序：首选均衡最优排第 1，其余按 heuristicEv 降序
  const normalPresets = [...byId.values()].sort((a, b) => {
    const aIsBest = a.tags.includes('balanced') && a.tag === 'balanced' ? 1 : 0;
    const bIsBest = b.tags.includes('balanced') && b.tag === 'balanced' ? 1 : 0;
    if (aIsBest !== bIsBest) return bIsBest - aIsBest;
    if (b.heuristicEv !== a.heuristicEv) return b.heuristicEv - a.heuristicEv;
    return a.id.localeCompare(b.id);
  });

  const actions = [];

  // 若开启特殊牌型且满足条件，将报道选项纳入合法预设供玩家/Bot 自主权衡
  const natural = allowNaturals ? detectNatural(sorted) : null;
  if (natural) {
    actions.push({
      id: `natural:${natural.code}`,
      kind: 'natural',
      code: natural.code,
      tag: 'declare_natural',
      tags: ['declare_natural'],
      styleLabel: '特殊报道',
      label: `报道 · ${natural.label}（每家+${natural.points}水）`,
      summary: `${natural.label}（${natural.description}）`,
      natural: {
        code: natural.code,
        label: natural.label,
        rank: natural.rank,
        points: natural.points,
        description: natural.description,
      },
      foul: false,
      foulReason: null,
      totalRoyalty: natural.points,
      heuristicEv: natural.points,
      heuristicScore: Math.min(100, 65 + natural.points * 2),
      laneScores: { front: 1, middle: 1, back: 1 },
      presetRank: 1,
    });
  }

  for (let i = 0; i < normalPresets.length; i += 1) {
    actions.push({
      ...normalPresets[i],
      presetRank: actions.length + 1,
    });
  }

  return actions;
}

/**
 * 高速无泄漏对手摆牌模型，仅输入 13 张牌与公开选项，用于 evaluate 蒙特卡洛抽样对局。
 * 返回适合直接传入 comparePlayers 的结算条目对象。
 */
export function fastArrangeForSimulation(cardIds, seat, options = {}) {
  const allowNaturals = options.allowNaturals !== false;
  const { sorted, ranks, suits } = prepareSorted13(cardIds);
  const { masks, strengths, count } = enumerateAll5Hands(ranks, suits);

  const backIndices = selectDiverseBackIndices(masks, strengths, count, 14);
  let best = null;

  const track = (maskB, maskM, strF, strM, strB, metrics) => {
    if (!best || metrics.ev > best.ev) {
      best = { maskB, maskM, strF, strM, strB, ev: metrics.ev };
    }
  };

  scanBackCandidates(backIndices, masks, strengths, ranks, suits, options, track);

  if (!best) {
    const fallbackIndices = Array.from({ length: count }, (_, i) => i);
    scanBackCandidates(fallbackIndices, masks, strengths, ranks, suits, options, (mB, mM, sF, sM, sB, metrics) => {
      track(mB, mM, sF, sM, sB, metrics);
    });
  }

  if (allowNaturals) {
    const natural = detectNatural(sorted);
    if (natural && (!best || natural.points >= best.ev + 0.5)) {
      return {
        seat,
        kind: 'natural',
        natural,
        foul: false,
      };
    }
  }

  const maskF = FULL_MASK_13 ^ best.maskB ^ best.maskM;
  const frontIds = maskToCardIds(sorted, maskF);
  const middleIds = maskToCardIds(sorted, best.maskM);
  const backIds = maskToCardIds(sorted, best.maskB);
  const arr = evaluateArrangement(frontIds, middleIds, backIds, options);
  return {
    seat,
    kind: 'set',
    front: arr.front,
    middle: arr.middle,
    back: arr.back,
    foul: arr.foul,
    foulReason: arr.foulReason,
    totalRoyalty: arr.totalRoyalty,
  };
}
