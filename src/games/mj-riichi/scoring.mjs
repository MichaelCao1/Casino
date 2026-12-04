/**
 * World Riichi Championship (WRC) 2025 single-hand scoring engine for `mj-riichi`.
 *
 * Reference: WRC Rules 2025 PDF (Pages 5–6)
 * https://static1.squarespace.com/static/634a7884c297a25f06589b79/t/6834d67360e19c1da6c0d12c/1748293243651/WRC%2BRules%2B2025.pdf
 *
 * Implements:
 * - Complete WRC 2025 yaku & yakuman evaluation (with explicit yaku >= 1 gate;
 *   dora/ura-dora/aka-dora NEVER qualify as a yaku and NEVER stack on yakuman).
 * - Exact Takatenhou (高点法) optimization over all standard decompositions,
 *   winning-group interpretations (pair vs meld), Chiitoitsu, and Kokushi Musou.
 * - Exact Fu calculation (20 fu Pinfu Tsumo, 25 fu Chiitoitsu, 30 fu open
 *   Pinfu-shape Ron, 2 fu for any yakuhai pair including Double Wind pair per
 *   WRC 2025, concealed vs open triplets/kongs, wait fu, round up to nearest 10).
 * - WRC 2025 limit hands: Kiriage Mangan (4 han 30 fu / 3 han 60 fu, default on),
 *   11–12 han Sanbaiman (6000 base), 13+ han Yonbaiman / 四倍满 (8000 base,
 *   non-yakuman), single-value natural yakuman with stacking across distinct
 *   yakuman, non-stacking Renhou Mangan, and WRC Pao (责任拂) for Daisangen,
 *   Daisuushii, and Suukantsu (applying strictly to the fed yakuman only).
 * - Riichi Ankan structural preservation check (forbids okuri-kan / wait-shape change).
 */

import {
  isSuitTile,
  isHonorTile,
  isWindTile,
  isDragonTile,
  isTerminalTile,
  isTerminalOrHonor,
  isSimpleTile,
  nextDoraCode,
  findWaits,
  checkWin,
} from '../mahjong-core/index.mjs';

export const WIND_TO_CODE = Object.freeze({
  E: '1z',
  S: '2z',
  W: '3z',
  N: '4z',
});

export const CODE_TO_WIND = Object.freeze({
  '1z': 'E',
  '2z': 'S',
  '3z': 'W',
  '4z': 'N',
});

export const WIND_CN = Object.freeze({
  '1z': '东',
  '2z': '南',
  '3z': '西',
  '4z': '北',
});

export const DRAGON_CODES = Object.freeze(['5z', '6z', '7z']);
export const DRAGON_NAMES = Object.freeze({
  '5z': '白',
  '6z': '发',
  '7z': '中',
});

export const GREEN_CODES = Object.freeze(new Set(['2s', '3s', '4s', '6s', '8s', '6z']));

/**
 * Structured catalog of all supported WRC 2025 yaku & yakuman for rulebook/UI display.
 */
export const YAKU_CATALOG = Object.freeze([
  // 1 Han
  { id: 'riichi', name: '立直', closedHan: 1, openHan: 0, category: 'yaku' },
  { id: 'ippatsu', name: '一发', closedHan: 1, openHan: 0, category: 'yaku' },
  { id: 'menzen_tsumo', name: '门前清自摸和', closedHan: 1, openHan: 0, category: 'yaku' },
  { id: 'pinfu', name: '平和', closedHan: 1, openHan: 0, category: 'yaku' },
  { id: 'tanyao', name: '断幺九', closedHan: 1, openHan: 1, category: 'yaku', note: '食断开启时副露有效（WRC默认开启）' },
  { id: 'iipeikou', name: '一杯口', closedHan: 1, openHan: 0, category: 'yaku' },
  { id: 'yakuhai_haku', name: '役牌·白', closedHan: 1, openHan: 1, category: 'yaku' },
  { id: 'yakuhai_hatsu', name: '役牌·发', closedHan: 1, openHan: 1, category: 'yaku' },
  { id: 'yakuhai_chun', name: '役牌·中', closedHan: 1, openHan: 1, category: 'yaku' },
  { id: 'yakuhai_bakaze', name: '场风牌', closedHan: 1, openHan: 1, category: 'yaku' },
  { id: 'yakuhai_jikaze', name: '自风牌', closedHan: 1, openHan: 1, category: 'yaku', note: '与场风重合时连风刻仍计2番（连风雀头计2符）' },
  { id: 'rinshan', name: '岭上开花', closedHan: 1, openHan: 1, category: 'yaku' },
  { id: 'chankan', name: '抢杠', closedHan: 1, openHan: 1, category: 'yaku', note: '仅可抢加杠；WRC 2025 禁止抢暗杠（含国士无双）' },
  { id: 'haitei', name: '海底捞月', closedHan: 1, openHan: 1, category: 'yaku' },
  { id: 'houtei', name: '河底捞鱼', closedHan: 1, openHan: 1, category: 'yaku' },
  // 2 Han
  { id: 'double_riichi', name: '两立直', closedHan: 2, openHan: 0, category: 'yaku' },
  { id: 'chiitoitsu', name: '七对子', closedHan: 2, openHan: 0, category: 'yaku', note: '固定25符，须7组不同对子' },
  { id: 'chanta', name: '混全带幺九', closedHan: 2, openHan: 1, category: 'yaku' },
  { id: 'ittsuu', name: '一气通贯', closedHan: 2, openHan: 1, category: 'yaku' },
  { id: 'sanshoku_doujun', name: '三色同顺', closedHan: 2, openHan: 1, category: 'yaku' },
  { id: 'sanshoku_doukou', name: '三色同刻', closedHan: 2, openHan: 2, category: 'yaku' },
  { id: 'toitoi', name: '对对和', closedHan: 2, openHan: 2, category: 'yaku' },
  { id: 'sanankou', name: '三暗刻', closedHan: 2, openHan: 2, category: 'yaku' },
  { id: 'sankantsu', name: '三杠子', closedHan: 2, openHan: 2, category: 'yaku' },
  { id: 'shousangen', name: '小三元', closedHan: 2, openHan: 2, category: 'yaku' },
  { id: 'honroutou', name: '混老头', closedHan: 2, openHan: 2, category: 'yaku' },
  // 3 Han
  { id: 'honitsu', name: '混一色', closedHan: 3, openHan: 2, category: 'yaku' },
  { id: 'junchan', name: '纯全带幺九', closedHan: 3, openHan: 2, category: 'yaku' },
  { id: 'ryanpeikou', name: '两杯口', closedHan: 3, openHan: 0, category: 'yaku' },
  // 6 Han
  { id: 'chinitsu', name: '清一色', closedHan: 6, openHan: 5, category: 'yaku' },
  // Limit yaku
  { id: 'renhou', name: '人和', closedHan: 5, openHan: 0, category: 'limit', note: 'WRC 2025 非叠加满贯（不与常规役或宝牌叠加；若常规牌型点数更高则取高者）' },
  // Yakuman (1x each under WRC 2025; distinct yakuman stack)
  { id: 'tenhou', name: '天和', yakuman: 1, category: 'yakuman' },
  { id: 'chiihou', name: '地和', yakuman: 1, category: 'yakuman' },
  { id: 'kokushi', name: '国士无双', yakuman: 1, category: 'yakuman', note: 'WRC 2025 单倍役满，不可抢暗杠' },
  { id: 'suuankou', name: '四暗刻', yakuman: 1, category: 'yakuman', note: 'WRC 2025 单倍役满（含单骑）' },
  { id: 'daisangen', name: '大三元', yakuman: 1, category: 'yakuman', note: '第三组三元牌明刻/明杠触发 WRC 2025 包牌（仅限大三元本身）' },
  { id: 'shousuushii', name: '小四喜', yakuman: 1, category: 'yakuman' },
  { id: 'daisuushii', name: '大四喜', yakuman: 1, category: 'yakuman', note: 'WRC 2025 单倍役满；第四组风牌明刻/明杠触发包牌（仅限大四喜本身）' },
  { id: 'tsuuiisou', name: '字一色', yakuman: 1, category: 'yakuman' },
  { id: 'chinroutou', name: '清老头', yakuman: 1, category: 'yakuman' },
  { id: 'ryuuiisou', name: '绿一色', yakuman: 1, category: 'yakuman' },
  { id: 'chuuren', name: '九莲宝灯', yakuman: 1, category: 'yakuman', note: 'WRC 2025 单倍役满（含纯正九面）' },
  { id: 'suukantsu', name: '四杠子', yakuman: 1, category: 'yakuman', note: '第四组明杠触发 WRC 2025 包牌（仅限四杠子本身）' },
]);

export function ceil100(points) {
  return Math.ceil(points / 100) * 100;
}

/**
 * Computes WRC 2025 base points and limit tier label from han, fu, and yakuman multiplier.
 *
 * WRC 2025 limit tiers (Pages 5–6):
 * - 4 han 30 fu / 3 han 60 fu: Kiriage Mangan (2000 base) when kiriageMangan is enabled
 * - 5 han: Mangan (2000 base)
 * - 6–7 han: Haneman (3000 base)
 * - 8–10 han: Baiman (4000 base)
 * - 11–12 han: Sanbaiman (6000 base)
 * - 13+ han (non-yakuman): Yonbaiman / 四倍满 (8000 base; non-yakuman, no Pao)
 * - N-fold Yakuman: 8000 * N base
 */
export function calculateBasePoints({
  totalHan = 0,
  fu = 30,
  yakumanMultiplier = 0,
  kiriageMangan = true,
  isRenhouLimit = false,
}) {
  if (yakumanMultiplier >= 1) {
    return {
      basePoints: 8000 * yakumanMultiplier,
      limitName: yakumanMultiplier === 1 ? '役满' : `${yakumanMultiplier}倍役满`,
      isKiriage: false,
    };
  }

  if (isRenhouLimit) {
    return {
      basePoints: 2000,
      limitName: '满贯（人和）',
      isKiriage: false,
    };
  }

  if (totalHan >= 13) {
    return { basePoints: 8000, limitName: '四倍满', isKiriage: false };
  }
  if (totalHan >= 11) {
    return { basePoints: 6000, limitName: '三倍满', isKiriage: false };
  }
  if (totalHan >= 8) {
    return { basePoints: 4000, limitName: '倍满', isKiriage: false };
  }
  if (totalHan >= 6) {
    return { basePoints: 3000, limitName: '跳满', isKiriage: false };
  }
  if (totalHan === 5) {
    return { basePoints: 2000, limitName: '满贯', isKiriage: false };
  }

  if (kiriageMangan && ((totalHan === 4 && fu === 30) || (totalHan === 3 && fu === 60))) {
    return { basePoints: 2000, limitName: '切上满贯', isKiriage: true };
  }

  const rawBase = fu * Math.pow(2, 2 + totalHan);
  if (rawBase >= 2000) {
    return { basePoints: 2000, limitName: '满贯', isKiriage: false };
  }

  return { basePoints: rawBase, limitName: null, isKiriage: false };
}

/**
 * Computes exact Dealer / Non-Dealer Ron and Tsumo payment amounts from basePoints.
 */
export function calculatePayments({ basePoints, isDealer, winType }) {
  if (isDealer) {
    const ron = ceil100(basePoints * 6);
    const tsumoAll = ceil100(basePoints * 2);
    const total = winType === 'tsumo' ? tsumoAll * 3 : ron;
    return {
      ron,
      tsumoAll,
      tsumoDealer: 0,
      tsumoNonDealer: tsumoAll,
      total,
    };
  }

  const ron = ceil100(basePoints * 4);
  const tsumoDealer = ceil100(basePoints * 2);
  const tsumoNonDealer = ceil100(basePoints);
  const total = winType === 'tsumo' ? tsumoDealer + tsumoNonDealer * 2 : ron;
  return {
    ron,
    tsumoAll: 0,
    tsumoDealer,
    tsumoNonDealer,
    total,
  };
}

/**
 * Counts dora, ura-dora (only if `includeUraDora` is true), and red-five (aka) dora
 * across all tiles in the player's winning hand (concealed + win tile + all meld tiles).
 */
export function countHandDora(allTiles, doraIndicators = [], uraDoraIndicators = [], options = {}) {
  const { includeUraDora = false, countAkaDora = false } = options;

  let dora = 0;
  for (const ind of doraIndicators) {
    const target = nextDoraCode(ind.code);
    for (const t of allTiles) {
      if (t.code === target) dora += 1;
    }
  }

  let uraDora = 0;
  if (includeUraDora) {
    for (const uInd of uraDoraIndicators) {
      const target = nextDoraCode(uInd.code);
      for (const t of allTiles) {
        if (t.code === target) uraDora += 1;
      }
    }
  }

  let akaDora = 0;
  if (countAkaDora) {
    for (const t of allTiles) {
      if (t.red) akaDora += 1;
    }
  }

  return {
    dora,
    uraDora,
    akaDora,
    total: dora + uraDora + akaDora,
  };
}

function getWaitTypeForTarget(decomp, winCode, winTarget) {
  if (winTarget.kind === 'pair') {
    return 'tanki';
  }
  const meld = decomp.melds[winTarget.index];
  if (meld.type === 'pong') {
    return 'shanpon';
  }
  const rank0 = Number(meld.codes[0][0]);
  if (meld.codes[1] === winCode) {
    return 'kanchan';
  }
  if (
    (meld.codes[2] === winCode && rank0 === 1) ||
    (meld.codes[0] === winCode && rank0 === 7)
  ) {
    return 'penchan';
  }
  return 'ryanmen';
}

function normalizeAllMelds(declaredMelds, concealedMelds, winType, winTarget) {
  const all = [];

  for (const dm of declaredMelds) {
    const codes = dm.tiles.map((t) => t.code);
    if (dm.type === 'chow') {
      codes.sort((a, b) => Number(a[0]) - Number(b[0]));
      all.push({
        kind: 'chow',
        codes,
        concealed: false,
        isDeclared: true,
        fromSeat: dm.fromSeat ?? null,
      });
    } else if (dm.type === 'pong') {
      all.push({
        kind: 'pong',
        codes,
        concealed: false,
        isDeclared: true,
        fromSeat: dm.fromSeat ?? null,
      });
    } else if (dm.type === 'concealed_kong') {
      all.push({
        kind: 'kong',
        codes,
        concealed: true,
        isDeclared: true,
        fromSeat: dm.fromSeat ?? null,
      });
    } else {
      // open_kong or added_kong
      all.push({
        kind: 'kong',
        codes,
        concealed: false,
        isDeclared: true,
        fromSeat: dm.fromSeat ?? null,
      });
    }
  }

  for (let i = 0; i < concealedMelds.length; i += 1) {
    const cm = concealedMelds[i];
    const isRonCompletedTriplet =
      cm.type === 'pong' &&
      winType !== 'tsumo' &&
      winTarget.kind === 'meld' &&
      winTarget.index === i;

    all.push({
      kind: cm.type === 'chow' ? 'chow' : 'pong',
      codes: [...cm.codes],
      concealed: !isRonCompletedTriplet,
      isDeclared: false,
      fromSeat: null,
    });
  }

  return all;
}

function isChuurenPoutou(handTiles, declaredMelds, winCode) {
  if (declaredMelds.length !== 0 || handTiles.length !== 14) return null;
  const suit = handTiles[0].code[1];
  if (suit !== 'm' && suit !== 'p' && suit !== 's') return null;
  if (!handTiles.every((t) => t.code[1] === suit)) return null;

  const rc = new Array(10).fill(0);
  for (const t of handTiles) rc[Number(t.code[0])] += 1;
  if (rc[1] < 3 || rc[9] < 3) return null;
  for (let r = 2; r <= 8; r += 1) {
    if (rc[r] < 1) return null;
  }

  // Check pure 9-way wait (纯正九莲宝灯): removing winCode leaves exact 3,1,1,1,1,1,1,1,3
  const winRank = Number(winCode[0]);
  const rem = [...rc];
  rem[winRank] -= 1;
  const isPureNineWait =
    rem[1] === 3 &&
    rem[9] === 3 &&
    rem[2] === 1 &&
    rem[3] === 1 &&
    rem[4] === 1 &&
    rem[5] === 1 &&
    rem[6] === 1 &&
    rem[7] === 1 &&
    rem[8] === 1;

  return { isPureNineWait };
}

function isDoubleRiichiActive(ctx) {
  return Boolean(
    ctx.player.doubleRiichi || ctx.variantState?.doubleRiichiSeats?.[ctx.seat],
  );
}

function isFirstUninterruptedGoAround(ctx) {
  if (ctx.variantState && typeof ctx.variantState.firstGoAroundUninterrupted === 'boolean') {
    return ctx.variantState.firstGoAroundUninterrupted;
  }
  return !ctx.state.anyMeldCalled && ctx.state.tableKongs === 0;
}

function evaluateBlessingYakuman(ctx) {
  const list = [];
  const isDealer = ctx.seat === ctx.state.dealer;
  const uninterrupted = isFirstUninterruptedGoAround(ctx);

  if (
    isDealer &&
    ctx.winType === 'tsumo' &&
    ctx.isFirstTurn &&
    uninterrupted &&
    !ctx.isAfterKongDraw
  ) {
    list.push({ id: 'tenhou', name: '天和', yakuman: 1 });
  } else if (
    !isDealer &&
    ctx.winType === 'tsumo' &&
    ctx.player.discardLog.length === 0 &&
    uninterrupted &&
    !ctx.isAfterKongDraw
  ) {
    list.push({ id: 'chiihou', name: '地和', yakuman: 1 });
  }

  return list;
}

function isRenhouEligible(ctx) {
  const isDealer = ctx.seat === ctx.state.dealer;
  return (
    !isDealer &&
    ctx.winType === 'ron' &&
    !ctx.isRobKong &&
    ctx.player.discardLog.length === 0 &&
    !ctx.player.riichi &&
    isFirstUninterruptedGoAround(ctx)
  );
}

function evaluateStandardCandidate({
  ctx,
  decomp,
  winTarget,
  allTiles,
  doraInfo,
  roundWindCode,
  seatWindCode,
  kuitan,
  kiriageMangan,
}) {
  const winCode = ctx.winTile.code;
  const isDealer = ctx.seat === ctx.state.dealer;
  const isMenzen = ctx.isMenzen;
  const waitType = getWaitTypeForTarget(decomp, winCode, winTarget);
  const allMelds = normalizeAllMelds(ctx.melds, decomp.melds, ctx.winType, winTarget);
  const pairCode = decomp.pair.code;

  // --- 1. Check Yakuman first (WRC 2025: distinct yakuman stack, each 1x) ---
  const yakumanList = [...evaluateBlessingYakuman(ctx)];

  // Suuankou (四暗刻)
  const concealedTripletOrKongCount = allMelds.filter(
    (m) => (m.kind === 'pong' || m.kind === 'kong') && m.concealed,
  ).length;
  if (isMenzen && concealedTripletOrKongCount === 4) {
    yakumanList.push({
      id: 'suuankou',
      name: waitType === 'tanki' ? '四暗刻（单骑）' : '四暗刻',
      yakuman: 1,
      variant: waitType === 'tanki' ? 'suuankou_tanki' : 'suuankou',
    });
  }

  // Daisangen (大三元)
  const dragonTripletCodes = new Set(
    allMelds
      .filter((m) => (m.kind === 'pong' || m.kind === 'kong') && isDragonTile(m.codes[0]))
      .map((m) => m.codes[0]),
  );
  if (dragonTripletCodes.size === 3) {
    yakumanList.push({ id: 'daisangen', name: '大三元', yakuman: 1 });
  }

  // Shousuushii (小四喜) & Daisuushii (大四喜)
  const windTripletCodes = new Set(
    allMelds
      .filter((m) => (m.kind === 'pong' || m.kind === 'kong') && isWindTile(m.codes[0]))
      .map((m) => m.codes[0]),
  );
  if (windTripletCodes.size === 4) {
    yakumanList.push({ id: 'daisuushii', name: '大四喜', yakuman: 1 });
  } else if (windTripletCodes.size === 3 && isWindTile(pairCode)) {
    yakumanList.push({ id: 'shousuushii', name: '小四喜', yakuman: 1 });
  }

  // Tsuuiisou (字一色)
  if (allTiles.every((t) => isHonorTile(t.code))) {
    yakumanList.push({ id: 'tsuuiisou', name: '字一色', yakuman: 1 });
  }

  // Chinroutou (清老头)
  if (allTiles.every((t) => isTerminalTile(t.code))) {
    yakumanList.push({ id: 'chinroutou', name: '清老头', yakuman: 1 });
  }

  // Ryuuiisou (绿一色)
  if (allTiles.every((t) => GREEN_CODES.has(t.code))) {
    yakumanList.push({ id: 'ryuuiisou', name: '绿一色', yakuman: 1 });
  }

  // Chuuren Poutou (九莲宝灯)
  const chuuren = isChuurenPoutou(ctx.handTiles, ctx.melds, winCode);
  if (chuuren) {
    yakumanList.push({
      id: 'chuuren',
      name: chuuren.isPureNineWait ? '九莲宝灯（纯正九面）' : '九莲宝灯',
      yakuman: 1,
      variant: chuuren.isPureNineWait ? 'junsei_chuuren' : 'chuuren',
    });
  }

  // Suukantsu (四杠子)
  const kongCount = allMelds.filter((m) => m.kind === 'kong').length;
  if (kongCount === 4) {
    yakumanList.push({ id: 'suukantsu', name: '四杠子', yakuman: 1 });
  }

  if (yakumanList.length > 0) {
    const yakumanMultiplier = yakumanList.reduce((acc, y) => acc + y.yakuman, 0);
    const { basePoints, limitName } = calculateBasePoints({
      yakumanMultiplier,
      kiriageMangan,
    });
    const payment = calculatePayments({ basePoints, isDealer, winType: ctx.winType });
    return {
      shape: 'standard',
      waitType,
      isYakuman: true,
      yakumanMultiplier,
      yaku: yakumanList.map((y) => ({ id: y.id, name: y.name, han: 13, yakuman: y.yakuman })),
      yakuHan: yakumanMultiplier * 13,
      dora: { dora: 0, uraDora: 0, akaDora: 0, total: 0 },
      totalHan: yakumanMultiplier * 13,
      fu: null,
      fuBreakdown: [],
      basePoints,
      limitName,
      isKiriage: false,
      payment,
      pairCode,
      allMelds,
    };
  }

  // --- 2. Standard Yaku Evaluation ---
  const yaku = [];
  const chows = allMelds.filter((m) => m.kind === 'chow');
  const pongsOrKongs = allMelds.filter((m) => m.kind === 'pong' || m.kind === 'kong');

  // Riichi / Double Riichi & Ippatsu
  if (ctx.player.riichi) {
    if (isDoubleRiichiActive(ctx)) {
      yaku.push({ id: 'double_riichi', name: '两立直', han: 2 });
    } else {
      yaku.push({ id: 'riichi', name: '立直', han: 1 });
    }
    if (ctx.player.ippatsu) {
      yaku.push({ id: 'ippatsu', name: '一发', han: 1 });
    }
  }

  // Menzen Tsumo
  if (ctx.winType === 'tsumo' && isMenzen) {
    yaku.push({ id: 'menzen_tsumo', name: '门前清自摸和', han: 1 });
  }

  // Situational yaku
  if (ctx.isAfterKongDraw && ctx.winType === 'tsumo') {
    yaku.push({ id: 'rinshan', name: '岭上开花', han: 1 });
  }
  if (ctx.isRobKong) {
    yaku.push({ id: 'chankan', name: '抢杠', han: 1 });
  }
  if (ctx.isLastDraw && !ctx.isAfterKongDraw && ctx.winType === 'tsumo') {
    yaku.push({ id: 'haitei', name: '海底捞月', han: 1 });
  }
  if (ctx.isLastDiscard && ctx.winType === 'ron') {
    yaku.push({ id: 'houtei', name: '河底捞鱼', han: 1 });
  }

  // Pair yakuhai status (used for both Pinfu and Fu)
  const isPairDragon = isDragonTile(pairCode);
  const isPairRoundWind = pairCode === roundWindCode;
  const isPairSeatWind = pairCode === seatWindCode;
  const isPairYakuhai = isPairDragon || isPairRoundWind || isPairSeatWind;

  // Pinfu (平和): closed only, 4 sequences, non-yakuhai pair, ryanmen wait
  const isPinfu =
    isMenzen &&
    chows.length === 4 &&
    !isPairYakuhai &&
    waitType === 'ryanmen';
  if (isPinfu) {
    yaku.push({ id: 'pinfu', name: '平和', han: 1 });
  }

  // Tanyao (断幺九)
  const allSimples = allTiles.every((t) => isSimpleTile(t.code));
  if (allSimples && (isMenzen || kuitan)) {
    yaku.push({ id: 'tanyao', name: '断幺九', han: 1 });
  }

  // Iipeikou / Ryanpeikou (closed only)
  if (isMenzen && chows.length >= 2) {
    const chowFreq = new Map();
    for (const ch of chows) {
      const key = ch.codes.join(',');
      chowFreq.set(key, (chowFreq.get(key) || 0) + 1);
    }
    let identicalPairs = 0;
    for (const cnt of chowFreq.values()) {
      identicalPairs += Math.floor(cnt / 2);
    }
    if (identicalPairs === 2) {
      yaku.push({ id: 'ryanpeikou', name: '两杯口', han: 3 });
    } else if (identicalPairs === 1) {
      yaku.push({ id: 'iipeikou', name: '一杯口', han: 1 });
    }
  }

  // Yakuhai (Dragons, Round Wind, Seat Wind — Double Wind gives 1 + 1 = 2 han)
  for (const m of pongsOrKongs) {
    const code = m.codes[0];
    if (code === '5z') yaku.push({ id: 'yakuhai_haku', name: '役牌·白', han: 1 });
    if (code === '6z') yaku.push({ id: 'yakuhai_hatsu', name: '役牌·发', han: 1 });
    if (code === '7z') yaku.push({ id: 'yakuhai_chun', name: '役牌·中', han: 1 });
    if (code === roundWindCode) {
      yaku.push({ id: 'yakuhai_bakaze', name: `场风·${WIND_CN[code]}`, han: 1 });
    }
    if (code === seatWindCode) {
      yaku.push({ id: 'yakuhai_jikaze', name: `自风·${WIND_CN[code]}`, han: 1 });
    }
  }

  // Shousangen (小三元)
  if (dragonTripletCodes.size === 2 && isPairDragon) {
    yaku.push({ id: 'shousangen', name: '小三元', han: 2 });
  }

  // Toitoi (对对和)
  if (pongsOrKongs.length === 4) {
    yaku.push({ id: 'toitoi', name: '对对和', han: 2 });
  }

  // Sanankou (三暗刻)
  if (concealedTripletOrKongCount === 3) {
    yaku.push({ id: 'sanankou', name: '三暗刻', han: 2 });
  }

  // Sankantsu (三杠子)
  if (kongCount === 3) {
    yaku.push({ id: 'sankantsu', name: '三杠子', han: 2 });
  }

  // Sanshoku Doujun (三色同顺)
  if (chows.length >= 3) {
    const byRank = new Map();
    for (const ch of chows) {
      const startRank = Number(ch.codes[0][0]);
      const suit = ch.codes[0][1];
      if (!byRank.has(startRank)) byRank.set(startRank, new Set());
      byRank.get(startRank).add(suit);
    }
    for (const suits of byRank.values()) {
      if (suits.size === 3) {
        yaku.push({ id: 'sanshoku_doujun', name: '三色同顺', han: isMenzen ? 2 : 1 });
        break;
      }
    }
  }

  // Sanshoku Doukou (三色同刻)
  if (pongsOrKongs.length >= 3) {
    const byRank = new Map();
    for (const pk of pongsOrKongs) {
      const code = pk.codes[0];
      if (!isSuitTile(code)) continue;
      const rank = Number(code[0]);
      const suit = code[1];
      if (!byRank.has(rank)) byRank.set(rank, new Set());
      byRank.get(rank).add(suit);
    }
    for (const suits of byRank.values()) {
      if (suits.size === 3) {
        yaku.push({ id: 'sanshoku_doukou', name: '三色同刻', han: 2 });
        break;
      }
    }
  }

  // Ikkitsuukan / Ittsuu (一气通贯)
  if (chows.length >= 3) {
    const bySuit = { m: new Set(), p: new Set(), s: new Set() };
    for (const ch of chows) {
      const suit = ch.codes[0][1];
      const startRank = Number(ch.codes[0][0]);
      if (suit in bySuit) bySuit[suit].add(startRank);
    }
    if (
      ['m', 'p', 's'].some(
        (su) => bySuit[su].has(1) && bySuit[su].has(4) && bySuit[su].has(7),
      )
    ) {
      yaku.push({ id: 'ittsuu', name: '一气通贯', han: isMenzen ? 2 : 1 });
    }
  }

  // Honroutou / Junchan / Chanta (mutually exclusive)
  const hasHonors = allTiles.some((t) => isHonorTile(t.code));
  const hasTerminals = allTiles.some((t) => isTerminalTile(t.code));
  const allTermOrHonor = allTiles.every((t) => isTerminalOrHonor(t.code));

  if (allTermOrHonor && hasHonors && hasTerminals) {
    yaku.push({ id: 'honroutou', name: '混老头', han: 2 });
  } else if (chows.length >= 1) {
    const everyGroupHasTerminal =
      isTerminalTile(pairCode) &&
      allMelds.every((m) => m.codes.some((c) => isTerminalTile(c)));
    const everyGroupHasTermOrHonor =
      isTerminalOrHonor(pairCode) &&
      allMelds.every((m) => m.codes.some((c) => isTerminalOrHonor(c)));

    if (!hasHonors && everyGroupHasTerminal) {
      yaku.push({ id: 'junchan', name: '纯全带幺九', han: isMenzen ? 3 : 2 });
    } else if (hasHonors && everyGroupHasTermOrHonor) {
      yaku.push({ id: 'chanta', name: '混全带幺九', han: isMenzen ? 2 : 1 });
    }
  }

  // Chinitsu / Honitsu (mutually exclusive)
  const suitsUsed = new Set(allTiles.filter((t) => isSuitTile(t.code)).map((t) => t.code[1]));
  if (suitsUsed.size === 1) {
    if (!hasHonors) {
      yaku.push({ id: 'chinitsu', name: '清一色', han: isMenzen ? 6 : 5 });
    } else {
      yaku.push({ id: 'honitsu', name: '混一色', han: isMenzen ? 3 : 2 });
    }
  }

  // --- 3. Fu Calculation ---
  let fu;
  const fuBreakdown = [];

  if (isPinfu && ctx.winType === 'tsumo') {
    fu = 20;
    fuBreakdown.push({ label: '平和自摸固定', fu: 20 });
  } else if (isPinfu && ctx.winType !== 'tsumo') {
    fu = 30;
    fuBreakdown.push({ label: '副底', fu: 20 }, { label: '门清荣和', fu: 10 });
  } else {
    let rawFu = 20;
    fuBreakdown.push({ label: '副底', fu: 20 });

    if (isMenzen && ctx.winType !== 'tsumo') {
      rawFu += 10;
      fuBreakdown.push({ label: '门清荣和', fu: 10 });
    } else if (ctx.winType === 'tsumo') {
      rawFu += 2;
      fuBreakdown.push({ label: '自摸', fu: 2 });
    }

    for (const m of allMelds) {
      if (m.kind === 'chow') continue;
      const isYaochu = isTerminalOrHonor(m.codes[0]);
      let meldFu = 0;
      if (m.kind === 'pong') {
        meldFu = m.concealed ? (isYaochu ? 8 : 4) : (isYaochu ? 4 : 2);
      } else {
        // kong
        meldFu = m.concealed ? (isYaochu ? 32 : 16) : (isYaochu ? 16 : 8);
      }
      rawFu += meldFu;
      fuBreakdown.push({
        label: `${m.concealed ? '暗' : '明'}${m.kind === 'kong' ? '杠' : '刻'}(${m.codes[0]})`,
        fu: meldFu,
      });
    }

    // Pair fu (WRC 2025: any yakuhai pair, including Double Wind pair, is 2 fu)
    const pairFu = isPairYakuhai ? 2 : 0;
    if (pairFu > 0) {
      rawFu += pairFu;
      fuBreakdown.push({
        label:
          isPairRoundWind && isPairSeatWind
            ? `连风雀头(${pairCode})`
            : `役牌雀头(${pairCode})`,
        fu: pairFu,
      });
    }

    // Wait fu
    if (waitType === 'kanchan' || waitType === 'penchan' || waitType === 'tanki') {
      rawFu += 2;
      const waitLabel =
        waitType === 'kanchan' ? '嵌张听' : waitType === 'penchan' ? '边张听' : '单骑听';
      fuBreakdown.push({ label: waitLabel, fu: 2 });
    }

    // Open Pinfu-shape Ron minimum 30 fu (食平和形荣和)
    if (!isMenzen && ctx.winType !== 'tsumo' && rawFu === 20) {
      rawFu = 30;
      fuBreakdown.push({ label: '副露平和形荣和补至30符', fu: 10 });
    }

    fu = Math.ceil(rawFu / 10) * 10;
  }

  // --- 4. Compare Normal Yaku Score vs WRC Renhou Mangan ---
  const yakuHan = yaku.reduce((acc, item) => acc + item.han, 0);
  const renhouOk = isRenhouEligible(ctx);

  let normalResult = null;
  if (yakuHan >= 1) {
    const totalHan = yakuHan + doraInfo.total;
    const { basePoints, limitName, isKiriage } = calculateBasePoints({
      totalHan,
      fu,
      kiriageMangan,
    });
    const payment = calculatePayments({ basePoints, isDealer, winType: ctx.winType });
    normalResult = {
      shape: 'standard',
      waitType,
      isYakuman: false,
      yakumanMultiplier: 0,
      yaku,
      yakuHan,
      dora: { ...doraInfo },
      totalHan,
      fu,
      fuBreakdown,
      basePoints,
      limitName,
      isKiriage,
      payment,
      pairCode,
      allMelds,
    };
  }

  if (renhouOk) {
    const renhouBase = calculateBasePoints({ isRenhouLimit: true });
    const renhouPayment = calculatePayments({
      basePoints: renhouBase.basePoints,
      isDealer,
      winType: ctx.winType,
    });
    if (!normalResult || renhouPayment.total > normalResult.payment.total) {
      return {
        shape: 'standard',
        waitType,
        isYakuman: false,
        yakumanMultiplier: 0,
        yaku: [{ id: 'renhou', name: '人和', han: 5 }],
        yakuHan: 5,
        dora: { dora: 0, uraDora: 0, akaDora: 0, total: 0 },
        totalHan: 5,
        fu: null,
        fuBreakdown: [],
        basePoints: renhouBase.basePoints,
        limitName: renhouBase.limitName,
        isKiriage: false,
        payment: renhouPayment,
        pairCode,
        allMelds,
      };
    }
  }

  return normalResult;
}

function evaluateChiitoitsuCandidate({ ctx, allTiles, doraInfo, kiriageMangan }) {
  const isDealer = ctx.seat === ctx.state.dealer;
  const yakumanList = [...evaluateBlessingYakuman(ctx)];

  // Tsuuiisou (字一色) can occur with Seven Pairs!
  if (allTiles.every((t) => isHonorTile(t.code))) {
    yakumanList.push({ id: 'tsuuiisou', name: '字一色', yakuman: 1 });
  }

  if (yakumanList.length > 0) {
    const yakumanMultiplier = yakumanList.reduce((acc, y) => acc + y.yakuman, 0);
    const { basePoints, limitName } = calculateBasePoints({ yakumanMultiplier, kiriageMangan });
    const payment = calculatePayments({ basePoints, isDealer, winType: ctx.winType });
    return {
      shape: 'seven_pairs',
      waitType: 'tanki',
      isYakuman: true,
      yakumanMultiplier,
      yaku: yakumanList.map((y) => ({ id: y.id, name: y.name, han: 13, yakuman: y.yakuman })),
      yakuHan: yakumanMultiplier * 13,
      dora: { dora: 0, uraDora: 0, akaDora: 0, total: 0 },
      totalHan: yakumanMultiplier * 13,
      fu: null,
      fuBreakdown: [],
      basePoints,
      limitName,
      isKiriage: false,
      payment,
      pairCode: ctx.winTile.code,
      allMelds: [],
    };
  }

  const yaku = [{ id: 'chiitoitsu', name: '七对子', han: 2 }];

  if (ctx.player.riichi) {
    if (isDoubleRiichiActive(ctx)) {
      yaku.push({ id: 'double_riichi', name: '两立直', han: 2 });
    } else {
      yaku.push({ id: 'riichi', name: '立直', han: 1 });
    }
    if (ctx.player.ippatsu) {
      yaku.push({ id: 'ippatsu', name: '一发', han: 1 });
    }
  }

  if (ctx.winType === 'tsumo') {
    yaku.push({ id: 'menzen_tsumo', name: '门前清自摸和', han: 1 });
  }
  if (ctx.isRobKong) {
    yaku.push({ id: 'chankan', name: '抢杠', han: 1 });
  }
  if (ctx.isLastDraw && !ctx.isAfterKongDraw && ctx.winType === 'tsumo') {
    yaku.push({ id: 'haitei', name: '海底捞月', han: 1 });
  }
  if (ctx.isLastDiscard && ctx.winType === 'ron') {
    yaku.push({ id: 'houtei', name: '河底捞鱼', han: 1 });
  }

  if (allTiles.every((t) => isSimpleTile(t.code))) {
    yaku.push({ id: 'tanyao', name: '断幺九', han: 1 });
  }

  const hasHonors = allTiles.some((t) => isHonorTile(t.code));
  const hasTerminals = allTiles.some((t) => isTerminalTile(t.code));
  if (allTiles.every((t) => isTerminalOrHonor(t.code)) && hasHonors && hasTerminals) {
    yaku.push({ id: 'honroutou', name: '混老头', han: 2 });
  }

  const suitsUsed = new Set(allTiles.filter((t) => isSuitTile(t.code)).map((t) => t.code[1]));
  if (suitsUsed.size === 1) {
    if (!hasHonors) {
      yaku.push({ id: 'chinitsu', name: '清一色', han: 6 });
    } else {
      yaku.push({ id: 'honitsu', name: '混一色', han: 3 });
    }
  }

  const yakuHan = yaku.reduce((acc, item) => acc + item.han, 0);
  const totalHan = yakuHan + doraInfo.total;
  const fu = 25;
  const { basePoints, limitName, isKiriage } = calculateBasePoints({
    totalHan,
    fu,
    kiriageMangan,
  });
  const payment = calculatePayments({ basePoints, isDealer, winType: ctx.winType });

  const normalResult = {
    shape: 'seven_pairs',
    waitType: 'tanki',
    isYakuman: false,
    yakumanMultiplier: 0,
    yaku,
    yakuHan,
    dora: { ...doraInfo },
    totalHan,
    fu,
    fuBreakdown: [{ label: '七对子固定', fu: 25 }],
    basePoints,
    limitName,
    isKiriage,
    payment,
    pairCode: ctx.winTile.code,
    allMelds: [],
  };

  if (isRenhouEligible(ctx)) {
    const renhouBase = calculateBasePoints({ isRenhouLimit: true });
    const renhouPayment = calculatePayments({
      basePoints: renhouBase.basePoints,
      isDealer,
      winType: ctx.winType,
    });
    if (renhouPayment.total > normalResult.payment.total) {
      return {
        ...normalResult,
        yaku: [{ id: 'renhou', name: '人和', han: 5 }],
        yakuHan: 5,
        dora: { dora: 0, uraDora: 0, akaDora: 0, total: 0 },
        totalHan: 5,
        fu: null,
        fuBreakdown: [],
        basePoints: renhouBase.basePoints,
        limitName: renhouBase.limitName,
        isKiriage: false,
        payment: renhouPayment,
      };
    }
  }

  return normalResult;
}

function evaluateKokushiCandidate({ ctx }) {
  const isDealer = ctx.seat === ctx.state.dealer;
  const kokushi = ctx.structural.thirteenOrphans;
  const yakumanList = [
    ...evaluateBlessingYakuman(ctx),
    {
      id: 'kokushi',
      name: kokushi.isThirteenWayWait ? '国士无双（十三面）' : '国士无双',
      yakuman: 1,
      variant: kokushi.isThirteenWayWait ? 'kokushi13' : 'kokushi',
    },
  ];
  const yakumanMultiplier = yakumanList.reduce((acc, y) => acc + y.yakuman, 0);
  const { basePoints, limitName } = calculateBasePoints({ yakumanMultiplier });
  const payment = calculatePayments({ basePoints, isDealer, winType: ctx.winType });

  return {
    shape: 'thirteen_orphans',
    waitType: kokushi.isThirteenWayWait ? 'kokushi13' : 'special',
    isYakuman: true,
    yakumanMultiplier,
    yaku: yakumanList.map((y) => ({ id: y.id, name: y.name, han: 13, yakuman: y.yakuman })),
    yakuHan: yakumanMultiplier * 13,
    dora: { dora: 0, uraDora: 0, akaDora: 0, total: 0 },
    totalHan: yakumanMultiplier * 13,
    fu: null,
    fuBreakdown: [],
    basePoints,
    limitName,
    isKiriage: false,
    payment,
    pairCode: kokushi.pairCode,
    allMelds: [],
  };
}

function isBetterResult(a, b) {
  if (!b) return true;
  if (a.payment.total !== b.payment.total) return a.payment.total > b.payment.total;
  if (a.totalHan !== b.totalHan) return a.totalHan > b.totalHan;
  return (a.fu || 0) > (b.fu || 0);
}

/**
 * Evaluates a winning context and returns the highest-scoring legal WRC 2025
 * interpretation, or `null` if the hand has no valid yaku (无役).
 *
 * IMPORTANT SECURITY NOTE:
 * Call with `{ includeUraDora: false }` during `validateWin` (before win commitment)
 * so hidden ura-dora is NEVER leaked into `legal()` action metadata.
 * Call with `{ includeUraDora: Boolean(ctx.player.riichi) }` during `scoreWin`.
 */
export function evaluateRiichiHand(ctx, opts = {}) {
  const { includeUraDora = false } = opts;
  if (!ctx?.structural?.isWin) return null;

  const allTiles = [
    ...ctx.handTiles,
    ...ctx.melds.flatMap((m) => m.tiles),
  ];

  const kuitan = ctx.config?.kuitan !== false;
  const kiriageMangan = ctx.config?.kiriageMangan !== false;
  const countAkaDora = Boolean(ctx.config?.akaDora && ctx.config.akaDora !== 'none');

  const doraInfo = countHandDora(
    allTiles,
    ctx.doraIndicators || [],
    ctx.uraDoraIndicators || [],
    { includeUraDora, countAkaDora },
  );

  const roundWindCode = WIND_TO_CODE[ctx.state.roundWind] || '1z';
  const seatWindCode = WIND_TO_CODE[ctx.player.seatWind] || '1z';
  const winCode = ctx.winTile.code;

  let best = null;

  // 1. Thirteen Orphans (Kokushi Musou)
  if (ctx.structural.thirteenOrphans) {
    const res = evaluateKokushiCandidate({ ctx });
    if (isBetterResult(res, best)) best = res;
  }

  // 2. Seven Pairs (Chiitoitsu)
  if (ctx.structural.sevenPairs && ctx.melds.length === 0) {
    const res = evaluateChiitoitsuCandidate({
      ctx,
      allTiles,
      doraInfo,
      kiriageMangan,
    });
    if (res && isBetterResult(res, best)) best = res;
  }

  // 3. Standard 4-meld + pair decompositions × every valid winning-group target
  for (const decomp of ctx.structural.standardDecomps) {
    const targets = [];
    if (decomp.pair.code === winCode) {
      targets.push({ kind: 'pair' });
    }
    for (let i = 0; i < decomp.melds.length; i += 1) {
      if (decomp.melds[i].codes.includes(winCode)) {
        targets.push({ kind: 'meld', index: i });
      }
    }

    for (const winTarget of targets) {
      const res = evaluateStandardCandidate({
        ctx,
        decomp,
        winTarget,
        allTiles,
        doraInfo,
        roundWindCode,
        seatWindCode,
        kuitan,
        kiriageMangan,
      });
      if (res && isBetterResult(res, best)) best = res;
    }
  }

  if (!best) return null;

  return {
    shape: best.shape,
    waitType: best.waitType,
    isYakuman: best.isYakuman,
    yakumanMultiplier: best.yakumanMultiplier,
    yaku: best.yaku,
    yakuNames: best.yaku.map((y) => y.name),
    yakuHan: best.yakuHan,
    dora: best.dora,
    totalHan: best.totalHan,
    fu: best.fu,
    fuBreakdown: best.fuBreakdown,
    basePoints: best.basePoints,
    limitName: best.limitName,
    isKiriage: best.isKiriage,
    payment: best.payment,
    pairCode: best.pairCode,
  };
}

/**
 * Checks whether a Riichi player's proposed Ankan on `code` strictly preserves
 * the hand's wait structure (no okuri-kan / decomposition change per WRC rules):
 * `code` must appear exclusively as a fixed triplet in EVERY winning decomposition
 * across all waiting tiles (never as a sequence element or pair).
 */
export function isRiichiAnkanStructurePreserved(player, code, structOpts) {
  const waits = findWaits(player.hand, player.melds, structOpts);
  if (waits.length === 0) return false;

  for (const w of waits) {
    const candidateHand = [...player.hand, { code: w.code }];
    const res = checkWin(candidateHand, player.melds, {
      ...structOpts,
      winCode: w.code,
    });
    if (res.sevenPairs || res.thirteenOrphans) return false;
    if (res.standardDecomps.length === 0) return false;

    for (const d of res.standardDecomps) {
      if (d.pair.code === code) return false;
      const usedInChow = d.melds.some(
        (m) => m.type === 'chow' && m.codes.includes(code),
      );
      if (usedInChow) return false;
      const hasTriplet = d.melds.some(
        (m) => m.type === 'pong' && m.codes[0] === code,
      );
      if (!hasTriplet) return false;
    }
  }

  return true;
}

/**
 * Returns WRC 2025 Pao (包牌/责任拂) liability entries for a winning Yakuman hand.
 * Under WRC 2025 (Pages 5–6), Pao applies to:
 * - Daisangen (大三元): 3rd dragon meld fed by opponent Pong / Open Kong
 * - Daisuushii (大四喜): 4th wind meld fed by opponent Pong / Open Kong
 * - Suukantsu (四杠子): 4th kong fed by opponent Open Kong
 * Liability applies STRICTLY to the fed yakuman itself, never to other stacked yakuman.
 */
export function getActivePaoObligations(seat, evalRes, variantState) {
  if (!evalRes?.isYakuman || !variantState?.pao) return [];
  const obligations = [];
  const yakuIds = new Set(evalRes.yaku.map((y) => y.id));

  if (yakuIds.has('daisangen')) {
    const feeder = variantState.pao.daisangen?.[seat];
    if (Number.isInteger(feeder) && feeder !== seat) {
      obligations.push({ yakuId: 'daisangen', yakuName: '大三元', feederSeat: feeder });
    }
  }
  if (yakuIds.has('daisuushii')) {
    const feeder = variantState.pao.daisuushii?.[seat];
    if (Number.isInteger(feeder) && feeder !== seat) {
      obligations.push({ yakuId: 'daisuushii', yakuName: '大四喜', feederSeat: feeder });
    }
  }
  if (yakuIds.has('suukantsu')) {
    const feeder = variantState.pao.suukantsu?.[seat];
    if (Number.isInteger(feeder) && feeder !== seat) {
      obligations.push({ yakuId: 'suukantsu', yakuName: '四杠子', feederSeat: feeder });
    }
  }

  return obligations;
}
