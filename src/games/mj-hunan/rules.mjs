/**
 * 湖南麻将（岳阳红中转转）核心规则、红中赖子判定、四红中实体去重与鬼牌凑组、
 * 抓鸟（159/座次）与零和结算逻辑。
 *
 * 独立于长沙麻将（mj-changsha）：
 * - 乱将（任意对子做将，无 2/5/8 将牌限制）
 * - 严格禁吃（allowChow: false）
 * - 默认 112 张（万筒条 108 + 4 红中赖子 `7z`），可选关闭红中切回 108 张纯数牌
 * - 默认自摸 + 抢杠胡（被抢杠包三家），可选开启可点炮（仍禁点炮红中并执行同巡过水不胡）
 */

import {
  MELD_TYPE,
  formatTileLabel,
  isSuitTile,
} from '../mahjong-core/index.mjs';

export const HUNAN_PLUGIN_ID = 'mj-hunan';
export const HUNAN_TITLE = '湖南麻将（岳阳红中转转）';
export const HUNAN_VERSION = '1.0.0';
export const RED_DRAGON_CODE = '7z';

/**
 * 仅向大厅/UI/服务端选项守卫开放的安全桌规白名单。
 * 严禁包含 wallSpec、seed、deal、dice、tileSet、dealer、initialScores 等内部/测试参数。
 */
export const PUBLIC_OPTIONS = Object.freeze([
  'enableRedDragonWild',
  'allowFourRedDragons',
  'allowDianPao',
  'allowSevenPairs',
  'birdCount',
  'birdMode',
]);

export const ALLOWED_BIRD_COUNTS = Object.freeze([0, 2, 4, 6]);
export const ALLOWED_BIRD_MODES = Object.freeze(['159', 'seat_mod4']);

export const KONG_PAYOUTS = Object.freeze({
  [MELD_TYPE.OPEN_KONG]: 3, // 点杠：放杠者单独支付 3 分
  [MELD_TYPE.ADDED_KONG]: 1, // 补杠（回头杠）：其余三家各付 1 分（共 +3 分）
  [MELD_TYPE.CONCEALED_KONG]: 2, // 暗杠：其余三家各付 2 分（共 +6 分）
});

export const SCORE_TABLE = Object.freeze({
  basePingHu: 2,
  sevenPairsBonus: 2, // 七小对：2 + 2 = 4 分
  luxurySevenPairsBonus: 4, // 豪华七对：2 + 4 = 6 分
  allPongsBonus: 2, // 碰碰胡：2 + 2 = 4 分
  pureSuitBonus: 2, // 清一色：+2 分（可与七对/碰碰胡叠加）
  fourRedDragonsBase: 6, // 四红中特例胡：基础 6 分（仅自摸有效）
  hardWinBonus: 2, // 无红中硬胡（仅开启红中赖子局生效）：+2 分
  kongDrawBonus: 2, // 杠上开花：+2 分
  robKongBonus: 2, // 抢杠胡：+2 分（且由被抢杠者包三家）
  birdUnit: 2, // 每中 1 鸟，单家应付分 +2 分
});

export const RULE_SUMMARY = Object.freeze({
  id: HUNAN_PLUGIN_ID,
  title: HUNAN_TITLE,
  region: '湖南岳阳（岳阳红中转转 / 乱将不吃）',
  distinctFromChangsha:
    '独立于长沙麻将：采用岳阳乱将（任意对子做将，非长沙 258 将牌）、严禁吃牌、支持 112 张红中赖子与四红中特例自摸、抢杠包三家与 159 抓鸟。',
  seats: 4,
  deck: '默认 112 张（万筒条 108 + 4 红中赖子）；关闭红中时为 108 张纯数牌，无花牌、无死墙',
  melds: '不可吃牌；序数牌可碰、明杠、补杠、暗杠；红中赖子不可碰不可杠',
  winRule: '乱将（任意对子做将）；默认仅自摸与抢杠胡，可选开启可点炮（含同巡过水不胡且不可点炮红中）',
  specialWins: '四红中自摸特例胡（4 张不同实体红中直接自摸，6 分起步）、七小对、豪华七对、碰碰胡、清一色、杠上开花、无红中硬胡 +2',
  birds: '胡后从剩余牌墙翻 4 张鸟（可选 0/2/4/6）；默认 159 与红中中鸟，每中 1 鸟单家 +2 分（可选庄家座次轮转鸟）',
  kongSettlement: '即时落袋零和结算：明杠放杠者付 3 分、补杠三家各付 1 分、暗杠三家各付 2 分',
  drawRule: '荒牌流局不查叫、不罚分，已成立之杠牌分保留',
  defaults: Object.freeze({
    enableRedDragonWild: true,
    allowFourRedDragons: true,
    allowDianPao: false,
    allowSevenPairs: true,
    birdCount: 4,
    birdMode: '159',
  }),
  publicOptions: PUBLIC_OPTIONS,
});

function assertOptionalBoolean(options, key, fallback) {
  if (!(key in options) || options[key] === undefined) return fallback;
  if (typeof options[key] !== 'boolean') {
    throw new Error(`Invalid boolean option "${key}": expected boolean, got ${typeof options[key]}`);
  }
  return options[key];
}

/**
 * 解析并校验湖南岳阳红中转转的桌规配置（写入纯 JSON `state.config`）。
 */
export function resolveHunanConfig(options = {}, base = {}) {
  const safeOpts = options && typeof options === 'object' ? options : {};

  const enableRedDragonWild = assertOptionalBoolean(safeOpts, 'enableRedDragonWild', true);
  const allowFourRedDragons = enableRedDragonWild
    ? assertOptionalBoolean(safeOpts, 'allowFourRedDragons', true)
    : false;
  const allowDianPao = assertOptionalBoolean(safeOpts, 'allowDianPao', false);
  const allowSevenPairs = assertOptionalBoolean(safeOpts, 'allowSevenPairs', true);

  let birdCount = 4;
  if ('birdCount' in safeOpts && safeOpts.birdCount !== undefined) {
    if (!Number.isInteger(safeOpts.birdCount) || !ALLOWED_BIRD_COUNTS.includes(safeOpts.birdCount)) {
      throw new Error(
        `Invalid option "birdCount": expected one of [${ALLOWED_BIRD_COUNTS.join(', ')}], got ${String(safeOpts.birdCount)}`,
      );
    }
    birdCount = safeOpts.birdCount;
  }

  let birdMode = '159';
  if ('birdMode' in safeOpts && safeOpts.birdMode !== undefined) {
    if (!ALLOWED_BIRD_MODES.includes(safeOpts.birdMode)) {
      throw new Error(
        `Invalid option "birdMode": expected one of [${ALLOWED_BIRD_MODES.join(', ')}], got ${String(safeOpts.birdMode)}`,
      );
    }
    birdMode = safeOpts.birdMode;
  }

  return {
    ...base,
    tileSet: enableRedDragonWild ? '112_red_dragon' : '108',
    deadWallSize: 0,
    initialDoraCount: 0,
    kanDoraTiming: 'none',
    autoReplaceFlowers: false,
    hideConcealedKongTiles: false,
    initialScore: 0,

    // 湖南岳阳核心规则标志
    allowChow: false, // 岳阳麻将严禁吃牌
    allowPong: true,
    allowOpenKong: true,
    allowConcealedKong: true,
    allowAddedKong: true,
    allowTsumo: true,
    allowRon: allowDianPao, // 默认仅自摸+抢杠胡，开启 allowDianPao 后允许点炮
    allowRobKong: true, // 允许抢补杠胡（包三家）
    allowRobConcealedKong: false, // 暗杠不可抢杠
    allowRiichi: false,
    multiWinMode: 'all', // 一炮多响 / 多家抢杠同胡
    continueAfterWin: false,
    minWallForKong: 1,
    maxTableKongs: 16,
    forbidKuikae: false,

    allowSevenPairs,
    strictSevenPairs: false, // 允许 4 张同牌作 2 对（豪华七对）
    allowThirteenOrphans: false,
    require258Pair: false, // 乱将：任意对子做将，严禁混用长沙 258 限制
    wildTileCodes: enableRedDragonWild ? [RED_DRAGON_CODE] : [],

    // 本变体公开桌规参数（纯 JSON）
    enableRedDragonWild,
    allowFourRedDragons,
    allowDianPao,
    birdCount,
    birdMode,
  };
}

/**
 * 物理牌实体去重与四张上限核验。
 * 确保同一物理实体 ID 绝不会被重复计数为多张红中或超额同花色牌。
 */
export function countDistinctWildEntities(tiles, wildCode = RED_DRAGON_CODE) {
  const seenIds = new Set();
  const wildTileIds = [];
  const codeCounts = Object.create(null);
  let wildCount = 0;
  let uniqueTileCount = 0;
  let duplicateIdDetected = false;

  for (const t of tiles || []) {
    if (!t) continue;
    const isObj = typeof t === 'object';
    const code = isObj ? t.code : String(t);
    const id = isObj && typeof t.id === 'number' ? t.id : null;

    if (id !== null) {
      if (seenIds.has(id)) {
        duplicateIdDetected = true;
        continue;
      }
      seenIds.add(id);
    }

    uniqueTileCount += 1;
    codeCounts[code] = (codeCounts[code] || 0) + 1;
    if (code === wildCode) {
      wildCount += 1;
      if (id !== null) wildTileIds.push(id);
    }
  }

  const exceedsFourCopies = Object.values(codeCounts).some((cnt) => cnt > 4);

  return {
    wildCount,
    wildTileIds,
    uniqueTileCount,
    duplicateIdDetected,
    exceedsFourCopies,
    codeCounts,
  };
}

/**
 * 检测手牌与副露中的非赖子序数牌是否同属单一花色（清一色）。
 * 开启红中赖子时，红中百搭可自动归入该单一花色。
 */
export function isPureSuitHand(handTiles, melds = [], wildCodes = []) {
  const wildSet = new Set(wildCodes || []);
  const suits = new Set();
  let nonWildCount = 0;

  const inspect = (t) => {
    const code = typeof t === 'string' ? t : t?.code;
    if (!code || wildSet.has(code)) return;
    nonWildCount += 1;
    if (!isSuitTile(code)) {
      suits.add('honor');
      return;
    }
    suits.add(code[1]);
  };

  for (const t of handTiles || []) inspect(t);
  for (const m of melds || []) {
    for (const t of m.tiles || []) inspect(t);
  }

  return nonWildCount > 0 && suits.size === 1 && !suits.has('honor');
}

function summarizeStandardGrouping(decomp, melds) {
  const concealedGroups = decomp.melds.map((m) => ({
    type: m.type,
    codes: [...m.codes],
    wildUsed: m.wildUsed || 0,
    ...(m.isWildMeld ? { isWildMeld: true } : {}),
  }));
  const exposedGroups = (melds || []).map((m) => ({
    type: m.type,
    code: m.code,
    codes: (m.tiles || []).map((t) => t.code),
    wildUsed: 0,
  }));

  return {
    shape: 'standard',
    pair: {
      code: decomp.pair.code,
      wildUsed: decomp.pair.wildUsed || 0,
      ...(decomp.pair.isWildPair ? { isWildPair: true } : {}),
    },
    concealedMelds: concealedGroups,
    exposedMelds: exposedGroups,
    wildUsed: decomp.wildUsed || 0,
  };
}

function summarizeSevenPairsGrouping(sevenPairs) {
  return {
    shape: 'seven_pairs',
    pairs: [...sevenPairs.pairs],
    quadCount: sevenPairs.quadCount,
    wildUsed: sevenPairs.wildUsed || 0,
  };
}

/**
 * 评估单家成胡后的最高收益牌型、鬼牌凑组明细、标签与单家基础胡分（未含鸟分）。
 */
export function evaluateHunanHand(ctx) {
  const config = ctx.config || {};
  const enableWild = Boolean(config.enableRedDragonWild);
  const wildCodes = enableWild ? [RED_DRAGON_CODE] : [];
  const melds = ctx.melds || [];
  const handTiles = ctx.handTiles || [];

  const allPhysicalTiles = [...handTiles, ...melds.flatMap((m) => m.tiles || [])];
  const entityAudit = countDistinctWildEntities(allPhysicalTiles, RED_DRAGON_CODE);
  const handEntityAudit = countDistinctWildEntities(handTiles, RED_DRAGON_CODE);

  const wildCount = enableWild ? handEntityAudit.wildCount : 0;
  const isHardWin = enableWild && wildCount === 0;
  const pureSuit = isPureSuitHand(handTiles, melds, wildCodes);

  const structural = ctx.structural || {
    standardDecomps: [],
    sevenPairs: null,
    customShapes: [],
  };

  const hasFourRedDragons = (structural.customShapes || []).some(
    (s) => s.shape === 'four_red_dragons',
  );

  const candidates = [];

  // 1. 四红中特例胡（仅自摸，6 分起步）
  if (hasFourRedDragons && ctx.winType === 'tsumo') {
    candidates.push({
      bestShape: 'four_red_dragons',
      baseScore: SCORE_TABLE.fourRedDragonsBase,
      tags: ['四红中特例胡'],
      wildGrouping: {
        shape: 'four_red_dragons',
        wildCount: handEntityAudit.wildCount,
        wildTileIds: [...handEntityAudit.wildTileIds],
        note: '四张不同物理实体红中齐聚直接自摸成胡',
      },
      isFourRedDragons: true,
    });
  }

  // 2. 七小对 / 豪华七对
  if (config.allowSevenPairs !== false && structural.sevenPairs) {
    const isLuxury = structural.sevenPairs.quadCount >= 1;
    let baseScore =
      SCORE_TABLE.basePingHu +
      (isLuxury ? SCORE_TABLE.luxurySevenPairsBonus : SCORE_TABLE.sevenPairsBonus);
    const tags = [isLuxury ? '豪华七对' : '七小对'];
    if (pureSuit) {
      baseScore += SCORE_TABLE.pureSuitBonus;
      tags.push('清一色');
    }
    candidates.push({
      bestShape: isLuxury ? 'luxury_seven_pairs' : 'seven_pairs',
      baseScore,
      tags,
      wildGrouping: summarizeSevenPairsGrouping(structural.sevenPairs),
      isFourRedDragons: hasFourRedDragons && ctx.winType === 'tsumo',
    });
  }

  // 3. 标准 4 面子 + 任意乱将对子（检查碰碰胡与平胡）
  if (structural.standardDecomps && structural.standardDecomps.length > 0) {
    const noExposedChow = melds.every((m) => m.type !== MELD_TYPE.CHOW);
    const allPongsDecomp = noExposedChow
      ? structural.standardDecomps.find((d) => d.melds.every((m) => m.type === 'pong'))
      : null;

    if (allPongsDecomp) {
      let baseScore = SCORE_TABLE.basePingHu + SCORE_TABLE.allPongsBonus;
      const tags = ['碰碰胡'];
      if (pureSuit) {
        baseScore += SCORE_TABLE.pureSuitBonus;
        tags.push('清一色');
      }
      candidates.push({
        bestShape: 'all_pongs',
        baseScore,
        tags,
        wildGrouping: summarizeStandardGrouping(allPongsDecomp, melds),
        isFourRedDragons: hasFourRedDragons && ctx.winType === 'tsumo',
      });
    }

    // 乱将平胡（优先选取使用赖子最少的清晰拆解）
    const sortedDecomps = [...structural.standardDecomps].sort(
      (a, b) => (a.wildUsed || 0) - (b.wildUsed || 0),
    );
    const bestStd = sortedDecomps[0];
    let baseScore = SCORE_TABLE.basePingHu;
    const tags = ['平胡（乱将）'];
    if (pureSuit) {
      baseScore += SCORE_TABLE.pureSuitBonus;
      tags.push('清一色');
    }
    candidates.push({
      bestShape: 'standard',
      baseScore,
      tags,
      wildGrouping: summarizeStandardGrouping(bestStd, melds),
      isFourRedDragons: hasFourRedDragons && ctx.winType === 'tsumo',
    });
  }

  if (candidates.length === 0) {
    return null;
  }

  // 选取最高基础分方案；同分时优先特例四红中 > 豪华七对 > 七对 > 碰碰胡 > 平胡
  const shapeRank = {
    four_red_dragons: 5,
    luxury_seven_pairs: 4,
    seven_pairs: 3,
    all_pongs: 2,
    standard: 1,
  };
  candidates.sort((a, b) => {
    if (b.baseScore !== a.baseScore) return b.baseScore - a.baseScore;
    return (shapeRank[b.bestShape] || 0) - (shapeRank[a.bestShape] || 0);
  });

  const best = candidates[0];
  let handUnitScore = best.baseScore;
  const handTags = [...best.tags];

  // 若同时触发四红中但选择了更高分的复合牌型，仍保留四红中标识
  if (best.isFourRedDragons && !handTags.includes('四红中特例胡')) {
    handTags.unshift('四红中特例胡');
  }

  if (isHardWin) {
    handUnitScore += SCORE_TABLE.hardWinBonus;
    handTags.push('无红中硬胡');
  }
  if (ctx.isAfterKongDraw) {
    handUnitScore += SCORE_TABLE.kongDrawBonus;
    handTags.push('杠上开花');
  }
  if (ctx.isRobKong) {
    handUnitScore += SCORE_TABLE.robKongBonus;
    handTags.push('抢杠胡');
  }

  return {
    bestShape: best.bestShape,
    isFourRedDragons: best.isFourRedDragons,
    isHardWin,
    isPureSuit: pureSuit,
    wildCount,
    wildTileIds: [...handEntityAudit.wildTileIds],
    handUnitScore,
    handTags,
    wildGrouping: best.wildGrouping,
    entityAudit: {
      uniqueTileCount: entityAudit.uniqueTileCount,
      duplicateIdDetected: entityAudit.duplicateIdDetected,
      exceedsFourCopies: entityAudit.exceedsFourCopies,
    },
  };
}

/**
 * 翻鸟与中鸟判定（严格只读拷贝 `remainingWall`，绝不破坏牌墙实体守恒）。
 * - `birdMode === '159'`：1/5/9 序数牌与红中（7z）均中鸟
 * - `birdMode === 'seat_mod4'`：以庄家（dealer）为起点 159/红中 -> 庄家，26 -> 下家，37 -> 对家，48 -> 上家，
 *   鸟落胡牌者座次即中鸟
 */
export function evaluateBirds(remainingWall, config, dealer, winnerSeat) {
  const requested = config.birdCount ?? 4;
  const actualCount = Math.min(requested, remainingWall.length);
  const birds = remainingWall.slice(0, actualCount).map((t) => ({ ...t }));
  const mode = config.birdMode || '159';

  const evaluated = birds.map((tile) => {
    let hit = false;
    let targetSeat = null;

    if (mode === 'seat_mod4') {
      const offset = tile.code === RED_DRAGON_CODE ? 0 : (tile.rank - 1) % 4;
      targetSeat = (dealer + offset) % 4;
      hit = targetSeat === winnerSeat;
    } else {
      // 默认湖南红中 159 鸟：1、5、9 或红中均中鸟
      hit =
        tile.code === RED_DRAGON_CODE ||
        tile.rank === 1 ||
        tile.rank === 5 ||
        tile.rank === 9;
    }

    return {
      tile,
      code: tile.code,
      label: formatTileLabel(tile.code, tile.red),
      hit,
      ...(targetSeat !== null ? { targetSeat } : {}),
    };
  });

  return {
    birdMode: mode,
    requestedBirdCount: requested,
    actualBirdCount: actualCount,
    birds,
    evaluated,
    hitCount: evaluated.filter((e) => e.hit).length,
  };
}

/**
 * 构造传递给 `createMahjongPlugin()` 的湖南麻将（岳阳红中转转）完整规则描述符。
 */
export function createHunanRuleset() {
  return {
    id: HUNAN_PLUGIN_ID,
    title: HUNAN_TITLE,
    version: HUNAN_VERSION,
    tileSet: '112_red_dragon',
    ruleSummary: RULE_SUMMARY,

    deadWallSize: 0,
    initialDoraCount: 0,
    kanDoraTiming: 'none',
    autoReplaceFlowers: false,
    hideConcealedKongTiles: false,
    initialScore: 0,

    allowChow: false,
    allowPong: true,
    allowOpenKong: true,
    allowConcealedKong: true,
    allowAddedKong: true,
    allowTsumo: true,
    allowRon: false,
    allowRobKong: true,
    allowRobConcealedKong: false,
    allowRiichi: false,
    multiWinMode: 'all',
    continueAfterWin: false,
    minWallForKong: 1,
    maxTableKongs: 16,
    forbidKuikae: false,

    allowSevenPairs: true,
    strictSevenPairs: false,
    allowThirteenOrphans: false,
    require258Pair: false,
    wildTileCodes: [RED_DRAGON_CODE],

    resolveConfig(options, base) {
      return resolveHunanConfig(options, base);
    },

    resolveTileSet(_options, config) {
      return config.enableRedDragonWild ? '112_red_dragon' : '108';
    },

    hooks: {
      initVariantState() {
        return {
          kongLedger: [],
        };
      },

      customWinShapes(ctx) {
        const config = ctx.state?.config || {};
        if (!config.enableRedDragonWild || !config.allowFourRedDragons) {
          return [];
        }

        // 四红中特例仅限自摸（含起手 14 张天胡与摸进第 4 张红中自摸），不可点炮或抢杠四红中
        if (ctx.winType && ctx.winType !== 'tsumo') {
          return [];
        }

        const melds = ctx.melds || [];
        const handTiles = ctx.handTiles || [];
        const expectedConcealed = (4 - melds.length) * 3 + 2;

        // 实体去重校验：确保是 4 张不同物理实体红中且整手无非法重复实体
        const handAudit = countDistinctWildEntities(handTiles, RED_DRAGON_CODE);
        if (handAudit.duplicateIdDetected || handAudit.exceedsFourCopies) {
          return [];
        }
        if (handAudit.uniqueTileCount !== expectedConcealed) {
          return [];
        }

        // 副露中不得含红中
        const meldHasRed = melds.some((m) =>
          (m.tiles || []).some((t) => t.code === RED_DRAGON_CODE),
        );
        if (meldHasRed) {
          return [];
        }

        if (handAudit.wildCount === 4) {
          return [
            {
              shape: 'four_red_dragons',
              label: '四红中特例胡',
              wildTileIds: [...handAudit.wildTileIds],
            },
          ];
        }

        return [];
      },

      validateWin(ctx) {
        // 1. 严格实体去重与 4 张上限核验
        const allTiles = [
          ...ctx.handTiles,
          ...ctx.melds.flatMap((m) => m.tiles || []),
        ];
        const audit = countDistinctWildEntities(allTiles, RED_DRAGON_CODE);
        if (audit.duplicateIdDetected) {
          return { ok: false, reason: '存在重复物理牌实体 ID，拒绝成胡' };
        }
        if (audit.exceedsFourCopies) {
          return { ok: false, reason: '同牌面实体超过 4 张上限，拒绝成胡' };
        }

        // 2. 点炮模式开关、红中不可点炮、同巡过水不胡
        if (ctx.winType === 'ron') {
          if (!ctx.config.allowDianPao) {
            return { ok: false, reason: '本桌规则为自摸/抢杠胡，不可点炮平胡' };
          }
          if (ctx.config.enableRedDragonWild && ctx.winTile.code === RED_DRAGON_CODE) {
            return { ok: false, reason: '红中赖子不可作为点炮荣和牌' };
          }
          if (ctx.player.tempFuriten) {
            return { ok: false, reason: '同巡已过水漏胡，下次摸牌或鸣牌前不可点炮荣和' };
          }
        }

        // 3. 抢杠胡限制（仅补杠可抢，且同巡过水锁定、红中不可被抢杠）
        if (ctx.winType === 'rob_kong') {
          if (ctx.isRobConcealedKong) {
            return { ok: false, reason: '暗杠不可抢杠胡' };
          }
          if (ctx.config.enableRedDragonWild && ctx.winTile.code === RED_DRAGON_CODE) {
            return { ok: false, reason: '红中赖子不可抢杠' };
          }
          if (ctx.player.tempFuriten) {
            return { ok: false, reason: '同巡已过水漏胡，不可抢杠胡' };
          }
        }

        // 4. 评估具体牌型与鬼牌凑组（乱将无 258 限制）
        const evalRes = evaluateHunanHand(ctx);
        if (!evalRes) {
          return { ok: false, reason: '不满足岳阳红中转转成胡牌型' };
        }

        return {
          ok: true,
          details: evalRes,
        };
      },

      canClaim(ctx) {
        const config = ctx.state.config;
        const targetCode = ctx.tile?.code || ctx.code || null;

        // 严格禁吃
        if (ctx.claimType === 'chow') {
          return false;
        }

        // 红中赖子严禁碰、明杠、暗杠、补杠、点炮荣和、抢杠
        if (config.enableRedDragonWild && targetCode === RED_DRAGON_CODE) {
          return false;
        }

        // 默认自摸+抢杠桌规下严禁点炮
        if (ctx.claimType === 'ron' && !config.allowDianPao) {
          return false;
        }

        // 同巡过水不胡（点炮/抢杠）
        if (
          (ctx.claimType === 'ron' || ctx.claimType === 'rob_kong') &&
          ctx.state.players[ctx.seat]?.tempFuriten
        ) {
          return false;
        }

        return true;
      },

      onKong(ctx) {
        const deltas = [0, 0, 0, 0];
        const unit = KONG_PAYOUTS[ctx.kongType] ?? 1;

        if (ctx.kongType === MELD_TYPE.OPEN_KONG) {
          deltas[ctx.fromSeat] -= unit;
          deltas[ctx.seat] += unit;
        } else {
          for (let s = 0; s < ctx.state.seats; s += 1) {
            if (s !== ctx.seat && ctx.state.players[s].active) {
              deltas[s] -= unit;
              deltas[ctx.seat] += unit;
            }
          }
        }

        const labelMap = {
          [MELD_TYPE.OPEN_KONG]: '明杠（点杠）',
          [MELD_TYPE.ADDED_KONG]: '补杠（回头杠）',
          [MELD_TYPE.CONCEALED_KONG]: '暗杠',
        };

        ctx.variantState.kongLedger.push({
          turn: ctx.state.turnNumber,
          seat: ctx.seat,
          fromSeat: ctx.fromSeat,
          kongType: ctx.kongType,
          kongLabel: labelMap[ctx.kongType] || ctx.kongType,
          code: ctx.code,
          deltas: [...deltas],
        });

        return { scoreDeltas: deltas };
      },

      scoreWin(ctx) {
        const { state, config, winners, winType, fromSeat, remainingWall } = ctx;
        const deltas = [0, 0, 0, 0];
        const actualBirdCount = Math.min(config.birdCount ?? 4, remainingWall.length);
        const sharedBirds = remainingWall.slice(0, actualBirdCount).map((t) => ({ ...t }));
        const winnerBreakdowns = [];

        for (const w of winners) {
          const evalRes = w.validationDetails || evaluateHunanHand(w);
          const birdInfo = evaluateBirds(remainingWall, config, state.dealer, w.seat);
          const birdBonusPerPayer = birdInfo.hitCount * SCORE_TABLE.birdUnit;
          const perPayer = evalRes.handUnitScore + birdBonusPerPayer;

          const seatDelta = [0, 0, 0, 0];
          let paymentMode = 'dianpao';

          if (winType === 'tsumo') {
            paymentMode = 'zimo_all_pay';
            for (let s = 0; s < state.seats; s += 1) {
              if (s !== w.seat && state.players[s].active) {
                seatDelta[s] -= perPayer;
                seatDelta[w.seat] += perPayer;
              }
            }
          } else if (winType === 'rob_kong') {
            // 湖南岳阳红中核心规则：抢杠胡由被抢杠者一人包三家
            paymentMode = 'rob_kong_cover_all';
            const activeLoserCount = state.players.filter(
              (p) => p.active && p.seat !== w.seat,
            ).length;
            const totalPay = perPayer * activeLoserCount;
            seatDelta[fromSeat] -= totalPay;
            seatDelta[w.seat] += totalPay;
          } else {
            // 可选点炮桌规：点炮者单付
            paymentMode = 'dianpao_single_pay';
            seatDelta[fromSeat] -= perPayer;
            seatDelta[w.seat] += perPayer;
          }

          for (let s = 0; s < 4; s += 1) {
            deltas[s] += seatDelta[s];
          }

          winnerBreakdowns.push({
            seat: w.seat,
            winType,
            fromSeat,
            winTile: w.winTile.code,
            bestShape: evalRes.bestShape,
            isFourRedDragons: evalRes.isFourRedDragons,
            isHardWin: evalRes.isHardWin,
            isPureSuit: evalRes.isPureSuit,
            wildCount: evalRes.wildCount,
            wildTileIds: [...evalRes.wildTileIds],
            handUnitScore: evalRes.handUnitScore,
            handTags: [...evalRes.handTags],
            wildGrouping: evalRes.wildGrouping,
            hitBirds: birdInfo.hitCount,
            birdEvaluations: birdInfo.evaluated,
            birdBonusPerPayer,
            perPayer,
            paymentMode,
            winDelta: seatDelta[w.seat],
          });
        }

        const primary = winnerBreakdowns[0];
        const tagSummary = primary ? primary.handTags.join('·') : '胡牌';
        let reason;
        if (winType === 'tsumo') {
          reason = `${primary.seat}号位自摸【${tagSummary}】（抓鸟${actualBirdCount}中${primary.hitBirds}）`;
        } else if (winType === 'rob_kong') {
          reason =
            winners.length > 1
              ? `一家补杠多家抢杠胡（${winners.map((w) => `${w.seat}号位`).join('、')}，${fromSeat}号位包三家）`
              : `${primary.seat}号位抢杠胡【${tagSummary}】（${fromSeat}号位包三家，抓鸟${actualBirdCount}中${primary.hitBirds}）`;
        } else {
          reason =
            winners.length > 1
              ? `一炮多响：${winners.map((w) => `${w.seat}号位`).join('、')}荣和 ${fromSeat}号位（抓鸟${actualBirdCount}张）`
              : `${primary.seat}号位荣和【${tagSummary}】（${fromSeat}号位点炮，抓鸟${actualBirdCount}中${primary.hitBirds}）`;
        }

        return {
          scoreDeltas: deltas,
          winners: winners.map((w) => w.seat),
          reason,
          breakdown: {
            ruleVariant: HUNAN_TITLE,
            winType,
            fromSeat,
            birdMode: config.birdMode,
            requestedBirdCount: config.birdCount,
            birds: sharedBirds,
            winners: winnerBreakdowns,
            kongLedger: structuredClone(ctx.variantState.kongLedger || []),
          },
        };
      },

      settleExhaustiveDraw(ctx) {
        const tenpaiSeats = ctx.tenpaiBySeat
          .filter((t) => t.isTenpai)
          .map((t) => t.seat);
        const kongLedger = structuredClone(ctx.variantState.kongLedger || []);

        return {
          scoreDeltas: [0, 0, 0, 0],
          winners: [],
          reason:
            kongLedger.length > 0
              ? `荒牌流局（不查叫、不罚分，保留本局 ${kongLedger.length} 笔已落杠分）`
              : '荒牌流局（不查叫、不罚分）',
          breakdown: {
            ruleVariant: HUNAN_TITLE,
            drawPolicy: '荒牌流局不查叫不罚分，保留已落杠牌分',
            tenpaiSeats,
            kongLedger,
          },
        };
      },

      formatOutcome({ state, defaultOutcome, variantState }) {
        const kongLedger = variantState?.kongLedger || [];
        const kongDeltas = [0, 0, 0, 0];
        const kongCounts = [0, 0, 0, 0];
        for (const entry of kongLedger) {
          kongCounts[entry.seat] += 1;
          for (let s = 0; s < 4; s += 1) {
            kongDeltas[s] += entry.deltas[s] || 0;
          }
        }

        const winDeltas = state.settlement?.kind === 'win'
          ? [...state.settlement.scoreDeltas]
          : [0, 0, 0, 0];

        const winnerBreakdownMap = new Map();
        for (const wb of state.settlement?.breakdown?.winners || []) {
          winnerBreakdownMap.set(wb.seat, wb);
        }

        const winnersSet = new Set(defaultOutcome.winners);
        const seatResults = state.players.map((p) => {
          const s = p.seat;
          const wb = winnerBreakdownMap.get(s) || null;
          const delta = defaultOutcome.deltas[s];
          let result = 'draw';
          if (defaultOutcome.winners.length > 0) {
            if (winnersSet.has(s)) result = 'win';
            else if (delta < 0) result = 'lose';
            else result = 'neutral';
          }

          return {
            seat: s,
            seatWind: p.seatWind,
            isDealer: s === state.dealer,
            isWinner: winnersSet.has(s),
            score: defaultOutcome.scores[s],
            delta,
            winDelta: winDeltas[s],
            kongDelta: kongDeltas[s],
            kongsDeclared: kongCounts[s],
            result,
            handTags: wb ? [...wb.handTags] : [],
            hitBirds: wb ? wb.hitBirds : 0,
            isFourRedDragons: wb ? Boolean(wb.isFourRedDragons) : false,
          };
        });

        return {
          ...defaultOutcome,
          ruleVariant: HUNAN_TITLE,
          seatResults,
        };
      },

      augmentObservation(_baseView, state, seat) {
        const config = state.config;
        const wildCodes = config.wildTileCodes || [];
        let selfWildCount = null;
        let selfPassedWinThisTurn = null;

        if (seat !== null) {
          const player = state.players[seat];
          const concealed = player.drawnTile
            ? [...player.hand, player.drawnTile]
            : [...player.hand];
          selfWildCount = config.enableRedDragonWild
            ? countDistinctWildEntities(concealed, RED_DRAGON_CODE).wildCount
            : 0;
          selfPassedWinThisTurn = Boolean(player.tempFuriten);
        }

        return {
          variantMeta: {
            region: '湖南岳阳',
            variantName: HUNAN_TITLE,
            pairRule: '乱将（任意对子做将）',
            allowChow: false,
            enableRedDragonWild: Boolean(config.enableRedDragonWild),
            allowFourRedDragons: Boolean(config.allowFourRedDragons),
            allowDianPao: Boolean(config.allowDianPao),
            allowSevenPairs: Boolean(config.allowSevenPairs),
            birdCount: config.birdCount,
            birdMode: config.birdMode,
            wildTileCodes: [...wildCodes],
            kongLedger: structuredClone(state.variantState?.kongLedger || []),
            selfWildCount,
            selfPassedWinThisTurn,
          },
        };
      },
    },
  };
}
