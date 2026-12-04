/**
 * Changsha Mahjong (`mj-changsha`) zero-leak Bot, scalar signals, action metadata
 * enrichment, evaluator, and declarative `botContract`.
 *
 * Strictly consumes ONLY the sanitized seat observation (`stateView`) and
 * `legalActions` — never reads hidden wall tiles, RNG, or other players'
 * concealed hands. Fully deterministic (never calls Math.random()).
 */

import {
  TILE_CODES_34,
  tileCodeToIndex,
  is258Tile,
  isTerminalTile,
  isSimpleTile,
  estimateShanten,
  countVisibleTiles,
  calculateUkeire,
  findWaits,
} from '../mahjong-core/index.mjs';

import {
  detectChangshaCustomShapes,
  evaluateChangshaWin,
  isPureOneSuit,
} from './rules.mjs';

export const CHANGSHA_EVALUATOR_VERSION = 'mj-changsha-eval-1.1.0';
export const CHANGSHA_LEVEL_MIN = 1;
export const CHANGSHA_LEVEL_MAX = 10;

const SUITED_CODES_27 = Object.freeze(TILE_CODES_34.slice(0, 27));

const CHANGSHA_SHANTEN_OPTS = Object.freeze({
  allowSevenPairs: true,
  strictSevenPairs: false,
  allowThirteenOrphans: false,
  wildCodes: [],
  allowedCodes: SUITED_CODES_27,
});

const CHANGSHA_WAIT_OPTS = Object.freeze({
  allowSevenPairs: false, // Seven pairs & Jiangjianghu handled via detectChangshaCustomShapes
  strictSevenPairs: false,
  allowThirteenOrphans: false,
  require258Pair: false,
  wildCodes: [],
  allowedCodes: SUITED_CODES_27,
  customWinShapes: detectChangshaCustomShapes,
});

export const SIGNAL_LABELS = Object.freeze({
  shanten: '向听数',
  isTenpai: '是否听牌',
  canWin: '是否可胡牌',
  canClaim: '是否可吃碰杠',
  wallRemaining: '牌墙余牌数',
  handCount: '手牌张数',
  meldCount: '副露组数',
  isMenzen: '是否门前清',
  isDealer: '是否庄家',
  score: '当前得分',
  scoreLead: '领先分差',
  legalCount: '合法动作数',
  canOpeningHu: '是否可报起手小胡',
  openingHuUnits: '可报起手小胡番组数',
  pair258Count: '手牌二五八将对数',
  tile258Count: '全手二五八牌张数',
  jiangJiangHuRatio: '将将胡进度占比',
  maxSuitRatio: '清一色主导花色占比',
  pengPengHuViable: '碰碰胡可行性',
  bigWinAvailable: '当前可胡含大胡',
  haiDiNear: '是否临近海底',
  birdCountConfigured: '桌规扎鸟张数',
  openingHuScoreTotal: '已获起手小胡得分',
});

export const ACTION_LABELS = Object.freeze({
  opening_hu: '申报起手小胡',
  tsumo: '自摸胡',
  ron: '点炮/抢杠胡',
  ankan: '暗杠',
  kakan: '补杠',
  kong: '明杠',
  pong: '碰牌',
  chow: '吃牌',
  discard: '打牌',
  pass: '过牌',
});

export const BOT_CONTRACT = Object.freeze({
  signals: Object.freeze(Object.keys(SIGNAL_LABELS)),
  actions: Object.freeze(Object.keys(ACTION_LABELS)),
  signalLabels: SIGNAL_LABELS,
  actionLabels: ACTION_LABELS,
});

function codeOf(tile) {
  return typeof tile === 'string' ? tile : tile?.code;
}

function getConcealedFromView(view) {
  const hand = Array.isArray(view?.hand) ? view.hand : [];
  return view?.drawnTile ? [...hand, view.drawnTile] : [...hand];
}

function count258Pairs(tiles) {
  const counts = new Map();
  for (const t of tiles) {
    const code = codeOf(t);
    if (!code || !is258Tile(code)) continue;
    counts.set(code, (counts.get(code) || 0) + 1);
  }
  let pairs = 0;
  for (const cnt of counts.values()) {
    pairs += Math.floor(cnt / 2);
  }
  return pairs;
}

function countAllPairs(tiles) {
  const counts = new Map();
  for (const t of tiles) {
    const code = codeOf(t);
    if (!code) continue;
    counts.set(code, (counts.get(code) || 0) + 1);
  }
  let pairs = 0;
  for (const cnt of counts.values()) {
    pairs += Math.floor(cnt / 2);
  }
  return pairs;
}

function collectOwnedTiles(concealedTiles, melds = []) {
  const all = [...concealedTiles];
  for (const m of melds) {
    if (Array.isArray(m?.tiles)) {
      for (const t of m.tiles) all.push(t);
    }
  }
  return all;
}

function analyzeSuitDistribution(tiles) {
  const counts = { m: 0, p: 0, s: 0 };
  let total = 0;
  for (const t of tiles) {
    const code = codeOf(t);
    if (!code) continue;
    const su = code[1];
    if (su in counts) {
      counts[su] += 1;
      total += 1;
    }
  }
  let dominantSuit = 'm';
  let maxCount = -1;
  for (const su of ['m', 'p', 's']) {
    if (counts[su] > maxCount) {
      maxCount = counts[su];
      dominantSuit = su;
    }
  }
  return {
    counts,
    total,
    dominantSuit,
    maxCount: Math.max(0, maxCount),
    maxRatio: total > 0 ? maxCount / total : 0,
  };
}

const STRING_PRESET_LEVELS = Object.freeze({
  easy: 2,
  normal: 5,
  hard: 8,
  expert: 10,
});

/**
 * Explicit monotonic 1..10 Changsha Bot level table.
 * Level 1 is strictly lowest, Level 10 is strictly highest; every adjacent
 * step (`L -> L+1`, including `3 -> 4` and `5 -> 6`) is monotonically stronger
 * across candidate search budget, claim lookahead budget, and Changsha strategy weights.
 */
const CHANGSHA_LEVEL_TABLE = Object.freeze({
  1: Object.freeze({
    level: 1,
    intelligence: 0,
    tier: 'easy',
    searchDepth: 0,
    candidateBudget: 0,
    claimSearchBudget: 2,
    useUkeire: false,
    validWaitLookahead: false,
    ukeireWeight: 0,
    pair258Weight: 0,
    validWaitWeight: 0,
    bigWinWeight: 0,
    defenseWeight: 0,
    callDiscipline: 0,
    aggression: 0.45,
    callTendency: 0.82,
    bigWinTendency: 0,
  }),
  2: Object.freeze({
    level: 2,
    intelligence: 0.1111,
    tier: 'easy',
    searchDepth: 0,
    candidateBudget: 4,
    claimSearchBudget: 4,
    useUkeire: true,
    validWaitLookahead: false,
    ukeireWeight: 1.05,
    pair258Weight: 0,
    validWaitWeight: 0,
    bigWinWeight: 0,
    defenseWeight: 0,
    callDiscipline: 0.1,
    aggression: 0.4944,
    callTendency: 0.784,
    bigWinTendency: 0.1111,
  }),
  3: Object.freeze({
    level: 3,
    intelligence: 0.2222,
    tier: 'easy',
    searchDepth: 1,
    candidateBudget: 5,
    claimSearchBudget: 5,
    useUkeire: true,
    validWaitLookahead: false,
    ukeireWeight: 1.2,
    pair258Weight: 10,
    validWaitWeight: 0,
    bigWinWeight: 4,
    defenseWeight: 0.1,
    callDiscipline: 0.2,
    aggression: 0.5389,
    callTendency: 0.748,
    bigWinTendency: 0.2222,
  }),
  4: Object.freeze({
    level: 4,
    intelligence: 0.3333,
    tier: 'normal',
    searchDepth: 1,
    candidateBudget: 6,
    claimSearchBudget: 6,
    useUkeire: true,
    validWaitLookahead: false,
    ukeireWeight: 1.35,
    pair258Weight: 18,
    validWaitWeight: 0,
    bigWinWeight: 10,
    defenseWeight: 0.25,
    callDiscipline: 0.32,
    aggression: 0.5833,
    callTendency: 0.7048,
    bigWinTendency: 0.3333,
  }),
  5: Object.freeze({
    level: 5,
    intelligence: 0.4444,
    tier: 'normal',
    searchDepth: 1,
    candidateBudget: 8,
    claimSearchBudget: 8,
    useUkeire: true,
    validWaitLookahead: true,
    ukeireWeight: 1.5,
    pair258Weight: 24,
    validWaitWeight: 32,
    bigWinWeight: 18,
    defenseWeight: 0.45,
    callDiscipline: 0.45,
    aggression: 0.6278,
    callTendency: 0.658,
    bigWinTendency: 0.4444,
  }),
  6: Object.freeze({
    level: 6,
    intelligence: 0.5556,
    tier: 'normal',
    searchDepth: 2,
    candidateBudget: 10,
    claimSearchBudget: 9,
    useUkeire: true,
    validWaitLookahead: true,
    ukeireWeight: 1.7,
    pair258Weight: 30,
    validWaitWeight: 44,
    bigWinWeight: 26,
    defenseWeight: 0.65,
    callDiscipline: 0.58,
    aggression: 0.6722,
    callTendency: 0.6112,
    bigWinTendency: 0.5556,
  }),
  7: Object.freeze({
    level: 7,
    intelligence: 0.6667,
    tier: 'hard',
    searchDepth: 2,
    candidateBudget: 11,
    claimSearchBudget: 10,
    useUkeire: true,
    validWaitLookahead: true,
    ukeireWeight: 1.9,
    pair258Weight: 36,
    validWaitWeight: 56,
    bigWinWeight: 34,
    defenseWeight: 0.85,
    callDiscipline: 0.7,
    aggression: 0.7167,
    callTendency: 0.568,
    bigWinTendency: 0.6667,
  }),
  8: Object.freeze({
    level: 8,
    intelligence: 0.7778,
    tier: 'hard',
    searchDepth: 2,
    candidateBudget: 12,
    claimSearchBudget: 11,
    useUkeire: true,
    validWaitLookahead: true,
    ukeireWeight: 2.1,
    pair258Weight: 42,
    validWaitWeight: 68,
    bigWinWeight: 42,
    defenseWeight: 1.05,
    callDiscipline: 0.82,
    aggression: 0.7611,
    callTendency: 0.5248,
    bigWinTendency: 0.7778,
  }),
  9: Object.freeze({
    level: 9,
    intelligence: 0.8889,
    tier: 'expert',
    searchDepth: 3,
    candidateBudget: 13,
    claimSearchBudget: 13,
    useUkeire: true,
    validWaitLookahead: true,
    ukeireWeight: 2.3,
    pair258Weight: 46,
    validWaitWeight: 78,
    bigWinWeight: 48,
    defenseWeight: 1.25,
    callDiscipline: 0.92,
    aggression: 0.8056,
    callTendency: 0.4888,
    bigWinTendency: 0.8889,
  }),
  10: Object.freeze({
    level: 10,
    intelligence: 1,
    tier: 'expert',
    searchDepth: 3,
    candidateBudget: 14,
    claimSearchBudget: 14,
    useUkeire: true,
    validWaitLookahead: true,
    ukeireWeight: 2.5,
    pair258Weight: 50,
    validWaitWeight: 88,
    bigWinWeight: 54,
    defenseWeight: 1.45,
    callDiscipline: 1,
    aggression: 0.85,
    callTendency: 0.46,
    bigWinTendency: 1,
  }),
});

function assertIntegerLevel1To10(value, fieldName) {
  if (
    typeof value !== 'number' ||
    !Number.isInteger(value) ||
    value < CHANGSHA_LEVEL_MIN ||
    value > CHANGSHA_LEVEL_MAX
  ) {
    throw new RangeError(
      `mj-changsha invalid ${fieldName}: expected integer 1..10, got ${String(value)} ` +
        '(use explicit intelligenceRatio [0..1], intelligencePercent [0..100], or tier5 [1..5] for other scales)',
    );
  }
  return value;
}

function resolveExplicitExtendedLevel(obj) {
  if (obj.intelligenceRatio !== undefined) {
    const r = obj.intelligenceRatio;
    if (typeof r !== 'number' || !Number.isFinite(r) || r < 0 || r > 1) {
      throw new RangeError(
        `mj-changsha invalid intelligenceRatio: expected finite number 0..1, got ${String(r)}`,
      );
    }
    return Math.max(CHANGSHA_LEVEL_MIN, Math.min(CHANGSHA_LEVEL_MAX, Math.round(1 + r * 9)));
  }
  if (obj.intelligencePercent !== undefined) {
    const p = obj.intelligencePercent;
    if (typeof p !== 'number' || !Number.isFinite(p) || p < 0 || p > 100) {
      throw new RangeError(
        `mj-changsha invalid intelligencePercent: expected finite number 0..100, got ${String(p)}`,
      );
    }
    return Math.max(
      CHANGSHA_LEVEL_MIN,
      Math.min(CHANGSHA_LEVEL_MAX, Math.round(1 + (p / 100) * 9)),
    );
  }
  if (obj.tier5 !== undefined) {
    const t = obj.tier5;
    if (typeof t !== 'number' || !Number.isInteger(t) || t < 1 || t > 5) {
      throw new RangeError(
        `mj-changsha invalid tier5: expected integer 1..5, got ${String(t)}`,
      );
    }
    const tierMap = { 1: 1, 2: 3, 3: 5, 4: 8, 5: 10 };
    return tierMap[t];
  }
  return null;
}

/**
 * Resolves a Changsha Bot level or strategy input into a canonical integer `1..10`.
 *
 * Canonical numeric inputs (`level` and `strategy.intelligence`) ONLY accept
 * integers `1..10` (`1` lowest, `10` highest), eliminating all ambiguity with
 * `0..1`, `1..5`, or `0..100` scales. Other scales must use unambiguous explicit
 * fields: `intelligenceRatio` (`0..1`), `intelligencePercent` (`0..100`), or `tier5` (`1..5`).
 */
export function resolveChangshaLevel(raw = 5, defaultLevel = 5) {
  if (raw === undefined || raw === null) {
    return defaultLevel;
  }
  if (typeof raw === 'number') {
    return assertIntegerLevel1To10(raw, 'level');
  }
  if (typeof raw === 'string') {
    if (raw in STRING_PRESET_LEVELS) {
      return STRING_PRESET_LEVELS[raw];
    }
    throw new RangeError(
      `mj-changsha invalid level preset: expected integer 1..10 or 'easy'|'normal'|'hard'|'expert', got ${String(raw)}`,
    );
  }
  if (typeof raw === 'object') {
    const src =
      raw.strategy && typeof raw.strategy === 'object'
        ? { ...raw, ...raw.strategy }
        : raw;

    if (src.intelligence !== undefined) {
      if (typeof src.intelligence === 'string' && src.intelligence in STRING_PRESET_LEVELS) {
        return STRING_PRESET_LEVELS[src.intelligence];
      }
      return assertIntegerLevel1To10(src.intelligence, 'strategy.intelligence');
    }
    if (src.level !== undefined) {
      if (typeof src.level === 'string' && src.level in STRING_PRESET_LEVELS) {
        return STRING_PRESET_LEVELS[src.level];
      }
      return assertIntegerLevel1To10(src.level, 'level');
    }
    const extended = resolveExplicitExtendedLevel(src);
    if (extended !== null) {
      return extended;
    }
    if (src.difficulty !== undefined) {
      if (typeof src.difficulty === 'string' && src.difficulty in STRING_PRESET_LEVELS) {
        return STRING_PRESET_LEVELS[src.difficulty];
      }
      throw new RangeError(
        `mj-changsha invalid difficulty: expected 'easy'|'normal'|'hard'|'expert', got ${String(src.difficulty)}`,
      );
    }
    return defaultLevel;
  }
  throw new RangeError(
    `mj-changsha invalid level input: expected integer 1..10, preset string, or strategy object, got ${typeof raw}`,
  );
}

/**
 * Normalizes a canonical integer `1..10` level (or preset string / unambiguous
 * explicit-scale strategy object) into a strictly monotonic `[0, 1]` scalar:
 * `1` -> `0`, `10` -> `1`.
 */
export function normalizeIntelligence(raw = 5) {
  const resolvedLevel = resolveChangshaLevel(raw, 5);
  return CHANGSHA_LEVEL_TABLE[resolvedLevel].intelligence;
}

export function parseChangshaBotProfile(level = 5, defaultLevel = 5) {
  const resolvedLevel = resolveChangshaLevel(level, defaultLevel);
  const base = CHANGSHA_LEVEL_TABLE[resolvedLevel];
  const overrides =
    typeof level === 'object' && level !== null
      ? (level.strategy && typeof level.strategy === 'object'
          ? { ...level, ...level.strategy }
          : level)
      : {};

  return {
    ...base,
    defenseWeight:
      typeof overrides.defense === 'number' && Number.isFinite(overrides.defense)
        ? overrides.defense
        : base.defenseWeight,
    aggression:
      typeof overrides.aggression === 'number' && Number.isFinite(overrides.aggression)
        ? overrides.aggression
        : base.aggression,
    callTendency:
      typeof overrides.callTendency === 'number' && Number.isFinite(overrides.callTendency)
        ? overrides.callTendency
        : base.callTendency,
    bigWinTendency:
      typeof overrides.bigWinTendency === 'number' && Number.isFinite(overrides.bigWinTendency)
        ? overrides.bigWinTendency
        : base.bigWinTendency,
    openingHuTendency:
      typeof overrides.openingHuTendency === 'number' &&
      Number.isFinite(overrides.openingHuTendency)
        ? overrides.openingHuTendency
        : 1.0,
  };
}

/**
 * Counts legal Changsha waits (requiring either 2/5/8 pair or Big Win exemption)
 * for a 13-tile (or `13 - 3 * melds.length`) hand using ONLY visible table counts.
 */
function evaluateChangshaLegalWaits(handTiles, melds, visibleCounts, view) {
  const rawWaits = findWaits(handTiles, melds, CHANGSHA_WAIT_OPTS);
  const config = view?.changsha?.config || {};
  let validWaitCodes = 0;
  let validWaitRemaining = 0;
  let hasBigWinWait = false;

  for (const w of rawWaits) {
    const candidateHand = [...handTiles, { code: w.code }];
    const check = evaluateChangshaWin({
      config,
      winType: 'tsumo',
      winTile: { code: w.code },
      handTiles: candidateHand,
      melds,
      structural: w.winResult,
      passedWinTiles: [],
      isAfterKongDraw: false,
      isAfterKongDiscard: false,
      isRobKong: false,
      isLastDraw: false,
      isLastDiscard: false,
    });
    if (!check.ok) continue;

    validWaitCodes += 1;
    if (check.details?.isBigWin) hasBigWinWait = true;
    const idx = tileCodeToIndex(w.code);
    const rem = idx >= 0 ? Math.max(0, 4 - (visibleCounts?.[idx] ?? 0)) : 0;
    validWaitRemaining += rem;
  }

  return {
    rawWaitCodes: rawWaits.length,
    validWaitCodes,
    validWaitRemaining,
    hasBigWinWait,
  };
}

/**
 * Estimates defensive safety of discarding `code` using ONLY publicly visible
 * opponent melds, discards, and wall remaining.
 */
function computeChangshaTileSafety(view, code, visibleCounts, searchDepth = 1) {
  const selfSeat = view.viewerSeat;
  const wallRemaining = view.wallRemaining ?? 55;
  const wallThreatThreshold = searchDepth >= 3 ? 20 : 16;
  let safety = 0;
  let threateningOpponents = 0;

  for (const p of view.players || []) {
    if (p.seat === selfSeat || !p.active) continue;
    const melds = Array.isArray(p.melds) ? p.melds : [];
    const isThreat =
      melds.length >= 2 || (melds.length >= 1 && wallRemaining <= wallThreatThreshold);
    if (!isThreat) continue;
    threateningOpponents += 1;

    const inDiscards = (p.discardLog || []).some((d) => d.code === code);
    if (inDiscards) {
      safety += 12; // Opponent previously discarded this tile
    }

    // Check if opponent's open melds signal a pure-suit (清一色) or all-258 (将将胡) hand
    const meldTiles = melds.flatMap((m) => (Array.isArray(m.tiles) ? m.tiles : []));
    if (meldTiles.length >= 6) {
      if (isPureOneSuit(meldTiles, []) && meldTiles[0]?.code?.[1] === code[1]) {
        safety -= 10; // Feeding opponent's flush suit
      }
      if (meldTiles.every((t) => t?.code && is258Tile(t.code)) && is258Tile(code)) {
        safety -= 8; // Feeding opponent's Jiangjianghu
      }
    }

    const idx = tileCodeToIndex(code);
    const vis = idx >= 0 ? visibleCounts[idx] : 0;
    if (vis >= 3) safety += 6;
    else if (isTerminalTile(code)) safety += 2;
  }

  return { safety, threateningOpponents };
}

/**
 * Attaches Changsha-specific zero-leak action metadata to `legal(state, seat)` actions.
 * Uses ONLY `seat`'s own concealed hand/melds and public table config.
 */
export function enrichChangshaLegalActions(state, seat, baseActions) {
  if (!Array.isArray(baseActions) || baseActions.length === 0) return [];
  const player = state.players?.[seat];
  if (!player) return baseActions;

  const concealed = player.drawnTile ? [...player.hand, player.drawnTile] : [...player.hand];
  const melds = Array.isArray(player.melds) ? player.melds : [];
  const current258Pairs = count258Pairs(concealed);
  const hasRonOption = baseActions.some((a) => a.type === 'ron');
  const passWinLock = state.config?.enablePassWinLock !== false;

  return baseActions.map((action) => {
    if (action.type === 'opening_hu') {
      return {
        ...action,
        changshaAction: 'opening_hu',
      };
    }

    if (action.type === 'tsumo' || action.type === 'ron') {
      const wd = action.winDetails || {};
      return {
        ...action,
        changshaAction: action.type,
        isBigWin: Boolean(wd.isBigWin),
        bigWinUnits: wd.bigWinUnits || 0,
        patterns: Array.isArray(wd.patterns) ? [...wd.patterns] : ['pinghu'],
        patternLabels: Array.isArray(wd.patternLabels) ? [...wd.patternLabels] : ['平胡'],
        bypasses258Pair: Boolean(wd.bypasses258Pair),
      };
    }

    if (action.type === 'discard' && action.tile) {
      const code = action.tile.code;
      const remaining = concealed.filter((t) => t.id !== action.tile.id);
      const rem258Pairs = count258Pairs(remaining);
      const breaksLast258Pair = current258Pairs >= 1 && rem258Pairs === 0;
      const ownedAfter = collectOwnedTiles(remaining, melds);
      const preservesJiangJiangHu =
        ownedAfter.length > 0 && ownedAfter.every((t) => is258Tile(codeOf(t)));
      const preservesFlush = isPureOneSuit(remaining, melds);

      let changshaTag = is258Tile(code) ? 'discard_258' : 'discard_non258';
      if (breaksLast258Pair) changshaTag = 'break_258_pair';
      else if (preservesJiangJiangHu) changshaTag = 'keep_jiangjianghu';
      else if (preservesFlush) changshaTag = 'keep_flush';

      return {
        ...action,
        changshaAction: 'discard',
        is258: is258Tile(code),
        breaksLast258Pair,
        preservesJiangJiangHu,
        preservesFlush,
        changshaTag,
      };
    }

    if (
      action.type === 'pong' ||
      action.type === 'chow' ||
      action.type === 'kong' ||
      action.type === 'ankan' ||
      action.type === 'kakan'
    ) {
      const code = action.code || action.tile?.code || '';
      const is258 = code ? is258Tile(code) : false;
      const breaksJiangJiangHu = action.type === 'chow' || !is258;
      const breaksPengPengHu = action.type === 'chow';
      const suitDist = analyzeSuitDistribution(collectOwnedTiles(concealed, melds));
      const keepsFlush = code ? code[1] === suitDist.dominantSuit : false;

      return {
        ...action,
        changshaAction: action.type,
        is258,
        breaksJiangJiangHu,
        breaksPengPengHu,
        keepsFlush,
        changshaTag: `meld_${action.type}`,
      };
    }

    if (action.type === 'pass') {
      const wouldLockPassWin = hasRonOption && passWinLock;
      return {
        ...action,
        changshaAction: 'pass',
        wouldLockPassWin,
        changshaTag:
          action.changshaTag || (wouldLockPassWin ? 'pass_ron_lock' : 'pass'),
      };
    }

    return {
      ...action,
      changshaAction: action.type || 'custom',
    };
  });
}

/**
 * Extracts flat scalar signals for declarative Bots & analytics strictly from
 * the sanitized seat observation (`stateView`) and `legalActions`.
 * Every key strictly matches `BOT_CONTRACT.signals`.
 */
export function extractChangshaSignals(stateView, legalActions = []) {
  const actions = Array.isArray(legalActions) ? legalActions : [];
  const allTiles = getConcealedFromView(stateView);
  const viewerSeat = stateView?.viewerSeat ?? null;
  const selfPlayer =
    viewerSeat !== null && Array.isArray(stateView?.players)
      ? stateView.players[viewerSeat]
      : null;
  const melds = Array.isArray(selfPlayer?.melds) ? selfPlayer.melds : [];
  const openMeldCount = melds.length;

  const shanten =
    allTiles.length > 0
      ? estimateShanten(allTiles, openMeldCount, CHANGSHA_SHANTEN_OPTS)
      : 8;

  const ownedTiles = collectOwnedTiles(allTiles, melds);
  const tile258Count = ownedTiles.filter((t) => is258Tile(codeOf(t))).length;
  const pair258Count = count258Pairs(allTiles);
  const jiangJiangHuRatio =
    ownedTiles.length > 0
      ? Number((tile258Count / ownedTiles.length).toFixed(4))
      : 0;
  const suitDist = analyzeSuitDistribution(ownedTiles);
  const maxSuitRatio = Number(suitDist.maxRatio.toFixed(4));
  const pengPengHuViable = melds.every((m) => m.type !== 'chow') ? 1 : 0;

  const openingHuAction = actions.find((a) => a.type === 'opening_hu');
  const canOpeningHu = openingHuAction ? 1 : 0;
  const openingHuUnits = openingHuAction
    ? (openingHuAction.claimUnits || 0)
    : (stateView?.changsha?.selfOpeningHuEligible?.units || 0);

  const bigWinAvailable = actions.some(
    (a) => (a.type === 'tsumo' || a.type === 'ron') && (a.isBigWin || a.winDetails?.isBigWin),
  )
    ? 1
    : 0;

  const wallRemaining = stateView?.wallRemaining ?? 0;
  const haiDiNear = wallRemaining <= 4 ? 1 : 0;
  const birdCountConfigured = stateView?.changsha?.config?.birdCount ?? 2;
  const openingHuScoreTotal =
    viewerSeat !== null
      ? (stateView?.changsha?.openingHuDeltas?.[viewerSeat] ?? 0)
      : 0;

  const selfScore = selfPlayer ? selfPlayer.score : 0;
  const oppScores = Array.isArray(stateView?.players)
    ? stateView.players.filter((p) => p.seat !== viewerSeat).map((p) => p.score)
    : [];
  const maxOppScore = oppScores.length > 0 ? Math.max(...oppScores) : 0;
  const scoreLead = selfPlayer ? selfScore - maxOppScore : 0;

  return {
    shanten,
    isTenpai: shanten <= 0 ? 1 : 0,
    canWin: actions.some((a) => a.type === 'tsumo' || a.type === 'ron') ? 1 : 0,
    canClaim: actions.some(
      (a) => a.type === 'pong' || a.type === 'chow' || a.type === 'kong',
    )
      ? 1
      : 0,
    wallRemaining,
    handCount: allTiles.length,
    meldCount: openMeldCount,
    isMenzen: selfPlayer?.isMenzen ? 1 : 0,
    isDealer: viewerSeat !== null && viewerSeat === stateView?.dealer ? 1 : 0,
    score: selfScore,
    scoreLead,
    legalCount: actions.length,
    canOpeningHu,
    openingHuUnits,
    pair258Count,
    tile258Count,
    jiangJiangHuRatio,
    maxSuitRatio,
    pengPengHuViable,
    bigWinAvailable,
    haiDiNear,
    birdCountConfigured,
    openingHuScoreTotal,
  };
}

function scoreChangshaAction(view, action, ctx) {
  const {
    profile,
    allTiles,
    melds,
    openMeldCount,
    visibleCounts,
    baseShanten,
    ownedSuitDist,
    owned258Ratio,
    noChowMelds,
    closedPairs,
    fastShantenByCode,
    deepDiscardCodes,
  } = ctx;

  // 1. Always take winning actions; prefer bigger wins if multiple exist
  if (action.type === 'tsumo' || action.type === 'ron') {
    const bigUnits = action.bigWinUnits || action.winDetails?.bigWinUnits || 0;
    return 1000 + bigUnits * 50;
  }

  // 2. Opening small-win phase (起手小胡): claim immediate points & continue play
  if (action.type === 'opening_hu') {
    const gain = action.expectedGain ?? 6;
    return profile.openingHuTendency > 0 ? 600 + gain * 10 : -50;
  }
  if (action.id === 'pass_opening_hu') {
    return 0;
  }

  // 3. Concealed / Added Kong
  if (action.type === 'ankan' || action.type === 'kakan') {
    const kongCode = action.code || action.tile?.code || '';
    let score = 140 + profile.aggression * 35;
    if (profile.bigWinWeight > 0 && kongCode) {
      if (owned258Ratio >= 0.72 && !is258Tile(kongCode)) score -= 90;
      if (ownedSuitDist.maxRatio >= 0.78 && kongCode[1] !== ownedSuitDist.dominantSuit) {
        score -= 80;
      }
      if (action.type === 'kakan' && (view.wallRemaining ?? 55) <= 12) {
        // Slightly cautious about robbing kong near endgame
        score -= 25 * profile.defenseWeight;
      }
    }
    return score;
  }

  // 4. Discard evaluation
  if (action.type === 'discard') {
    const tile = action.tile;
    const remaining = allTiles.filter((t) => t.id !== tile.id);
    const postShanten = fastShantenByCode.has(tile.code)
      ? fastShantenByCode.get(tile.code)
      : estimateShanten(remaining, openMeldCount, CHANGSHA_SHANTEN_OPTS);
    let score = -postShanten * 42;
    const inDeepBudget = deepDiscardCodes.has(tile.code);

    if (!profile.useUkeire) {
      // Level 1 (shallow naive heuristic): raw structural wait count at tenpai,
      // without visible ukeire counting or Changsha 258-pair legality awareness
      const rawWaits =
        postShanten === 0 ? findWaits(remaining, melds, CHANGSHA_WAIT_OPTS) : [];
      score += rawWaits.length * 14;
    } else if (inDeepBudget) {
      // Levels 2..10 within candidateBudget:
      // At tenpai with validWaitLookahead enabled (Levels 5..10), score Changsha-legal
      // remaining waits directly instead of inflating dead non-258 raw waits.
      if (profile.validWaitLookahead && postShanten === 0) {
        const waitEval = evaluateChangshaLegalWaits(remaining, melds, visibleCounts, view);
        if (waitEval.validWaitCodes === 0) {
          // Dead tenpai under Changsha 258-pair rule!
          score -= profile.validWaitWeight * 1.2;
        } else {
          score +=
            profile.validWaitWeight * 0.8 +
            waitEval.validWaitRemaining * (2.0 + profile.intelligence * 3.0);
          if (waitEval.hasBigWinWait) {
            score += 24 * profile.bigWinTendency;
          }
        }
      } else {
        const uke = calculateUkeire(
          remaining,
          openMeldCount,
          visibleCounts,
          CHANGSHA_SHANTEN_OPTS,
        );
        score += uke.totalRemaining * profile.ukeireWeight;
      }
    }

    // Levels 3..10: Changsha 258-pair preservation
    if (profile.pair258Weight > 0) {
      const prePairs258 = count258Pairs(allTiles);
      const postPairs258 = count258Pairs(remaining);
      const tileIs258 = is258Tile(tile.code);
      const pursuingBigWin =
        owned258Ratio >= 0.75 ||
        ownedSuitDist.maxRatio >= 0.78 ||
        (openMeldCount === 0 && closedPairs >= 5);

      if (prePairs258 >= 1 && postPairs258 === 0) {
        // Strongly avoid destroying the hand's only 2/5/8 pair unless pursuing a clear Big Win
        if (!pursuingBigWin) {
          score -= profile.pair258Weight * 1.4;
        }
      } else if (postPairs258 >= 1) {
        score += profile.pair258Weight * 0.25;
      } else if (!tileIs258 && prePairs258 === 0) {
        // Keep lone 2/5/8 tiles slightly longer to form a future 2/5/8 pair
        score += profile.pair258Weight * 0.12;
        if (profile.searchDepth >= 3 && postShanten === 1 && !pursuingBigWin) {
          score += 1.2 * profile.intelligence;
        }
      }
    }

    // Levels 3..10: Big Win hand shaping (将将胡, 清一色, 碰碰胡, 七小对)
    if (profile.bigWinWeight > 0) {
      // 将将胡 shaping
      if (owned258Ratio >= 0.64) {
        if (!is258Tile(tile.code)) score += profile.bigWinWeight * 1.25;
        else score -= profile.bigWinWeight * 0.9;
      }
      // 清一色 shaping
      if (ownedSuitDist.maxRatio >= 0.7) {
        if (tile.suit !== ownedSuitDist.dominantSuit) {
          score += profile.bigWinWeight * 1.1;
        } else {
          score -= profile.bigWinWeight * 0.55;
        }
      }
      // 碰碰胡 shaping
      if (noChowMelds && closedPairs >= 4) {
        const copies = allTiles.filter((t) => t.code === tile.code).length;
        if (copies === 1) score += profile.bigWinWeight * 0.45;
        else if (copies >= 2) score -= profile.bigWinWeight * 0.45;
      }
    }

    // Basic tile-edge shedding preference
    if (isTerminalTile(tile.code)) {
      score += 2.2;
    } else if (isSimpleTile(tile.code) && tile.rank >= 4 && tile.rank <= 6) {
      score -= 1.8;
    }

    // Levels 3..10: defense against menacing opponents
    if (profile.defenseWeight > 0) {
      const { safety, threateningOpponents } = computeChangshaTileSafety(
        view,
        tile.code,
        visibleCounts,
        profile.searchDepth,
      );
      if (threateningOpponents > 0) {
        const foldMult = postShanten >= 2 ? 1.8 : postShanten === 1 ? 0.9 : 0.3;
        score += safety * profile.defenseWeight * foldMult;
      }
    }

    return score;
  }

  // 5. Claim window: Pass vs Pong / Chow / Kong
  if (action.type === 'pass') {
    return 12;
  }

  if (action.type === 'pong' || action.type === 'chow' || action.type === 'kong') {
    const usedSet = new Set(action.tileIds || []);
    const usedTiles = allTiles.filter((t) => usedSet.has(t.id));
    const afterHand = allTiles.filter((t) => !usedSet.has(t.id));
    const nextOpenCount = openMeldCount + 1;
    const claimedCode =
      action.code || action.tile?.code || view?.pendingClaim?.tile?.code || '';
    const claimedTile = action.tile || (claimedCode ? { code: claimedCode } : null);
    const prospectiveMeldTiles = claimedTile ? [...usedTiles, claimedTile] : [...usedTiles];

    let bestPostShanten = 8;
    let bestRemHand = afterHand;

    if (action.type === 'kong') {
      bestPostShanten = estimateShanten(afterHand, nextOpenCount, CHANGSHA_SHANTEN_OPTS);
    } else {
      const copyCounts = new Map();
      for (const t of afterHand) {
        copyCounts.set(t.code, (copyCounts.get(t.code) || 0) + 1);
      }
      const uniqueAfter = [];
      const seen = new Set();
      for (const t of afterHand) {
        if (seen.has(t.code)) continue;
        seen.add(t.code);
        uniqueAfter.push(t);
      }
      // Prioritize isolated singletons & edge tiles before bounded claimSearchBudget truncation
      uniqueAfter.sort((a, b) => {
        const ca = copyCounts.get(a.code) || 1;
        const cb = copyCounts.get(b.code) || 1;
        if (ca !== cb) return ca - cb;
        const ea = isTerminalTile(a.code)
          ? 0
          : isSimpleTile(a.code) && a.rank >= 4 && a.rank <= 6
            ? 2
            : 1;
        const eb = isTerminalTile(b.code)
          ? 0
          : isSimpleTile(b.code) && b.rank >= 4 && b.rank <= 6
            ? 2
            : 1;
        if (ea !== eb) return ea - eb;
        return a.code < b.code ? -1 : a.code > b.code ? 1 : 0;
      });

      const limit = Math.min(profile.claimSearchBudget, uniqueAfter.length);
      for (let i = 0; i < limit; i += 1) {
        const t = uniqueAfter[i];
        const rem = afterHand.filter((x) => x.id !== t.id);
        const sh = estimateShanten(rem, nextOpenCount, CHANGSHA_SHANTEN_OPTS);
        if (sh < bestPostShanten) {
          bestPostShanten = sh;
          bestRemHand = rem;
        }
      }
    }

    const improvement = baseShanten - bestPostShanten;
    if (improvement <= 0) {
      return -20;
    }

    let callScore = 20 + improvement * 30 * profile.callTendency;

    if (profile.bigWinWeight > 0) {
      // Protect 将将胡: never chow or pong a non-258 tile when chasing 将将胡
      if (
        owned258Ratio >= 0.72 &&
        (action.type === 'chow' || (claimedCode && !is258Tile(claimedCode)))
      ) {
        callScore -= profile.bigWinWeight * 2.2;
      }
      // Protect 碰碰胡: avoid breaking all-pongs with a Chow when pairs/triplets are strong
      if (noChowMelds && action.type === 'chow' && (closedPairs >= 4 || openMeldCount >= 2)) {
        callScore -= profile.bigWinWeight * 1.9;
      }
      // Reward Pong when pursuing 碰碰胡
      if (noChowMelds && (action.type === 'pong' || action.type === 'kong') && closedPairs >= 3) {
        callScore += profile.bigWinWeight * 0.7;
      }
      // Protect 清一色: avoid calling off-suit melds
      if (
        ownedSuitDist.maxRatio >= 0.72 &&
        claimedCode &&
        claimedCode[1] !== ownedSuitDist.dominantSuit
      ) {
        callScore -= profile.bigWinWeight * 2.0;
      }
      // Protect 七小对 when closed with 5+ pairs
      if (openMeldCount === 0 && closedPairs >= 5) {
        callScore -= profile.bigWinWeight * 2.1;
      }
    }

    // Avoid calling away the hand's only 2/5/8 pair for a non-big-win meld
    if (profile.pair258Weight > 0 && action.type !== 'kong') {
      const prePairs258 = count258Pairs(allTiles);
      const postPairs258 = count258Pairs(afterHand);
      if (prePairs258 >= 1 && postPairs258 === 0 && action.type === 'chow') {
        callScore -= profile.pair258Weight * 0.9;
      }
    }

    // Levels 5..10: check Changsha-legal waits if this claim enters tenpai
    if (
      profile.validWaitLookahead &&
      action.type !== 'kong' &&
      bestPostShanten === 0 &&
      prospectiveMeldTiles.length >= 3
    ) {
      const nextMelds = [...melds, { type: action.type, tiles: prospectiveMeldTiles }];
      const waitEval = evaluateChangshaLegalWaits(bestRemHand, nextMelds, visibleCounts, view);
      if (waitEval.validWaitCodes === 0) {
        callScore -= profile.validWaitWeight * 0.9;
      } else if (profile.searchDepth >= 3) {
        callScore += Math.min(12, waitEval.validWaitRemaining * 1.2);
      }
    }

    return callScore;
  }

  return 0;
}

function scoreAllChangshaActions(stateView, legalActions, profile) {
  const allTiles = getConcealedFromView(stateView);
  const viewerSeat = stateView?.viewerSeat ?? null;
  const selfPlayer =
    viewerSeat !== null && Array.isArray(stateView?.players)
      ? stateView.players[viewerSeat]
      : null;
  const melds = Array.isArray(selfPlayer?.melds) ? selfPlayer.melds : [];
  const openMeldCount = melds.length;
  const visibleCounts = countVisibleTiles(stateView);
  const baseShanten =
    allTiles.length > 0
      ? estimateShanten(allTiles, openMeldCount, CHANGSHA_SHANTEN_OPTS)
      : 8;

  const owned = collectOwnedTiles(allTiles, melds);
  const ownedSuitDist = analyzeSuitDistribution(owned);
  const owned258Ratio =
    owned.length > 0
      ? owned.filter((t) => is258Tile(codeOf(t))).length / owned.length
      : 0;
  const noChowMelds = melds.every((m) => m.type !== 'chow');
  const closedPairs = countAllPairs(allTiles);

  // Fast pre-screening of unique discard candidates according to profile.candidateBudget
  const fastShantenByCode = new Map();
  const deepDiscardCodes = new Set();
  const discardActions = legalActions.filter((a) => a.type === 'discard' && a.tile);

  if (discardActions.length > 0) {
    const prePairs258 = count258Pairs(allTiles);
    const uniqueDiscardMeta = [];
    for (const action of discardActions) {
      const code = action.tile.code;
      if (fastShantenByCode.has(code)) continue;
      const remaining = allTiles.filter((t) => t.id !== action.tile.id);
      const postShanten = estimateShanten(remaining, openMeldCount, CHANGSHA_SHANTEN_OPTS);
      fastShantenByCode.set(code, postShanten);
      const edgeBias = isTerminalTile(code)
        ? 2.2
        : isSimpleTile(code) && action.tile.rank >= 4 && action.tile.rank <= 6
          ? -1.8
          : 0;
      const copies = allTiles.filter((t) => t.code === code).length;
      const fastPair258Penalty =
        profile.pair258Weight > 0 && prePairs258 >= 1 && count258Pairs(remaining) === 0
          ? -12
          : 0;
      const fastRankScore =
        -postShanten * 42 + fastPair258Penalty + edgeBias - (copies - 1) * 0.5;
      uniqueDiscardMeta.push({ code, fastRankScore });
    }

    uniqueDiscardMeta.sort((a, b) => {
      if (Math.abs(b.fastRankScore - a.fastRankScore) > 1e-9) {
        return b.fastRankScore - a.fastRankScore;
      }
      return a.code < b.code ? -1 : a.code > b.code ? 1 : 0;
    });

    const budget = Math.min(profile.candidateBudget, uniqueDiscardMeta.length);
    for (let i = 0; i < budget; i += 1) {
      deepDiscardCodes.add(uniqueDiscardMeta[i].code);
    }
  }

  const ctx = {
    profile,
    allTiles,
    melds,
    openMeldCount,
    visibleCounts,
    baseShanten,
    ownedSuitDist,
    owned258Ratio,
    noChowMelds,
    closedPairs,
    fastShantenByCode,
    deepDiscardCodes,
  };

  const scored = legalActions.map((action) => ({
    action,
    score: scoreChangshaAction(stateView, action, ctx),
  }));

  scored.sort((a, b) => {
    if (Math.abs(b.score - a.score) > 1e-9) return b.score - a.score;
    return a.action.id < b.action.id ? -1 : a.action.id > b.action.id ? 1 : 0;
  });

  return scored;
}

/**
 * Deterministic, zero-leak Changsha Mahjong Bot conforming to CONTRACT.md.
 * Canonical `level` / `strategy.intelligence` accepts integer `1..10` (`1` lowest, `10` highest).
 */
export function chooseChangshaBotAction(stateView, legalActions, level = 5) {
  if (!Array.isArray(legalActions) || legalActions.length === 0) {
    throw new Error('chooseChangshaBotAction received empty legalActions');
  }
  const profile = parseChangshaBotProfile(level, 5);
  if (legalActions.length === 1) {
    return legalActions[0].id;
  }

  const scored = scoreAllChangshaActions(stateView, legalActions, profile);
  return scored[0].action.id;
}

/**
 * Evaluates all legal Changsha actions onto an uncalibrated `[0, 1]` heuristic
 * expected-utility scale. Always returns variant-specific `evaluatorVersion` and
 * `version` strings plus honest `calibrated: false` for both empty and non-empty
 * legal action lists.
 */
export function evaluateChangshaActions(stateView, legalActions = [], budget = {}) {
  const profile = parseChangshaBotProfile(budget, CHANGSHA_LEVEL_MAX);

  if (!Array.isArray(legalActions) || legalActions.length === 0) {
    return {
      evaluatorVersion: CHANGSHA_EVALUATOR_VERSION,
      version: CHANGSHA_EVALUATOR_VERSION,
      metric: 'expected_utility',
      calibrated: false,
      level: profile.level,
      samples: 0,
      values: {},
      bestAction: null,
    };
  }

  const scored = scoreAllChangshaActions(stateView, legalActions, profile);
  const top = scored[0].score;
  const scale = 60;
  const values = {};

  for (const { action, score } of scored) {
    if (action.type === 'tsumo' || action.type === 'ron') {
      const bigUnits = action.bigWinUnits || action.winDetails?.bigWinUnits || 0;
      values[action.id] = Number(Math.min(0.99, 0.96 + bigUnits * 0.01).toFixed(4));
    } else if (action.type === 'opening_hu' && score > 0) {
      values[action.id] = 0.92;
    } else {
      const diff = (score - top) / scale;
      // Uncalibrated heuristic relative utility (not calibrated win probability)
      const heuristicPrior = Math.max(0.05, Math.min(0.85, 0.5 + score / 400));
      const rel = 1 / (1 + Math.exp(-diff));
      values[action.id] = Number(
        Math.max(0.01, Math.min(0.95, heuristicPrior * 0.5 + rel * 0.5)).toFixed(4),
      );
    }
  }

  return {
    evaluatorVersion: CHANGSHA_EVALUATOR_VERSION,
    version: CHANGSHA_EVALUATOR_VERSION,
    metric: 'expected_utility',
    calibrated: false,
    level: profile.level,
    samples: legalActions.length,
    values,
    bestAction: scored[0].action.id,
  };
}
