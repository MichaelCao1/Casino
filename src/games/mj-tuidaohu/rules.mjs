/**
 * 山西太原推倒胡（大唐经典 136 张桌规）核心规则、安全桌规解析、牌型倍率判定与逐席零和结算。
 *
 * 规则参考来源：
 * - 山西运营商大唐游戏《推倒胡》原始规则说明：https://www.dtgames.cn/gonglue/30.html
 *   （136 张带风箭无花、禁吃可碰杠、推倒即胡无起胡番数门槛、自摸/点炮及大牌清一色/一条龙/七小对/豪华七小对/十三幺、直/补/暗杠分、抢杠胡）
 * - 项目工程自定部分详见本目录 README.md（单局独立零和计分单位、安全桌规选项枚举与默认开关）。
 */

import {
  MELD_TYPE,
  isSuitTile,
  formatTileLabel,
} from '../mahjong-core/index.mjs';

export const GAME_ID = 'mj-tuidaohu';
export const GAME_TITLE = '山西太原推倒胡';
export const GAME_VERSION = '1.0.0';

export const REGION_NAME = '山西太原（大唐经典桌规）';

export const WIN_SOURCES = Object.freeze([
  'zimo_and_dianpao',
  'zimo_only',
  'big_hand_dianpao',
]);

export const DIANPAO_PAY_MODES = Object.freeze([
  'shooter_only',
  'shooter_pays_all',
]);

export const MULTI_WIN_MODES = Object.freeze([
  'all',
  'head_bump',
]);

export const ALLOWED_BASE_POINTS = Object.freeze([1, 2, 5, 10]);

/**
 * 面向大厅 UI 与参数守卫开放的安全桌规白名单。
 * 严禁包含 wallSpec / seed / deal / dice / tileSet / initialScores 等内部或发牌控制项。
 */
export const PUBLIC_OPTIONS = Object.freeze([
  'winSource',
  'dianpaoPayMode',
  'withWindTiles',
  'allowRobKong',
  'multiWinMode',
  'dealerDouble',
  'kongRefundOnDraw',
  'basePoint',
]);

export const DEFAULT_TUIDAOHU_OPTIONS = Object.freeze({
  winSource: 'zimo_and_dianpao',
  dianpaoPayMode: 'shooter_only',
  withWindTiles: true,
  allowRobKong: true,
  multiWinMode: 'all',
  dealerDouble: true,
  kongRefundOnDraw: true,
  basePoint: 1,
});

export const PATTERN_MULTIPLIERS = Object.freeze({
  PINGHU: 1,
  QINGYISE: 3,
  YITIAOLONG: 3,
  QIXIAODUI: 3,
  HAOHUA_QIXIAODUI: 6,
  SHISANYAO: 9,
  GANGKAI: 2,
  GANGSHANGPAO: 2,
});

export const KONG_PAYOUTS = Object.freeze({
  directKongShooterUnits: 3,   // 直杠（点杠）：点杠者单出 3 底分
  addedKongPerSeatUnits: 1,    // 补杠（回头杠）：其余三家各出 1 底分（共 3 底分）
  concealedKongPerSeatUnits: 2, // 暗杠：其余三家各出 2 底分（共 6 底分）
});

const WIN_SOURCE_LABELS = Object.freeze({
  zimo_and_dianpao: '自摸与点炮皆可（点炮受同巡过水不胡限制）',
  zimo_only: '仅限自摸（禁止普通点炮，可抢补杠胡）',
  big_hand_dianpao: '平胡仅限自摸，大牌（清一色/一条龙/七小对/十三幺）可点炮',
});

const DIANPAO_PAY_LABELS = Object.freeze({
  shooter_only: '点炮由放炮者单家赔付（1×底分×牌型倍）',
  shooter_pays_all: '点炮包三家（放炮者独自承担三家合计赔付）',
});

const MULTI_WIN_LABELS = Object.freeze({
  all: '一炮多响（按各胡牌者牌型逐席分别支付）',
  head_bump: '头跳截胡（逆时针距放炮者最近者胡牌）',
});

function assertBooleanOption(name, value) {
  if (typeof value !== 'boolean') {
    throw new Error(`Invalid boolean option "${name}": expected boolean, got ${String(value)}`);
  }
  return value;
}

/**
 * 将外部安全桌规选项合并并校验为纯 JSON 引擎配置。
 */
export function resolveTuidaohuConfig(options = {}, base = {}) {
  const opts = options && typeof options === 'object' ? options : {};

  const winSource =
    opts.winSource !== undefined ? opts.winSource : DEFAULT_TUIDAOHU_OPTIONS.winSource;
  if (!WIN_SOURCES.includes(winSource)) {
    throw new Error(
      `Invalid winSource "${String(winSource)}". Allowed: ${WIN_SOURCES.join(', ')}`,
    );
  }

  const dianpaoPayMode =
    opts.dianpaoPayMode !== undefined
      ? opts.dianpaoPayMode
      : DEFAULT_TUIDAOHU_OPTIONS.dianpaoPayMode;
  if (!DIANPAO_PAY_MODES.includes(dianpaoPayMode)) {
    throw new Error(
      `Invalid dianpaoPayMode "${String(dianpaoPayMode)}". Allowed: ${DIANPAO_PAY_MODES.join(', ')}`,
    );
  }

  const withWindTiles =
    opts.withWindTiles !== undefined
      ? assertBooleanOption('withWindTiles', opts.withWindTiles)
      : DEFAULT_TUIDAOHU_OPTIONS.withWindTiles;

  const allowRobKong =
    opts.allowRobKong !== undefined
      ? assertBooleanOption('allowRobKong', opts.allowRobKong)
      : DEFAULT_TUIDAOHU_OPTIONS.allowRobKong;

  const multiWinMode =
    opts.multiWinMode !== undefined
      ? opts.multiWinMode
      : DEFAULT_TUIDAOHU_OPTIONS.multiWinMode;
  if (!MULTI_WIN_MODES.includes(multiWinMode)) {
    throw new Error(
      `Invalid multiWinMode "${String(multiWinMode)}". Allowed: ${MULTI_WIN_MODES.join(', ')}`,
    );
  }

  const dealerDouble =
    opts.dealerDouble !== undefined
      ? assertBooleanOption('dealerDouble', opts.dealerDouble)
      : DEFAULT_TUIDAOHU_OPTIONS.dealerDouble;

  const kongRefundOnDraw =
    opts.kongRefundOnDraw !== undefined
      ? assertBooleanOption('kongRefundOnDraw', opts.kongRefundOnDraw)
      : DEFAULT_TUIDAOHU_OPTIONS.kongRefundOnDraw;

  const basePoint =
    opts.basePoint !== undefined ? opts.basePoint : DEFAULT_TUIDAOHU_OPTIONS.basePoint;
  if (!ALLOWED_BASE_POINTS.includes(basePoint)) {
    throw new Error(
      `Invalid basePoint "${String(basePoint)}". Allowed: ${ALLOWED_BASE_POINTS.join(', ')}`,
    );
  }

  return {
    ...base,
    tileSet: withWindTiles ? '136' : '108',
    deadWallSize: 0,
    initialDoraCount: 0,
    kanDoraTiming: 'none',
    autoReplaceFlowers: false,
    hideConcealedKongTiles: false,
    initialScore: 0,

    // 核心行牌规则：严禁吃牌，开放碰与三类杠，无立直、无二五八将限制、非严格七对（支持豪华七小对）
    allowChow: false,
    allowPong: true,
    allowOpenKong: true,
    allowConcealedKong: true,
    allowAddedKong: true,
    allowTsumo: true,
    allowRon: winSource !== 'zimo_only',
    allowRobKong,
    allowRobConcealedKong: false,
    allowRiichi: false,
    forbidKuikae: false,
    continueAfterWin: false,
    minWallForKong: 1,
    maxTableKongs: 16,

    allowSevenPairs: true,
    strictSevenPairs: false,
    allowThirteenOrphans: withWindTiles,
    require258Pair: false,
    wildTileCodes: [],

    // 推倒胡安全桌规配置
    winSource,
    dianpaoPayMode,
    withWindTiles,
    multiWinMode,
    dealerDouble,
    kongRefundOnDraw,
    basePoint,
  };
}

/**
 * 构建开局前及观战界面展示的完整中文规则摘要（随生效配置动态反映）。
 */
export function buildRuleSummary(config = DEFAULT_TUIDAOHU_OPTIONS) {
  const withWind = config.withWindTiles !== false;
  const winSource = config.winSource || DEFAULT_TUIDAOHU_OPTIONS.winSource;
  const dianpaoPayMode = config.dianpaoPayMode || DEFAULT_TUIDAOHU_OPTIONS.dianpaoPayMode;
  const allowRobKong = config.allowRobKong !== false;
  const multiWinMode = config.multiWinMode || DEFAULT_TUIDAOHU_OPTIONS.multiWinMode;
  const dealerDouble = config.dealerDouble !== false;
  const kongRefundOnDraw = config.kongRefundOnDraw !== false;
  const basePoint = config.basePoint || DEFAULT_TUIDAOHU_OPTIONS.basePoint;

  return {
    region: withWind ? '山西太原推倒胡（大唐经典 136 张带风桌规）' : '山西晋中/太原推倒胡（108 张无风简化桌规）',
    sourceUrl: 'https://www.dtgames.cn/gonglue/30.html',
    tileSet: withWind
      ? '136 张（万、筒、条各 36 张 + 东南西北中发白 28 张，无花牌、无赖子）'
      : '108 张（万、筒、条纯数牌，无风箭、无花牌、无赖子）',
    seats: '4 人固定席位（0 号位起始，逆时针行牌）',
    chowRule: '禁止吃牌（仅可碰、明杠/暗杠/补杠、胡牌）',
    minFanGate: '推倒即胡：无起胡番数门槛、无二五八将限制、无需定缺',
    winSource: WIN_SOURCE_LABELS[winSource],
    dianpaoBoundary:
      winSource === 'zimo_only'
        ? '普通点炮全面禁止；仅允许自摸及抢补杠胡'
        : `${WIN_SOURCE_LABELS[winSource]}；${DIANPAO_PAY_LABELS[dianpaoPayMode]}；同巡弃胡触发过水不胡（摸牌或鸣牌后解除）`,
    zimoRule: `自摸三家各付 2×底分（${basePoint}）×牌型倍；杠上开花额外 ×2`,
    robKongRule: allowRobKong
      ? '允许抢补杠（回头杠），被抢杠者包三家且该补杠作废不计杠分；严禁抢暗杠'
      : '本桌关闭抢杠胡（补杠与暗杠均不可抢）',
    multiWinRule: MULTI_WIN_LABELS[multiWinMode],
    kongScoring: `直杠（点杠者单付 ${KONG_PAYOUTS.directKongShooterUnits * basePoint} 分）、补杠（其余三家各付 ${KONG_PAYOUTS.addedKongPerSeatUnits * basePoint} 分）、暗杠（其余三家各付 ${KONG_PAYOUTS.concealedKongPerSeatUnits * basePoint} 分）；${kongRefundOnDraw ? '荒庄退杠（流局杠分清零）' : '荒庄不退杠（落袋为安）'}`,
    dealerRule: dealerDouble ? '庄家输赢加倍（胡牌涉及庄家单笔 ×2，杠分不加倍）' : '平庄（庄闲同倍率）',
    patterns: withWind
      ? '平胡 ×1；清一色 ×3；一条龙 ×3；七小对 ×3；豪华七小对 ×6（双豪 ×12 / 三豪 ×24）；十三幺 ×9；清一色可与一条龙/七小对/豪华七小对复合相乘；杠上开花/杠上炮 ×2'
      : '平胡 ×1；清一色 ×3；一条龙 ×3；七小对 ×3；豪华七小对 ×6（双豪 ×12 / 三豪 ×24）；清一色可与一条龙/七小对/豪华七小对复合相乘；杠上开花/杠上炮 ×2（无风桌不含十三幺）',
    settlement: '逐席实时记杠 + 终局胡牌清算，全局严格零和',
    activeOptions: {
      winSource,
      dianpaoPayMode,
      withWindTiles: withWind,
      allowRobKong,
      multiWinMode,
      dealerDouble,
      kongRefundOnDraw,
      basePoint,
    },
  };
}

/**
 * 判断全手牌（暗手牌 + 全部副露）是否为清一色（同一种数牌 m/p/s，不含风箭）。
 */
export function isPureOneSuit(handTiles, melds = []) {
  const allTiles = [
    ...handTiles,
    ...melds.flatMap((m) => (Array.isArray(m.tiles) ? m.tiles : [])),
  ];
  if (allTiles.length === 0) return false;
  let suit = null;
  for (const t of allTiles) {
    if (!isSuitTile(t.code)) return false;
    const s = t.code[1];
    if (suit === null) suit = s;
    else if (suit !== s) return false;
  }
  return suit !== null;
}

/**
 * 判断某个标准面子拆解是否包含真一条龙（同花色 123 + 456 + 789 三组顺子）。
 * 严格基于面子拆解，杜绝“集齐 1-9 但未拆成三组顺子”的假一条龙误判。
 */
export function hasPureStraightInDecomp(decomp) {
  if (!decomp || !Array.isArray(decomp.melds)) return false;
  const bySuit = { m: new Set(), p: new Set(), s: new Set() };
  for (const m of decomp.melds) {
    if (m.type !== 'chow' || !Array.isArray(m.codes) || m.codes.length !== 3) continue;
    const suit = m.codes[0][1];
    if (!(suit in bySuit)) continue;
    const key = m.codes.join(',');
    if (key === `1${suit},2${suit},3${suit}`) bySuit[suit].add('123');
    else if (key === `4${suit},5${suit},6${suit}`) bySuit[suit].add('456');
    else if (key === `7${suit},8${suit},9${suit}`) bySuit[suit].add('789');
  }
  return ['m', 'p', 's'].some(
    (s) => bySuit[s].has('123') && bySuit[s].has('456') && bySuit[s].has('789'),
  );
}

/**
 * 对已成立结构胡牌的手牌做山西太原推倒胡牌型与倍率判定（高点法取最优解释）。
 */
export function evaluateTuidaohuHand(ctx) {
  const { handTiles, melds, structural, config } = ctx;
  const pureSuit = isPureOneSuit(handTiles, melds);
  const candidates = [];

  // 1. 十三幺（仅 136 张带风箭启用）
  if (config.withWindTiles && structural.thirteenOrphans) {
    candidates.push({
      shape: 'thirteen_orphans',
      patterns: ['十三幺'],
      patternMultiplier: PATTERN_MULTIPLIERS.SHISANYAO,
      isBigHand: true,
      priority: 60,
      quadCount: 0,
    });
  }

  // 2. 七小对 / 豪华七小对（支持清一色复合）
  if (structural.sevenPairs) {
    const quadCount = structural.sevenPairs.quadCount || 0;
    const baseMult = PATTERN_MULTIPLIERS.QIXIAODUI * (2 ** quadCount);
    const spLabel =
      quadCount === 0
        ? '七小对'
        : quadCount === 1
          ? '豪华七小对'
          : quadCount === 2
            ? '双豪华七小对'
            : '三豪华七小对';

    const patterns = pureSuit ? ['清一色', spLabel] : [spLabel];
    const mult = pureSuit ? baseMult * PATTERN_MULTIPLIERS.QINGYISE : baseMult;
    candidates.push({
      shape: 'seven_pairs',
      patterns,
      patternMultiplier: mult,
      isBigHand: true,
      priority: quadCount > 0 ? 50 : 40,
      quadCount,
    });
  }

  // 3. 标准 4 面子 + 1 将（平胡 / 清一色 / 一条龙 / 清龙）
  if (Array.isArray(structural.standardDecomps) && structural.standardDecomps.length > 0) {
    let bestStd = null;
    for (const decomp of structural.standardDecomps) {
      const hasStraight = hasPureStraightInDecomp(decomp);
      const patterns = [];
      let mult = PATTERN_MULTIPLIERS.PINGHU;

      if (pureSuit) {
        patterns.push('清一色');
        mult *= PATTERN_MULTIPLIERS.QINGYISE;
      }
      if (hasStraight) {
        patterns.push('一条龙');
        mult *= PATTERN_MULTIPLIERS.YITIAOLONG;
      }
      if (patterns.length === 0) {
        patterns.push('平胡');
      }

      const candidate = {
        shape: 'standard',
        patterns,
        patternMultiplier: mult,
        isBigHand: mult > PATTERN_MULTIPLIERS.PINGHU,
        priority: hasStraight ? 30 : pureSuit ? 20 : 10,
        quadCount: 0,
        decompPair: decomp.pair?.code || null,
      };

      if (
        !bestStd ||
        candidate.patternMultiplier > bestStd.patternMultiplier ||
        (candidate.patternMultiplier === bestStd.patternMultiplier &&
          candidate.priority > bestStd.priority)
      ) {
        bestStd = candidate;
      }
    }
    if (bestStd) candidates.push(bestStd);
  }

  if (candidates.length === 0) {
    return null;
  }

  candidates.sort((a, b) => {
    if (b.patternMultiplier !== a.patternMultiplier) {
      return b.patternMultiplier - a.patternMultiplier;
    }
    return b.priority - a.priority;
  });

  const best = candidates[0];
  const eventTags = [];
  let eventMultiplier = 1;
  if (ctx.winType === 'tsumo' && ctx.isAfterKongDraw) {
    eventTags.push('杠上开花');
    eventMultiplier *= PATTERN_MULTIPLIERS.GANGKAI;
  } else if (ctx.winType === 'ron' && ctx.isAfterKongDiscard) {
    eventTags.push('杠上炮');
    eventMultiplier *= PATTERN_MULTIPLIERS.GANGSHANGPAO;
  } else if (ctx.winType === 'rob_kong') {
    eventTags.push('抢杠胡');
  }

  return {
    shape: best.shape,
    patterns: best.patterns,
    patternLabel: best.patterns.join('+'),
    patternMultiplier: best.patternMultiplier,
    eventTags,
    eventMultiplier,
    totalMultiplier: best.patternMultiplier * eventMultiplier,
    isBigHand: best.isBigHand,
    isPureSuit: pureSuit,
    quadCount: best.quadCount,
  };
}

/**
 * 校验山西太原推倒胡的胡牌边界（自摸 / 点炮 / 抢杠 / 过水不胡）。
 */
export function validateTuidaohuWin(ctx) {
  const { config, winType, player, winTile } = ctx;

  // 严禁抢暗杠
  if (ctx.isRobConcealedKong) {
    return { ok: false, reason: '山西太原推倒胡禁止抢暗杠' };
  }

  // 仅自摸桌规下双重兜底拦截普通点炮
  if (winType === 'ron' && config.winSource === 'zimo_only') {
    return { ok: false, reason: '当前桌规仅限自摸胡，禁止普通点炮' };
  }

  // 过水不胡（同巡漏胡锁定）：本巡弃胡后不可再次接普通点炮；不可抢同一张已弃胡的牌
  if (winType === 'ron' && player.tempFuriten) {
    return { ok: false, reason: '本巡过水不胡（同巡弃胡后须摸牌或鸣牌解锁）' };
  }
  if (winType === 'rob_kong' && ctx.passedWinTiles.includes(winTile.code)) {
    return { ok: false, reason: '本巡已弃胡该牌，不可转而抢杠同张牌' };
  }

  const evalRes = evaluateTuidaohuHand(ctx);
  if (!evalRes) {
    return { ok: false, reason: '未成合法推倒胡牌型' };
  }

  // 平胡限自摸、大牌可点炮边界
  if (winType === 'ron' && config.winSource === 'big_hand_dianpao' && !evalRes.isBigHand) {
    return { ok: false, reason: '当前桌规平胡仅限自摸，须清一色/一条龙/七小对/十三幺等大牌方可点炮' };
  }

  return {
    ok: true,
    details: evalRes,
  };
}

/**
 * 计算单次成功开杠的逐席即时杠分变化（严格零和）。
 */
export function computeKongDeltas(kongType, seat, fromSeat, basePoint) {
  const deltas = [0, 0, 0, 0];
  if (kongType === MELD_TYPE.OPEN_KONG) {
    const pay = KONG_PAYOUTS.directKongShooterUnits * basePoint;
    deltas[fromSeat] -= pay;
    deltas[seat] += pay;
    return { deltas, label: '直杠（点杠者单出3底分）', totalGain: pay };
  }
  if (kongType === MELD_TYPE.ADDED_KONG) {
    const perSeat = KONG_PAYOUTS.addedKongPerSeatUnits * basePoint;
    for (let s = 0; s < 4; s += 1) {
      if (s === seat) continue;
      deltas[s] -= perSeat;
      deltas[seat] += perSeat;
    }
    return { deltas, label: '补杠（其余三家各出1底分）', totalGain: perSeat * 3 };
  }
  if (kongType === MELD_TYPE.CONCEALED_KONG) {
    const perSeat = KONG_PAYOUTS.concealedKongPerSeatUnits * basePoint;
    for (let s = 0; s < 4; s += 1) {
      if (s === seat) continue;
      deltas[s] -= perSeat;
      deltas[seat] += perSeat;
    }
    return { deltas, label: '暗杠（其余三家各出2底分）', totalGain: perSeat * 3 };
  }
  return { deltas, label: '未知杠型', totalGain: 0 };
}

/**
 * 汇总账本中所有未退还的杠分（逐席）。
 */
export function computeKongTotals(kongLedger = []) {
  const totals = [0, 0, 0, 0];
  for (const entry of kongLedger) {
    if (!entry || !Array.isArray(entry.deltas)) continue;
    for (let s = 0; s < 4; s += 1) {
      totals[s] += entry.deltas[s] || 0;
    }
  }
  return totals;
}

/**
 * 计算某赢家在当前配置下对单席或全桌的胡牌支付明细（严格零和）。
 */
export function computeSingleWinnerTransfer({
  winnerSeat,
  winType,
  fromSeat,
  dealer,
  config,
  handEval,
}) {
  const basePoint = config.basePoint;
  const mult = handEval.totalMultiplier;
  const dealerMult = (seatA, seatB) =>
    config.dealerDouble && (seatA === dealer || seatB === dealer) ? 2 : 1;

  const deltas = [0, 0, 0, 0];
  const transfers = [];

  if (winType === 'tsumo') {
    for (let s = 0; s < 4; s += 1) {
      if (s === winnerSeat) continue;
      const dFactor = dealerMult(winnerSeat, s);
      const amount = 2 * basePoint * mult * dFactor;
      deltas[s] -= amount;
      deltas[winnerSeat] += amount;
      transfers.push({
        fromSeat: s,
        toSeat: winnerSeat,
        amount,
        kind: 'tsumo',
        dealerDoubled: dFactor === 2,
      });
    }
    return { deltas, transfers, totalGain: deltas[winnerSeat], paysAllThree: false };
  }

  if (winType === 'rob_kong') {
    // 抢补杠胡：被抢杠者包三家（按自摸三家应付之和独自承担）
    let totalRobPay = 0;
    const coveredShares = [];
    for (let s = 0; s < 4; s += 1) {
      if (s === winnerSeat) continue;
      const dFactor = dealerMult(winnerSeat, s);
      const share = 2 * basePoint * handEval.patternMultiplier * dFactor;
      totalRobPay += share;
      coveredShares.push({ seat: s, share, dealerDoubled: dFactor === 2 });
    }
    deltas[fromSeat] -= totalRobPay;
    deltas[winnerSeat] += totalRobPay;
    transfers.push({
      fromSeat,
      toSeat: winnerSeat,
      amount: totalRobPay,
      kind: 'rob_kong_baosanjia',
      coveredShares,
    });
    return { deltas, transfers, totalGain: totalRobPay, paysAllThree: true };
  }

  // 普通点炮（ron）
  if (config.dianpaoPayMode === 'shooter_pays_all') {
    let totalPay = 0;
    const coveredShares = [];
    for (let s = 0; s < 4; s += 1) {
      if (s === winnerSeat) continue;
      const dFactor = dealerMult(winnerSeat, s);
      const share = basePoint * mult * dFactor;
      totalPay += share;
      coveredShares.push({ seat: s, share, dealerDoubled: dFactor === 2 });
    }
    deltas[fromSeat] -= totalPay;
    deltas[winnerSeat] += totalPay;
    transfers.push({
      fromSeat,
      toSeat: winnerSeat,
      amount: totalPay,
      kind: 'dianpao_baosanjia',
      coveredShares,
    });
    return { deltas, transfers, totalGain: totalPay, paysAllThree: true };
  }

  // 默认：点炮放炮者单家赔付
  const dFactor = dealerMult(winnerSeat, fromSeat);
  const amount = basePoint * mult * dFactor;
  deltas[fromSeat] -= amount;
  deltas[winnerSeat] += amount;
  transfers.push({
    fromSeat,
    toSeat: winnerSeat,
    amount,
    kind: 'dianpao_single',
    dealerDoubled: dFactor === 2,
  });
  return { deltas, transfers, totalGain: amount, paysAllThree: false };
}

/**
 * `scoreWin` 钩子：计算本次胡牌的逐席零和支付、记录变体明细。
 * 注意：对局中成功的杠分已由 `onKong` 实时计入 `player.score`，此处只返回胡牌分差并汇总完整账单。
 */
export function scoreTuidaohuWin(ctx) {
  const { state, config, winners, winType, winTile, fromSeat, variantState } = ctx;
  const winDeltas = [0, 0, 0, 0];
  const winnerBreakdowns = [];
  const allTransfers = [];

  for (const w of winners) {
    const handEval = evaluateTuidaohuHand(w);
    const payment = computeSingleWinnerTransfer({
      winnerSeat: w.seat,
      winType,
      fromSeat,
      dealer: state.dealer,
      config,
      handEval,
    });

    for (let s = 0; s < 4; s += 1) {
      winDeltas[s] += payment.deltas[s];
    }
    allTransfers.push(...payment.transfers);
    winnerBreakdowns.push({
      seat: w.seat,
      isDealer: w.seat === state.dealer,
      winTile: winTile.code,
      winTileLabel: formatTileLabel(winTile.code),
      shape: handEval.shape,
      patterns: handEval.patterns,
      patternLabel: handEval.patternLabel,
      patternMultiplier: handEval.patternMultiplier,
      eventTags: handEval.eventTags,
      eventMultiplier: handEval.eventMultiplier,
      totalMultiplier: handEval.totalMultiplier,
      isBigHand: handEval.isBigHand,
      winScoreGain: payment.totalGain,
      paysAllThree: payment.paysAllThree,
    });
  }

  const kongTotals = computeKongTotals(variantState.kongLedger);
  const netDeltas = [0, 1, 2, 3].map((s) => winDeltas[s] + kongTotals[s]);

  variantState.winDeltas = [...winDeltas];
  variantState.winnerBreakdowns = winnerBreakdowns;

  const tileLabel = formatTileLabel(winTile.code);
  let reason;
  if (winType === 'tsumo') {
    const wb = winnerBreakdowns[0];
    const extra = wb.eventTags.length > 0 ? `·${wb.eventTags.join('·')}` : '';
    reason = `${wb.seat}号位自摸胡 ${tileLabel}（${wb.patternLabel}${extra}，×${wb.totalMultiplier}）`;
  } else if (winType === 'rob_kong') {
    if (winnerBreakdowns.length > 1) {
      reason = `抢杠多响：${winnerBreakdowns.map((b) => `${b.seat}号位(${b.patternLabel})`).join('、')}抢${fromSeat}号位补杠 ${tileLabel}（包三家）`;
    } else {
      const wb = winnerBreakdowns[0];
      reason = `${wb.seat}号位抢杠胡 ${fromSeat}号位补杠 ${tileLabel}（${wb.patternLabel}，被抢杠者包三家）`;
    }
  } else if (winnerBreakdowns.length > 1) {
    reason = `一炮多响：${winnerBreakdowns.map((b) => `${b.seat}号位(${b.patternLabel})`).join('、')}胡 ${fromSeat}号位点炮 ${tileLabel}`;
  } else {
    const wb = winnerBreakdowns[0];
    const extra = wb.eventTags.length > 0 ? `·${wb.eventTags.join('·')}` : '';
    reason = `${wb.seat}号位点炮胡 ${fromSeat}号位打出 ${tileLabel}（${wb.patternLabel}${extra}，×${wb.totalMultiplier}）`;
  }

  return {
    scoreDeltas: winDeltas,
    reason,
    winners: winners.map((w) => w.seat),
    breakdown: {
      region: REGION_NAME,
      winType,
      fromSeat,
      winTile: { ...winTile },
      basePoint: config.basePoint,
      dealer: state.dealer,
      dealerDouble: config.dealerDouble,
      dianpaoPayMode: config.dianpaoPayMode,
      winners: winnerBreakdowns,
      transfers: allTransfers,
      winDeltas,
      kongLedger: structuredClone(variantState.kongLedger),
      kongTotals,
      netDeltas,
      zeroSumCheck: netDeltas.reduce((acc, v) => acc + v, 0) === 0,
    },
  };
}

/**
 * `settleExhaustiveDraw` 钩子：荒牌流局结算（支持荒庄退杠 / 保留杠分两种桌规）。
 */
export function settleTuidaohuDraw(ctx) {
  const { state, config, tenpaiBySeat, variantState } = ctx;
  const kongTotals = computeKongTotals(variantState.kongLedger);
  const tenpaiSeats = tenpaiBySeat.filter((t) => t.isTenpai).map((t) => t.seat);

  if (config.kongRefundOnDraw) {
    const refundDeltas = kongTotals.map((v) => (v === 0 ? 0 : -v));
    for (const entry of variantState.kongLedger) {
      entry.refunded = true;
    }
    variantState.kongRefundDeltas = [...refundDeltas];

    return {
      scoreDeltas: refundDeltas,
      reason:
        variantState.kongLedger.length > 0
          ? '荒牌流局（荒庄退杠，本局杠分作废清零）'
          : '荒牌流局（荒庄，本局无胜负）',
      winners: [],
      breakdown: {
        region: REGION_NAME,
        kongRefunded: true,
        tenpaiSeats,
        kongLedger: structuredClone(variantState.kongLedger),
        kongTotalsBeforeRefund: kongTotals,
        refundDeltas,
        netDeltas: [0, 0, 0, 0],
        zeroSumCheck: true,
      },
    };
  }

  variantState.kongRefundDeltas = [0, 0, 0, 0];
  return {
    scoreDeltas: [0, 0, 0, 0],
    reason:
      variantState.kongLedger.length > 0
        ? '荒牌流局（荒庄不退杠，保留本局已成杠分）'
        : '荒牌流局（荒庄，本局无胜负）',
    winners: [],
    breakdown: {
      region: REGION_NAME,
      kongRefunded: false,
      tenpaiSeats,
      kongLedger: structuredClone(variantState.kongLedger),
      kongTotals,
      refundDeltas: [0, 0, 0, 0],
      netDeltas: kongTotals,
      zeroSumCheck: kongTotals.reduce((acc, v) => acc + v, 0) === 0,
    },
  };
}

/**
 * `formatOutcome` 钩子：补充逐席明细 `seatResults`（零和可核验）。
 */
export function buildTuidaohuOutcome({ state, defaultOutcome, variantState }) {
  const kongTotals = computeKongTotals(variantState.kongLedger);
  const kongRefundDeltas = Array.isArray(variantState.kongRefundDeltas)
    ? variantState.kongRefundDeltas
    : [0, 0, 0, 0];
  const winDeltas = Array.isArray(variantState.winDeltas)
    ? variantState.winDeltas
    : [0, 0, 0, 0];
  const winnerMap = new Map(
    (variantState.winnerBreakdowns || []).map((wb) => [wb.seat, wb]),
  );

  const settlement = state.settlement;
  const isWinEnd = settlement?.kind === 'win';
  const winType = settlement?.winType || null;
  const fromSeat = settlement?.fromSeat ?? null;

  const seatResults = state.players.map((p) => {
    const s = p.seat;
    const wb = winnerMap.get(s) || null;
    let role = 'draw';
    if (isWinEnd) {
      if (wb) role = 'winner';
      else if (winType === 'rob_kong' && s === fromSeat) role = 'robbed_kong';
      else if (winType === 'ron' && s === fromSeat) role = 'shooter';
      else role = 'loser';
    }

    const effectiveKongDelta = kongTotals[s] + kongRefundDeltas[s];
    const totalDelta = p.score - state.config.initialScore;

    return {
      seat: s,
      seatWind: p.seatWind,
      isDealer: s === state.dealer,
      won: Boolean(wb),
      role,
      winScoreDelta: winDeltas[s],
      kongScoreDelta: kongTotals[s],
      kongRefundDelta: kongRefundDeltas[s],
      effectiveKongDelta,
      totalDelta,
      finalScore: p.score,
      patterns: wb ? [...wb.patterns] : [],
      patternMultiplier: wb ? wb.patternMultiplier : 0,
      totalMultiplier: wb ? wb.totalMultiplier : 0,
    };
  });

  return {
    ...defaultOutcome,
    seatResults,
  };
}
