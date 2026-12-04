/**
 * 山西太原推倒胡专属零泄露信号提取、动作元数据标注、整数 1..10 智能等级 Bot 与未校准启发式估值器。
 *
 * 严格约束：
 * - `extractTuidaohuSignals`、`chooseTuidaohuBotAction`、`evaluateTuidaohuActions` 仅消费
 *   脱敏观测 `stateView` 与 `legalActions`，绝不读取牌墙、RNG 或任何他家暗手牌。
 * - `annotateTuidaohuLegalActions` 仅使用当前行动席 `seat` 自身暗手牌与桌面公开信息（弃牌河、公开副露、配置、余牌数），
 *   绝不访问别家手牌或牌墙内容。
 * - 前台及权威 API 的 `level` / `intelligence` / `strategy.intelligence` 仅接受整数 `1..10`（1 最低、10 最高、严格单调）；
 *   任何其他扩展尺度必须通过无歧义显式字段（`strengthRatio` / `strengthPercent` / `preset`）提供。
 * - 全程确定性计算，严禁调用 `Math.random()` 或真实时钟。
 */

import {
  TILE_CODES_34,
  ORPHAN_CODES,
  tileCodeToIndex,
  isSuitTile,
  isHonorTile,
  isTerminalTile,
  isSimpleTile,
  estimateShanten,
  countVisibleTiles,
  calculateUkeire,
  getPlayerConcealedTiles,
} from '../mahjong-core/index.mjs';

import {
  DEFAULT_TUIDAOHU_OPTIONS,
  KONG_PAYOUTS,
  computeSingleWinnerTransfer,
  isPureOneSuit,
} from './rules.mjs';

export const MIN_BOT_LEVEL = 1;
export const MAX_BOT_LEVEL = 10;
export const DEFAULT_BOT_LEVEL = 6;
export const DEFAULT_EVALUATE_LEVEL = 10;

/**
 * 变体专属估值算法版本（不得使用通用库版本号或规则集版本号冒充）。
 */
export const EVALUATOR_VERSION = 'mj-tuidaohu-eval/1.1.0';

/**
 * 仅允许通过显式 `{ preset }` 字段使用的具名预设，避免与整数 1..10 产生任何类型/尺度歧义。
 */
export const BOT_PRESET_LEVELS = Object.freeze({
  easy: 2,
  normal: 5,
  hard: 8,
  expert: 10,
});

const CALIBRATION_NOTE =
  '启发式相对期望效用（未校准概率，仅反映山西太原推倒胡变体启发式与候选搜索预算排序）';

/**
 * 整数 1..10 严格单调档位表：
 * - level 1 最低，level 10 最高；
 * - 每一级（包括 3->4、5->6）在候选搜索预算、向听权重、有效进张、大牌规划、防守与鸣牌纪律上均单调增强，
 *   且浅层边张直觉偏置（naiveEdgeBias）严格单调递减。
 */
const LEVEL_CONFIGS = Object.freeze([
  null,
  Object.freeze({
    level: 1,
    tier: 'beginner',
    useUkeire: false,
    shantenWeight: 120,
    ukeireWeight: 0,
    lookaheadWeight: 0,
    bigHandFocus: 0.0,
    defense: 0.0,
    naiveEdgeBias: 1.0,
    callDiscipline: 0.0,
    aggression: 0.45,
    searchBudget: Object.freeze({
      maxCandidates: 4,
      ukeireCandidates: 0,
      lookaheadDepth: 0,
      lookaheadCandidates: 0,
      lookaheadDrawBranches: 0,
      evalBudget: 4,
    }),
  }),
  Object.freeze({
    level: 2,
    tier: 'novice',
    useUkeire: false,
    shantenWeight: 130,
    ukeireWeight: 0,
    lookaheadWeight: 0,
    bigHandFocus: 0.08,
    defense: 0.0,
    naiveEdgeBias: 0.85,
    callDiscipline: 0.12,
    aggression: 0.49,
    searchBudget: Object.freeze({
      maxCandidates: 6,
      ukeireCandidates: 0,
      lookaheadDepth: 0,
      lookaheadCandidates: 0,
      lookaheadDrawBranches: 0,
      evalBudget: 6,
    }),
  }),
  Object.freeze({
    level: 3,
    tier: 'casual',
    useUkeire: true,
    shantenWeight: 140,
    ukeireWeight: 18,
    lookaheadWeight: 0,
    bigHandFocus: 0.18,
    defense: 0.0,
    naiveEdgeBias: 0.65,
    callDiscipline: 0.25,
    aggression: 0.53,
    searchBudget: Object.freeze({
      maxCandidates: 8,
      ukeireCandidates: 2,
      lookaheadDepth: 1,
      lookaheadCandidates: 0,
      lookaheadDrawBranches: 0,
      evalBudget: 10,
    }),
  }),
  Object.freeze({
    level: 4,
    tier: 'club',
    useUkeire: true,
    shantenWeight: 150,
    ukeireWeight: 30,
    lookaheadWeight: 0,
    bigHandFocus: 0.3,
    defense: 0.18,
    naiveEdgeBias: 0.48,
    callDiscipline: 0.38,
    aggression: 0.57,
    searchBudget: Object.freeze({
      maxCandidates: 10,
      ukeireCandidates: 4,
      lookaheadDepth: 1,
      lookaheadCandidates: 0,
      lookaheadDrawBranches: 0,
      evalBudget: 14,
    }),
  }),
  Object.freeze({
    level: 5,
    tier: 'standard',
    useUkeire: true,
    shantenWeight: 160,
    ukeireWeight: 42,
    lookaheadWeight: 0,
    bigHandFocus: 0.42,
    defense: 0.34,
    naiveEdgeBias: 0.34,
    callDiscipline: 0.5,
    aggression: 0.61,
    searchBudget: Object.freeze({
      maxCandidates: 12,
      ukeireCandidates: 6,
      lookaheadDepth: 1,
      lookaheadCandidates: 0,
      lookaheadDrawBranches: 0,
      evalBudget: 18,
    }),
  }),
  Object.freeze({
    level: 6,
    tier: 'competent',
    useUkeire: true,
    shantenWeight: 170,
    ukeireWeight: 54,
    lookaheadWeight: 0,
    bigHandFocus: 0.55,
    defense: 0.5,
    naiveEdgeBias: 0.22,
    callDiscipline: 0.62,
    aggression: 0.65,
    searchBudget: Object.freeze({
      maxCandidates: 14,
      ukeireCandidates: 8,
      lookaheadDepth: 1,
      lookaheadCandidates: 0,
      lookaheadDrawBranches: 0,
      evalBudget: 22,
    }),
  }),
  Object.freeze({
    level: 7,
    tier: 'strong',
    useUkeire: true,
    shantenWeight: 180,
    ukeireWeight: 66,
    lookaheadWeight: 6,
    bigHandFocus: 0.68,
    defense: 0.68,
    naiveEdgeBias: 0.14,
    callDiscipline: 0.74,
    aggression: 0.7,
    searchBudget: Object.freeze({
      maxCandidates: 14,
      ukeireCandidates: 10,
      lookaheadDepth: 2,
      lookaheadCandidates: 2,
      lookaheadDrawBranches: 2,
      evalBudget: 28,
    }),
  }),
  Object.freeze({
    level: 8,
    tier: 'hard',
    useUkeire: true,
    shantenWeight: 190,
    ukeireWeight: 78,
    lookaheadWeight: 12,
    bigHandFocus: 0.82,
    defense: 0.86,
    naiveEdgeBias: 0.08,
    callDiscipline: 0.85,
    aggression: 0.75,
    searchBudget: Object.freeze({
      maxCandidates: 14,
      ukeireCandidates: 12,
      lookaheadDepth: 2,
      lookaheadCandidates: 4,
      lookaheadDrawBranches: 3,
      evalBudget: 36,
    }),
  }),
  Object.freeze({
    level: 9,
    tier: 'expert',
    useUkeire: true,
    shantenWeight: 200,
    ukeireWeight: 90,
    lookaheadWeight: 18,
    bigHandFocus: 0.96,
    defense: 1.04,
    naiveEdgeBias: 0.04,
    callDiscipline: 0.93,
    aggression: 0.8,
    searchBudget: Object.freeze({
      maxCandidates: 14,
      ukeireCandidates: 14,
      lookaheadDepth: 2,
      lookaheadCandidates: 6,
      lookaheadDrawBranches: 4,
      evalBudget: 46,
    }),
  }),
  Object.freeze({
    level: 10,
    tier: 'master',
    useUkeire: true,
    shantenWeight: 210,
    ukeireWeight: 102,
    lookaheadWeight: 24,
    bigHandFocus: 1.1,
    defense: 1.22,
    naiveEdgeBias: 0.0,
    callDiscipline: 1.0,
    aggression: 0.85,
    searchBudget: Object.freeze({
      maxCandidates: 14,
      ukeireCandidates: 14,
      lookaheadDepth: 2,
      lookaheadCandidates: 8,
      lookaheadDrawBranches: 6,
      evalBudget: 60,
    }),
  }),
]);

/**
 * 声明式 Bot 与平台守卫契约：
 * `signals` 与 `plugin.signals(view, legalActions)` 返回字典的键 100% 一一对应；
 * `actions` 仅列出山西太原推倒胡真实存在的动作类别（不含吃牌、立直、定缺、换三张）。
 */
export const BOT_CONTRACT = Object.freeze({
  signals: Object.freeze([
    'shanten',
    'isTenpai',
    'canWin',
    'canRobKong',
    'canClaim',
    'canKong',
    'wallRemaining',
    'handCount',
    'meldCount',
    'selfKongCount',
    'isMenzen',
    'isDealer',
    'isPassLocked',
    'dianpaoAllowed',
    'bigHandOnlyDianpao',
    'tuidaohuBigHandPotential',
    'kongScoreNet',
    'tableDanger',
    'score',
    'scoreLead',
    'legalCount',
  ]),
  actions: Object.freeze([
    'tsumo',
    'ron',
    'ankan',
    'kakan',
    'kong',
    'pong',
    'discard',
    'pass',
  ]),
  signalLabels: Object.freeze({
    shanten: '向听数',
    isTenpai: '是否听牌',
    canWin: '当前可胡牌',
    canRobKong: '当前可抢杠胡',
    canClaim: '当前可碰或明杠',
    canKong: '当前可开杠',
    wallRemaining: '牌墙剩余张数',
    handCount: '暗手牌张数',
    meldCount: '己方副露组数',
    selfKongCount: '己方已成杠数',
    isMenzen: '是否门清',
    isDealer: '是否庄家',
    isPassLocked: '过水不胡锁定',
    dianpaoAllowed: '桌规允许点炮',
    bigHandOnlyDianpao: '仅大牌可点炮',
    tuidaohuBigHandPotential: '推倒胡大牌潜力度',
    kongScoreNet: '本局累计净杠分',
    tableDanger: '桌面公开危险度',
    score: '己方当前得分',
    scoreLead: '领先最高对手分差',
    legalCount: '当前合法动作数',
  }),
  actionLabels: Object.freeze({
    tsumo: '自摸胡',
    ron: '点炮胡 / 抢杠胡',
    ankan: '暗杠',
    kakan: '补杠（回头杠）',
    kong: '直杠（明杠）',
    pong: '碰牌',
    discard: '出牌',
    pass: '过',
  }),
});

function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

function assertIntegerLevel(raw, fieldName) {
  if (
    typeof raw !== 'number' ||
    !Number.isInteger(raw) ||
    raw < MIN_BOT_LEVEL ||
    raw > MAX_BOT_LEVEL
  ) {
    throw new RangeError(
      `Invalid ${fieldName} (${String(raw)}): expected integer in ${MIN_BOT_LEVEL}..${MAX_BOT_LEVEL}. ` +
        'Extended scales must use explicit unambiguous fields ({ strengthRatio: 0..1 }, { strengthPercent: 0..100 }, or { preset }).',
    );
  }
  return raw;
}

function assertFiniteRange(raw, lo, hi, fieldName) {
  if (typeof raw !== 'number' || !Number.isFinite(raw) || raw < lo || raw > hi) {
    throw new RangeError(
      `Invalid ${fieldName} (${String(raw)}): expected finite number in ${lo}..${hi}.`,
    );
  }
  return raw;
}

function assertNonNegativeInt(raw, max, fieldName) {
  if (typeof raw !== 'number' || !Number.isInteger(raw) || raw < 0 || raw > max) {
    throw new RangeError(
      `Invalid ${fieldName} (${String(raw)}): expected integer in 0..${max}.`,
    );
  }
  return raw;
}

function collectExtendedScaleSpecs(obj, prefix, extSpecs) {
  if (obj.strengthRatio !== undefined) {
    const field = `${prefix}strengthRatio`;
    const ratio = assertFiniteRange(obj.strengthRatio, 0, 1, field);
    extSpecs.push({
      field,
      level: MIN_BOT_LEVEL + Math.round(ratio * (MAX_BOT_LEVEL - MIN_BOT_LEVEL)),
      ratio,
    });
  }
  if (obj.strengthPercent !== undefined) {
    const field = `${prefix}strengthPercent`;
    const pct = assertFiniteRange(obj.strengthPercent, 0, 100, field);
    const ratio = pct / 100;
    extSpecs.push({
      field,
      level: MIN_BOT_LEVEL + Math.round(ratio * (MAX_BOT_LEVEL - MIN_BOT_LEVEL)),
      ratio,
    });
  }
  if (obj.preset !== undefined) {
    const field = `${prefix}preset`;
    if (typeof obj.preset !== 'string' || !Object.hasOwn(BOT_PRESET_LEVELS, obj.preset)) {
      throw new RangeError(
        `Invalid ${field} (${String(obj.preset)}): allowed presets are ${Object.keys(BOT_PRESET_LEVELS).join(', ')}.`,
      );
    }
    const presetLevel = BOT_PRESET_LEVELS[obj.preset];
    extSpecs.push({
      field,
      level: presetLevel,
      ratio: (presetLevel - MIN_BOT_LEVEL) / (MAX_BOT_LEVEL - MIN_BOT_LEVEL),
    });
  }
}

/**
 * 将整数 1..10 等级、`{ intelligence: 1..10 }` / `{ strategy: { intelligence: 1..10 } }`
 * 或无歧义显式扩展字段（`{ strengthRatio }` / `{ strengthPercent }` / `{ preset }`）
 * 严格单调地映射为 Bot 候选搜索预算与行为参数。
 *
 * 严格拒绝将 `level` / `intelligence` 当作 0..1 百分比、1..5 档或 0..100 百分比的歧义输入。
 */
export function normalizeTuidaohuBotProfile(input = undefined, defaultLevel = DEFAULT_BOT_LEVEL) {
  const fallbackLevel = assertIntegerLevel(defaultLevel, 'defaultLevel');
  let resolvedLevel = fallbackLevel;
  let explicitRatio = null;
  let overrides = {};

  if (input === undefined || input === null) {
    resolvedLevel = fallbackLevel;
  } else if (typeof input === 'object') {
    if (Array.isArray(input)) {
      throw new RangeError('Invalid bot level/strategy: expected integer 1..10 or plain object.');
    }

    if (input.difficulty !== undefined) {
      throw new RangeError(
        'Ambiguous field "difficulty" is not supported; use integer level/intelligence (1..10) or explicit { preset }.',
      );
    }

    const intSpecs = [];
    const extSpecs = [];

    if (input.intelligence !== undefined) {
      intSpecs.push({
        field: 'intelligence',
        value: assertIntegerLevel(input.intelligence, 'intelligence'),
      });
    }
    if (input.level !== undefined) {
      intSpecs.push({
        field: 'level',
        value: assertIntegerLevel(input.level, 'level'),
      });
    }
    collectExtendedScaleSpecs(input, '', extSpecs);

    if (input.strategy !== undefined) {
      if (
        typeof input.strategy !== 'object' ||
        input.strategy === null ||
        Array.isArray(input.strategy)
      ) {
        throw new RangeError('Invalid strategy: expected plain object.');
      }
      if (input.strategy.difficulty !== undefined) {
        throw new RangeError(
          'Ambiguous field "strategy.difficulty" is not supported; use integer strategy.intelligence (1..10) or explicit { preset }.',
        );
      }
      if (input.strategy.intelligence !== undefined) {
        intSpecs.push({
          field: 'strategy.intelligence',
          value: assertIntegerLevel(input.strategy.intelligence, 'strategy.intelligence'),
        });
      }
      if (input.strategy.level !== undefined) {
        intSpecs.push({
          field: 'strategy.level',
          value: assertIntegerLevel(input.strategy.level, 'strategy.level'),
        });
      }
      collectExtendedScaleSpecs(input.strategy, 'strategy.', extSpecs);
    }

    if (intSpecs.length > 0 && extSpecs.length > 0) {
      throw new RangeError(
        `Conflicting bot strength fields: cannot combine ${intSpecs[0].field} (integer 1..10) with extended field ${extSpecs[0].field}.`,
      );
    }
    if (extSpecs.length > 1) {
      throw new RangeError(
        'Conflicting extended strength fields: specify at most one of strengthRatio, strengthPercent, or preset.',
      );
    }
    if (intSpecs.length > 1) {
      const firstVal = intSpecs[0].value;
      for (let i = 1; i < intSpecs.length; i += 1) {
        if (intSpecs[i].value !== firstVal) {
          throw new RangeError(
            `Conflicting integer levels: ${intSpecs[0].field}=${firstVal} vs ${intSpecs[i].field}=${intSpecs[i].value}.`,
          );
        }
      }
    }

    if (intSpecs.length > 0) {
      resolvedLevel = intSpecs[0].value;
    } else if (extSpecs.length === 1) {
      resolvedLevel = extSpecs[0].level;
      explicitRatio = extSpecs[0].ratio;
    }

    overrides =
      input.strategy && typeof input.strategy === 'object'
        ? { ...input.strategy, ...input }
        : input;
  } else {
    resolvedLevel = assertIntegerLevel(input, 'level');
  }

  const base = LEVEL_CONFIGS[resolvedLevel];
  const strengthRatio = Number(
    (
      explicitRatio !== null
        ? explicitRatio
        : (resolvedLevel - MIN_BOT_LEVEL) / (MAX_BOT_LEVEL - MIN_BOT_LEVEL)
    ).toFixed(4),
  );

  const searchBudget = {
    maxCandidates:
      overrides.maxCandidates !== undefined
        ? assertNonNegativeInt(overrides.maxCandidates, 14, 'maxCandidates')
        : base.searchBudget.maxCandidates,
    ukeireCandidates:
      overrides.ukeireCandidates !== undefined
        ? assertNonNegativeInt(overrides.ukeireCandidates, 14, 'ukeireCandidates')
        : base.searchBudget.ukeireCandidates,
    lookaheadDepth: base.searchBudget.lookaheadDepth,
    lookaheadCandidates:
      overrides.lookaheadCandidates !== undefined
        ? assertNonNegativeInt(overrides.lookaheadCandidates, 14, 'lookaheadCandidates')
        : base.searchBudget.lookaheadCandidates,
    lookaheadDrawBranches:
      overrides.lookaheadDrawBranches !== undefined
        ? assertNonNegativeInt(overrides.lookaheadDrawBranches, 14, 'lookaheadDrawBranches')
        : base.searchBudget.lookaheadDrawBranches,
    evalBudget: base.searchBudget.evalBudget,
  };

  return {
    level: resolvedLevel,
    intelligence: resolvedLevel,
    strengthRatio,
    tier: base.tier,
    useUkeire: base.useUkeire && searchBudget.ukeireCandidates > 0,
    shantenWeight: base.shantenWeight,
    ukeireWeight: base.ukeireWeight,
    lookaheadWeight: base.lookaheadWeight,
    bigHandFocus:
      overrides.bigHandFocus !== undefined
        ? assertFiniteRange(overrides.bigHandFocus, 0, 1.5, 'bigHandFocus')
        : base.bigHandFocus,
    defense:
      overrides.defense !== undefined
        ? assertFiniteRange(overrides.defense, 0, 1.5, 'defense')
        : base.defense,
    naiveEdgeBias: base.naiveEdgeBias,
    callDiscipline: base.callDiscipline,
    aggression:
      overrides.aggression !== undefined
        ? assertFiniteRange(overrides.aggression, 0, 1.5, 'aggression')
        : base.aggression,
    searchBudget,
  };
}

function getConcealedFromView(view) {
  const hand = Array.isArray(view?.hand) ? view.hand : [];
  return view?.drawnTile ? [...hand, view.drawnTile] : [...hand];
}

function getWithWindTilesFromView(view) {
  if (typeof view?.tuidaohu?.withWindTiles === 'boolean') {
    return view.tuidaohu.withWindTiles;
  }
  return (view?.deckSize ?? 136) >= 136;
}

function getAllowedCodes(withWindTiles) {
  return withWindTiles ? TILE_CODES_34 : TILE_CODES_34.slice(0, 27);
}

function getTuidaohuShantenOpts(withWindTiles) {
  return {
    allowSevenPairs: true,
    strictSevenPairs: false,
    allowThirteenOrphans: withWindTiles,
    wildCodes: [],
    allowedCodes: getAllowedCodes(withWindTiles),
  };
}

function makeVirtualTile(code, virtualId) {
  return {
    id: virtualId,
    code,
    suit: code[1],
    rank: Number(code[0]),
  };
}

function makeShantenMemo(openMeldCount, shantenOpts) {
  const cache = new Map();
  return function memoShanten(tiles) {
    const counts = new Uint8Array(34);
    for (let i = 0; i < tiles.length; i += 1) {
      const idx = tileCodeToIndex(tiles[i].code);
      if (idx >= 0) counts[idx] += 1;
    }
    let key = '';
    for (let i = 0; i < 34; i += 1) {
      if (counts[i] > 0) key += `${i}:${counts[i]},`;
    }
    const hit = cache.get(key);
    if (hit !== undefined) return hit;
    const val = estimateShanten(tiles, openMeldCount, shantenOpts);
    cache.set(key, val);
    return val;
  };
}

/**
 * 仅基于己方暗手牌与己方副露，评估山西太原推倒胡大牌（清一色/一条龙/七小对/十三幺）潜力度 [0, 1]。
 */
export function estimateBigHandPotential(concealedTiles, melds = [], withWindTiles = true) {
  const allTiles = [
    ...concealedTiles,
    ...melds.flatMap((m) => (Array.isArray(m.tiles) ? m.tiles : [])),
  ];
  if (allTiles.length === 0) return 0;

  // 1. 清一色进度
  const suitCounts = { m: 0, p: 0, s: 0 };
  for (const t of allTiles) {
    if (t.suit in suitCounts) suitCounts[t.suit] += 1;
  }
  const maxSuitCount = Math.max(suitCounts.m, suitCounts.p, suitCounts.s);
  const pureSuitScore = clamp((maxSuitCount - 5) / 8, 0, 1);

  // 2. 一条龙进度（仅暗手牌中各花色 1-9 不同点数覆盖率）
  const rankSets = { m: new Set(), p: new Set(), s: new Set() };
  for (const t of concealedTiles) {
    if (t.suit in rankSets) rankSets[t.suit].add(t.rank);
  }
  const maxStraightRanks = Math.max(rankSets.m.size, rankSets.p.size, rankSets.s.size);
  const straightScore = clamp((maxStraightRanks - 4) / 5, 0, 1);

  // 3. 七小对 / 豪华七小对进度（仅门清有效）
  let sevenPairsScore = 0;
  if (melds.length === 0) {
    const freq = new Map();
    for (const t of concealedTiles) {
      freq.set(t.code, (freq.get(t.code) || 0) + 1);
    }
    let pairs = 0;
    let quads = 0;
    for (const cnt of freq.values()) {
      pairs += Math.floor(cnt / 2);
      if (cnt === 4) quads += 1;
    }
    sevenPairsScore = clamp((pairs - 2 + quads * 0.5) / 5, 0, 1);
  }

  // 4. 十三幺进度（仅门清且 136 张带风箭有效）
  let orphansScore = 0;
  if (withWindTiles && melds.length === 0) {
    const orphanSet = new Set(ORPHAN_CODES);
    const seen = new Set();
    for (const t of concealedTiles) {
      if (orphanSet.has(t.code)) seen.add(t.code);
    }
    orphansScore = clamp((seen.size - 6) / 7, 0, 1);
  }

  return Number(
    Math.max(pureSuitScore, straightScore, sevenPairsScore, orphansScore).toFixed(4),
  );
}

/**
 * 仅基于公开桌面信息估算当前局面的点炮危险度 [0, 1]：
 * - 纯自摸桌规下点炮危险恒为 0；
 * - 剩余牌墙越少、他家副露及杠越多，公开危险度越高。
 */
export function estimateTableDanger(view) {
  const tuidaohu = view?.tuidaohu || {};
  const winSource = tuidaohu.winSource || DEFAULT_TUIDAOHU_OPTIONS.winSource;
  if (winSource === 'zimo_only') return 0;

  const deckSize = view?.deckSize || 136;
  const maxPlayableWall = Math.max(1, deckSize - 53);
  const wallRemaining = clamp(view?.wallRemaining ?? maxPlayableWall, 0, maxPlayableWall);
  const lateFactor = 1 - wallRemaining / maxPlayableWall;

  const selfSeat = view?.viewerSeat;
  let oppPressure = 0;
  for (const p of view?.players || []) {
    if (p.seat === selfSeat || !p.active) continue;
    const meldCnt = Array.isArray(p.melds) ? p.melds.length : 0;
    if (meldCnt >= 3) oppPressure += 0.35;
    else if (meldCnt === 2) oppPressure += 0.2;
    else if (meldCnt === 1) oppPressure += 0.08;
  }

  const sourceScale = winSource === 'big_hand_dianpao' ? 0.55 : 1.0;
  return Number(clamp((lateFactor * 0.55 + oppPressure) * sourceScale, 0, 1).toFixed(4));
}

/**
 * 仅基于公开弃牌河与对手明副露估算打出某张牌的安全度分值与危险等级。
 */
function evaluatePublicDiscardSafety(view, code, visibleCounts) {
  const tuidaohu = view?.tuidaohu || {};
  const winSource = tuidaohu.winSource || DEFAULT_TUIDAOHU_OPTIONS.winSource;
  if (winSource === 'zimo_only') {
    return { safetyScore: 0, dangerLevel: 'low' };
  }

  const selfSeat = view?.viewerSeat;
  const idx = tileCodeToIndex(code);
  const visible = idx >= 0 ? visibleCounts[idx] : 0;
  const tableDanger = estimateTableDanger(view);

  let safetyScore = 0;

  // 已现 3 张以上几乎绝张，极安全
  if (visible >= 3) {
    safetyScore += 14;
  } else if (visible === 2) {
    safetyScore += 6;
  }

  // 他家弃牌河中已打过该牌（熟张）或最近 2 手刚打过，风险显著降低
  let oppDiscardedCount = 0;
  let recentSafeCount = 0;
  let oppPureSuitThreat = false;

  for (const p of view?.players || []) {
    if (p.seat === selfSeat || !p.active) continue;
    const discards = p.discards || [];
    if (discards.some((d) => d.code === code)) {
      oppDiscardedCount += 1;
      const tail = discards.slice(-2);
      if (tail.some((d) => d.code === code)) recentSafeCount += 1;
    }

    // 公开副露暗示清一色：若某对手 >= 2 副同一花色明副露，则该花色中张高危
    const melds = p.melds || [];
    if (melds.length >= 2 && isSuitTile(code)) {
      const meldSuits = new Set(melds.map((m) => m.code?.[1]).filter(Boolean));
      if (meldSuits.size === 1 && meldSuits.has(code[1])) {
        oppPureSuitThreat = true;
      }
    }
  }

  safetyScore += oppDiscardedCount * 4 + recentSafeCount * 4;

  if (isHonorTile(code)) {
    safetyScore += visible >= 2 ? 6 : -1;
  } else if (isTerminalTile(code)) {
    safetyScore += 2;
  } else if (isSimpleTile(code)) {
    const r = Number(code[0]);
    if (r >= 4 && r <= 6) {
      safetyScore -= 5;
    } else {
      safetyScore -= 2;
    }
  }

  if (oppPureSuitThreat) {
    safetyScore -= 14;
  }

  let dangerLevel = 'low';
  if (tableDanger >= 0.45 && (oppPureSuitThreat || safetyScore <= -4)) {
    dangerLevel = 'high';
  } else if (tableDanger >= 0.25 && safetyScore <= 2) {
    dangerLevel = 'medium';
  }

  return { safetyScore, dangerLevel };
}

/**
 * 提取与 `BOT_CONTRACT.signals` 100% 键一致的推倒胡标量信号字典（零信息泄露）。
 */
export function extractTuidaohuSignals(stateView, legalActions = []) {
  const actions = Array.isArray(legalActions) ? legalActions : [];
  const allTiles = getConcealedFromView(stateView);
  const viewerSeat = stateView?.viewerSeat;
  const selfPlayer =
    Number.isInteger(viewerSeat) && Array.isArray(stateView?.players)
      ? stateView.players[viewerSeat]
      : null;

  const melds = Array.isArray(selfPlayer?.melds) ? selfPlayer.melds : [];
  const openMeldCount = melds.length;
  const selfKongCount = melds.filter(
    (m) =>
      m.type === 'open_kong' ||
      m.type === 'concealed_kong' ||
      m.type === 'added_kong',
  ).length;

  const withWindTiles = getWithWindTilesFromView(stateView);
  const shantenOpts = getTuidaohuShantenOpts(withWindTiles);
  const shanten =
    allTiles.length > 0
      ? estimateShanten(allTiles, openMeldCount, shantenOpts)
      : 8;

  const tuidaohu = stateView?.tuidaohu || {};
  const winSource = tuidaohu.winSource || DEFAULT_TUIDAOHU_OPTIONS.winSource;
  const kongTotals = Array.isArray(tuidaohu.kongTotals) ? tuidaohu.kongTotals : [0, 0, 0, 0];
  const kongScoreNet = Number.isInteger(viewerSeat) ? (kongTotals[viewerSeat] ?? 0) : 0;

  const selfScore = selfPlayer ? selfPlayer.score : 0;
  const oppScores = (stateView?.players || [])
    .filter((p) => p.seat !== viewerSeat)
    .map((p) => p.score);
  const maxOppScore = oppScores.length > 0 ? Math.max(...oppScores) : 0;

  return {
    shanten,
    isTenpai: shanten <= 0 ? 1 : 0,
    canWin: actions.some((a) => a.type === 'tsumo' || a.type === 'ron') ? 1 : 0,
    canRobKong: actions.some((a) => a.type === 'ron' && Boolean(a.isRobKong)) ? 1 : 0,
    canClaim: actions.some((a) => a.type === 'pong' || a.type === 'kong') ? 1 : 0,
    canKong: actions.some(
      (a) => a.type === 'kong' || a.type === 'ankan' || a.type === 'kakan',
    )
      ? 1
      : 0,
    wallRemaining: stateView?.wallRemaining ?? 0,
    handCount: allTiles.length,
    meldCount: openMeldCount,
    selfKongCount,
    isMenzen: selfPlayer?.isMenzen ? 1 : 0,
    isDealer: Number.isInteger(viewerSeat) && viewerSeat === stateView?.dealer ? 1 : 0,
    isPassLocked: selfPlayer?.tempFuriten ? 1 : 0,
    dianpaoAllowed: winSource !== 'zimo_only' ? 1 : 0,
    bigHandOnlyDianpao: winSource === 'big_hand_dianpao' ? 1 : 0,
    tuidaohuBigHandPotential: estimateBigHandPotential(allTiles, melds, withWindTiles),
    kongScoreNet,
    tableDanger: estimateTableDanger(stateView),
    score: selfScore,
    scoreLead: selfScore - maxOppScore,
    legalCount: actions.length,
  };
}

/**
 * 在 `legal(state, seat)` 出口为当前行动席注入推倒胡专属 action metadata。
 * 严格仅使用当前行动席自身手牌与公开桌面状态，绝不触碰别家手牌或牌墙。
 */
export function annotateTuidaohuLegalActions(state, seat, legalActions, observeFn) {
  if (!Array.isArray(legalActions) || legalActions.length === 0) return [];
  const player = state.players[seat];
  if (!player) return legalActions;

  const allTiles = getPlayerConcealedTiles(player);
  const openMeldCount = player.melds.length;
  const withWindTiles = Boolean(state.config.withWindTiles);
  const shantenOpts = getTuidaohuShantenOpts(withWindTiles);
  const baseBigPotential = estimateBigHandPotential(allTiles, player.melds, withWindTiles);
  const view = observeFn(state, seat);
  const visibleCounts = countVisibleTiles(view);
  const hasWinOption = legalActions.some((a) => a.type === 'tsumo' || a.type === 'ron');
  const basePoint = state.config.basePoint || 1;

  return legalActions.map((action) => {
    const out = { ...action };

    if (action.type === 'tsumo' || action.type === 'ron') {
      const details = action.winDetails || {};
      const winType = action.type === 'tsumo' ? 'tsumo' : action.isRobKong ? 'rob_kong' : 'ron';
      const fromSeat = action.type === 'tsumo' ? seat : (action.fromSeat ?? state.currentSeat);
      let estimatedGain = 0;
      let paysAllThree = false;
      if (details.patternMultiplier) {
        const pay = computeSingleWinnerTransfer({
          winnerSeat: seat,
          winType,
          fromSeat,
          dealer: state.dealer,
          config: state.config,
          handEval: details,
        });
        estimatedGain = pay.totalGain;
        paysAllThree = pay.paysAllThree;
      }
      const patterns = Array.isArray(details.patterns) ? [...details.patterns] : ['平胡'];
      const mult = details.totalMultiplier || details.patternMultiplier || 1;
      const prefix =
        winType === 'tsumo' ? '自摸' : winType === 'rob_kong' ? '抢杠包三家' : '点炮胡';
      out.variantTag = `${prefix}·${patterns.join('+')}(×${mult})`;
      out.metadata = {
        ruleAction: 'win',
        winSource: winType,
        patterns,
        patternMultiplier: details.patternMultiplier || 1,
        totalMultiplier: mult,
        isBigHand: Boolean(details.isBigHand),
        estimatedGain,
        paysAllThree,
      };
      return out;
    }

    if (action.type === 'discard' && action.tile) {
      const rem = allTiles.filter((t) => t.id !== action.tile.id);
      const postShanten = estimateShanten(rem, openMeldCount, shantenOpts);
      const postPotential = estimateBigHandPotential(rem, player.melds, withWindTiles);
      const breaksBigHand = baseBigPotential >= 0.5 && postPotential < baseBigPotential - 0.12;
      const { dangerLevel } = evaluatePublicDiscardSafety(view, action.tile.code, visibleCounts);
      out.postShanten = postShanten;
      out.leavesTenpai = postShanten <= 0;
      out.dangerLevel = dangerLevel;
      out.metadata = {
        ruleAction: 'discard',
        tileCode: action.tile.code,
        postShanten,
        leavesTenpai: postShanten <= 0,
        breaksBigHand,
        dangerLevel,
      };
      return out;
    }

    if (action.type === 'kong' || action.type === 'ankan' || action.type === 'kakan') {
      const kongCategory =
        action.type === 'kong'
          ? 'direct_kong'
          : action.type === 'kakan'
            ? 'added_kong'
            : 'concealed_kong';
      const kongImmediateGain =
        action.type === 'ankan'
          ? KONG_PAYOUTS.concealedKongPerSeatUnits * 3 * basePoint
          : action.type === 'kakan'
            ? KONG_PAYOUTS.addedKongPerSeatUnits * 3 * basePoint
            : KONG_PAYOUTS.directKongShooterUnits * basePoint;
      const canBeRobbed = action.type === 'kakan' && Boolean(state.config.allowRobKong);
      out.kongCategory = kongCategory;
      out.kongImmediateGain = kongImmediateGain;
      out.canBeRobbed = canBeRobbed;
      out.metadata = {
        ruleAction: 'kong',
        kongCategory,
        kongImmediateGain,
        canBeRobbed,
        refundOnDraw: Boolean(state.config.kongRefundOnDraw),
      };
      return out;
    }

    if (action.type === 'pong') {
      const usedIds = new Set(action.tileIds || []);
      const remHand = allTiles.filter((t) => !usedIds.has(t.id));
      const fakeMeld = {
        type: 'pong',
        code: action.code,
        tiles: [{ code: action.code }, { code: action.code }, { code: action.code }],
      };
      const preservesPureSuit = isPureOneSuit(remHand, [...player.melds, fakeMeld]);
      out.metadata = {
        ruleAction: 'pong',
        tileCode: action.code,
        preservesPureSuit,
        fromSeat: action.fromSeat ?? null,
      };
      return out;
    }

    if (action.type === 'pass') {
      const triggersPassLock = hasWinOption && state.phase === 'claim_window';
      out.triggersPassLock = triggersPassLock;
      out.metadata = {
        ruleAction: 'pass',
        triggersPassLock,
      };
      return out;
    }

    out.metadata = { ruleAction: action.type || 'other' };
    return out;
  });
}

function computeTilePositionHeuristic(tile, allTiles, naiveEdgeBias) {
  if (isHonorTile(tile.code)) {
    const copies = allTiles.filter((t) => t.code === tile.code).length;
    if (copies === 1) return 3.0 + 4.5 * naiveEdgeBias;
    if (copies === 2) return -(2.5 + 2.0 * naiveEdgeBias);
    return -(6.0 + 2.5 * naiveEdgeBias);
  }
  if (isTerminalTile(tile.code)) {
    return 1.5 + 8.5 * naiveEdgeBias;
  }
  if (isSimpleTile(tile.code)) {
    const r = tile.rank;
    if (r === 2 || r === 8) return 0.5 + 6.5 * naiveEdgeBias;
    if (r >= 4 && r <= 6) return -(1.0 + 7.0 * naiveEdgeBias);
  }
  return 0;
}

/**
 * 听牌期望价值前瞻（仅使用本席可见牌）：统计活张胡牌及其清一色/七小对/豪华七对/十三幺倍率期望。
 */
function evaluateTenpaiLookahead(remaining, ctx, memoShanten) {
  const { allowedCodes, visibleCounts, melds, withWindTiles, winSource } = ctx;
  let weightedWinValue = 0;

  for (let i = 0; i < allowedCodes.length; i += 1) {
    const code = allowedCodes[i];
    const idx = tileCodeToIndex(code);
    const remCopies = Math.max(0, 4 - (visibleCounts[idx] || 0));
    if (remCopies <= 0) continue;

    const testHand = [...remaining, makeVirtualTile(code, -1000 - i)];
    if (memoShanten(testHand) === -1) {
      let mult = 1;
      if (isPureOneSuit(testHand, melds)) {
        mult *= 3;
      }
      if (melds.length === 0 && testHand.length === 14) {
        const freq = new Map();
        for (const t of testHand) {
          freq.set(t.code, (freq.get(t.code) || 0) + 1);
        }
        let allEven = true;
        let quads = 0;
        for (const c of freq.values()) {
          if (c % 2 !== 0) {
            allEven = false;
            break;
          }
          if (c === 4) quads += 1;
        }
        if (allEven) {
          mult *= 3 * (2 ** quads);
        } else if (withWindTiles) {
          const orphanSet = new Set(ORPHAN_CODES);
          let uniqueOrphans = 0;
          let allOrphans = true;
          for (const k of freq.keys()) {
            if (!orphanSet.has(k)) {
              allOrphans = false;
              break;
            }
            uniqueOrphans += 1;
          }
          if (allOrphans && uniqueOrphans === 13) {
            mult = Math.max(mult, 9);
          }
        }
      }
      const sourceBonus = winSource === 'big_hand_dianpao' && mult > 1 ? 1.4 : 1.0;
      weightedWinValue += remCopies * Math.min(mult, 9) * sourceBonus;
    }
  }

  return weightedWinValue;
}

/**
 * 1 向听二步前瞻（好形听牌搜索，受 `lookaheadDrawBranches` 预算约束，零信息泄露）。
 */
function evaluateOneShantenLookahead(remaining, ctx, memoShanten) {
  const { allowedCodes, visibleCounts, openMeldCount, shantenOpts, profile } = ctx;
  const improvingDraws = [];

  for (let i = 0; i < allowedCodes.length; i += 1) {
    const code = allowedCodes[i];
    const idx = tileCodeToIndex(code);
    const remCopies = Math.max(0, 4 - (visibleCounts[idx] || 0));
    if (remCopies <= 0) continue;

    const drawnTile = makeVirtualTile(code, -2000 - i);
    const hand14 = [...remaining, drawnTile];
    if (memoShanten(hand14) === 0) {
      improvingDraws.push({ code, idx, remCopies, hand14 });
    }
  }

  if (improvingDraws.length === 0) {
    return 0;
  }

  improvingDraws.sort((a, b) => {
    if (b.remCopies !== a.remCopies) return b.remCopies - a.remCopies;
    return a.code < b.code ? -1 : a.code > b.code ? 1 : 0;
  });

  const branchCap = Math.min(improvingDraws.length, profile.searchBudget.lookaheadDrawBranches);
  let weightedTenpaiOuts = 0;
  let totalCopies = 0;

  for (let b = 0; b < branchCap; b += 1) {
    const draw = improvingDraws[b];
    const nextVisible = visibleCounts.slice();
    nextVisible[draw.idx] = Math.min(4, (nextVisible[draw.idx] || 0) + 1);

    let bestNextOuts = 0;
    const seenDiscard = new Set();
    for (let j = 0; j < draw.hand14.length; j += 1) {
      const dTile = draw.hand14[j];
      if (seenDiscard.has(dTile.code)) continue;
      seenDiscard.add(dTile.code);
      const nextRem = draw.hand14.filter((t) => t.id !== dTile.id);
      if (memoShanten(nextRem) === 0) {
        const nextUke = calculateUkeire(nextRem, openMeldCount, nextVisible, shantenOpts);
        if (nextUke.totalRemaining > bestNextOuts) {
          bestNextOuts = nextUke.totalRemaining;
        }
      }
    }

    weightedTenpaiOuts += draw.remCopies * bestNextOuts;
    totalCopies += draw.remCopies;
  }

  return totalCopies > 0 ? weightedTenpaiOuts / totalCopies : 0;
}

/**
 * 按候选搜索预算分级评估全部出牌候选：
 * - 阶段 0：全量向听 + 牌面直觉预排（确保向听主导，绝不因 1 向听原始进张数偏大而放弃活听牌）；
 * - 阶段 1（maxCandidates 预算）：大牌胚子保护 + 公开弃牌河防点炮评估；
 * - 阶段 2（ukeireCandidates 预算）：基于本席可见牌的精确有界进张（空听 0 进张施以退听惩罚）；
 * - 阶段 3（lookaheadCandidates / lookaheadDrawBranches 预算）：听牌期望价值分析与 1 向听二步好形前瞻。
 */
function scoreDiscardCandidates(view, discardActions, ctx, memoShanten) {
  const {
    profile,
    allTiles,
    melds,
    openMeldCount,
    withWindTiles,
    shantenOpts,
    visibleCounts,
    tableDanger,
    winSource,
  } = ctx;

  const byCode = new Map();
  for (const action of discardActions) {
    if (!action.tile) continue;
    const code = action.tile.code;
    if (byCode.has(code)) continue;

    const remaining = allTiles.filter((t) => t.id !== action.tile.id);
    const postShanten = memoShanten(remaining);
    const shantenScore = -postShanten * profile.shantenWeight;
    const posScore = computeTilePositionHeuristic(action.tile, allTiles, profile.naiveEdgeBias);

    byCode.set(code, {
      code,
      tile: action.tile,
      remaining,
      postShanten,
      ukeRemaining: null,
      score: shantenScore + posScore,
    });
  }

  const entries = [...byCode.values()];
  if (entries.length === 0) {
    return new Map();
  }

  const sortEntries = () => {
    entries.sort((a, b) => {
      if (Math.abs(b.score - a.score) > 1e-9) return b.score - a.score;
      return a.code < b.code ? -1 : a.code > b.code ? 1 : 0;
    });
  };

  let minPostShanten = Infinity;
  for (const e of entries) {
    if (e.postShanten < minPostShanten) minPostShanten = e.postShanten;
  }

  // 阶段 1：受 maxCandidates 预算约束的大牌保护与公开安全度评估
  sortEntries();
  const candCap = Math.min(entries.length, profile.searchBudget.maxCandidates);
  for (let i = 0; i < candCap; i += 1) {
    const entry = entries[i];
    if (profile.bigHandFocus > 0) {
      const postBigPotential = estimateBigHandPotential(entry.remaining, melds, withWindTiles);
      const bigBoost = winSource === 'big_hand_dianpao' ? 1.5 : 1.0;
      entry.score += postBigPotential * 26 * profile.bigHandFocus * bigBoost;
    }
    if (profile.defense > 0 && tableDanger > 0.15) {
      const { safetyScore } = evaluatePublicDiscardSafety(view, entry.code, visibleCounts);
      const foldScale = entry.postShanten >= 1 ? 1.5 : 0.45;
      entry.score += safetyScore * profile.defense * tableDanger * foldScale;
    }
  }

  // 阶段 2：受 ukeireCandidates 预算约束的本席可见牌有效进张评估（有界饱和，严禁压倒活听向听优势）
  if (profile.useUkeire && profile.searchBudget.ukeireCandidates > 0) {
    sortEntries();
    const ukeCap = Math.min(entries.length, profile.searchBudget.ukeireCandidates);
    for (let i = 0; i < ukeCap; i += 1) {
      const entry = entries[i];
      const uke = calculateUkeire(entry.remaining, openMeldCount, visibleCounts, shantenOpts);
      entry.ukeRemaining = uke.totalRemaining;

      if (entry.postShanten === 0) {
        if (uke.totalRemaining === 0) {
          // 空听（本席可见牌下已无活张胡牌）：优先放弃死听转求活向听
          entry.score -= profile.shantenWeight * 1.15;
        } else {
          entry.score +=
            profile.ukeireWeight * (uke.totalRemaining / (uke.totalRemaining + 5));
        }
      } else {
        const effectiveUke = uke.totalRemaining / (1 + 0.65 * entry.postShanten);
        entry.score +=
          profile.ukeireWeight * 0.72 * (effectiveUke / (effectiveUke + 12));
      }
    }
  }

  // 阶段 3：受 lookaheadCandidates / lookaheadDrawBranches 预算约束的听牌价值 / 二步好形前瞻
  if (
    profile.lookaheadWeight > 0 &&
    profile.searchBudget.lookaheadCandidates > 0 &&
    minPostShanten <= 1
  ) {
    sortEntries();
    const eligible = entries.filter(
      (e) =>
        e.postShanten === minPostShanten &&
        !(e.postShanten === 0 && e.ukeRemaining === 0),
    );
    const laCap = Math.min(eligible.length, profile.searchBudget.lookaheadCandidates);
    for (let i = 0; i < laCap; i += 1) {
      const entry = eligible[i];
      if (entry.postShanten === 0) {
        const weightedWinValue = evaluateTenpaiLookahead(entry.remaining, ctx, memoShanten);
        entry.score +=
          profile.lookaheadWeight * (weightedWinValue / (weightedWinValue + 8));
      } else if (entry.postShanten === 1 && profile.searchBudget.lookaheadDrawBranches > 0) {
        const avgNextOuts = evaluateOneShantenLookahead(entry.remaining, ctx, memoShanten);
        entry.score += profile.lookaheadWeight * (avgNextOuts / (avgNextOuts + 6));
      }
    }
  }

  const scoreByCode = new Map();
  for (const e of entries) {
    scoreByCode.set(e.code, e.score);
  }
  return scoreByCode;
}

function scoreNonDiscardAction(action, ctx, memoShanten) {
  const {
    profile,
    allTiles,
    melds,
    openMeldCount,
    withWindTiles,
    shantenOpts,
    baseShanten,
    baseBigPotential,
    tableDanger,
    winSource,
    allowRobKong,
  } = ctx;

  // 1. 胡牌动作永远最高优先级
  if (action.type === 'tsumo' || action.type === 'ron') {
    const mult = action.winDetails?.totalMultiplier || 1;
    return 1000 + mult * 10;
  }

  // 2. 暗杠 / 补杠（与出牌共享同一向听量纲）
  if (action.type === 'ankan' || action.type === 'kakan') {
    const tileCode = action.code;
    if (profile.level <= 2) {
      return -baseShanten * profile.shantenWeight + (action.type === 'ankan' ? 85 : 70);
    }

    if (action.type === 'ankan') {
      const afterAnkan = allTiles.filter((t) => t.code !== tileCode);
      const postSh = estimateShanten(afterAnkan, openMeldCount + 1, shantenOpts);
      let score = -postSh * profile.shantenWeight + 62;
      if (postSh > baseShanten) {
        score -= (postSh - baseShanten) * 40 * profile.callDiscipline;
      }
      // 门清接近七小对时，高档位不盲目暗杠破坏豪华七对（6倍 > 暗杠分）
      if (openMeldCount === 0 && baseBigPotential >= 0.65) {
        score -= 110 * profile.bigHandFocus;
      }
      return score;
    }

    // 补杠（回头杠）
    const removeIdx = allTiles.findIndex((t) => t.code === tileCode);
    const afterKakan =
      removeIdx >= 0
        ? [...allTiles.slice(0, removeIdx), ...allTiles.slice(removeIdx + 1)]
        : allTiles;
    const postSh = memoShanten(afterKakan);
    let score = -postSh * profile.shantenWeight + 46;
    if (allowRobKong && profile.defense > 0 && tableDanger >= 0.35) {
      // 后期高危允许抢杠时，高档位谨慎防被抢杠包三家
      score -= 120 * profile.defense * tableDanger;
    }
    return score;
  }

  // 3. 响应窗口：过 vs 碰 / 直杠
  if (action.type === 'pass') {
    return 12;
  }

  if (action.type === 'pong' || action.type === 'kong') {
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
    let callScore;
    if (action.type === 'kong') {
      callScore = 38 + improvement * 26;
      if (improvement < 0 && profile.level >= 4) {
        callScore += improvement * 45 * profile.callDiscipline;
      }
    } else if (improvement > 0) {
      callScore = 16 + improvement * (24 + 14 * profile.callDiscipline);
    } else {
      // 极低档位（1..2）可能盲目碰不降向听的牌；3..10 严格拒绝无效碰
      callScore = profile.level <= 2 ? 16 : -20 - 25 * profile.callDiscipline;
    }

    // 中高档位检查碰/杠是否毁掉正在成型的七小对/十三幺/清一色
    if (profile.bigHandFocus > 0.15) {
      const fakeMeld = {
        type: action.type === 'kong' ? 'open_kong' : 'pong',
        code: action.code,
        tiles: [{ code: action.code }, { code: action.code }, { code: action.code }],
      };
      const postPotential = estimateBigHandPotential(
        afterHand,
        [...melds, fakeMeld],
        withWindTiles,
      );
      if (postPotential < baseBigPotential - 0.15) {
        callScore -= 55 * profile.bigHandFocus;
      }
      if (winSource === 'big_hand_dianpao' && postPotential < 0.4 && bestPostShanten > 0) {
        callScore -= 25 * profile.bigHandFocus;
      }
    }

    return callScore;
  }

  return 0;
}

function scoreAllTuidaohuActions(view, legalActions, profile) {
  const allTiles = getConcealedFromView(view);
  const viewerSeat = view?.viewerSeat;
  const selfPlayer =
    Number.isInteger(viewerSeat) && Array.isArray(view?.players)
      ? view.players[viewerSeat]
      : null;
  const melds = Array.isArray(selfPlayer?.melds) ? selfPlayer.melds : [];
  const openMeldCount = melds.length;
  const withWindTiles = getWithWindTilesFromView(view);
  const allowedCodes = getAllowedCodes(withWindTiles);
  const shantenOpts = getTuidaohuShantenOpts(withWindTiles);
  const visibleCounts = countVisibleTiles(view);
  const memoShanten = makeShantenMemo(openMeldCount, shantenOpts);
  const baseShanten = allTiles.length > 0 ? memoShanten(allTiles) : 8;
  const baseBigPotential = estimateBigHandPotential(allTiles, melds, withWindTiles);
  const tableDanger = estimateTableDanger(view);
  const tuidaohu = view?.tuidaohu || {};
  const winSource = tuidaohu.winSource || DEFAULT_TUIDAOHU_OPTIONS.winSource;
  const allowRobKong = tuidaohu.allowRobKong !== false;

  const ctx = {
    profile,
    allTiles,
    melds,
    openMeldCount,
    withWindTiles,
    allowedCodes,
    shantenOpts,
    visibleCounts,
    baseShanten,
    baseBigPotential,
    tableDanger,
    winSource,
    allowRobKong,
  };

  const discardActions = legalActions.filter((a) => a.type === 'discard' && a.tile);
  const discardScores =
    discardActions.length > 0
      ? scoreDiscardCandidates(view, discardActions, ctx, memoShanten)
      : new Map();

  const scored = legalActions.map((action) => {
    if (action.type === 'discard' && action.tile) {
      return {
        action,
        score: discardScores.get(action.tile.code) ?? 0,
      };
    }
    return {
      action,
      score: scoreNonDiscardAction(action, ctx, memoShanten),
    };
  });

  scored.sort((a, b) => {
    if (Math.abs(b.score - a.score) > 1e-9) return b.score - a.score;
    return a.action.id < b.action.id ? -1 : a.action.id > b.action.id ? 1 : 0;
  });

  return { scored, ctx };
}

/**
 * 确定性山西太原推倒胡 Bot（接受整数 1..10、`{ intelligence: 1..10 }` / `{ strategy: { intelligence: 1..10 } }`
 * 或无歧义显式扩展字段）。
 */
export function chooseTuidaohuBotAction(stateView, legalActions, level = DEFAULT_BOT_LEVEL) {
  if (!Array.isArray(legalActions) || legalActions.length === 0) {
    throw new Error('chooseTuidaohuBotAction received empty legalActions');
  }
  const profile = normalizeTuidaohuBotProfile(level, DEFAULT_BOT_LEVEL);
  if (legalActions.length === 1) {
    return legalActions[0].id;
  }
  const { scored } = scoreAllTuidaohuActions(stateView, legalActions, profile);
  return scored[0].action.id;
}

/**
 * 变体专属期望估值接口 `evaluate(view, legalActions, budget)`：
 * - 空列表与正常合法动作列表均返回本变体专属稳定版本 `evaluatorVersion` / `version`（`mj-tuidaohu-eval/1.1.0`）；
 * - 诚实标注 `calibrated: false` 与 `calibrationStatus: 'uncalibrated'`（启发式相对期望效用，非校准胜率）。
 */
export function evaluateTuidaohuActions(stateView, legalActions = [], budget = {}) {
  const profile = normalizeTuidaohuBotProfile(budget, DEFAULT_EVALUATE_LEVEL);

  if (!Array.isArray(legalActions) || legalActions.length === 0) {
    return {
      metric: 'expected_utility',
      evaluatorVersion: EVALUATOR_VERSION,
      version: EVALUATOR_VERSION,
      calibrated: false,
      calibrationStatus: 'uncalibrated',
      calibrationNote: CALIBRATION_NOTE,
      level: profile.level,
      samples: 0,
      values: {},
      bestAction: null,
    };
  }

  const { scored } = scoreAllTuidaohuActions(stateView, legalActions, profile);

  const values = {};
  const top = scored[0].score;
  const scale = 65;

  for (const { action, score } of scored) {
    if (action.type === 'tsumo' || action.type === 'ron') {
      values[action.id] = 0.98;
    } else {
      const diff = (score - top) / scale;
      const baseUtil = 0.05 + 0.8 / (1 + Math.exp(-(score + 180) / 260));
      const rel = 1 / (1 + Math.exp(-diff));
      values[action.id] = Number(clamp(baseUtil * 0.5 + rel * 0.5, 0.01, 0.95).toFixed(4));
    }
  }

  return {
    metric: 'expected_utility',
    evaluatorVersion: EVALUATOR_VERSION,
    version: EVALUATOR_VERSION,
    calibrated: false,
    calibrationStatus: 'uncalibrated',
    calibrationNote: CALIBRATION_NOTE,
    level: profile.level,
    samples: legalActions.length,
    values,
    bestAction: scored[0].action.id,
  };
}
