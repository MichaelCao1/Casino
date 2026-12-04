/**
 * 湖南麻将（岳阳红中转转）零泄密 Bot、标量信号提取与动作估值器。
 *
 * 严格约束：
 * - 仅读取 `observe(state, seat)` 返回的脱敏投影 `stateView` 与 `legalActions`，
 *   绝不访问牌墙、RNG 或其他席位的暗手牌。
 * - 全程确定性（绝不调用 Math.random() 或读取系统时间）。
 * - 将平台统一的 1..10 整数 `intelligence` 档位（及无歧义显式尺度字段 / 字符串预设）
 *   严格单调映射到候选搜索预算与真实战术行为。
 */

import {
  TILE_CODES_34,
  tileCodeToIndex,
  isTerminalTile,
  isSimpleTile,
  isSuitTile,
  estimateShanten,
  countVisibleTiles,
  calculateUkeire,
  findWaits,
} from '../mahjong-core/index.mjs';

import {
  RED_DRAGON_CODE,
  countDistinctWildEntities,
} from './rules.mjs';

export const BOT_CONTRACT = Object.freeze({
  signals: Object.freeze([
    'shanten',
    'isTenpai',
    'canWin',
    'canClaim',
    'wallRemaining',
    'handCount',
    'meldCount',
    'isMenzen',
    'isDealer',
    'score',
    'scoreLead',
    'legalCount',
    'wildCount',
    'visibleWildCount',
    'remainingWildEstimate',
    'canRobKong',
    'canFourRedDragons',
    'hardWinPotential',
    'birdBudget',
    'tableKongCount',
    'maxOpponentMelds',
    'sevenPairsPairs',
    'dominantSuitCount',
    'enableRedDragonWild',
    'allowDianPao',
  ]),
  actions: Object.freeze([
    'tsumo',
    'ron',
    'discard',
    'pong',
    'kong',
    'ankan',
    'kakan',
    'pass',
  ]),
  signalLabels: Object.freeze({
    shanten: '当前向听数',
    isTenpai: '是否已听牌',
    canWin: '当前是否可胡牌',
    canClaim: '当前是否可碰或明杠',
    wallRemaining: '剩余牌墙张数',
    handCount: '当前暗手牌张数',
    meldCount: '己方副露组数',
    isMenzen: '己方是否门清',
    isDealer: '己方是否庄家',
    score: '己方当前积分',
    scoreLead: '领先最高对手分差',
    legalCount: '当前合法动作数',
    wildCount: '手牌红中赖子张数',
    visibleWildCount: '桌面与手牌已见红中数',
    remainingWildEstimate: '未现红中估计张数',
    canRobKong: '是否可抢杠胡（包三家）',
    canFourRedDragons: '是否触发四红中特例自摸',
    hardWinPotential: '无红中硬胡潜力',
    birdBudget: '胡牌可翻鸟张数上限',
    tableKongCount: '本局已成立杠牌数',
    maxOpponentMelds: '对手最高副露组数',
    sevenPairsPairs: '门清自然对子数',
    dominantSuitCount: '最强单花色张数',
    enableRedDragonWild: '本桌是否启用红中赖子',
    allowDianPao: '本桌是否允许点炮',
  }),
  actionLabels: Object.freeze({
    tsumo: '自摸胡牌',
    ron: '荣和 / 抢杠胡',
    discard: '打出单牌',
    pong: '碰牌',
    kong: '明杠（点杠）',
    ankan: '暗杠',
    kakan: '补杠（回头杠）',
    pass: '过牌',
  }),
});

export const HUNAN_EVALUATOR_VERSION = 'mj-hunan-eval/1.0.0';
export const INTELLIGENCE_MIN = 1;
export const INTELLIGENCE_MAX = 10;
export const DEFAULT_INTELLIGENCE = 5;

const PONG_REPLY_BUDGET_BY_LEVEL = Object.freeze([2, 4, 6, 8, 10, 11, 11, 11, 11, 11]);
const UKEIRE_CANDIDATE_BUDGET_BY_LEVEL = Object.freeze([0, 0, 0, 3, 5, 8, 10, 12, 13, 14]);
const LIVE_WAIT_CANDIDATE_BUDGET_BY_LEVEL = Object.freeze([0, 0, 0, 0, 0, 2, 5, 8, 11, 14]);

function clampIntelligenceLevel(raw) {
  if (typeof raw !== 'number' || !Number.isFinite(raw)) return DEFAULT_INTELLIGENCE;
  return Math.max(INTELLIGENCE_MIN, Math.min(INTELLIGENCE_MAX, Math.round(raw)));
}

/**
 * 解析平台统一的 1..10 整数智能档位（1 最低、10 最高）。
 * 严禁将同一个裸数字同时猜测为 0..1 百分比、1..5 档或 0..100 分值。
 */
function parseNumericIntelligence(raw) {
  return clampIntelligenceLevel(raw);
}

function parseExplicitRatio(raw) {
  if (typeof raw !== 'number' || !Number.isFinite(raw)) return DEFAULT_INTELLIGENCE;
  const clamped = Math.max(0, Math.min(1, raw));
  return clampIntelligenceLevel(
    INTELLIGENCE_MIN + clamped * (INTELLIGENCE_MAX - INTELLIGENCE_MIN),
  );
}

function parseExplicitPercent(raw) {
  if (typeof raw !== 'number' || !Number.isFinite(raw)) return DEFAULT_INTELLIGENCE;
  const clamped = Math.max(0, Math.min(100, raw));
  return clampIntelligenceLevel(
    INTELLIGENCE_MIN + (clamped / 100) * (INTELLIGENCE_MAX - INTELLIGENCE_MIN),
  );
}

function parseExplicitTier5(raw) {
  if (typeof raw !== 'number' || !Number.isFinite(raw)) return DEFAULT_INTELLIGENCE;
  const clamped = Math.max(1, Math.min(5, raw));
  return clampIntelligenceLevel(
    INTELLIGENCE_MIN + ((clamped - 1) / 4) * (INTELLIGENCE_MAX - INTELLIGENCE_MIN),
  );
}

function parseStringIntelligence(label) {
  const normalized = String(label || '').trim().toLowerCase();
  if (!normalized) return DEFAULT_INTELLIGENCE;
  if (/^[+-]?\d+(?:\.\d+)?$/.test(normalized)) {
    return parseNumericIntelligence(Number(normalized));
  }
  switch (normalized) {
    case 'easy':
    case 'novice':
    case 'low':
      return 2;
    case 'hard':
    case 'strong':
    case 'high':
      return 8;
    case 'expert':
    case 'master':
      return 10;
    case 'normal':
    case 'medium':
    default:
      return DEFAULT_INTELLIGENCE;
  }
}

/**
 * 将平台统一的整数档位（1..10）、字符串预设或策略配置对象
 * 单调映射为确定性的候选搜索预算与战术行为参数。
 *
 * 尺度约定（无歧义）：
 * - 裸数字与 `intelligence` / `level` / `skill`：一律按 1..10 档位解析并钳制（1 最低，10 最高）。
 * - 扩展尺度仅通过无歧义显式字段传入：`intelligencePercent`（0..100）、
 *   `intelligenceRatio`（0..1）、`tier5`（1..5）。
 */
export function normalizeIntelligence(level = DEFAULT_INTELLIGENCE) {
  let intelLevel = DEFAULT_INTELLIGENCE;
  let overrides = null;

  if (typeof level === 'number') {
    intelLevel = parseNumericIntelligence(level);
  } else if (typeof level === 'string') {
    intelLevel = parseStringIntelligence(level);
  } else if (typeof level === 'object' && level !== null) {
    overrides = level;
    if (typeof level.intelligence === 'number' && Number.isFinite(level.intelligence)) {
      intelLevel = parseNumericIntelligence(level.intelligence);
    } else if (typeof level.intelligence === 'string') {
      intelLevel = parseStringIntelligence(level.intelligence);
    } else if (typeof level.level === 'number' && Number.isFinite(level.level)) {
      intelLevel = parseNumericIntelligence(level.level);
    } else if (typeof level.level === 'string') {
      intelLevel = parseStringIntelligence(level.level);
    } else if (typeof level.skill === 'number' && Number.isFinite(level.skill)) {
      intelLevel = parseNumericIntelligence(level.skill);
    } else if (
      typeof level.intelligencePercent === 'number' &&
      Number.isFinite(level.intelligencePercent)
    ) {
      intelLevel = parseExplicitPercent(level.intelligencePercent);
    } else if (
      typeof level.intelligenceRatio === 'number' &&
      Number.isFinite(level.intelligenceRatio)
    ) {
      intelLevel = parseExplicitRatio(level.intelligenceRatio);
    } else if (typeof level.tier5 === 'number' && Number.isFinite(level.tier5)) {
      intelLevel = parseExplicitTier5(level.tier5);
    } else if (typeof level.difficulty === 'string') {
      intelLevel = parseStringIntelligence(level.difficulty);
    }
  }

  const clamped = clampIntelligenceLevel(intelLevel);
  const idx = clamped - INTELLIGENCE_MIN;
  const ratio = idx / (INTELLIGENCE_MAX - INTELLIGENCE_MIN);
  const tier = clamped <= 3 ? 'easy' : clamped >= 7 ? 'hard' : 'normal';

  const pongReplyBudget = PONG_REPLY_BUDGET_BY_LEVEL[idx];
  const ukeireCandidateBudget = UKEIRE_CANDIDATE_BUDGET_BY_LEVEL[idx];
  const liveWaitCandidateBudget = LIVE_WAIT_CANDIDATE_BUDGET_BY_LEVEL[idx];
  const searchBudget = pongReplyBudget + ukeireCandidateBudget + liveWaitCandidateBudget;

  const useUkeire = ukeireCandidateBudget > 0;
  const useLiveTenpaiWaits = liveWaitCandidateBudget > 0;

  const baseProfile = {
    level: clamped,
    intelligence: clamped,
    strength: Number(ratio.toFixed(4)),
    tier,
    pongReplyBudget,
    ukeireCandidateBudget,
    liveWaitCandidateBudget,
    searchBudget,
    useUkeire,
    useLiveTenpaiWaits,
    shantenWeight: 24 + ratio * 24,
    ukeireWeight: useUkeire ? 1.0 + ratio * 2.2 : 0,
    liveWaitWeight: useLiveTenpaiWaits ? 6.0 + ratio * 8.0 : 0,
    defenseWeight: clamped < 4 ? 0 : Math.max(0, (ratio - 2 / 9) * 1.6),
    robKongCaution: clamped < 5 ? 0 : Math.max(0, (ratio - 3 / 9) * 1.8),
    sevenPairsAwareness: clamped < 5 ? 0 : Math.max(0, (ratio - 3 / 9) * 1.8),
    pureSuitAwareness: clamped < 6 ? 0 : Math.max(0, (ratio - 4 / 9) * 2.0),
    aggression: 0.45 + ratio * 0.35,
    callTendency: 0.78 - ratio * 0.3,
    wildHoldBonus: 180 + ratio * 180,
  };

  if (overrides) {
    if (typeof overrides.aggression === 'number' && Number.isFinite(overrides.aggression)) {
      baseProfile.aggression = Math.max(0, Math.min(1, overrides.aggression));
    }
    if (typeof overrides.defense === 'number' && Number.isFinite(overrides.defense)) {
      baseProfile.defenseWeight = Math.max(0, Math.min(1.5, overrides.defense));
    }
    if (typeof overrides.callTendency === 'number' && Number.isFinite(overrides.callTendency)) {
      baseProfile.callTendency = Math.max(0, Math.min(1, overrides.callTendency));
    }
  }

  return baseProfile;
}

function getConcealedFromView(view) {
  const hand = Array.isArray(view?.hand) ? view.hand : [];
  return view?.drawnTile ? [...hand, view.drawnTile] : [...hand];
}

function getAllowedCodesFromView(view) {
  const enableWild = isWildEnabledInView(view);
  return enableWild
    ? [...TILE_CODES_34.slice(0, 27), RED_DRAGON_CODE]
    : TILE_CODES_34.slice(0, 27);
}

function isWildEnabledInView(view) {
  if (typeof view?.variantMeta?.enableRedDragonWild === 'boolean') {
    return view.variantMeta.enableRedDragonWild;
  }
  const wilds = view?.table?.wildTileCodes || [];
  return wilds.includes(RED_DRAGON_CODE);
}

function getHunanShantenOpts(view) {
  const enableWild = isWildEnabledInView(view);
  const allowSevenPairs =
    typeof view?.variantMeta?.allowSevenPairs === 'boolean'
      ? view.variantMeta.allowSevenPairs
      : true;

  return {
    allowSevenPairs,
    strictSevenPairs: false,
    allowThirteenOrphans: false,
    require258Pair: false,
    wildCodes: enableWild ? [RED_DRAGON_CODE] : [],
    allowedCodes: getAllowedCodesFromView(view),
  };
}

function countNaturalPairs(tiles, wildSet) {
  const counts = Object.create(null);
  for (const t of tiles) {
    if (!t || wildSet.has(t.code)) continue;
    counts[t.code] = (counts[t.code] || 0) + 1;
  }
  let pairs = 0;
  for (const cnt of Object.values(counts)) {
    pairs += Math.floor(cnt / 2);
  }
  return pairs;
}

function getDominantSuitInfo(allTiles, melds, wildSet) {
  const suitCounts = { m: 0, p: 0, s: 0 };
  let wildCount = 0;

  for (const t of allTiles) {
    if (!t) continue;
    if (wildSet.has(t.code)) {
      wildCount += 1;
    } else if (t.suit in suitCounts) {
      suitCounts[t.suit] += 1;
    }
  }
  for (const m of melds || []) {
    for (const t of m.tiles || []) {
      if (t && t.suit in suitCounts) {
        suitCounts[t.suit] += 1;
      }
    }
  }

  let bestSuit = 'm';
  let bestCount = suitCounts.m;
  for (const s of ['p', 's']) {
    if (suitCounts[s] > bestCount) {
      bestSuit = s;
      bestCount = suitCounts[s];
    }
  }
  return { bestSuit, countWithWilds: bestCount + wildCount, suitCounts };
}

function computeHunanTileSafety(view, code, visibleCounts) {
  const selfSeat = view.viewerSeat;
  let safety = 0;
  let threateningOpponents = 0;

  for (const p of view.players || []) {
    if (p.seat === selfSeat || !p.active) continue;
    const meldCnt = Array.isArray(p.melds) ? p.melds.length : 0;
    const isThreat =
      meldCnt >= 2 || (meldCnt >= 1 && (view.wallRemaining ?? 60) <= 28);
    if (!isThreat) continue;
    threateningOpponents += 1;

    const inDiscard = (p.discardLog || []).some((d) => d.code === code);
    if (inDiscard) {
      safety += 14;
    } else {
      const idx = tileCodeToIndex(code);
      const vis = idx >= 0 ? visibleCounts[idx] : 0;
      if (vis >= 3) safety += 9;
      else if (isTerminalTile(code)) safety += 3;
      else if (isSimpleTile(code)) {
        const r = Number(code[0]);
        if (r >= 4 && r <= 6) safety -= 5;
      }
    }
  }

  return { safety, threateningOpponents };
}

/**
 * 提取湖南岳阳红中转转的标量信号字典（与 `BOT_CONTRACT.signals` 逐键一致，严格零泄密）。
 */
export function extractHunanSignals(stateView, legalActions = []) {
  const view = stateView || {};
  const actions = Array.isArray(legalActions) ? legalActions : [];
  const allTiles = getConcealedFromView(view);
  const selfPlayer =
    view.viewerSeat !== null && Array.isArray(view.players)
      ? view.players[view.viewerSeat]
      : null;
  const openMeldCount = selfPlayer?.melds ? selfPlayer.melds.length : 0;

  const enableWild = isWildEnabledInView(view);
  const allowFourRed =
    enableWild && view.variantMeta?.allowFourRedDragons !== false;
  const allowDianPao = Boolean(view.variantMeta?.allowDianPao);
  const wildSet = new Set(enableWild ? [RED_DRAGON_CODE] : []);
  const shantenOpts = getHunanShantenOpts(view);

  const visibleCounts = countVisibleTiles(view);
  const redIdx = tileCodeToIndex(RED_DRAGON_CODE);
  const visibleWildCount = enableWild && redIdx >= 0 ? visibleCounts[redIdx] : 0;
  const wildCount = enableWild
    ? countDistinctWildEntities(allTiles, RED_DRAGON_CODE).wildCount
    : 0;
  const remainingWildEstimate = enableWild
    ? Math.max(0, 4 - visibleWildCount)
    : 0;

  const canWin = actions.some((a) => a.type === 'tsumo' || a.type === 'ron') ? 1 : 0;
  const canRobKong = actions.some((a) => a.type === 'ron' && a.isRobKong) ? 1 : 0;
  const canFourRedDragons = actions.some(
    (a) => a.type === 'tsumo' && a.isFourRedDragons,
  )
    ? 1
    : 0;

  let shanten =
    allTiles.length > 0
      ? estimateShanten(allTiles, openMeldCount, shantenOpts)
      : 8;

  if (canFourRedDragons) {
    shanten = -1;
  } else if (allowFourRed && wildCount === 3 && remainingWildEstimate >= 1) {
    shanten = Math.min(shanten, 0);
  }

  const maxOpponentMelds = (view.players || [])
    .filter((p) => p.seat !== view.viewerSeat)
    .reduce((mx, p) => Math.max(mx, Array.isArray(p.melds) ? p.melds.length : 0), 0);

  const selfScore = selfPlayer ? selfPlayer.score : 0;
  const oppScores = (view.players || [])
    .filter((p) => p.seat !== view.viewerSeat)
    .map((p) => p.score);
  const maxOppScore = oppScores.length > 0 ? Math.max(...oppScores) : 0;

  const wallRemaining = view.wallRemaining ?? 0;
  const configuredBirds = view.variantMeta?.birdCount ?? 4;
  const birdBudget = Math.min(configuredBirds, wallRemaining);

  const sevenPairsPairs =
    openMeldCount === 0 ? countNaturalPairs(allTiles, wildSet) : 0;
  const dominantSuit = getDominantSuitInfo(allTiles, selfPlayer?.melds || [], wildSet);

  return {
    shanten,
    isTenpai: shanten <= 0 ? 1 : 0,
    canWin,
    canClaim: actions.some((a) => a.type === 'pong' || a.type === 'kong') ? 1 : 0,
    wallRemaining,
    handCount: allTiles.length,
    meldCount: openMeldCount,
    isMenzen: selfPlayer?.isMenzen ? 1 : 0,
    isDealer: view.viewerSeat === view.dealer ? 1 : 0,
    score: selfScore,
    scoreLead: selfScore - maxOppScore,
    legalCount: actions.length,
    wildCount,
    visibleWildCount,
    remainingWildEstimate,
    canRobKong,
    canFourRedDragons,
    hardWinPotential: enableWild && wildCount === 0 ? 1 : 0,
    birdBudget,
    tableKongCount: view.tableKongs ?? 0,
    maxOpponentMelds,
    sevenPairsPairs,
    dominantSuitCount: dominantSuit.countWithWilds,
    enableRedDragonWild: enableWild ? 1 : 0,
    allowDianPao: allowDianPao ? 1 : 0,
  };
}

function countLiveTenpaiCopies(remainingHand, melds, visibleCounts, shantenOpts) {
  const waits = findWaits(remainingHand, melds, shantenOpts);
  let total = 0;
  for (const w of waits) {
    const idx = tileCodeToIndex(w.code);
    if (idx >= 0) {
      total += Math.max(0, 4 - visibleCounts[idx]);
    }
  }
  return { waitCount: waits.length, liveCopies: total };
}

function scoreDiscardCandidates(view, discardActions, ctx) {
  const {
    profile,
    allTiles,
    selfPlayer,
    openMeldCount,
    shantenOpts,
    visibleCounts,
    wildSet,
    dominantSuit,
    allowDianPao,
  } = ctx;

  // 同牌面代码在向听、进张、活张与安全度上等价，按 code 去重后统一分配候选搜索预算
  const uniqueByCode = new Map();
  for (const action of discardActions) {
    const tile = action.tile;
    if (!tile || !tile.code) continue;
    if (!uniqueByCode.has(tile.code)) {
      uniqueByCode.set(tile.code, tile);
    }
  }

  // 第一阶段：全部候选执行基础向听、红中保护、清一色/静态张力与防守安全度
  const candidates = [];
  for (const [code, tile] of uniqueByCode.entries()) {
    const remaining = allTiles.filter((t) => t.id !== tile.id);
    let score = 0;

    // 严格保护红中赖子
    if (wildSet.has(code)) {
      score -= profile.wildHoldBonus;
    }

    const postShanten = estimateShanten(remaining, openMeldCount, shantenOpts);
    score -= postShanten * profile.shantenWeight;

    // 清一色导向（中高智能在主花色 >= 9 张时优先打散门牌）
    if (
      profile.pureSuitAwareness > 0 &&
      dominantSuit.countWithWilds >= 9 &&
      isSuitTile(code)
    ) {
      if (tile.suit !== dominantSuit.bestSuit) {
        score += 14 * profile.pureSuitAwareness;
      } else {
        score -= 6 * profile.pureSuitAwareness;
      }
    }

    // 静态张力微调（边张/幺九略易舍出，中张略保留）
    if (isTerminalTile(code)) {
      score += 2.5;
    } else if (isSimpleTile(code)) {
      const r = tile.rank;
      if (r >= 4 && r <= 6) score -= 2.5;
    }

    // 防守安全度（开启点炮且中高智能面对高危副露对手时避险）
    if (profile.defenseWeight > 0 && allowDianPao) {
      const { safety, threateningOpponents } = computeHunanTileSafety(
        view,
        code,
        visibleCounts,
      );
      if (threateningOpponents > 0) {
        const foldMult = postShanten >= 2 ? 2.0 : 0.6;
        score += safety * profile.defenseWeight * foldMult;
      }
    }

    candidates.push({ code, remaining, postShanten, score });
  }

  const sortCandidates = (list) => {
    list.sort((a, b) => {
      if (Math.abs(b.score - a.score) > 1e-9) return b.score - a.score;
      return a.code < b.code ? -1 : a.code > b.code ? 1 : 0;
    });
  };

  sortCandidates(candidates);

  // 第二阶段：按 ukeireCandidateBudget 对排名前列的候选计算公开牌进张效率（ukeire）
  if (profile.useUkeire && profile.ukeireCandidateBudget > 0) {
    const limit = Math.min(candidates.length, profile.ukeireCandidateBudget);
    for (let i = 0; i < limit; i += 1) {
      const cand = candidates[i];
      const uke = calculateUkeire(
        cand.remaining,
        openMeldCount,
        visibleCounts,
        shantenOpts,
      );
      cand.score += uke.totalRemaining * profile.ukeireWeight;
    }
    sortCandidates(candidates);
  }

  // 第三阶段：按 liveWaitCandidateBudget 对听牌候选执行精确活张计数（仅用公开可见牌）
  if (profile.useLiveTenpaiWaits && profile.liveWaitCandidateBudget > 0) {
    const tenpaiCandidates = candidates.filter((c) => c.postShanten === 0);
    const limit = Math.min(tenpaiCandidates.length, profile.liveWaitCandidateBudget);
    for (let i = 0; i < limit; i += 1) {
      const cand = tenpaiCandidates[i];
      const liveInfo = countLiveTenpaiCopies(
        cand.remaining,
        selfPlayer?.melds || [],
        visibleCounts,
        shantenOpts,
      );
      cand.score += liveInfo.liveCopies * profile.liveWaitWeight;
      if (liveInfo.liveCopies === 0) {
        // 死听（0 活张）大幅扣分
        cand.score -= 40 * profile.strength;
      }
    }
  }

  const scoreByCode = new Map();
  for (const cand of candidates) {
    scoreByCode.set(cand.code, cand.score);
  }
  return scoreByCode;
}

function scoreHunanAction(view, action, ctx) {
  const {
    profile,
    allTiles,
    openMeldCount,
    shantenOpts,
    visibleCounts,
    wildSet,
    baseShanten,
    naturalPairs,
    maxOppMelds,
    wallRemaining,
  } = ctx;

  // 1. 有胡必胡（自摸 / 抢杠胡 / 点炮荣和）
  if (action.type === 'tsumo' || action.type === 'ron') {
    const bonus = action.isFourRedDragons ? 50 : action.isRobKong ? 30 : 0;
    return 1000 + bonus;
  }

  // 2. 暗杠 / 补杠评估（高智能考虑抢杠包三家风险！）
  if (action.type === 'ankan' || action.type === 'kakan') {
    if (wildSet.has(action.code)) return -200;

    if (action.type === 'kakan') {
      const idx = tileCodeToIndex(action.code);
      const vis = idx >= 0 ? visibleCounts[idx] : 0;
      const isLateOrMenacing = maxOppMelds >= 2 || wallRemaining <= 32;
      if (isLateOrMenacing && profile.robKongCaution > 0) {
        // 湖南红中抢杠胡包三家，高智能在对手多副露或中后期且牌面未现绝张时回避高危补杠
        const dangerPenalty =
          (maxOppMelds * 95 + (wallRemaining <= 32 ? 80 : 0)) * profile.robKongCaution;
        const alreadySafe = vis >= 4 ? 0 : dangerPenalty;
        return 140 - alreadySafe;
      }
      return 165 + profile.aggression * 25;
    }

    // 暗杠不可抢杠，且三家各付 2 分（+6），通常积极暗杠（除非破坏高价值听牌）
    return 210 + profile.aggression * 30;
  }

  // 3. 响应窗口：过 vs 碰 / 明杠
  if (action.type === 'pass') {
    return 10;
  }

  if (action.type === 'pong' || action.type === 'kong') {
    const code = action.code;
    if (wildSet.has(code)) return -200;

    const usedSet = new Set(action.tileIds || []);
    const afterHand = allTiles.filter((t) => !usedSet.has(t.id));
    const nextOpenCount = openMeldCount + 1;

    let bestPostShanten = 8;
    if (action.type === 'kong') {
      bestPostShanten = estimateShanten(afterHand, nextOpenCount, shantenOpts);
    } else {
      const nonWildAfter = afterHand.filter((t) => !wildSet.has(t.code));
      const orderedAfter =
        nonWildAfter.length > 0
          ? [...nonWildAfter, ...afterHand.filter((t) => wildSet.has(t.code))]
          : afterHand;
      const seen = new Set();
      for (const t of orderedAfter) {
        if (seen.has(t.code)) continue;
        seen.add(t.code);
        const rem = afterHand.filter((x) => x.id !== t.id);
        const sh = estimateShanten(rem, nextOpenCount, shantenOpts);
        if (sh < bestPostShanten) bestPostShanten = sh;
        if (seen.size >= profile.pongReplyBudget) break;
      }
    }

    const improvement = baseShanten - bestPostShanten;

    // 中高智能保护七小对（门清已有 >= 4 对时不盲目碰牌破七对，除非直接听牌）
    if (
      action.type === 'pong' &&
      openMeldCount === 0 &&
      naturalPairs >= 4 &&
      bestPostShanten > 0 &&
      profile.sevenPairsAwareness > 0
    ) {
      return -25 * profile.sevenPairsAwareness;
    }

    // 明杠有即时 +3 杠分，若不倒退向听数可积极点杠
    if (action.type === 'kong' && improvement >= 0) {
      return 35 + improvement * 22 + profile.aggression * 20;
    }

    if (improvement <= 0) {
      // 极低档位（1 级）会贪碰不进向听的对子；更高档位逐步克制并拒绝无效碰牌
      return profile.level <= 3 ? 12 - (profile.level - 1) * 3 : -20;
    }

    let callScore = 22 + improvement * 30 * profile.callTendency;
    if (bestPostShanten === 0) {
      callScore += 25; // 碰后直接听牌显著加分
    }
    return callScore;
  }

  return 0;
}

function scoreAllHunanActions(view, legalActions, profile) {
  const allTiles = getConcealedFromView(view);
  const selfPlayer =
    view.viewerSeat !== null && Array.isArray(view.players)
      ? view.players[view.viewerSeat]
      : null;
  const openMeldCount = selfPlayer?.melds ? selfPlayer.melds.length : 0;
  const enableWild = isWildEnabledInView(view);
  const wildSet = new Set(enableWild ? [RED_DRAGON_CODE] : []);
  const shantenOpts = getHunanShantenOpts(view);
  const visibleCounts = countVisibleTiles(view);

  const baseShanten =
    allTiles.length > 0
      ? estimateShanten(allTiles, openMeldCount, shantenOpts)
      : 8;

  const dominantSuit = getDominantSuitInfo(allTiles, selfPlayer?.melds || [], wildSet);
  const naturalPairs =
    openMeldCount === 0 ? countNaturalPairs(allTiles, wildSet) : 0;
  const maxOppMelds = (view.players || [])
    .filter((p) => p.seat !== view.viewerSeat)
    .reduce((mx, p) => Math.max(mx, Array.isArray(p.melds) ? p.melds.length : 0), 0);

  const ctx = {
    profile,
    allTiles,
    selfPlayer,
    openMeldCount,
    shantenOpts,
    visibleCounts,
    wildSet,
    baseShanten,
    dominantSuit,
    naturalPairs,
    allowDianPao: Boolean(view.variantMeta?.allowDianPao),
    maxOppMelds,
    wallRemaining: view.wallRemaining ?? 0,
  };

  const discardActions = legalActions.filter((a) => a.type === 'discard');
  const discardScoreByCode =
    discardActions.length > 0
      ? scoreDiscardCandidates(view, discardActions, ctx)
      : null;

  const scored = legalActions.map((action) => ({
    action,
    score:
      action.type === 'discard' &&
      action.tile?.code &&
      discardScoreByCode?.has(action.tile.code)
        ? discardScoreByCode.get(action.tile.code)
        : scoreHunanAction(view, action, ctx),
  }));

  scored.sort((a, b) => {
    if (Math.abs(b.score - a.score) > 1e-9) return b.score - a.score;
    return a.action.id < b.action.id ? -1 : a.action.id > b.action.id ? 1 : 0;
  });

  return { scored, ctx };
}

/**
 * 湖南岳阳红中转转确定性零泄密 Bot（遵循 CONTRACT.md `bot(stateView, legalActions, level)`）。
 */
export function chooseHunanBotAction(
  stateView,
  legalActions,
  level = DEFAULT_INTELLIGENCE,
) {
  if (!Array.isArray(legalActions) || legalActions.length === 0) {
    throw new Error('chooseHunanBotAction received empty legalActions');
  }
  if (legalActions.length === 1) {
    return legalActions[0].id;
  }

  const profile = normalizeIntelligence(level);
  const { scored } = scoreAllHunanActions(stateView, legalActions, profile);
  return scored[0].action.id;
}

function resolveEvaluateProfile(budget) {
  if (typeof budget === 'number' || typeof budget === 'string') {
    return normalizeIntelligence(budget);
  }
  if (budget && typeof budget === 'object') {
    const hasScaleInput =
      budget.intelligence !== undefined ||
      budget.level !== undefined ||
      budget.skill !== undefined ||
      budget.intelligencePercent !== undefined ||
      budget.intelligenceRatio !== undefined ||
      budget.tier5 !== undefined ||
      budget.difficulty !== undefined;
    return normalizeIntelligence(hasScaleInput ? budget : { ...budget, level: 8 });
  }
  return normalizeIntelligence(8);
}

/**
 * 动作估值器（遵循 CONTRACT.md `evaluate(view, actionList, budget)`）。
 * 无论合法动作列表为空或非空，均携带本变体专属稳定 `evaluatorVersion` 并诚实标注 `calibrated: false`。
 */
export function evaluateHunanActions(stateView, legalActions = [], budget = {}) {
  if (!Array.isArray(legalActions) || legalActions.length === 0) {
    return {
      evaluatorVersion: HUNAN_EVALUATOR_VERSION,
      metric: 'expected_utility',
      calibrated: false,
      samples: 0,
      values: {},
      bestAction: null,
    };
  }

  const profile = resolveEvaluateProfile(budget);
  const { scored } = scoreAllHunanActions(stateView, legalActions, profile);

  const values = {};
  const top = scored[0].score;
  const scale = 60;

  for (const { action, score } of scored) {
    if (action.type === 'tsumo' || action.type === 'ron') {
      values[action.id] = 0.98;
    } else {
      const diff = (score - top) / scale;
      const baseProb = Math.max(0.05, Math.min(0.85, 0.5 + score / 400));
      const rel = 1 / (1 + Math.exp(-diff));
      values[action.id] = Number(
        Math.max(0.01, Math.min(0.95, baseProb * 0.5 + rel * 0.5)).toFixed(4),
      );
    }
  }

  return {
    evaluatorVersion: HUNAN_EVALUATOR_VERSION,
    metric: 'expected_utility',
    calibrated: false,
    samples: legalActions.length,
    values,
    bestAction: scored[0].action.id,
  };
}
