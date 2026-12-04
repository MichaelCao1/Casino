/**
 * 广东麻将 · 广州鸡平胡（Guangzhou Chicken Pinghu）规则配置、番表判定与赔付计算模块。
 *
 * 严格遵循广式 136 张无花牌（万/筒/条 + 东南西北 + 白发中），无赤宝牌、无癞子。
 * 默认采用竞技桌规：1 番起胡（禁 0 番鸡胡）、3 番爆胡封顶、全铳制赔付、
 * 抢杠全包与明杠杠爆包牌、即时杠分（黄庄不黄杠）、同巡过水不胡（无日麻舍牌振听）。
 */

import {
  MELD_TYPE,
  formatTileLabel,
  isHonorTile,
  isTerminalTile,
  isTerminalOrHonor,
} from '../mahjong-core/index.mjs';

export const WIND_TO_TILE_CODE = Object.freeze({
  E: '1z',
  S: '2z',
  W: '3z',
  N: '4z',
});

export const DRAGON_NAMES = Object.freeze({
  '5z': '白板刻',
  '6z': '发财刻',
  '7z': '红中刻',
});

export const ALLOWED_MIN_FANS = Object.freeze([0, 1, 2, 3]);
export const ALLOWED_MAX_FANS = Object.freeze([3, 4, 5, 6, 8]);
export const ALLOWED_ROUND_WINDS = Object.freeze(['E', 'S', 'W', 'N']);
export const ALLOWED_MULTI_WIN_MODES = Object.freeze(['all', 'head_bump']);

/**
 * 仅向 UI 与服务端守卫开放的安全桌规名称白名单。
 * 严禁包含 wallSpec / seed / deal / dice / tileSet 等内部或发牌控制项。
 */
export const PUBLIC_OPTIONS = Object.freeze([
  'minFan',
  'maxFan',
  'baseUnit',
  'kongScoreEnabled',
  'allowSevenPairs',
  'multiWinMode',
  'roundWind',
]);

export const DEFAULT_GUANGDONG_OPTIONS = Object.freeze({
  minFan: 1,
  maxFan: 3,
  baseUnit: 1,
  kongScoreEnabled: true,
  allowSevenPairs: true,
  multiWinMode: 'all',
  roundWind: 'E',
});

/**
 * 广州鸡平胡标准番表（原始番数，结算时按 maxFan 爆胡封顶）。
 */
export const FAN_TABLE = Object.freeze([
  Object.freeze({ code: 'chicken_hand', name: '鸡胡', fan: 0, category: 'base', note: '无任何番种的普通和牌；默认 1 番起胡下不可胡，仅 minFan=0 时允许' }),
  Object.freeze({ code: 'pinghu', name: '平胡', fan: 1, category: 'base', note: '4 副顺子加数牌将（全手无字牌，允许吃牌）' }),
  Object.freeze({ code: 'dragon_pong', name: '箭刻（中/发/白）', fan: 1, category: 'honor', note: '每副红中、发财或白板刻子/杠子 +1 番（不与大小三元重复）' }),
  Object.freeze({ code: 'round_wind_pong', name: '圈风刻', fan: 1, category: 'honor', note: '与当前圈风相同的风牌刻子/杠子 +1 番（不与大小四喜重复）' }),
  Object.freeze({ code: 'seat_wind_pong', name: '门风刻', fan: 1, category: 'honor', note: '与本家座风相同的风牌刻子/杠子 +1 番（连风刻可与圈风叠加共 2 番）' }),
  Object.freeze({ code: 'kong_bloom', name: '杠上开花', fan: 1, category: 'situational', note: '开杠补张直接自摸成胡 +1 番（明杠点杠触发时由点杠者包三家）' }),
  Object.freeze({ code: 'rob_kong', name: '抢杠胡', fan: 1, category: 'situational', note: '抢他人补杠成胡 +1 番（被抢杠者包付三家，且补杠分作废）' }),
  Object.freeze({ code: 'sea_moon', name: '海底捞月', fan: 1, category: 'situational', note: '牌墙余 0 张时最后一次正常摸牌自摸成胡 +1 番' }),
  Object.freeze({ code: 'sea_fish', name: '海底捞鱼', fan: 1, category: 'situational', note: '牌墙余 0 张时胡最后一张弃牌 +1 番' }),
  Object.freeze({ code: 'all_pongs', name: '碰碰胡', fan: 2, category: 'structure', note: '4 副刻子/杠子加将牌（不与混幺九/清幺九/字一色/大四喜重复）' }),
  Object.freeze({ code: 'half_flush', name: '混一色', fan: 2, category: 'suit', note: '单一数牌花色加字牌（两者皆有）' }),
  Object.freeze({ code: 'seven_pairs', name: '七小对', fan: 2, category: 'special', note: '门前清 7 对（允许 4 张相同牌计 2 对，每组 4 张另计豪华加番 +1）' }),
  Object.freeze({ code: 'luxury_seven_pairs_bonus', name: '豪华七对加番', fan: 1, category: 'special', note: '七小对中每含 1 组四张相同牌额外 +1 番' }),
  Object.freeze({ code: 'full_flush', name: '清一色', fan: 4, category: 'suit', note: '全手同一数牌花色且无字牌（默认 3 番桌规下按爆胡 3 番封顶）' }),
  Object.freeze({ code: 'mixed_terminals', name: '混幺九', fan: 4, category: 'limit', note: '仅由数牌 1/9 与字牌组成（两者皆有），不重复计碰碰胡' }),
  Object.freeze({ code: 'small_three_dragons', name: '小三元', fan: 4, category: 'limit', note: '箭牌两刻加一对作将，不重复计箭刻' }),
  Object.freeze({ code: 'human_hand', name: '人胡', fan: 4, category: 'situational', note: '闲家在首巡无鸣牌无开杠时荣和庄家第一张弃牌' }),
  Object.freeze({ code: 'all_honors', name: '字一色', fan: 6, category: 'limit', note: '全部为风牌与箭牌，不重复计碰碰胡/混一色' }),
  Object.freeze({ code: 'pure_terminals', name: '清幺九', fan: 6, category: 'limit', note: '全部为数牌 1 与 9，不重复计碰碰胡' }),
  Object.freeze({ code: 'big_three_dragons', name: '大三元', fan: 6, category: 'limit', note: '中、发、白全为刻子/杠子，不重复计箭刻' }),
  Object.freeze({ code: 'small_four_winds', name: '小四喜', fan: 6, category: 'limit', note: '东南西北三刻加一对作将，不重复计圈风/门风刻' }),
  Object.freeze({ code: 'heavenly_hand', name: '天胡', fan: 6, category: 'situational', note: '庄家起手配牌无鸣牌无开杠直接自摸成胡' }),
  Object.freeze({ code: 'earthly_hand', name: '地胡', fan: 6, category: 'situational', note: '闲家首巡首次摸牌且全场无鸣牌无开杠直接自摸成胡' }),
  Object.freeze({ code: 'big_four_winds', name: '大四喜', fan: 8, category: 'limit', note: '东南西北全为刻子/杠子，不重复计碰碰胡及圈风/门风刻' }),
  Object.freeze({ code: 'thirteen_orphans', name: '十三幺', fan: 8, category: 'limit', note: '门前清集齐 13 种幺九字牌外加其中任意一张作将' }),
]);

/**
 * 校验并解析广东麻将安全桌规配置，防止越界参数进入状态。
 */
export function resolveGuangdongConfig(options = {}, base = {}) {
  const opts = options && typeof options === 'object' ? options : {};

  const minFan = opts.minFan !== undefined ? opts.minFan : DEFAULT_GUANGDONG_OPTIONS.minFan;
  if (!Number.isInteger(minFan) || !ALLOWED_MIN_FANS.includes(minFan)) {
    throw new Error(
      `Invalid minFan "${String(minFan)}": expected one of [${ALLOWED_MIN_FANS.join(', ')}]`,
    );
  }

  const maxFan = opts.maxFan !== undefined ? opts.maxFan : DEFAULT_GUANGDONG_OPTIONS.maxFan;
  if (!Number.isInteger(maxFan) || !ALLOWED_MAX_FANS.includes(maxFan)) {
    throw new Error(
      `Invalid maxFan "${String(maxFan)}": expected one of [${ALLOWED_MAX_FANS.join(', ')}]`,
    );
  }

  if (minFan > maxFan) {
    throw new Error(`Invalid fan bounds: minFan (${minFan}) cannot exceed maxFan (${maxFan})`);
  }

  const baseUnit =
    opts.baseUnit !== undefined ? opts.baseUnit : DEFAULT_GUANGDONG_OPTIONS.baseUnit;
  if (!Number.isInteger(baseUnit) || baseUnit < 1 || baseUnit > 100) {
    throw new Error(`Invalid baseUnit "${String(baseUnit)}": expected integer in 1..100`);
  }

  const kongScoreEnabled =
    opts.kongScoreEnabled !== undefined
      ? Boolean(opts.kongScoreEnabled)
      : DEFAULT_GUANGDONG_OPTIONS.kongScoreEnabled;

  const allowSevenPairs =
    opts.allowSevenPairs !== undefined
      ? Boolean(opts.allowSevenPairs)
      : DEFAULT_GUANGDONG_OPTIONS.allowSevenPairs;

  const multiWinMode =
    opts.multiWinMode !== undefined
      ? opts.multiWinMode
      : DEFAULT_GUANGDONG_OPTIONS.multiWinMode;
  if (!ALLOWED_MULTI_WIN_MODES.includes(multiWinMode)) {
    throw new Error(
      `Invalid multiWinMode "${String(multiWinMode)}": expected one of [${ALLOWED_MULTI_WIN_MODES.join(', ')}]`,
    );
  }

  const roundWind =
    opts.roundWind !== undefined ? opts.roundWind : DEFAULT_GUANGDONG_OPTIONS.roundWind;
  if (!ALLOWED_ROUND_WINDS.includes(roundWind)) {
    throw new Error(
      `Invalid roundWind "${String(roundWind)}": expected one of [${ALLOWED_ROUND_WINDS.join(', ')}]`,
    );
  }

  return {
    ...base,
    tileSet: '136',
    deadWallSize: 0,
    initialDoraCount: 0,
    kanDoraTiming: 'none',
    autoReplaceFlowers: false,
    hideConcealedKongTiles: false,
    initialScore: 0,
    allowChow: true,
    allowPong: true,
    allowOpenKong: true,
    allowConcealedKong: true,
    allowAddedKong: true,
    allowRon: true,
    allowTsumo: true,
    allowRobKong: true,
    allowRobConcealedKong: false,
    allowRiichi: false,
    forbidKuikae: false,
    continueAfterWin: false,
    strictSevenPairs: false,
    allowThirteenOrphans: true,
    require258Pair: false,
    wildTileCodes: [],
    minFan,
    maxFan,
    baseUnit,
    kongScoreEnabled,
    allowSevenPairs,
    multiWinMode,
    roundWind,
  };
}

function collectSituationalFans(ctx) {
  const fans = [];
  const noPriorAction =
    !ctx.state.anyMeldCalled &&
    ctx.state.tableKongs === 0 &&
    ctx.player.discardLog.length === 0;

  if (
    ctx.winType === 'tsumo' &&
    ctx.seat === ctx.state.dealer &&
    ctx.state.turnNumber === 0 &&
    noPriorAction
  ) {
    fans.push({ code: 'heavenly_hand', name: '天胡', fan: 6 });
  } else if (
    ctx.winType === 'tsumo' &&
    ctx.seat !== ctx.state.dealer &&
    ctx.state.turnNumber >= 1 &&
    ctx.state.turnNumber <= 3 &&
    noPriorAction
  ) {
    fans.push({ code: 'earthly_hand', name: '地胡', fan: 6 });
  } else if (
    ctx.winType === 'ron' &&
    ctx.seat !== ctx.state.dealer &&
    ctx.state.turnNumber === 0 &&
    noPriorAction
  ) {
    fans.push({ code: 'human_hand', name: '人胡', fan: 4 });
  }

  if (ctx.isAfterKongDraw) {
    fans.push({ code: 'kong_bloom', name: '杠上开花', fan: 1 });
  }
  if (ctx.isRobKong) {
    fans.push({ code: 'rob_kong', name: '抢杠胡', fan: 1 });
  }
  if (ctx.isLastDraw && !ctx.isAfterKongDraw) {
    fans.push({ code: 'sea_moon', name: '海底捞月', fan: 1 });
  }
  if (ctx.isLastDiscard) {
    fans.push({ code: 'sea_fish', name: '海底捞鱼', fan: 1 });
  }

  return fans;
}

function analyzeTileComposition(allTiles) {
  const suitsPresent = new Set();
  let hasHonors = false;
  let allTerminalsOrHonors = true;
  let allTerminalsOnly = true;
  let allHonorsOnly = true;

  for (const t of allTiles) {
    const code = t.code;
    if (isHonorTile(code)) {
      hasHonors = true;
      allTerminalsOnly = false;
    } else {
      suitsPresent.add(t.suit);
      allHonorsOnly = false;
      if (!isTerminalTile(code)) {
        allTerminalsOnly = false;
      }
    }
    if (!isTerminalOrHonor(code)) {
      allTerminalsOrHonors = false;
    }
  }

  return {
    suitsPresent,
    hasHonors,
    allTerminalsOrHonors,
    allTerminalsOnly,
    allHonorsOnly,
    isFlushPure: !hasHonors && suitsPresent.size === 1,
    isFlushHalf: hasHonors && suitsPresent.size === 1,
  };
}

function scoreStandardDecomposition(decomp, ctx, comp, situationalFans) {
  const fans = [];

  const allMelds = [
    ...ctx.melds.map((m) => ({
      kind: m.type === MELD_TYPE.CHOW ? 'chow' : 'pong',
      code: m.code,
    })),
    ...decomp.melds.map((m) => ({
      kind: m.type === 'chow' ? 'chow' : 'pong',
      code: m.codes[0],
    })),
  ];

  const pairCode = decomp.pair.code;
  const chowCount = allMelds.filter((m) => m.kind === 'chow').length;
  const pongCount = allMelds.filter((m) => m.kind === 'pong').length;

  const dragonPongCodes = allMelds
    .filter((m) => m.kind === 'pong' && (m.code === '5z' || m.code === '6z' || m.code === '7z'))
    .map((m) => m.code);
  const isDragonPair = pairCode === '5z' || pairCode === '6z' || pairCode === '7z';

  const windPongCodes = allMelds
    .filter(
      (m) =>
        m.kind === 'pong' &&
        (m.code === '1z' || m.code === '2z' || m.code === '3z' || m.code === '4z'),
    )
    .map((m) => m.code);
  const isWindPair =
    pairCode === '1z' || pairCode === '2z' || pairCode === '3z' || pairCode === '4z';

  const isBigFourWinds = windPongCodes.length === 4;
  const isSmallFourWinds = windPongCodes.length === 3 && isWindPair;
  const isBigThreeDragons = dragonPongCodes.length === 3;
  const isSmallThreeDragons = dragonPongCodes.length === 2 && isDragonPair;

  const isAllHonors = comp.allHonorsOnly;
  const isPureTerminals = comp.allTerminalsOnly && pongCount === 4;
  const isMixedTerminals =
    !isAllHonors && !isPureTerminals && comp.allTerminalsOrHonors && pongCount === 4;

  // 1. 大牌结构番
  if (isBigFourWinds) {
    fans.push({ code: 'big_four_winds', name: '大四喜', fan: 8 });
  } else if (isSmallFourWinds) {
    fans.push({ code: 'small_four_winds', name: '小四喜', fan: 6 });
  }

  if (isBigThreeDragons) {
    fans.push({ code: 'big_three_dragons', name: '大三元', fan: 6 });
  } else if (isSmallThreeDragons) {
    fans.push({ code: 'small_three_dragons', name: '小三元', fan: 4 });
  }

  if (isAllHonors) {
    fans.push({ code: 'all_honors', name: '字一色', fan: 6 });
  } else if (isPureTerminals) {
    fans.push({ code: 'pure_terminals', name: '清幺九', fan: 6 });
  } else if (isMixedTerminals) {
    fans.push({ code: 'mixed_terminals', name: '混幺九', fan: 4 });
  }

  // 2. 基础结构番：平胡 / 碰碰胡
  if (chowCount === 4 && !comp.hasHonors) {
    fans.push({ code: 'pinghu', name: '平胡', fan: 1 });
  } else if (
    pongCount === 4 &&
    !isAllHonors &&
    !isPureTerminals &&
    !isMixedTerminals &&
    !isBigFourWinds
  ) {
    fans.push({ code: 'all_pongs', name: '碰碰胡', fan: 2 });
  }

  // 3. 花色番（字一色不重复计混一色）
  if (!isAllHonors) {
    if (comp.isFlushPure) {
      fans.push({ code: 'full_flush', name: '清一色', fan: 4 });
    } else if (comp.isFlushHalf) {
      fans.push({ code: 'half_flush', name: '混一色', fan: 2 });
    }
  }

  // 4. 箭刻与风刻（不与三元/四喜重复计）
  if (!isBigThreeDragons && !isSmallThreeDragons) {
    const sortedDragons = [...dragonPongCodes].sort();
    for (const code of sortedDragons) {
      fans.push({ code: `dragon_pong_${code}`, name: DRAGON_NAMES[code], fan: 1 });
    }
  }

  if (!isBigFourWinds && !isSmallFourWinds) {
    const roundWindCode = WIND_TO_TILE_CODE[ctx.state.roundWind] || '1z';
    const seatWindCode = WIND_TO_TILE_CODE[ctx.player.seatWind] || '1z';
    if (windPongCodes.includes(roundWindCode)) {
      fans.push({ code: 'round_wind_pong', name: '圈风刻', fan: 1 });
    }
    if (windPongCodes.includes(seatWindCode)) {
      fans.push({ code: 'seat_wind_pong', name: '门风刻', fan: 1 });
    }
  }

  // 5. 场景加番
  for (const sf of situationalFans) {
    fans.push({ ...sf });
  }

  const rawFan = fans.reduce((sum, f) => sum + f.fan, 0);
  const finalFans =
    fans.length > 0 ? fans : [{ code: 'chicken_hand', name: '鸡胡', fan: 0 }];

  return {
    shape: 'standard',
    rawFan,
    fans: finalFans,
    pairCode,
    chowCount,
    pongCount,
  };
}

function scoreSevenPairs(sevenPairs, comp, situationalFans) {
  const fans = [{ code: 'seven_pairs', name: '七小对', fan: 2 }];
  if (sevenPairs.quadCount > 0) {
    const label =
      sevenPairs.quadCount === 1
        ? '豪华七对加番'
        : `${sevenPairs.quadCount}组豪华七对加番`;
    fans.push({
      code: 'luxury_seven_pairs_bonus',
      name: label,
      fan: sevenPairs.quadCount,
    });
  }

  if (comp.allHonorsOnly) {
    fans.push({ code: 'all_honors', name: '字一色', fan: 6 });
  } else {
    if (comp.allTerminalsOnly) {
      fans.push({ code: 'pure_terminals', name: '清幺九', fan: 6 });
    } else if (comp.allTerminalsOrHonors) {
      fans.push({ code: 'mixed_terminals', name: '混幺九', fan: 4 });
    }
    if (comp.isFlushPure) {
      fans.push({ code: 'full_flush', name: '清一色', fan: 4 });
    } else if (comp.isFlushHalf) {
      fans.push({ code: 'half_flush', name: '混一色', fan: 2 });
    }
  }

  for (const sf of situationalFans) {
    fans.push({ ...sf });
  }

  return {
    shape: 'seven_pairs',
    rawFan: fans.reduce((sum, f) => sum + f.fan, 0),
    fans,
    quadCount: sevenPairs.quadCount,
  };
}

function scoreThirteenOrphans(thirteenOrphans, situationalFans) {
  const fans = [{ code: 'thirteen_orphans', name: '十三幺', fan: 8 }];
  for (const sf of situationalFans) {
    fans.push({ ...sf });
  }
  return {
    shape: 'thirteen_orphans',
    rawFan: fans.reduce((sum, f) => sum + f.fan, 0),
    fans,
    pairCode: thirteenOrphans.pairCode,
  };
}

function formatFanSummary(fans, rawFan, cappedFan, capped) {
  const body = fans.map((f) => `${f.name}(${f.fan}番)`).join(' + ');
  if (capped) {
    return `${body} = ${rawFan}番（爆胡封顶 ${cappedFan}番）`;
  }
  return `${body} = ${cappedFan}番`;
}

/**
 * 按高点法评估广州鸡平胡和牌番种、原始番数、封顶番数及起胡达标状态。
 */
export function evaluateGuangdongHand(ctx) {
  const minFan = ctx.config?.minFan ?? DEFAULT_GUANGDONG_OPTIONS.minFan;
  const maxFan = ctx.config?.maxFan ?? DEFAULT_GUANGDONG_OPTIONS.maxFan;
  const baseUnit = ctx.config?.baseUnit ?? DEFAULT_GUANGDONG_OPTIONS.baseUnit;

  const allTiles = [
    ...ctx.handTiles,
    ...ctx.melds.flatMap((m) => m.tiles),
  ];
  const comp = analyzeTileComposition(allTiles);
  const situationalFans = collectSituationalFans(ctx);

  const candidates = [];

  if (ctx.structural.thirteenOrphans) {
    candidates.push(scoreThirteenOrphans(ctx.structural.thirteenOrphans, situationalFans));
  }
  if (ctx.structural.sevenPairs && ctx.config?.allowSevenPairs !== false) {
    candidates.push(scoreSevenPairs(ctx.structural.sevenPairs, comp, situationalFans));
  }
  for (const decomp of ctx.structural.standardDecomps) {
    candidates.push(scoreStandardDecomposition(decomp, ctx, comp, situationalFans));
  }

  if (candidates.length === 0) {
    return {
      ok: false,
      shape: null,
      rawFan: 0,
      cappedFan: 0,
      capped: false,
      minFan,
      maxFan,
      baseUnit,
      unitStake: baseUnit,
      meetsMinFan: false,
      fans: [],
      fanNames: [],
      fanSummary: '未成胡牌型',
    };
  }

  const shapeRank = { thirteen_orphans: 3, seven_pairs: 2, standard: 1 };
  candidates.sort((a, b) => {
    if (b.rawFan !== a.rawFan) return b.rawFan - a.rawFan;
    if (shapeRank[b.shape] !== shapeRank[a.shape]) {
      return shapeRank[b.shape] - shapeRank[a.shape];
    }
    return b.fans.length - a.fans.length;
  });

  const best = candidates[0];
  const cappedFan = Math.min(best.rawFan, maxFan);
  const capped = best.rawFan > maxFan;
  const unitStake = baseUnit * (2 ** cappedFan);

  return {
    ok: true,
    shape: best.shape,
    rawFan: best.rawFan,
    cappedFan,
    capped,
    minFan,
    maxFan,
    baseUnit,
    unitStake,
    meetsMinFan: best.rawFan >= minFan,
    fans: best.fans,
    fanNames: best.fans.map((f) => f.name),
    fanSummary: formatFanSummary(best.fans, best.rawFan, cappedFan, capped),
  };
}

/**
 * 校验广州鸡平胡合法和牌资格：
 * 1) 同巡过水不胡（仅限制点炮与抢杠，不限制自摸；且无日麻舍牌振听）
 * 2) 番数达到 minFan 起胡门槛
 */
export function validateGuangdongWin(ctx) {
  if (
    (ctx.winType === 'ron' || ctx.winType === 'rob_kong') &&
    (ctx.furiten?.tempFuriten ||
      (Array.isArray(ctx.passedWinTiles) && ctx.passedWinTiles.length > 0))
  ) {
    return {
      ok: false,
      reason: '同巡过水不胡：本巡已放弃胡牌，需待下次摸牌或鸣牌后解除',
      details: {
        blockedBy: 'passed_win_lock',
        passedWinTiles: [...(ctx.passedWinTiles || [])],
      },
    };
  }

  const evalRes = evaluateGuangdongHand(ctx);
  if (!evalRes.ok) {
    return { ok: false, reason: '未成胡牌型', details: evalRes };
  }

  if (!evalRes.meetsMinFan) {
    return {
      ok: false,
      reason: `未达起胡门槛：当前 ${evalRes.rawFan} 番（${evalRes.fanSummary}），需至少 ${evalRes.minFan} 番`,
      details: evalRes,
    };
  }

  return {
    ok: true,
    details: evalRes,
  };
}

/**
 * 计算单次杠牌即时划转分（严格零和）：
 * - 明杠（点杠）：点杠者单独付 3 × baseUnit
 * - 补杠（明加杠）：三家各付 1 × baseUnit（合计 +3 × baseUnit）
 * - 暗杠：三家各付 2 × baseUnit（合计 +6 × baseUnit）
 */
export function calculateKongScoreDeltas({ seat, kongType, fromSeat, config }) {
  const deltas = [0, 0, 0, 0];
  if (config?.kongScoreEnabled === false) {
    return deltas;
  }

  const unit = config?.baseUnit ?? DEFAULT_GUANGDONG_OPTIONS.baseUnit;

  if (kongType === MELD_TYPE.OPEN_KONG) {
    const pay = 3 * unit;
    if (Number.isInteger(fromSeat) && fromSeat !== seat) {
      deltas[fromSeat] -= pay;
      deltas[seat] += pay;
    }
    return deltas;
  }

  if (kongType === MELD_TYPE.ADDED_KONG) {
    const perSeat = 1 * unit;
    for (let s = 0; s < 4; s += 1) {
      if (s !== seat) {
        deltas[s] -= perSeat;
        deltas[seat] += perSeat;
      }
    }
    return deltas;
  }

  if (kongType === MELD_TYPE.CONCEALED_KONG) {
    const perSeat = 2 * unit;
    for (let s = 0; s < 4; s += 1) {
      if (s !== seat) {
        deltas[s] -= perSeat;
        deltas[seat] += perSeat;
      }
    }
    return deltas;
  }

  return deltas;
}

/**
 * 预测单一赢家单次胡牌的净收入与包牌状态（供 action metadata 与结算共用）。
 */
export function computeSingleWinnerPayout({
  winType,
  seat,
  fromSeat,
  isAfterKongDraw,
  lastKong,
  evalRes,
}) {
  const unit = evalRes.unitStake;

  if (winType === 'tsumo') {
    const isOpenKongBloomBaoPai = Boolean(
      isAfterKongDraw &&
        lastKong &&
        lastKong.seat === seat &&
        lastKong.kongType === MELD_TYPE.OPEN_KONG &&
        Number.isInteger(lastKong.fromSeat) &&
        lastKong.fromSeat !== seat,
    );

    if (isOpenKongBloomBaoPai) {
      return {
        payoutMode: 'bao_open_kong_bloom',
        isBaoPai: true,
        baoSeat: lastKong.fromSeat,
        unit,
        totalPayout: unit * 3,
      };
    }

    return {
      payoutMode: 'tsumo',
      isBaoPai: false,
      baoSeat: null,
      unit,
      totalPayout: unit * 3,
    };
  }

  if (winType === 'rob_kong') {
    return {
      payoutMode: 'bao_rob_kong',
      isBaoPai: true,
      baoSeat: fromSeat,
      unit,
      totalPayout: unit * 3,
    };
  }

  return {
    payoutMode: 'ron',
    isBaoPai: false,
    baoSeat: null,
    unit,
    totalPayout: unit * 2,
  };
}

/**
 * 执行广州鸡平胡终局胡牌赔付计算（支持自摸、全铳点炮、一炮多响、抢杠全包与明杠杠爆全包）。
 */
export function calculateGuangdongSettlement(scoreCtx) {
  const { winners, winType, fromSeat, variantState } = scoreCtx;
  const lastKong = variantState?.lastKong || null;
  const scoreDeltas = [0, 0, 0, 0];
  const winnerBreakdowns = [];

  for (const w of winners) {
    const evalRes =
      w.validationDetails && w.validationDetails.ok
        ? w.validationDetails
        : evaluateGuangdongHand(w);

    const payout = computeSingleWinnerPayout({
      winType,
      seat: w.seat,
      fromSeat,
      isAfterKongDraw: Boolean(w.isAfterKongDraw),
      lastKong,
      evalRes,
    });

    const perWinDeltas = [0, 0, 0, 0];

    if (payout.payoutMode === 'tsumo') {
      for (let s = 0; s < 4; s += 1) {
        if (s !== w.seat) {
          perWinDeltas[s] -= payout.unit;
          perWinDeltas[w.seat] += payout.unit;
        }
      }
    } else if (payout.isBaoPai) {
      perWinDeltas[payout.baoSeat] -= payout.totalPayout;
      perWinDeltas[w.seat] += payout.totalPayout;
    } else {
      perWinDeltas[fromSeat] -= payout.totalPayout;
      perWinDeltas[w.seat] += payout.totalPayout;
    }

    for (let s = 0; s < 4; s += 1) {
      scoreDeltas[s] += perWinDeltas[s];
    }

    winnerBreakdowns.push({
      seat: w.seat,
      winType,
      fromSeat,
      winTile: w.winTile.code,
      shape: evalRes.shape,
      rawFan: evalRes.rawFan,
      cappedFan: evalRes.cappedFan,
      capped: evalRes.capped,
      minFan: evalRes.minFan,
      maxFan: evalRes.maxFan,
      unitStake: payout.unit,
      payoutMode: payout.payoutMode,
      isBaoPai: payout.isBaoPai,
      baoSeat: payout.baoSeat,
      totalPayout: payout.totalPayout,
      scoreDeltas: perWinDeltas,
      fans: evalRes.fans.map((f) => ({ ...f })),
      fanSummary: evalRes.fanSummary,
    });
  }

  let reason;
  if (winnerBreakdowns.length > 1) {
    const parts = winnerBreakdowns.map(
      (b) => `${b.seat}号位(${b.cappedFan}番${b.capped ? '·爆胡' : ''})`,
    );
    reason = `一炮多响：${fromSeat}号位出铳，${parts.join('、')}胡牌`;
  } else {
    const wb = winnerBreakdowns[0];
    const capTag = wb.capped ? '·爆胡封顶' : '';
    if (wb.payoutMode === 'bao_rob_kong') {
      reason = `${wb.seat}号位抢杠胡（${wb.cappedFan}番${capTag}，${wb.baoSeat}号位包三家付 ${wb.totalPayout}）`;
    } else if (wb.payoutMode === 'bao_open_kong_bloom') {
      reason = `${wb.seat}号位明杠杠上开花（${wb.cappedFan}番${capTag}，点杠者 ${wb.baoSeat}号位包三家付 ${wb.totalPayout}）`;
    } else if (wb.payoutMode === 'tsumo') {
      reason = `${wb.seat}号位自摸胡牌（${wb.cappedFan}番${capTag}，三家各付 ${wb.unitStake}）`;
    } else {
      reason = `${wb.seat}号位荣和 ${fromSeat}号位出铳（${wb.cappedFan}番${capTag}，放铳付 ${wb.totalPayout}）`;
    }
  }

  return {
    scoreDeltas,
    reason,
    winners: winnerBreakdowns.map((b) => b.seat),
    breakdown: {
      variant: 'mj-guangdong',
      ruleTitle: '广州鸡平胡',
      winType,
      fromSeat,
      winTile: scoreCtx.winTile.code,
      winTileLabel: formatTileLabel(scoreCtx.winTile.code),
      winners: winnerBreakdowns,
      kongTotals: [...(variantState?.kongTotals || [0, 0, 0, 0])],
      kongRecords: (variantState?.kongRecords || []).map((r) => ({
        ...r,
        scoreDeltas: [...r.scoreDeltas],
      })),
    },
  };
}
