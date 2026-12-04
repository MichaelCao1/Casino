/**
 * 广东麻将 · 广州鸡平胡（mj-guangdong）声明式 Bot 合同、标量信号、动作元数据与数值智能 Bot。
 *
 * 严格零泄漏约束：
 * - `extractGuangdongSignals` / `chooseGuangdongBotAction` / `evaluateGuangdongActions`
 *   仅读取 `observe(state, seat)` 返回的脱敏视角与 `legalActions`，绝不读取牌墙、RNG 或他家暗手。
 * - 全程确定性（不调用 Math.random 或系统时钟），同样本输入输出完全稳定。
 */

import {
  TILE_CODES_34,
  MELD_TYPE,
  tileCodeToIndex,
  isHonorTile,
  isTerminalTile,
  isSimpleTile,
  isSuitTile,
  estimateShanten,
  countVisibleTiles,
  calculateUkeire,
  formatTileLabel,
} from '../mahjong-core/index.mjs';

import {
  WIND_TO_TILE_CODE,
  DEFAULT_GUANGDONG_OPTIONS,
  computeSingleWinnerPayout,
} from './scoring.mjs';

const SIGNAL_LABELS = Object.freeze({
  shanten: '向听数（-1表示已胡，0表示听牌）',
  isTenpai: '是否听牌（0/1）',
  canWin: '当前是否可胡牌（自摸/荣和/抢杠，0/1）',
  canClaim: '当前是否可吃碰杠（0/1）',
  wallRemaining: '牌墙剩余张数',
  handCount: '本人暗手张数',
  meldCount: '本人已副露/开杠组数',
  isMenzen: '是否门前清（0/1）',
  isDealer: '是否为庄家（0/1）',
  score: '当前本人积分',
  scoreLead: '领先最高对手分差',
  legalCount: '当前合法动作数',
  gdMinFan: '本桌起胡番门槛',
  gdMaxFan: '本桌爆胡封顶番数',
  gdEstimatedFan: '基于本人可见手牌与副露的预估番数',
  gdMeetsMinFan: '预估番数是否满足起胡门槛（0/1）',
  gdDominantSuitCount: '最多单一数牌花色张数（混/清一色进度）',
  gdHonorCount: '本人可见字牌张数',
  gdValueHonorCount: '本人可见役牌张数（中发白/圈风/门风）',
  gdPassedWinLocked: '是否处于同巡过水不胡锁定（0/1）',
  gdKongCount: '本人已成杠次数',
  gdTableKongCount: '牌桌公开杠牌总次数',
  gdCanKong: '当前是否可执行明/暗/补杠（0/1）',
  gdCanChow: '当前是否可执行吃牌（0/1）',
  gdCanPong: '当前是否可执行碰牌（0/1）',
  gdOpenThreatCount: '两副露及以上公开高危对手数量',
});

const ACTION_LABELS = Object.freeze({
  tsumo: '自摸胡牌',
  ron: '荣和 / 抢杠胡',
  discard: '打出手牌',
  chow: '吃牌',
  pong: '碰牌',
  kong: '明杠',
  ankan: '暗杠',
  kakan: '补杠',
  pass: '过',
});

/**
 * 供 UI 与 Bot 策略守卫消费的正式合约：与 `signals()` 键名及 `legal()` 动作类型严格一一对应。
 */
export const BOT_CONTRACT = Object.freeze({
  signals: Object.freeze(Object.keys(SIGNAL_LABELS)),
  actions: Object.freeze(Object.keys(ACTION_LABELS)),
  signalLabels: SIGNAL_LABELS,
  actionLabels: ACTION_LABELS,
});

function getValueHonorSet(roundWind, seatWind) {
  const rCode = WIND_TO_TILE_CODE[roundWind] || '1z';
  const sCode = WIND_TO_TILE_CODE[seatWind] || '1z';
  return new Set(['5z', '6z', '7z', rCode, sCode]);
}

function isValueHonorCode(code, roundWind, seatWind) {
  return getValueHonorSet(roundWind, seatWind).has(code);
}

function getConcealedFromView(view) {
  const hand = Array.isArray(view?.hand) ? view.hand : [];
  return view?.drawnTile ? [...hand, view.drawnTile] : [...hand];
}

function getOwnVisibleTiles(concealedTiles, melds) {
  const out = [...concealedTiles];
  if (Array.isArray(melds)) {
    for (const m of melds) {
      if (Array.isArray(m?.tiles)) {
        for (const t of m.tiles) {
          if (t && !t.hidden && typeof t.code === 'string') {
            out.push(t);
          }
        }
      }
    }
  }
  return out;
}

function analyzeSuitCounts(tiles) {
  const suitCounts = { m: 0, p: 0, s: 0 };
  let honorCount = 0;
  for (const t of tiles) {
    if (isHonorTile(t.code)) {
      honorCount += 1;
    } else if (t.suit === 'm' || t.suit === 'p' || t.suit === 's') {
      suitCounts[t.suit] += 1;
    }
  }
  let dominantSuit = 'm';
  let dominantSuitCount = suitCounts.m;
  for (const s of ['p', 's']) {
    if (suitCounts[s] > dominantSuitCount) {
      dominantSuit = s;
      dominantSuitCount = suitCounts[s];
    }
  }
  const nonZeroSuits = ['m', 'p', 's'].filter((s) => suitCounts[s] > 0).length;
  return { suitCounts, dominantSuit, dominantSuitCount, honorCount, nonZeroSuits };
}

/**
 * 仅依据本人可见暗手与副露，评估广州鸡平胡当前已达成或高度接近的番数潜力。
 */
export function estimateVisibleFanPotential(
  concealedTiles,
  ownMelds,
  roundWind,
  seatWind,
  allowSevenPairs = true,
) {
  const melds = Array.isArray(ownMelds) ? ownMelds : [];
  const allOwn = getOwnVisibleTiles(concealedTiles, melds);
  const { suitCounts, dominantSuit, dominantSuitCount, honorCount, nonZeroSuits } =
    analyzeSuitCounts(allOwn);

  const concealedCounts = new Map();
  for (const t of concealedTiles) {
    concealedCounts.set(t.code, (concealedCounts.get(t.code) || 0) + 1);
  }

  const rCode = WIND_TO_TILE_CODE[roundWind] || '1z';
  const sCode = WIND_TO_TILE_CODE[seatWind] || '1z';

  const completedTripletCodes = new Set();
  let openPongCount = 0;
  let openChowCount = 0;
  for (const m of melds) {
    if (m.type === MELD_TYPE.CHOW) {
      openChowCount += 1;
    } else {
      openPongCount += 1;
      if (m.code) completedTripletCodes.add(m.code);
    }
  }

  let concealedTripletCount = 0;
  let concealedPairCount = 0;
  let sevenPairsCount = 0;
  let quadCount = 0;
  for (const [code, cnt] of concealedCounts.entries()) {
    if (cnt >= 3) {
      concealedTripletCount += 1;
      completedTripletCodes.add(code);
    } else if (cnt === 2) {
      concealedPairCount += 1;
    }
    sevenPairsCount += Math.floor(cnt / 2);
    if (cnt === 4) quadCount += 1;
  }

  let fan = 0;

  // 1. 役牌刻子 / 三元 / 四喜
  const dragonTriplets = ['5z', '6z', '7z'].filter((c) => completedTripletCodes.has(c));
  const dragonPairs = ['5z', '6z', '7z'].filter(
    (c) => !completedTripletCodes.has(c) && (concealedCounts.get(c) || 0) === 2,
  );
  if (dragonTriplets.length === 3) {
    fan += 6;
  } else if (dragonTriplets.length === 2 && dragonPairs.length >= 1) {
    fan += 4;
  } else {
    fan += dragonTriplets.length;
  }

  const windTriplets = ['1z', '2z', '3z', '4z'].filter((c) => completedTripletCodes.has(c));
  const windPairs = ['1z', '2z', '3z', '4z'].filter(
    (c) => !completedTripletCodes.has(c) && (concealedCounts.get(c) || 0) === 2,
  );
  if (windTriplets.length === 4) {
    fan += 8;
  } else if (windTriplets.length === 3 && windPairs.length >= 1) {
    fan += 6;
  } else {
    if (completedTripletCodes.has(rCode)) fan += 1;
    if (completedTripletCodes.has(sCode)) fan += 1;
  }

  // 2. 花色纯度（字一色 / 清一色 / 混一色）
  if (allOwn.length >= 13) {
    if (nonZeroSuits === 0 && honorCount > 0) {
      fan += 6;
    } else if (nonZeroSuits === 1 && honorCount === 0) {
      fan += 4;
    } else if (nonZeroSuits === 1 && honorCount > 0) {
      fan += 2;
    }
  }

  // 3. 基础牌型潜力（平胡 / 碰碰胡 / 七小对）
  const pinghuViable = openPongCount === 0 && honorCount === 0 && concealedTripletCount === 0;
  const allPongsLikely =
    openChowCount === 0 &&
    (openPongCount + concealedTripletCount >= 3 ||
      (openPongCount + concealedTripletCount >= 2 && concealedPairCount >= 2));
  const sevenPairsLikely = allowSevenPairs && melds.length === 0 && sevenPairsCount >= 6;

  if (sevenPairsLikely) {
    fan = Math.max(fan, 2 + quadCount);
  } else if (allPongsLikely && nonZeroSuits > 0) {
    fan += 2;
  } else if (pinghuViable && allOwn.length >= 13) {
    fan += 1;
  }

  return {
    estimatedFan: fan,
    suitCounts,
    dominantSuit,
    dominantSuitCount,
    honorCount,
    nonZeroSuits,
    openPongCount,
    openChowCount,
    pinghuViable,
    allPongsLikely,
    sevenPairsLikely,
    completedTripletCodes,
  };
}

export const MIN_INTELLIGENCE = 1;
export const MAX_INTELLIGENCE = 10;
export const DEFAULT_BOT_INTELLIGENCE = 5;
export const DEFAULT_EVALUATE_INTELLIGENCE = 10;
export const GUANGDONG_EVALUATOR_VERSION = 'mj-guangdong-heuristic-utility-v1';

function clampIntelligence(value) {
  return Math.max(MIN_INTELLIGENCE, Math.min(MAX_INTELLIGENCE, Math.round(value)));
}

function percentToIntelligence(percent) {
  const clamped = Math.max(0, Math.min(100, percent));
  return clampIntelligence(1 + (clamped / 100) * 9);
}

function parseScalarIntelligence(raw, fallback) {
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    return clampIntelligence(raw);
  }
  if (typeof raw === 'string') {
    const k = raw.toLowerCase().trim();
    if (/^-?\d+(?:\.\d+)?$/.test(k)) {
      return clampIntelligence(Number(k));
    }
    if (k === 'novice') return 1;
    if (k === 'easy' || k === 'low') return 2;
    if (k === 'normal' || k === 'medium' || k === 'standard') return 5;
    if (k === 'hard' || k === 'high') return 9;
    if (k === 'expert' || k === 'master' || k === 'max') return 10;
  }
  return fallback;
}

function extractIntelligenceAndOverrides(input, fallback, depth = 0) {
  if (input === undefined || input === null) {
    return { intelligence: fallback, overrides: {} };
  }
  if (typeof input === 'number' || typeof input === 'string') {
    return { intelligence: parseScalarIntelligence(input, fallback), overrides: {} };
  }
  if (typeof input === 'object') {
    if (input.intelligence !== undefined && input.intelligence !== null) {
      return {
        intelligence: parseScalarIntelligence(input.intelligence, fallback),
        overrides: input,
      };
    }
    if (input.level !== undefined && input.level !== null) {
      return {
        intelligence: parseScalarIntelligence(input.level, fallback),
        overrides: input,
      };
    }
    if (input.difficulty !== undefined && input.difficulty !== null) {
      return {
        intelligence: parseScalarIntelligence(input.difficulty, fallback),
        overrides: input,
      };
    }
    if (
      typeof input.intelligencePercent === 'number' &&
      Number.isFinite(input.intelligencePercent)
    ) {
      return {
        intelligence: percentToIntelligence(input.intelligencePercent),
        overrides: input,
      };
    }
    if (
      depth < 2 &&
      typeof input.profile === 'object' &&
      input.profile !== null
    ) {
      const nested = extractIntelligenceAndOverrides(input.profile, fallback, depth + 1);
      return {
        intelligence: nested.intelligence,
        overrides: { ...nested.overrides, ...input },
      };
    }
    return { intelligence: fallback, overrides: input };
  }
  return { intelligence: fallback, overrides: {} };
}

function buildIntelligenceProfile(intelligence, overrides = {}) {
  const level = clampIntelligence(intelligence);
  const ratio = Number(((level - 1) / 9).toFixed(6));
  const tier = level <= 3 ? 'low' : level <= 7 ? 'medium' : 'high';

  const useUkeire = level >= 4;
  const ukeireWeight = level < 4 ? 0 : Number((1.1 + ratio * 1.4).toFixed(4));
  const fanWeight = Number((ratio * 1.15).toFixed(4));
  const defenseWeight =
    level < 4 ? 0 : Number((((level - 3) / 7) * 1.1).toFixed(4));

  const clampOverride = (val, fallback, min = 0, max = 1.5) =>
    typeof val === 'number' && Number.isFinite(val)
      ? Math.max(min, Math.min(max, val))
      : fallback;

  const callTendency = clampOverride(
    overrides.callTendency,
    Number((0.92 - ratio * 0.47).toFixed(4)),
  );
  const kongTendency = clampOverride(
    overrides.kongTendency,
    Number((0.5 + ratio * 0.35).toFixed(4)),
  );
  const flushTendency = clampOverride(
    overrides.flushTendency,
    level < 4 ? 0 : Number((0.4 + ratio * 0.7).toFixed(4)),
  );

  return {
    intelligence: level,
    ratio,
    tier,
    useUkeire,
    ukeireWeight,
    fanWeight,
    defenseWeight,
    callTendency,
    kongTendency,
    flushTendency,
  };
}

/**
 * 将权威平台正式整数档位（1..10，1 最低、10 最高）、命名预设或策略对象单调映射为行为参数。
 *
 * - 裸数字及 `{ intelligence | level | difficulty }` 一律按 1..10 单一尺度解释并钳位，
 *   绝不重叠解释 0..1 / 1..3 / 0..100。
 * - 如需百分制输入，仅接受显式无歧义字段 `{ intelligencePercent: 0..100 }`。
 */
export function normalizeIntelligence(level = DEFAULT_BOT_INTELLIGENCE) {
  const { intelligence, overrides } = extractIntelligenceAndOverrides(
    level,
    DEFAULT_BOT_INTELLIGENCE,
  );
  return buildIntelligenceProfile(intelligence, overrides);
}

function getShantenOpts(view) {
  const allowSevenPairs = view?.guangdong?.allowSevenPairs !== false;
  return {
    allowSevenPairs,
    strictSevenPairs: false,
    allowThirteenOrphans: true,
    wildCodes: [],
    allowedCodes: TILE_CODES_34,
  };
}

/**
 * 提取与 `BOT_CONTRACT.signals` 严格一致的标量特征字典（纯可见信息，禁读他家暗手）。
 */
export function extractGuangdongSignals(stateView, legalActions = []) {
  const actions = Array.isArray(legalActions) ? legalActions : [];
  const allTiles = getConcealedFromView(stateView);
  const selfPlayer =
    stateView?.viewerSeat !== null &&
    stateView?.viewerSeat !== undefined &&
    Array.isArray(stateView?.players)
      ? stateView.players[stateView.viewerSeat]
      : null;

  const ownMelds = selfPlayer?.melds || [];
  const openMeldCount = ownMelds.length;
  const shantenOpts = getShantenOpts(stateView);
  const shanten =
    allTiles.length > 0
      ? estimateShanten(allTiles, openMeldCount, shantenOpts)
      : 8;

  const gd = stateView?.guangdong || {};
  const minFan = gd.minFan ?? DEFAULT_GUANGDONG_OPTIONS.minFan;
  const maxFan = gd.maxFan ?? DEFAULT_GUANGDONG_OPTIONS.maxFan;
  const allowSevenPairs = gd.allowSevenPairs !== false;

  const roundWind = stateView?.roundWind || 'E';
  const seatWind = selfPlayer?.seatWind || 'E';
  const valueSet = getValueHonorSet(roundWind, seatWind);

  const fanInfo = estimateVisibleFanPotential(
    allTiles,
    ownMelds,
    roundWind,
    seatWind,
    allowSevenPairs,
  );

  const winActions = actions.filter((a) => a.type === 'tsumo' || a.type === 'ron');
  let gdEstimatedFan = fanInfo.estimatedFan;
  if (winActions.length > 0) {
    gdEstimatedFan = Math.max(
      ...winActions.map((a) => a.cappedFan ?? a.winDetails?.cappedFan ?? gdEstimatedFan),
    );
  }

  const allOwnVisible = getOwnVisibleTiles(allTiles, ownMelds);
  const gdValueHonorCount = allOwnVisible.filter((t) => valueSet.has(t.code)).length;
  const gdKongCount = ownMelds.filter(
    (m) =>
      m.type === MELD_TYPE.OPEN_KONG ||
      m.type === MELD_TYPE.ADDED_KONG ||
      m.type === MELD_TYPE.CONCEALED_KONG,
  ).length;

  const players = Array.isArray(stateView?.players) ? stateView.players : [];
  const selfScore = selfPlayer ? selfPlayer.score : 0;
  const oppPlayers = players.filter((p) => p.seat !== stateView?.viewerSeat);
  const maxOppScore =
    oppPlayers.length > 0 ? Math.max(...oppPlayers.map((p) => p.score)) : 0;
  const gdOpenThreatCount = oppPlayers.filter(
    (p) => p.active && Array.isArray(p.melds) && p.melds.length >= 2,
  ).length;

  return {
    shanten,
    isTenpai: shanten <= 0 ? 1 : 0,
    canWin: winActions.length > 0 ? 1 : 0,
    canClaim: actions.some(
      (a) => a.type === 'pong' || a.type === 'chow' || a.type === 'kong',
    )
      ? 1
      : 0,
    wallRemaining: stateView?.wallRemaining ?? 0,
    handCount: allTiles.length,
    meldCount: openMeldCount,
    isMenzen: selfPlayer?.isMenzen ? 1 : 0,
    isDealer:
      stateView?.viewerSeat !== null && stateView?.viewerSeat === stateView?.dealer
        ? 1
        : 0,
    score: selfScore,
    scoreLead: selfScore - maxOppScore,
    legalCount: actions.length,
    gdMinFan: minFan,
    gdMaxFan: maxFan,
    gdEstimatedFan,
    gdMeetsMinFan: gdEstimatedFan >= minFan ? 1 : 0,
    gdDominantSuitCount: fanInfo.dominantSuitCount,
    gdHonorCount: fanInfo.honorCount,
    gdValueHonorCount,
    gdPassedWinLocked: gd.viewerPassedWinLocked ? 1 : 0,
    gdKongCount,
    gdTableKongCount: stateView?.tableKongs ?? 0,
    gdCanKong: actions.some(
      (a) => a.type === 'kong' || a.type === 'ankan' || a.type === 'kakan',
    )
      ? 1
      : 0,
    gdCanChow: actions.some((a) => a.type === 'chow') ? 1 : 0,
    gdCanPong: actions.some((a) => a.type === 'pong') ? 1 : 0,
    gdOpenThreatCount,
  };
}

function computeGuangdongTileSafety(view, code, visibleCounts) {
  const selfSeat = view?.viewerSeat;
  let safety = 0;
  let threateningOpponents = 0;

  for (const p of view?.players || []) {
    if (p.seat === selfSeat || !p.active) continue;
    const melds = Array.isArray(p.melds) ? p.melds : [];
    const isThreat = melds.length >= 2 || (melds.length >= 1 && (view?.wallRemaining ?? 83) <= 24);
    if (!isThreat) continue;
    threateningOpponents += 1;

    // 1. 现物安全（对手已弃过）
    const inDiscardLog = (p.discardLog || []).some((d) => d.code === code);
    if (inDiscardLog) {
      safety += 14;
      continue;
    }

    // 2. 识别对手公开染手（混一色 / 清一色）威胁
    const meldSuits = new Set();
    for (const m of melds) {
      if (m.code && isSuitTile(m.code)) meldSuits.add(m.code[1]);
    }
    if (melds.length >= 2 && meldSuits.size === 1) {
      const targetSuit = [...meldSuits][0];
      if (isSuitTile(code) && code[1] === targetSuit) {
        safety -= 16;
      } else if (isHonorTile(code)) {
        const idx = tileCodeToIndex(code);
        const vis = idx >= 0 ? visibleCounts[idx] : 0;
        safety += vis >= 2 ? 6 : -6;
      } else {
        safety += 8;
      }
      continue;
    }

    // 3. 常规绝张/幺九/中张危险度
    if (isHonorTile(code)) {
      const idx = tileCodeToIndex(code);
      const vis = idx >= 0 ? visibleCounts[idx] : 0;
      safety += vis >= 2 ? 8 : 1;
    } else if (isTerminalTile(code)) {
      safety += 3;
    } else {
      const r = Number(code[0]);
      if (r >= 4 && r <= 6) safety -= 4;
    }
  }

  return { safety, threateningOpponents };
}

function scoreGuangdongAction(view, action, ctx) {
  const {
    profile,
    allTiles,
    selfPlayer,
    ownMelds,
    openMeldCount,
    shantenOpts,
    visibleCounts,
    baseShanten,
    baseFanInfo,
    minFan,
    roundWind,
    seatWind,
    valueSet,
  } = ctx;

  // 1. 胡牌动作永远最优先
  if (action.type === 'tsumo' || action.type === 'ron') {
    const fanBonus = (action.cappedFan ?? action.winDetails?.cappedFan ?? 1) * 10;
    return 1000 + fanBonus;
  }

  // 2. 暗杠 / 补杠
  if (action.type === 'ankan' || action.type === 'kakan') {
    const isVal = valueSet.has(action.code);
    let score = 140 + profile.kongTendency * 45 + (isVal ? 25 : 0);

    // 高智商评估补杠被抢杠包三家的风险
    if (action.type === 'kakan' && profile.defenseWeight > 0) {
      const openThreats = (view.players || []).filter(
        (p) => p.seat !== view.viewerSeat && p.active && (p.melds?.length || 0) >= 2,
      ).length;
      if (openThreats > 0 && (view.wallRemaining ?? 83) <= 28) {
        score -= 120 * profile.defenseWeight;
      }
    }

    // 暗杠若破坏门清平胡且导致 0 番无役（例如非役牌暗杠且无花色/碰碰胡潜力）
    if (
      action.type === 'ankan' &&
      profile.fanWeight > 0 &&
      minFan >= 1 &&
      !isVal &&
      baseFanInfo.pinghuViable &&
      baseFanInfo.nonZeroSuits >= 2
    ) {
      score -= 160 * profile.fanWeight;
    }

    return score;
  }

  // 3. 出牌评估
  if (action.type === 'discard') {
    const tile = action.tile;
    const remaining = allTiles.filter((t) => t.id !== tile.id);
    const postShanten = estimateShanten(remaining, openMeldCount, shantenOpts);

    let score = -postShanten * 40;

    if (profile.useUkeire) {
      const uke = calculateUkeire(remaining, openMeldCount, visibleCounts, shantenOpts);
      score += uke.totalRemaining * profile.ukeireWeight;
    }

    // 基础孤张倾向
    const copies = allTiles.filter((t) => t.code === tile.code).length;
    if (isHonorTile(tile.code)) {
      if (copies === 1) score += 6;
      else if (copies >= 2) score -= 5;
    } else if (isTerminalTile(tile.code)) {
      score += 2.5;
    } else if (isSimpleTile(tile.code)) {
      const r = tile.rank;
      if (r >= 4 && r <= 6) score -= 2.5;
    }

    // 广东鸡平胡番型追求（由 fanWeight 随 intelligence 缩放）
    if (profile.fanWeight > 0) {
      const isVal = valueSet.has(tile.code);

      // 保护役牌对子/刻子（中发白/圈风/门风一旦成刻即过 1 番起胡门槛）
      if (isVal && copies >= 2) {
        score -= 22 * profile.fanWeight;
      }

      // 若起胡 >= 1 且尚未达标：保平胡（优先清掉单张字牌）
      if (minFan >= 1 && baseFanInfo.estimatedFan < minFan) {
        if (baseFanInfo.openPongCount === 0 && isHonorTile(tile.code) && copies === 1) {
          score += (isVal ? 8 : 20) * profile.fanWeight;
        }
      }

      // 混一色 / 清一色染手倾向
      if (baseFanInfo.dominantSuitCount >= 9 && profile.flushTendency > 0) {
        if (isSuitTile(tile.code) && tile.suit !== baseFanInfo.dominantSuit) {
          score += 18 * profile.flushTendency;
        } else if (isSuitTile(tile.code) && tile.suit === baseFanInfo.dominantSuit) {
          score -= 10 * profile.flushTendency;
        }
      }

      // 碰碰胡倾向（无吃副露且对刻多）
      if (baseFanInfo.allPongsLikely && copies >= 2) {
        score -= 12 * profile.fanWeight;
      }
    }

    // 公开副露防守（由 defenseWeight 随 intelligence 缩放）
    if (profile.defenseWeight > 0) {
      const { safety, threateningOpponents } = computeGuangdongTileSafety(
        view,
        tile.code,
        visibleCounts,
      );
      if (threateningOpponents > 0) {
        const foldMult = postShanten >= 2 ? 1.8 : postShanten === 1 ? 0.9 : 0.35;
        score += safety * profile.defenseWeight * foldMult;
      }
    }

    return score;
  }

  // 4. 反应窗口：过
  if (action.type === 'pass') {
    return 10;
  }

  // 5. 反应窗口：吃 / 碰 / 明杠
  if (action.type === 'pong' || action.type === 'chow' || action.type === 'kong') {
    const code = action.code;
    const usedSet = new Set(action.tileIds || []);
    const afterHand = allTiles.filter((t) => !usedSet.has(t.id));
    const nextOpenCount = openMeldCount + 1;

    let bestPostShanten = 8;
    if (action.type === 'kong') {
      bestPostShanten = estimateShanten(afterHand, nextOpenCount, shantenOpts);
    } else {
      const seen = new Set();
      for (const t of afterHand) {
        if (seen.has(t.code)) continue;
        seen.add(t.code);
        const rem = afterHand.filter((x) => x.id !== t.id);
        const sh = estimateShanten(rem, nextOpenCount, shantenOpts);
        if (sh < bestPostShanten) bestPostShanten = sh;
      }
    }

    const improvement = baseShanten - bestPostShanten;
    const isVal = valueSet.has(code);

    // 明杠在广东麻将有即时 +3 杠分收益；但非役牌杠仍需考虑是否毁平胡陷入无番死局
    if (action.type === 'kong') {
      let kongScore = 24 + improvement * 24 + profile.kongTendency * 30;
      if (isVal) kongScore += 35;
      if (
        profile.fanWeight > 0 &&
        minFan >= 1 &&
        !isVal &&
        baseFanInfo.openChowCount > 0 &&
        baseFanInfo.nonZeroSuits >= 2
      ) {
        kongScore -= 95 * profile.fanWeight;
      }
      return kongScore;
    }

    if (improvement <= 0 && !isVal) {
      return -15;
    }

    let callScore = 20 + Math.max(0, improvement) * 28 * profile.callTendency;

    // 中/高智商执行广式鸡平胡番型意识检查
    if (profile.fanWeight > 0 && minFan >= 1) {
      const nextMelds = [
        ...ownMelds,
        {
          type: action.type === 'chow' ? MELD_TYPE.CHOW : MELD_TYPE.PONG,
          code,
          tiles: [{ code }, { code }, { code }],
        },
      ];
      const hasOpenChowAfter = nextMelds.some((m) => m.type === MELD_TYPE.CHOW);
      const hasOpenPongAfter = nextMelds.some((m) => m.type !== MELD_TYPE.CHOW);

      if (action.type === 'pong' && isVal) {
        // 碰役牌立刻锁 1 番过起胡门槛！
        callScore += 45 * profile.fanWeight;
      } else if (action.type === 'pong' && !isVal) {
        // 关键广式番型陷阱检测：已有吃牌又碰非役牌数牌，既毁平胡又毁碰碰胡，
        // 若还多门数牌（无混/清一色）且手牌无役牌刻 -> 落入 0 番鸡胡死胡同！
        const hasGuaranteedFan =
          baseFanInfo.estimatedFan >= minFan && !baseFanInfo.pinghuViable;
        const canStillFlush =
          baseFanInfo.nonZeroSuits <= 1 ||
          (isSuitTile(code) &&
            code[1] === baseFanInfo.dominantSuit &&
            baseFanInfo.dominantSuitCount >= 10);

        if (hasOpenChowAfter && hasOpenPongAfter && !hasGuaranteedFan && !canStillFlush) {
          callScore -= 95 * profile.fanWeight;
        } else if (
          baseFanInfo.pinghuViable &&
          !hasGuaranteedFan &&
          !canStillFlush &&
          !baseFanInfo.allPongsLikely
        ) {
          callScore -= 55 * profile.fanWeight;
        }
      } else if (action.type === 'chow') {
        // 吃牌若仍保持全顺无字（平胡路）或同色染手，给予正向鼓励；若毁碰碰胡则扣分
        if (baseFanInfo.pinghuViable) {
          callScore += 18 * profile.fanWeight;
        } else if (baseFanInfo.openPongCount > 0 && baseFanInfo.estimatedFan < minFan) {
          const canStillFlush =
            isSuitTile(code) &&
            code[1] === baseFanInfo.dominantSuit &&
            baseFanInfo.dominantSuitCount >= 10;
          if (!canStillFlush) {
            callScore -= 65 * profile.fanWeight;
          }
        }
      }
    }

    return callScore;
  }

  return 0;
}

function scoreAllGuangdongActions(stateView, legalActions, profile) {
  const allTiles = getConcealedFromView(stateView);
  const selfPlayer =
    stateView?.viewerSeat !== null &&
    stateView?.viewerSeat !== undefined &&
    Array.isArray(stateView?.players)
      ? stateView.players[stateView.viewerSeat]
      : null;
  const ownMelds = selfPlayer?.melds || [];
  const openMeldCount = ownMelds.length;
  const shantenOpts = getShantenOpts(stateView);
  const visibleCounts = countVisibleTiles(stateView);
  const baseShanten =
    allTiles.length > 0
      ? estimateShanten(allTiles, openMeldCount, shantenOpts)
      : 8;

  const gd = stateView?.guangdong || {};
  const minFan = gd.minFan ?? DEFAULT_GUANGDONG_OPTIONS.minFan;
  const allowSevenPairs = gd.allowSevenPairs !== false;
  const roundWind = stateView?.roundWind || 'E';
  const seatWind = selfPlayer?.seatWind || 'E';
  const valueSet = getValueHonorSet(roundWind, seatWind);

  const baseFanInfo = estimateVisibleFanPotential(
    allTiles,
    ownMelds,
    roundWind,
    seatWind,
    allowSevenPairs,
  );

  const ctx = {
    profile,
    allTiles,
    selfPlayer,
    ownMelds,
    openMeldCount,
    shantenOpts,
    visibleCounts,
    baseShanten,
    baseFanInfo,
    minFan,
    roundWind,
    seatWind,
    valueSet,
  };

  const scored = legalActions.map((action) => ({
    action,
    score: scoreGuangdongAction(stateView, action, ctx),
  }));

  scored.sort((a, b) => {
    if (Math.abs(b.score - a.score) > 1e-9) return b.score - a.score;
    return a.action.id < b.action.id ? -1 : a.action.id > b.action.id ? 1 : 0;
  });

  return { scored, ctx };
}

/**
 * 广东麻将默认 Bot：权威 1..10 整数档位 / 命名预设 / 策略对象真实单调映射到行为，零泄漏且完全确定。
 */
export function chooseGuangdongBotAction(
  stateView,
  legalActions,
  level = DEFAULT_BOT_INTELLIGENCE,
) {
  if (!Array.isArray(legalActions) || legalActions.length === 0) {
    throw new Error('chooseGuangdongBotAction received empty legalActions');
  }
  if (legalActions.length === 1) {
    return legalActions[0].id;
  }

  const profile = normalizeIntelligence(level);
  const { scored } = scoreAllGuangdongActions(stateView, legalActions, profile);
  return scored[0].action.id;
}

/**
 * 在未校准 [0, 1] 启发式期望效用（`expected_utility`，非胜率概率）尺度上评估所有合法动作（CONTRACT.md `evaluate`）。
 * 空候选与正常候选路径均输出稳定 `evaluatorVersion`、`calibrated: false` 并与难度预算协调。
 */
export function evaluateGuangdongActions(stateView, legalActions = [], budget = {}) {
  const { intelligence, overrides } = extractIntelligenceAndOverrides(
    budget,
    DEFAULT_EVALUATE_INTELLIGENCE,
  );
  const profile = buildIntelligenceProfile(intelligence, overrides);

  if (!Array.isArray(legalActions) || legalActions.length === 0) {
    return {
      metric: 'expected_utility',
      calibrated: false,
      evaluatorVersion: GUANGDONG_EVALUATOR_VERSION,
      intelligence: profile.intelligence,
      samples: 0,
      values: {},
      bestAction: null,
    };
  }

  const { scored } = scoreAllGuangdongActions(stateView, legalActions, profile);

  const values = {};
  const top = scored[0].score;
  const scale = 60;

  for (const { action, score } of scored) {
    if (action.type === 'tsumo' || action.type === 'ron') {
      values[action.id] = 0.98;
    } else {
      const diff = (score - top) / scale;
      const baseUtility = Math.max(0.05, Math.min(0.85, 0.5 + score / 400));
      const rel = 1 / (1 + Math.exp(-diff));
      values[action.id] = Number(
        Math.max(0.01, Math.min(0.95, baseUtility * 0.5 + rel * 0.5)).toFixed(4),
      );
    }
  }

  return {
    metric: 'expected_utility',
    calibrated: false,
    evaluatorVersion: GUANGDONG_EVALUATOR_VERSION,
    intelligence: profile.intelligence,
    samples: legalActions.length,
    values,
    bestAction: scored[0].action.id,
  };
}

/**
 * 为 `legal(state, seat)` 补充广东麻将专属动作元数据（严格只读该席自身手牌与公开桌态，绝不泄露隐私）。
 */
export function enrichLegalActions(state, seat, legalActions) {
  if (!Array.isArray(legalActions) || legalActions.length === 0) return [];
  const player = state.players[seat];
  if (!player) return legalActions;

  const roundWind = state.roundWind || 'E';
  const seatWind = player.seatWind || 'E';
  const kongUnit =
    state.config?.kongScoreEnabled === false
      ? 0
      : (state.config?.baseUnit ?? DEFAULT_GUANGDONG_OPTIONS.baseUnit);

  const ownConcealed = player.drawnTile
    ? [...player.hand, player.drawnTile]
    : [...player.hand];
  const ownMelds = player.melds || [];
  const hasOpenPongOrKong = ownMelds.some((m) => m.type !== MELD_TYPE.CHOW);
  const allOwnVisible = getOwnVisibleTiles(ownConcealed, ownMelds);
  const { dominantSuit } = analyzeSuitCounts(allOwnVisible);
  const hasWinOption = legalActions.some((a) => a.type === 'ron');

  return legalActions.map((action) => {
    const enriched = {
      ...action,
      variant: 'mj-guangdong',
    };

    if (action.type === 'tsumo' || action.type === 'ron') {
      const evalRes = action.winDetails || null;
      if (evalRes && evalRes.ok) {
        const winType =
          action.type === 'tsumo'
            ? 'tsumo'
            : action.isRobKong
              ? 'rob_kong'
              : 'ron';
        const payout = computeSingleWinnerPayout({
          winType,
          seat,
          fromSeat: action.fromSeat ?? seat,
          isAfterKongDraw: Boolean(state.turnFlags?.afterKongDraw && winType === 'tsumo'),
          lastKong: state.variantState?.lastKong || null,
          evalRes,
        });

        enriched.rawFan = evalRes.rawFan;
        enriched.cappedFan = evalRes.cappedFan;
        enriched.capped = evalRes.capped;
        enriched.fanNames = [...evalRes.fanNames];
        enriched.estimatedPayout = payout.totalPayout;
        enriched.payoutMode = payout.payoutMode;
        enriched.isBaoPai = payout.isBaoPai;

        const tileCode = action.tile?.code || action.code;
        const tileLbl = tileCode ? formatTileLabel(tileCode) : '';
        const capTag = evalRes.capped ? '·爆胡' : '';
        const baoTag = payout.isBaoPai ? '·包牌' : '';
        if (winType === 'tsumo') {
          enriched.label = `自摸胡 ${tileLbl}（${evalRes.cappedFan}番${capTag}${baoTag}）`;
        } else if (winType === 'rob_kong') {
          enriched.label = `抢杠胡 ${tileLbl}（${evalRes.cappedFan}番${capTag}${baoTag}）`;
        } else {
          enriched.label = `荣和 ${tileLbl}（${evalRes.cappedFan}番${capTag}）`;
        }
      }
      return enriched;
    }

    if (action.type === 'discard' && action.tile) {
      const code = action.tile.code;
      const rem = ownConcealed.filter((t) => t.id !== action.tile.id);
      const remHasHonors =
        rem.some((t) => isHonorTile(t.code)) ||
        ownMelds.some((m) => m.tiles.some((t) => isHonorTile(t.code)));
      enriched.isHonor = isHonorTile(code);
      enriched.isValueHonor = isValueHonorCode(code, roundWind, seatWind);
      enriched.isTerminal = isTerminalTile(code);
      enriched.preservesPinghu = !hasOpenPongOrKong && !remHasHonors;
      enriched.preservesFlushCandidate =
        isSuitTile(code) && action.tile.suit !== dominantSuit;
      return enriched;
    }

    if (
      action.type === 'chow' ||
      action.type === 'pong' ||
      action.type === 'kong' ||
      action.type === 'ankan' ||
      action.type === 'kakan'
    ) {
      const isKongAction =
        action.type === 'kong' || action.type === 'ankan' || action.type === 'kakan';
      enriched.isValueHonorMeld =
        action.type !== 'chow' && isValueHonorCode(action.code, roundWind, seatWind);
      enriched.breaksPinghu = action.type !== 'chow';
      enriched.kongImmediateGain = !isKongAction
        ? 0
        : action.type === 'ankan'
          ? 6 * kongUnit
          : 3 * kongUnit;
      return enriched;
    }

    if (action.type === 'pass') {
      enriched.triggersPassedWinLock = hasWinOption;
      return enriched;
    }

    return enriched;
  });
}
