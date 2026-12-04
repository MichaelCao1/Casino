/**
 * Sichuan Chengdu Bloody Battle Mahjong (四川成都血战到底 · 天府龙牌标准)
 * Core rules, option sanitization, hand/fan evaluation, 查大叫/查花猪/退税,
 * instant kong transfers (刮风下雨 & 呼叫转移), and zero-leak action metadata.
 */

import {
  TILE_CODES_34,
  PLAYABLE_SUITS,
  MELD_TYPE,
  ACTION_TYPE,
  isTerminalTile,
  isSimpleTile,
  is258Tile,
  formatTileLabel,
  checkWin,
  findWaits,
  getPlayerConcealedTiles,
} from '../mahjong-core/index.mjs';

export const SICHUAN_RULE_VERSION = '1.0.0';
export const SICHUAN_CODES_27 = Object.freeze(TILE_CODES_34.slice(0, 27));
export const SUIT_LABELS_CN = Object.freeze({ m: '万', p: '筒', s: '条' });

/**
 * Strictly safe, UI-exposable Sichuan table rules.
 * Never exposes `wallSpec`, `seed`, `deal`, `dice`, `dealer`, or `initialScores`.
 */
export const PUBLIC_OPTIONS = Object.freeze([
  'swapThree',
  'swapDirection',
  'basePoints',
  'maxFan',
  'zimoBonusMode',
  'dianGangHuaMode',
  'forceDiscardVoidFirst',
  'menQingZhongZhang',
  'yaoJiuJiangDui',
  'tianDiHu',
]);

export const DEFAULT_SICHUAN_OPTIONS = Object.freeze({
  swapThree: true,
  swapDirection: 'dice',
  basePoints: 1,
  maxFan: 4,
  zimoBonusMode: 'add_base',
  dianGangHuaMode: 'zimo',
  forceDiscardVoidFirst: false,
  menQingZhongZhang: true,
  yaoJiuJiangDui: true,
  tianDiHu: true,
});

const VALID_SWAP_DIRECTIONS = new Set(['dice', 'clockwise', 'counterclockwise', 'across']);
const VALID_ZIMO_MODES = new Set(['add_base', 'add_fan', 'none']);
const VALID_DIAN_GANG_HUA_MODES = new Set(['zimo', 'dianpao']);

export const SICHUAN_RULE_SUMMARY = Object.freeze({
  variant: 'mj-sichuan',
  name: '四川麻将 · 成都血战到底（天府龙牌标准）',
  region: '四川成都（参照四川省体育场馆协会竞赛规程《天府龙牌》）',
  seats: 4,
  tileCount: 108,
  tileComposition: '万、筒、条各 1–9 四张，无风牌、无箭牌、无花牌',
  setupPhases: ['可选换三张（默认开启，四家秘密同花色选 3 张同时互换）', '必选定缺（四家秘密定缺一门，齐后公开）'],
  meldRules: '不可吃牌；可碰、直杠（明杠）、补杠（巴杠）、暗杠；不可碰杠定缺花色；未打缺不可胡牌',
  bloodyBattle: '血战到底：一家胡牌后立即结算并离场，其余在场玩家继续对局，直至三家胡牌或牌墙摸完',
  multiWin: '支持一炮多响；支持抢补杠胡（被抢补杠不收杠钱）；支持同巡过手胡限制',
  kongPayouts: '刮风下雨即时转账：直杠放杠家付 2×底分；补杠其余在场各付 1×底分；暗杠其余在场各付 2×底分；杠上炮触发呼叫转移',
  exhaustiveDraw: '荒牌流局三步清算：查花猪（赔封顶满贯给各非花猪在场家）→ 查大叫（无叫家按有叫家最大听牌番赔付）→ 退税（无叫及花猪退还本局未转移的杠钱）',
  scoring: '默认底分 1、4 番封顶（16 倍）、自摸加底、点杠花当自摸、计门清/中张/带幺九/将对/将七对/天地胡与带根（每 4 张相同 +1 番）；房规项均通过 publicOptions 显式配置',
  sourceReference: '四川省体育场馆协会竞赛规程《天府龙牌》规则第 11 页（https://www.ssva.org.cn/upload/file/2023-10-08/6383235670424258795805165.pdf）',
});

/**
 * Normalizes a partial, omitted, or full Sichuan scoring config against
 * `DEFAULT_SICHUAN_OPTIONS` so direct calls to `evaluateSichuanHand` / `findSichuanWaits`
 * and full engine hooks always produce identical finite results.
 */
export function normalizeSichuanEvalConfig(config = null) {
  const cfg = config && typeof config === 'object' ? config : {};

  let basePoints = DEFAULT_SICHUAN_OPTIONS.basePoints;
  if (cfg.basePoints !== undefined && cfg.basePoints !== null) {
    if (!Number.isInteger(cfg.basePoints) || cfg.basePoints < 1 || cfg.basePoints > 100) {
      throw new Error(`Invalid Sichuan basePoints (expected integer 1..100): ${String(cfg.basePoints)}`);
    }
    basePoints = cfg.basePoints;
  }

  let maxFan = DEFAULT_SICHUAN_OPTIONS.maxFan;
  if (cfg.maxFan !== undefined && cfg.maxFan !== null) {
    if (!Number.isInteger(cfg.maxFan) || cfg.maxFan < 1 || cfg.maxFan > 8) {
      throw new Error(`Invalid Sichuan maxFan (expected integer 1..8): ${String(cfg.maxFan)}`);
    }
    maxFan = cfg.maxFan;
  }

  const zimoBonusMode =
    cfg.zimoBonusMode === undefined || cfg.zimoBonusMode === null
      ? DEFAULT_SICHUAN_OPTIONS.zimoBonusMode
      : String(cfg.zimoBonusMode);
  if (!VALID_ZIMO_MODES.has(zimoBonusMode)) {
    throw new Error(`Invalid Sichuan zimoBonusMode: ${zimoBonusMode}`);
  }

  const dianGangHuaMode =
    cfg.dianGangHuaMode === undefined || cfg.dianGangHuaMode === null
      ? DEFAULT_SICHUAN_OPTIONS.dianGangHuaMode
      : String(cfg.dianGangHuaMode);
  if (!VALID_DIAN_GANG_HUA_MODES.has(dianGangHuaMode)) {
    throw new Error(`Invalid Sichuan dianGangHuaMode: ${dianGangHuaMode}`);
  }

  const menQingZhongZhang =
    cfg.menQingZhongZhang === undefined || cfg.menQingZhongZhang === null
      ? DEFAULT_SICHUAN_OPTIONS.menQingZhongZhang
      : Boolean(cfg.menQingZhongZhang);

  const yaoJiuJiangDui =
    cfg.yaoJiuJiangDui === undefined || cfg.yaoJiuJiangDui === null
      ? DEFAULT_SICHUAN_OPTIONS.yaoJiuJiangDui
      : Boolean(cfg.yaoJiuJiangDui);

  const tianDiHu =
    cfg.tianDiHu === undefined || cfg.tianDiHu === null
      ? DEFAULT_SICHUAN_OPTIONS.tianDiHu
      : Boolean(cfg.tianDiHu);

  return {
    basePoints,
    maxFan,
    zimoBonusMode,
    dianGangHuaMode,
    menQingZhongZhang,
    yaoJiuJiangDui,
    tianDiHu,
  };
}

/**
 * Validates and merges Sichuan table options into pure JSON state config.
 */
export function resolveSichuanConfig(options = {}, base = {}) {
  const opts = options && typeof options === 'object' ? options : {};

  const swapThree =
    opts.swapThree === undefined ? DEFAULT_SICHUAN_OPTIONS.swapThree : Boolean(opts.swapThree);

  const swapDirection =
    opts.swapDirection === undefined
      ? DEFAULT_SICHUAN_OPTIONS.swapDirection
      : String(opts.swapDirection);
  if (!VALID_SWAP_DIRECTIONS.has(swapDirection)) {
    throw new Error(`Invalid Sichuan swapDirection: ${swapDirection}`);
  }

  let basePoints = DEFAULT_SICHUAN_OPTIONS.basePoints;
  if (opts.basePoints !== undefined) {
    if (!Number.isInteger(opts.basePoints) || opts.basePoints < 1 || opts.basePoints > 100) {
      throw new Error(`Invalid Sichuan basePoints (expected integer 1..100): ${String(opts.basePoints)}`);
    }
    basePoints = opts.basePoints;
  }

  let maxFan = DEFAULT_SICHUAN_OPTIONS.maxFan;
  if (opts.maxFan !== undefined) {
    if (!Number.isInteger(opts.maxFan) || opts.maxFan < 1 || opts.maxFan > 8) {
      throw new Error(`Invalid Sichuan maxFan (expected integer 1..8): ${String(opts.maxFan)}`);
    }
    maxFan = opts.maxFan;
  }

  const zimoBonusMode =
    opts.zimoBonusMode === undefined
      ? DEFAULT_SICHUAN_OPTIONS.zimoBonusMode
      : String(opts.zimoBonusMode);
  if (!VALID_ZIMO_MODES.has(zimoBonusMode)) {
    throw new Error(`Invalid Sichuan zimoBonusMode: ${zimoBonusMode}`);
  }

  const dianGangHuaMode =
    opts.dianGangHuaMode === undefined
      ? DEFAULT_SICHUAN_OPTIONS.dianGangHuaMode
      : String(opts.dianGangHuaMode);
  if (!VALID_DIAN_GANG_HUA_MODES.has(dianGangHuaMode)) {
    throw new Error(`Invalid Sichuan dianGangHuaMode: ${dianGangHuaMode}`);
  }

  const forceDiscardVoidFirst =
    opts.forceDiscardVoidFirst === undefined
      ? DEFAULT_SICHUAN_OPTIONS.forceDiscardVoidFirst
      : Boolean(opts.forceDiscardVoidFirst);

  const menQingZhongZhang =
    opts.menQingZhongZhang === undefined
      ? DEFAULT_SICHUAN_OPTIONS.menQingZhongZhang
      : Boolean(opts.menQingZhongZhang);

  const yaoJiuJiangDui =
    opts.yaoJiuJiangDui === undefined
      ? DEFAULT_SICHUAN_OPTIONS.yaoJiuJiangDui
      : Boolean(opts.yaoJiuJiangDui);

  const tianDiHu =
    opts.tianDiHu === undefined ? DEFAULT_SICHUAN_OPTIONS.tianDiHu : Boolean(opts.tianDiHu);

  return {
    ...base,
    tileSet: '108',
    deadWallSize: 0,
    allowChow: false,
    allowPong: true,
    allowOpenKong: true,
    allowConcealedKong: true,
    allowAddedKong: true,
    allowRon: true,
    allowTsumo: true,
    allowRobKong: true,
    allowRobConcealedKong: false,
    allowRiichi: false,
    allowSevenPairs: true,
    strictSevenPairs: false,
    allowThirteenOrphans: false,
    multiWinMode: 'all',
    continueAfterWin: true,
    minWallForKong: 1,
    maxTableKongs: 27,
    dingQue: true,
    swapThree,
    swapDirection,
    basePoints,
    maxFan,
    zimoBonusMode,
    dianGangHuaMode,
    forceDiscardVoidFirst,
    menQingZhongZhang,
    yaoJiuJiangDui,
    tianDiHu,
  };
}

export function isMenzenMelds(melds = []) {
  return melds.every((m) => m.type === MELD_TYPE.CONCEALED_KONG);
}

/**
 * Returns true if the player still holds any tile of their designated `voidSuit`
 * in concealed hand or exposed melds.
 */
export function hasVoidSuitTiles(handTiles = [], melds = [], voidSuit = null) {
  if (!voidSuit) return false;
  for (const t of handTiles) {
    if (t && t.suit === voidSuit) return true;
  }
  for (const m of melds) {
    if (Array.isArray(m?.tiles)) {
      for (const t of m.tiles) {
        if (t && t.suit === voidSuit) return true;
      }
    }
  }
  return false;
}

/**
 * Counts Sichuan Roots (根 / 归): distinct tile codes appearing 4 times across
 * concealed hand tiles + all melds (including open/added/concealed kongs and hand quads).
 */
export function countRoots(handTiles = [], melds = []) {
  const counts = Object.create(null);
  for (const t of handTiles) {
    const code = typeof t === 'string' ? t : t?.code;
    if (code) counts[code] = (counts[code] || 0) + 1;
  }
  for (const m of melds) {
    if (Array.isArray(m?.tiles)) {
      for (const t of m.tiles) {
        const code = typeof t === 'string' ? t : t?.code;
        if (code) counts[code] = (counts[code] || 0) + 1;
      }
    }
  }
  let roots = 0;
  for (const cnt of Object.values(counts)) {
    if (cnt >= 4) roots += 1;
  }
  return roots;
}

export function isTianHuContext(ctx) {
  return Boolean(
    ctx.winType === 'tsumo' &&
      ctx.seat === ctx.state.dealer &&
      ctx.state.turnNumber === 0 &&
      !ctx.state.anyMeldCalled &&
      ctx.player.discardLog.length === 0 &&
      ctx.melds.length === 0 &&
      !ctx.isAfterKongDraw,
  );
}

export function isDiHuContext(ctx) {
  if (
    ctx.seat === ctx.state.dealer ||
    ctx.state.anyMeldCalled ||
    ctx.state.winHistory.length > 0 ||
    ctx.player.discardLog.length > 0 ||
    ctx.melds.length > 0
  ) {
    return false;
  }
  if (
    ctx.winType === 'ron' &&
    ctx.fromSeat === ctx.state.dealer &&
    ctx.state.turnNumber === 0 &&
    ctx.state.players[ctx.state.dealer].discardLog.length === 1
  ) {
    return true;
  }
  if (
    ctx.winType === 'tsumo' &&
    !ctx.isAfterKongDraw &&
    ctx.state.turnNumber >= 1 &&
    ctx.state.turnNumber <= 3
  ) {
    return true;
  }
  return false;
}

/**
 * Evaluates a structurally winning Sichuan Mahjong hand across all valid decompositions
 * (standard 4-meld+pair and Seven Pairs) and returns the highest-fan scoring breakdown.
 */
export function evaluateSichuanHand({
  handTiles = [],
  melds = [],
  structural = null,
  winType = 'ron',
  config = DEFAULT_SICHUAN_OPTIONS,
  isAfterKongDraw = false,
  isAfterKongDiscard = false,
  isRobKong = false,
  isLastDraw = false,
  isLastDiscard = false,
  isTianHu = false,
  isDiHu = false,
  isDianGangHua = false,
}) {
  const cfg = normalizeSichuanEvalConfig(config);
  const safeHandTiles = Array.isArray(handTiles) ? handTiles : [];
  const safeMelds = Array.isArray(melds) ? melds : [];
  const resolvedStructural =
    structural ||
    checkWin(safeHandTiles, safeMelds, {
      allowSevenPairs: true,
      strictSevenPairs: false,
      allowThirteenOrphans: false,
    });

  const allTiles = [...safeHandTiles, ...safeMelds.flatMap((m) => m.tiles || [])];
  const suitSet = new Set(allTiles.map((t) => (typeof t === 'string' ? t[1] : t.suit)));
  const isQingYiSe = allTiles.length > 0 && suitSet.size === 1;
  const isAll258 = allTiles.length > 0 && allTiles.every((t) => is258Tile(typeof t === 'string' ? t : t.code));
  const isAllSimples = allTiles.length > 0 && allTiles.every((t) => isSimpleTile(typeof t === 'string' ? t : t.code));
  const rootCount = countRoots(safeHandTiles, safeMelds);
  const isMenzen = isMenzenMelds(safeMelds);
  const isJinGouDiao = safeMelds.length === 4;
  const treatedAsZimo =
    winType === 'tsumo' && !(isDianGangHua && cfg.dianGangHuaMode === 'dianpao');

  const appendCommonBonuses = (yakuList) => {
    if (rootCount > 0) {
      yakuList.push({ code: 'gen', name: `带根×${rootCount}`, fan: rootCount });
    }
    if (isAfterKongDraw) {
      yakuList.push({
        code: 'gangshanghua',
        name: isDianGangHua ? '杠上开花（点杠花）' : '杠上开花',
        fan: 1,
      });
    }
    if (isAfterKongDiscard) {
      yakuList.push({ code: 'gangshangpao', name: '杠上炮', fan: 1 });
    }
    if (isRobKong) {
      yakuList.push({ code: 'qiangganghu', name: '抢杠胡', fan: 1 });
    }
    if (isLastDraw) {
      yakuList.push({ code: 'haidilaoyue', name: '海底捞月', fan: 1 });
    }
    if (isLastDiscard) {
      yakuList.push({ code: 'haidipao', name: '海底炮', fan: 1 });
    }
    if (cfg.tianDiHu && isTianHu) {
      yakuList.push({ code: 'tianhu', name: '天胡', fan: Math.max(3, cfg.maxFan) });
    } else if (cfg.tianDiHu && isDiHu) {
      yakuList.push({ code: 'dihu', name: '地胡', fan: Math.max(3, cfg.maxFan - 1) });
    }
    if (treatedAsZimo && cfg.zimoBonusMode === 'add_fan') {
      yakuList.push({ code: 'zimo_fan', name: '自摸加番', fan: 1 });
    }
    if (yakuList.length === 0) {
      yakuList.push({ code: 'pinghu', name: '平胡', fan: 0 });
    }
    return yakuList;
  };

  const candidates = [];

  // 1. Seven Pairs (七对 / 龙七对 / 将七对)
  if (resolvedStructural?.sevenPairs) {
    const yaku = [];
    const isJiangQiDui = Boolean(cfg.yaoJiuJiangDui && isAll258);
    if (isJiangQiDui) {
      yaku.push({ code: 'jiang_qidui', name: '将七对', fan: 3 });
    } else {
      yaku.push({ code: 'qidui', name: '七对', fan: 2 });
    }
    if (isQingYiSe) {
      yaku.push({ code: 'qingyise', name: '清一色', fan: 2 });
    }
    if (cfg.menQingZhongZhang && isAllSimples && !isJiangQiDui) {
      yaku.push({ code: 'zhongzhang', name: '中张', fan: 1 });
    }
    appendCommonBonuses(yaku);
    const totalFan = yaku.reduce((sum, item) => sum + item.fan, 0);
    candidates.push({
      shape: 'seven_pairs',
      isDragonSevenPairs: rootCount > 0,
      yaku,
      totalFan,
    });
  }

  // 2. Standard 4-meld + pair decompositions
  for (const decomp of resolvedStructural?.standardDecomps || []) {
    const yaku = [];
    const isDuiDuiHu =
      safeMelds.every((m) => m.type !== MELD_TYPE.CHOW) &&
      decomp.melds.every((m) => m.type === 'pong');
    const isJiangDui = Boolean(cfg.yaoJiuJiangDui && isAll258 && isDuiDuiHu);
    const isDaiYaoJiu =
      isTerminalTile(decomp.pair.code) &&
      decomp.melds.every((m) => m.codes.some((c) => isTerminalTile(c))) &&
      safeMelds.every((m) => (m.tiles || []).some((t) => isTerminalTile(typeof t === 'string' ? t : t.code)));

    if (isJiangDui) {
      yaku.push({ code: 'jiangdui', name: '将对', fan: 3 });
    } else if (isDuiDuiHu) {
      yaku.push({ code: 'pengpenghu', name: '碰碰胡', fan: 1 });
    }

    if (isJinGouDiao) {
      yaku.push({ code: 'jingoudiao', name: '金钩钓', fan: 1 });
    }

    if (isQingYiSe) {
      yaku.push({ code: 'qingyise', name: '清一色', fan: 2 });
    }

    if (cfg.yaoJiuJiangDui && isDaiYaoJiu) {
      yaku.push({ code: 'daiyaojiu', name: '带幺九', fan: 2 });
    }

    if (
      cfg.menQingZhongZhang &&
      isMenzen &&
      !isJinGouDiao &&
      !(cfg.tianDiHu && (isTianHu || isDiHu))
    ) {
      yaku.push({ code: 'menqing', name: '门清', fan: 1 });
    }

    if (cfg.menQingZhongZhang && isAllSimples && !isJiangDui) {
      yaku.push({ code: 'zhongzhang', name: '中张', fan: 1 });
    }

    appendCommonBonuses(yaku);
    const totalFan = yaku.reduce((sum, item) => sum + item.fan, 0);
    candidates.push({
      shape: 'standard',
      isDragonSevenPairs: false,
      yaku,
      totalFan,
    });
  }

  if (candidates.length === 0) {
    return null;
  }

  candidates.sort((a, b) => {
    if (b.totalFan !== a.totalFan) return b.totalFan - a.totalFan;
    if (a.shape !== b.shape) return a.shape === 'seven_pairs' ? -1 : 1;
    return b.yaku.length - a.yaku.length;
  });

  const best = candidates[0];
  const cappedFan = Math.min(best.totalFan, cfg.maxFan);
  const multiplier = 2 ** cappedFan;
  const basePayout = cfg.basePoints * multiplier;
  const zimoExtra =
    treatedAsZimo && cfg.zimoBonusMode === 'add_base' ? cfg.basePoints : 0;
  const perPayerScore = basePayout + zimoExtra;

  return {
    shape: best.shape,
    isDragonSevenPairs: best.isDragonSevenPairs,
    totalFan: best.totalFan,
    cappedFan,
    maxFan: cfg.maxFan,
    basePoints: cfg.basePoints,
    rootCount,
    multiplier,
    basePayout,
    zimoExtra,
    perPayerScore,
    treatedAsZimo,
    yaku: best.yaku,
    yakuNames: best.yaku.map((y) => y.name),
  };
}

/**
 * Evaluates a standing active player's end-of-wall status for 查花猪 & 查大叫:
 * - If holding any `voidSuit` tile -> 花猪 (`isHuaZhu: true, isTenpai: false`)
 * - Otherwise searches all legal non-void waits and computes the maximum possible fan (大叫).
 */
export function findSichuanWaits(player, config = DEFAULT_SICHUAN_OPTIONS) {
  const cfg = normalizeSichuanEvalConfig(config);
  const hand = player.hand || [];
  const melds = player.melds || [];
  const voidSuit = player.voidSuit || null;

  if (hasVoidSuitTiles(hand, melds, voidSuit)) {
    return {
      isHuaZhu: true,
      isTenpai: false,
      waits: [],
      bestFan: 0,
      cappedBestFan: 0,
      bestWaitCode: null,
      bestYakuNames: [],
      callScore: 0,
    };
  }

  const allowedCodes = voidSuit
    ? SICHUAN_CODES_27.filter((c) => c[1] !== voidSuit)
    : SICHUAN_CODES_27;

  const rawWaits = findWaits(hand, melds, {
    allowSevenPairs: true,
    strictSevenPairs: false,
    allowThirteenOrphans: false,
    allowedCodes,
  });

  if (rawWaits.length === 0) {
    return {
      isHuaZhu: false,
      isTenpai: false,
      waits: [],
      bestFan: 0,
      cappedBestFan: 0,
      bestWaitCode: null,
      bestYakuNames: [],
      callScore: 0,
    };
  }

  let bestEval = null;
  let bestWaitCode = null;
  const evaluatedWaits = [];

  for (const w of rawWaits) {
    const fakeTile = { id: -1, code: w.code, suit: w.code[1], rank: Number(w.code[0]), red: false };
    const candidateHand = [...hand, fakeTile];
    const structural = checkWin(candidateHand, melds, {
      allowSevenPairs: true,
      strictSevenPairs: false,
      allowThirteenOrphans: false,
      winCode: w.code,
    });
    const ev = evaluateSichuanHand({
      handTiles: candidateHand,
      melds,
      structural,
      winType: 'ron',
      config: cfg,
    });
    if (!ev) continue;
    evaluatedWaits.push({
      code: w.code,
      totalFan: ev.totalFan,
      cappedFan: ev.cappedFan,
      yakuNames: ev.yakuNames,
      callScore: ev.basePayout,
    });
    if (!bestEval || ev.totalFan > bestEval.totalFan) {
      bestEval = ev;
      bestWaitCode = w.code;
    }
  }

  if (!bestEval) {
    return {
      isHuaZhu: false,
      isTenpai: false,
      waits: [],
      bestFan: 0,
      cappedBestFan: 0,
      bestWaitCode: null,
      bestYakuNames: [],
      callScore: 0,
    };
  }

  return {
    isHuaZhu: false,
    isTenpai: true,
    waits: evaluatedWaits.map((x) => x.code),
    waitDetails: evaluatedWaits,
    bestFan: bestEval.totalFan,
    cappedBestFan: bestEval.cappedFan,
    bestWaitCode,
    bestYakuNames: bestEval.yakuNames,
    callScore: bestEval.basePayout,
  };
}

/**
 * Handles instant Sichuan Kong payout (刮风下雨):
 * - open_kong (直杠): discarder (`fromSeat`) pays 2 * basePoints
 * - added_kong (补杠/巴杠): each other active seat pays 1 * basePoints
 * - concealed_kong (暗杠/下雨): each other active seat pays 2 * basePoints
 */
export function settleSichuanKong(ctx) {
  const { state, seat, kongType, code, fromSeat, variantState } = ctx;
  const cfg = normalizeSichuanEvalConfig(state?.config);
  const basePoints = cfg.basePoints;
  const deltas = [0, 0, 0, 0];
  const payers = [];

  if (kongType === MELD_TYPE.OPEN_KONG) {
    const amount = 2 * basePoints;
    deltas[fromSeat] -= amount;
    deltas[seat] += amount;
    payers.push({ seat: fromSeat, amount });
  } else {
    const unit = kongType === MELD_TYPE.CONCEALED_KONG ? 2 * basePoints : basePoints;
    for (const p of state.players) {
      if (p.active && p.seat !== seat) {
        deltas[p.seat] -= unit;
        deltas[seat] += unit;
        payers.push({ seat: p.seat, amount: unit });
      }
    }
  }

  const netGain = deltas[seat];
  const ledgerId = variantState.kongLedger.length;
  const entry = {
    id: ledgerId,
    turnNumber: state.turnNumber,
    seat,
    kongType,
    fromSeat,
    code,
    netGain,
    payers,
    transferredTo: null,
  };
  variantState.kongLedger.push(entry);
  variantState.pendingKong = {
    ledgerId,
    seat,
    kongType,
    fromSeat,
    turnNumber: state.turnNumber,
    netGain,
  };

  for (let s = 0; s < 4; s += 1) {
    variantState.kongNetBySeat[s] += deltas[s];
  }

  return { scoreDeltas: deltas };
}

/**
 * Resolves Sichuan win scoring (Tsumo / Ron / Rob Kong / 一炮多响 / 点杠花 / 杠上炮呼叫转移).
 * Strictly zero-sum: `sum(scoreDeltas) === 0`.
 */
export function settleSichuanWin(scoreCtx) {
  const { state, config, winners, winType, fromSeat, variantState } = scoreCtx;
  const cfg = normalizeSichuanEvalConfig(config ?? state?.config);
  const deltas = [0, 0, 0, 0];
  const pendingKong = variantState.pendingKong;

  const isDianGangHua = Boolean(
    winType === 'tsumo' &&
      winners.length === 1 &&
      winners[0].isAfterKongDraw &&
      pendingKong &&
      pendingKong.seat === winners[0].seat &&
      pendingKong.kongType === MELD_TYPE.OPEN_KONG,
  );

  const winnerBreakdowns = [];

  for (const w of winners) {
    const evalRes = evaluateSichuanHand({
      handTiles: w.handTiles,
      melds: w.melds,
      structural: w.structural,
      winType,
      config: cfg,
      isAfterKongDraw: w.isAfterKongDraw,
      isAfterKongDiscard: w.isAfterKongDiscard,
      isRobKong: w.isRobKong,
      isLastDraw: w.isLastDraw,
      isLastDiscard: w.isLastDiscard,
      isTianHu: isTianHuContext(w),
      isDiHu: isDiHuContext(w),
      isDianGangHua,
    });

    const payers = [];
    if (winType === 'tsumo') {
      if (isDianGangHua && cfg.dianGangHuaMode === 'dianpao') {
        const pSeat = pendingKong.fromSeat;
        const pay = evalRes.perPayerScore;
        deltas[pSeat] -= pay;
        deltas[w.seat] += pay;
        payers.push({ seat: pSeat, amount: pay, reason: '点杠花包赔' });
      } else {
        for (const p of state.players) {
          if (p.active && p.seat !== w.seat) {
            const pay = evalRes.perPayerScore;
            deltas[p.seat] -= pay;
            deltas[w.seat] += pay;
            payers.push({ seat: p.seat, amount: pay });
          }
        }
      }
    } else {
      // Ron or Rob Kong: paid by discarder / kong declarer
      const pay = evalRes.perPayerScore;
      deltas[fromSeat] -= pay;
      deltas[w.seat] += pay;
      payers.push({ seat: fromSeat, amount: pay });
    }

    winnerBreakdowns.push({
      seat: w.seat,
      winTile: w.winTile.code,
      shape: evalRes.shape,
      totalFan: evalRes.totalFan,
      cappedFan: evalRes.cappedFan,
      rootCount: evalRes.rootCount,
      perPayerScore: evalRes.perPayerScore,
      yaku: evalRes.yaku,
      yakuNames: evalRes.yakuNames,
      payers,
      isDianGangHua,
    });
  }

  // 呼叫转移: when a discard immediately after Kong triggers 杠上炮, transfer the just-earned
  // kong income from `fromSeat` to the closest counterclockwise winner (`winners[0].seat`).
  let kongTransfer = null;
  if (
    winType === 'ron' &&
    winners.some((w) => w.isAfterKongDiscard) &&
    pendingKong &&
    pendingKong.seat === fromSeat &&
    pendingKong.netGain > 0
  ) {
    const recipientSeat = winners[0].seat;
    const amount = pendingKong.netGain;
    deltas[fromSeat] -= amount;
    deltas[recipientSeat] += amount;

    const ledgerEntry = variantState.kongLedger[pendingKong.ledgerId];
    if (ledgerEntry) {
      ledgerEntry.transferredTo = recipientSeat;
    }

    kongTransfer = {
      ledgerId: pendingKong.ledgerId,
      kongType: pendingKong.kongType,
      fromSeat,
      toSeat: recipientSeat,
      amount,
    };
  }

  variantState.pendingKong = null;

  for (let s = 0; s < 4; s += 1) {
    variantState.winNetBySeat[s] += deltas[s];
  }

  const labelParts = winnerBreakdowns.map(
    (wb) => `${wb.seat}号位（${wb.yakuNames.join('+') || '平胡'}，${wb.cappedFan}番）`,
  );
  let reason;
  if (winType === 'tsumo') {
    reason = isDianGangHua
      ? `${labelParts[0]} 点杠花胡牌`
      : `${labelParts[0]} 自摸胡牌`;
  } else if (winType === 'rob_kong') {
    reason =
      winners.length > 1
        ? `抢杠一炮多响：${labelParts.join('、')}`
        : `${labelParts[0]} 抢杠胡（${fromSeat}号位补杠被抢）`;
  } else if (winners.length > 1) {
    reason = `一炮多响：${labelParts.join('、')}${kongTransfer ? `，触发呼叫转移(${kongTransfer.amount}分)` : ''}`;
  } else {
    reason = `${labelParts[0]} 点炮胡牌${kongTransfer ? `，触发呼叫转移(${kongTransfer.amount}分)` : ''}`;
  }

  return {
    scoreDeltas: deltas,
    reason,
    breakdown: {
      winType,
      fromSeat,
      isDianGangHua,
      kongTransfer,
      winners: winnerBreakdowns,
    },
  };
}

/**
 * Exhaustive-draw settlement for Sichuan Chengdu Bloody Battle:
 * 1. 查花猪: each active Hua Zhu pays maxFan payout (`basePoints * 2^maxFan`) to every active non-Hua-Zhu seat.
 * 2. 查大叫: each active non-Hua-Zhu Noten seat pays each active Tenpai seat their max-fan wait payout.
 * 3. 退税: each active non-Tenpai seat (Noten ∪ Hua Zhu) refunds all non-transferred Kong income received
 *    during the hand back to the original payers.
 *
 * Strictly zero-sum: `sum(scoreDeltas) === 0`.
 */
export function settleSichuanExhaustiveDraw({ state, config, tenpaiBySeat, variantState }) {
  const cfg = normalizeSichuanEvalConfig(config ?? state?.config);
  const deltas = [0, 0, 0, 0];
  const huaZhuDeltas = [0, 0, 0, 0];
  const chaJiaoDeltas = [0, 0, 0, 0];
  const taxRefundDeltas = [0, 0, 0, 0];

  const activePlayers = state.players.filter((p) => p.active);
  const huaZhuSeats = [];
  const tenpaiRecords = [];
  const notenSeats = [];
  const seatStatus = {};

  for (const p of activePlayers) {
    const info = findSichuanWaits(p, cfg);
    const entry = tenpaiBySeat[p.seat];

    if (info.isHuaZhu) {
      huaZhuSeats.push(p.seat);
      seatStatus[p.seat] = { status: 'hua_zhu', ...info };
      if (entry) {
        entry.isTenpai = false;
        entry.waits = [];
      }
    } else if (info.isTenpai) {
      tenpaiRecords.push({ seat: p.seat, ...info });
      seatStatus[p.seat] = { status: 'tenpai', ...info };
      if (entry) {
        entry.isTenpai = true;
        entry.waits = [...info.waits];
      }
    } else {
      notenSeats.push(p.seat);
      seatStatus[p.seat] = { status: 'noten', ...info };
      if (entry) {
        entry.isTenpai = false;
        entry.waits = [];
      }
    }
  }

  // 1. 查花猪
  const huaZhuPenalty = cfg.basePoints * (2 ** cfg.maxFan);
  const huaZhuTransfers = [];
  for (const hz of huaZhuSeats) {
    for (const other of activePlayers) {
      if (huaZhuSeats.includes(other.seat)) continue;
      huaZhuDeltas[hz] -= huaZhuPenalty;
      huaZhuDeltas[other.seat] += huaZhuPenalty;
      deltas[hz] -= huaZhuPenalty;
      deltas[other.seat] += huaZhuPenalty;
      huaZhuTransfers.push({ fromSeat: hz, toSeat: other.seat, amount: huaZhuPenalty });
    }
  }

  // 2. 查大叫 (non-huaZhu noten seats pay tenpai seats their maximum wait fan)
  const chaJiaoTransfers = [];
  for (const nt of notenSeats) {
    for (const tp of tenpaiRecords) {
      const pay = tp.callScore;
      chaJiaoDeltas[nt] -= pay;
      chaJiaoDeltas[tp.seat] += pay;
      deltas[nt] -= pay;
      deltas[tp.seat] += pay;
      chaJiaoTransfers.push({
        fromSeat: nt,
        toSeat: tp.seat,
        amount: pay,
        cappedFan: tp.cappedBestFan,
        bestWaitCode: tp.bestWaitCode,
        yakuNames: tp.bestYakuNames,
      });
    }
  }

  // 3. 退税 (un-tenpai active seats = noten ∪ huaZhu refund non-transferred kong gains)
  const unTenpaiActiveSet = new Set([...notenSeats, ...huaZhuSeats]);
  const taxRefunds = [];
  for (const kEntry of variantState.kongLedger) {
    if (!unTenpaiActiveSet.has(kEntry.seat)) continue;
    if (kEntry.transferredTo !== null) continue;
    for (const payer of kEntry.payers) {
      taxRefundDeltas[kEntry.seat] -= payer.amount;
      taxRefundDeltas[payer.seat] += payer.amount;
      deltas[kEntry.seat] -= payer.amount;
      deltas[payer.seat] += payer.amount;
      taxRefunds.push({
        ledgerId: kEntry.id,
        kongType: kEntry.kongType,
        fromSeat: kEntry.seat,
        toSeat: payer.seat,
        amount: payer.amount,
      });
    }
  }

  variantState.pendingKong = null;
  for (let s = 0; s < 4; s += 1) {
    variantState.drawNetBySeat[s] += deltas[s];
  }

  const parts = ['荒牌流局结算'];
  if (huaZhuSeats.length > 0) parts.push(`查花猪(${huaZhuSeats.join(',')}号位)`);
  if (chaJiaoTransfers.length > 0) parts.push(`查大叫(${tenpaiRecords.map((t) => t.seat).join(',')}号位有叫)`);
  if (taxRefunds.length > 0) parts.push(`退税${taxRefunds.length}笔`);

  return {
    scoreDeltas: deltas,
    reason: parts.join('：'),
    winners: [...state.handWinners],
    breakdown: {
      huaZhuSeats,
      tenpaiSeats: tenpaiRecords.map((t) => t.seat),
      notenSeats,
      tenpaiDetails: tenpaiRecords.map((t) => ({
        seat: t.seat,
        waits: t.waits,
        bestFan: t.bestFan,
        cappedBestFan: t.cappedBestFan,
        bestWaitCode: t.bestWaitCode,
        bestYakuNames: t.bestYakuNames,
        callScore: t.callScore,
      })),
      huaZhuPenalty,
      huaZhuTransfers,
      chaJiaoTransfers,
      taxRefunds,
      huaZhuDeltas,
      chaJiaoDeltas,
      taxRefundDeltas,
      seatStatus,
    },
  };
}

/**
 * Enriches legal actions with zero-leak Sichuan action metadata strictly derived
 * from `seat`'s own private hand/melds and public table state.
 */
export function enrichSichuanLegalActions(state, seat, actions) {
  if (!Array.isArray(actions) || actions.length === 0) return [];
  const player = state.players[seat];
  if (!player) return actions;

  const concealed = getPlayerConcealedTiles(player);
  const voidSuit = player.voidSuit || null;
  const suitCounts = { m: 0, p: 0, s: 0 };
  for (const t of concealed) {
    if (t.suit in suitCounts) suitCounts[t.suit] += 1;
  }
  const voidCount = voidSuit ? suitCounts[voidSuit] : 0;
  const activeOpponents = state.players.filter((p) => p.active && p.seat !== seat).length;
  const cfg = normalizeSichuanEvalConfig(state?.config);
  const basePoints = cfg.basePoints;
  const hasWinOption = actions.some((a) => a.type === ACTION_TYPE.RON || a.type === ACTION_TYPE.TSUMO);

  const eligibleSwapSuits =
    Array.isArray(player.pendingSwapTiles) && player.pendingSwapTiles.length > 0
      ? [player.pendingSwapTiles[0].suit]
      : PLAYABLE_SUITS.filter((su) => suitCounts[su] >= 3);
  const minSwapSuitCount =
    eligibleSwapSuits.length > 0
      ? Math.min(...eligibleSwapSuits.map((su) => suitCounts[su]))
      : 0;
  const minAllSuitCount = Math.min(suitCounts.m, suitCounts.p, suitCounts.s);

  return actions.map((act) => {
    const enriched = { ...act };

    if (act.type === 'swap_pick') {
      const sc = suitCounts[act.suit] || 0;
      enriched.actionCategory = 'swap_pick';
      enriched.suitCount = sc;
      enriched.isWeakestSuit = sc === minSwapSuitCount;
      return enriched;
    }

    if (act.type === 'ding_que') {
      const sc = suitCounts[act.suit] || 0;
      enriched.actionCategory = 'ding_que';
      enriched.suitCount = sc;
      enriched.suitLabel = SUIT_LABELS_CN[act.suit] || act.suit;
      enriched.isShortestSuit = sc === minAllSuitCount;
      return enriched;
    }

    if (act.type === ACTION_TYPE.DISCARD) {
      const isVoidTile = Boolean(voidSuit && act.tile?.suit === voidSuit);
      enriched.actionCategory = 'discard';
      enriched.isVoidTile = isVoidTile;
      enriched.leavesVoidCount = isVoidTile ? Math.max(0, voidCount - 1) : voidCount;
      enriched.suitCount = suitCounts[act.tile?.suit] || 0;
      return enriched;
    }

    if (act.type === ACTION_TYPE.TSUMO || act.type === ACTION_TYPE.RON) {
      const d = act.winDetails || {};
      const isTsumo = act.type === ACTION_TYPE.TSUMO;
      const estimatedPayers = isTsumo && d.treatedAsZimo !== false ? activeOpponents : 1;
      enriched.actionCategory = isTsumo ? 'tsumo' : act.isRobKong ? 'rob_kong' : 'ron';
      enriched.fan = d.totalFan ?? 0;
      enriched.cappedFan = d.cappedFan ?? 0;
      enriched.rootCount = d.rootCount ?? 0;
      enriched.yakuNames = Array.isArray(d.yakuNames) ? [...d.yakuNames] : [];
      enriched.perPayerScore = d.perPayerScore ?? basePoints;
      enriched.estimatedPayout = (d.perPayerScore ?? basePoints) * estimatedPayers;
      return enriched;
    }

    if (act.type === ACTION_TYPE.ANKAN) {
      enriched.actionCategory = 'ankan';
      enriched.kongKind = MELD_TYPE.CONCEALED_KONG;
      enriched.immediateGain = 2 * basePoints * activeOpponents;
      return enriched;
    }

    if (act.type === ACTION_TYPE.KAKAN) {
      enriched.actionCategory = 'kakan';
      enriched.kongKind = MELD_TYPE.ADDED_KONG;
      enriched.immediateGain = basePoints * activeOpponents;
      return enriched;
    }

    if (act.type === ACTION_TYPE.KONG) {
      enriched.actionCategory = 'kong';
      enriched.kongKind = MELD_TYPE.OPEN_KONG;
      enriched.immediateGain = 2 * basePoints;
      return enriched;
    }

    if (act.type === ACTION_TYPE.PONG) {
      enriched.actionCategory = 'pong';
      enriched.isVoidTile = false;
      enriched.tileLabel = formatTileLabel(act.code);
      return enriched;
    }

    if (act.type === ACTION_TYPE.PASS) {
      enriched.actionCategory = 'pass';
      enriched.passesWin = hasWinOption;
      return enriched;
    }

    enriched.actionCategory = act.type || 'custom';
    return enriched;
  });
}
