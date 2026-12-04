/**
 * Changsha Mahjong (`mj-changsha`) authoritative rules, hand evaluation,
 * opening-hu detection, big-win exemptions, and bird-tile (扎鸟) settlement.
 *
 * Strictly 108 suited tiles (万/筒/条, no winds, no dragons, no wildcards).
 * Distinct from Hunan Red Dragon (`mj-hunan`): allows Chow, enforces 2/5/8 pair
 * on Pinghu with Big-Win exemptions, supports opening small wins (起手小胡)
 * that score immediately while continuing play, Jiangjianghu (将将胡) non-standard
 * win shape, multi-Ron (一炮多响), and configurable bird tiles (扎鸟).
 */

import {
  PLAYABLE_SUITS,
  is258Tile,
  detectSevenPairs,
} from '../mahjong-core/index.mjs';

/**
 * Safe table options exposed to UI / match-creation guards.
 * Never exposes `wallSpec`, `seed`, `deal`, `dice`, `tileSet`, or `initialScores`.
 */
export const PUBLIC_OPTIONS = Object.freeze([
  'enableOpeningHu',
  'birdCount',
  'birdMode',
  'birdRule',
  'multiWinMode',
  'basePoint',
  'enableHaiDi',
  'enablePassWinLock',
]);

export const DEFAULT_CHANGSHA_OPTIONS = Object.freeze({
  enableOpeningHu: true,
  birdCount: 2,
  birdMode: 'add', // 'add' | 'double'
  birdRule: 'seat_order', // 'seat_order' | '159'
  multiWinMode: 'all', // 'all' | 'head_bump'
  basePoint: 1,
  enableHaiDi: true,
  enablePassWinLock: true,
});

export const OPENING_HU_LABELS = Object.freeze({
  dasixi: '大四喜',
  banbanhu: '板板胡',
  queyise: '缺一色',
  liuliushun: '六六顺',
});

export const WIN_PATTERN_LABELS = Object.freeze({
  pinghu: '平胡',
  jiangjianghu: '将将胡',
  pengpenghu: '碰碰胡',
  qingyise: '清一色',
  qixiaodui: '七小对',
  haohua_qixiaodui: '豪华七小对',
  shuang_haohua_qixiaodui: '双豪华七小对',
  san_haohua_qixiaodui: '三豪华七小对',
  quanqiuren: '全求人',
  gangshangkaihua: '杠上开花',
  gangshangpao: '杠上炮',
  qiangganghu: '抢杠胡',
  haidilaoyue: '海底捞月',
  haidipao: '海底炮',
});

export const RULE_SUMMARY = Object.freeze({
  id: 'mj-changsha',
  title: '长沙麻将',
  region: '湖南长沙（经典 108 张地方桌规）',
  seats: 4,
  tileCount: 108,
  deck: '万、筒、条各 1–9 四张共 108 张；无风牌、无箭牌、无花牌、无红中赖子',
  melds: '允许吃（下家）、碰、明杠、暗杠、补杠（补张式开杠，触发杠上开花/杠上炮/抢杠胡）',
  openingHu:
    '默认开启起手小胡（大四喜、板板胡、缺一色、六六顺）；申报后按小胡自摸即时向三家收分，牌局不结束并继续由庄家行牌',
  pairRule: '平胡必须二、五、八作将；大胡豁免二五八将限制',
  bigWins:
    '碰碰胡、将将胡（全 2/5/8 无需常规面子）、清一色、七小对（含豪华/双豪华/三豪华）、全求人、杠上开花、杠上炮、抢杠胡、海底捞月、海底炮',
  multiWin: '默认支持一炮多响（通炮），放炮者分别向每位胡牌者结算；桌规可切换头跳截胡',
  birds:
    '胡牌后从牌墙前端翻鸟（默认 2 张，可配 0..6 张）；支持方位数鸟（单胡以赢家为 1、通炮以放炮者为 1）或 159 中鸟，以及加分鸟（+2/鸟）或翻倍鸟（×2^鸟）',
  scoring:
    '平胡点炮 1/2 分、自摸 2/3 分；大胡每项 6/7 分并可叠加（庄家参与每家 +1 底分）',
  sources: [
    'https://52bjd.59w.com/help/srmajiang_inc.html',
  ],
});

function codeOf(tile) {
  return typeof tile === 'string' ? tile : tile?.code;
}

/**
 * Validates and merges safe per-match table options into `state.config`.
 */
export function resolveChangshaConfig(options = {}, base = {}) {
  const opts = options && typeof options === 'object' ? options : {};

  const enableOpeningHu =
    opts.enableOpeningHu === undefined
      ? DEFAULT_CHANGSHA_OPTIONS.enableOpeningHu
      : Boolean(opts.enableOpeningHu);

  let birdCount = DEFAULT_CHANGSHA_OPTIONS.birdCount;
  if (opts.birdCount !== undefined) {
    if (!Number.isInteger(opts.birdCount) || opts.birdCount < 0 || opts.birdCount > 6) {
      throw new RangeError(
        `mj-changsha invalid birdCount: expected integer 0..6, got ${String(opts.birdCount)}`,
      );
    }
    birdCount = opts.birdCount;
  }

  let birdMode = DEFAULT_CHANGSHA_OPTIONS.birdMode;
  if (opts.birdMode !== undefined) {
    if (opts.birdMode !== 'add' && opts.birdMode !== 'double') {
      throw new RangeError(
        `mj-changsha invalid birdMode: expected 'add' | 'double', got ${String(opts.birdMode)}`,
      );
    }
    birdMode = opts.birdMode;
  }

  let birdRule = DEFAULT_CHANGSHA_OPTIONS.birdRule;
  if (opts.birdRule !== undefined) {
    if (opts.birdRule !== 'seat_order' && opts.birdRule !== '159') {
      throw new RangeError(
        `mj-changsha invalid birdRule: expected 'seat_order' | '159', got ${String(opts.birdRule)}`,
      );
    }
    birdRule = opts.birdRule;
  }

  let multiWinMode = DEFAULT_CHANGSHA_OPTIONS.multiWinMode;
  if (opts.multiWinMode !== undefined) {
    if (opts.multiWinMode !== 'all' && opts.multiWinMode !== 'head_bump') {
      throw new RangeError(
        `mj-changsha invalid multiWinMode: expected 'all' | 'head_bump', got ${String(opts.multiWinMode)}`,
      );
    }
    multiWinMode = opts.multiWinMode;
  }

  let basePoint = DEFAULT_CHANGSHA_OPTIONS.basePoint;
  if (opts.basePoint !== undefined) {
    if (!Number.isInteger(opts.basePoint) || opts.basePoint < 1 || opts.basePoint > 100) {
      throw new RangeError(
        `mj-changsha invalid basePoint: expected integer 1..100, got ${String(opts.basePoint)}`,
      );
    }
    basePoint = opts.basePoint;
  }

  const enableHaiDi =
    opts.enableHaiDi === undefined
      ? DEFAULT_CHANGSHA_OPTIONS.enableHaiDi
      : Boolean(opts.enableHaiDi);

  const enablePassWinLock =
    opts.enablePassWinLock === undefined
      ? DEFAULT_CHANGSHA_OPTIONS.enablePassWinLock
      : Boolean(opts.enablePassWinLock);

  return {
    ...base,
    tileSet: '108',
    deadWallSize: 0,
    initialDoraCount: 0,
    kanDoraTiming: 'none',
    autoReplaceFlowers: false,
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
    continueAfterWin: false,
    allowSevenPairs: false, // Evaluated via customWinShapes for full compatibility
    strictSevenPairs: false,
    allowThirteenOrphans: false,
    require258Pair: false, // Conditionally enforced in validateWin (Pinghu only)
    wildTileCodes: [],
    minWallForKong: 1,
    maxTableKongs: 16,
    enableOpeningHu,
    birdCount,
    birdMode,
    birdRule,
    multiWinMode,
    basePoint,
    enableHaiDi,
    enablePassWinLock,
  };
}

/**
 * Detects classic Changsha opening small-win (起手小胡) patterns on a dealt hand:
 * - 大四喜 (`dasixi`): four identical tiles (1 unit per distinct quad)
 * - 板板胡 (`banbanhu`): zero 2/5/8 tiles in the entire opening hand (1 unit)
 * - 缺一色 (`queyise`): missing at least one suit among 万/筒/条 (1 unit)
 * - 六六顺 (`liuliushun`): two or more distinct exact triplets (count === 3,
 *   not double-counting quads already counted as 大四喜; 1 unit per pair of triplets)
 */
export function detectOpeningHuPatterns(tiles) {
  const list = Array.isArray(tiles) ? tiles : [];
  if (list.length < 13) {
    return {
      eligible: false,
      units: 0,
      patterns: [],
      patternLabels: [],
      details: { quadCount: 0, tripletCount: 0, missingSuitCount: 0 },
    };
  }

  const codeCounts = new Map();
  const suitCounts = { m: 0, p: 0, s: 0 };
  let has258 = false;

  for (const t of list) {
    const code = codeOf(t);
    if (!code) continue;
    codeCounts.set(code, (codeCounts.get(code) || 0) + 1);
    const suit = code[1];
    if (suit in suitCounts) suitCounts[suit] += 1;
    if (is258Tile(code)) has258 = true;
  }

  let quadCount = 0;
  let exactTripletCount = 0;
  for (const cnt of codeCounts.values()) {
    if (cnt === 4) quadCount += 1;
    else if (cnt === 3) exactTripletCount += 1;
  }

  const missingSuits = PLAYABLE_SUITS.filter((su) => suitCounts[su] === 0);
  const patterns = [];
  const patternLabels = [];
  let units = 0;

  if (quadCount > 0) {
    units += quadCount;
    patterns.push('dasixi');
    patternLabels.push(
      quadCount > 1 ? `${OPENING_HU_LABELS.dasixi}×${quadCount}` : OPENING_HU_LABELS.dasixi,
    );
  }

  if (!has258) {
    units += 1;
    patterns.push('banbanhu');
    patternLabels.push(OPENING_HU_LABELS.banbanhu);
  }

  if (missingSuits.length > 0) {
    units += 1;
    patterns.push('queyise');
    patternLabels.push(OPENING_HU_LABELS.queyise);
  }

  const liuUnits = Math.floor(exactTripletCount / 2);
  if (liuUnits > 0) {
    units += liuUnits;
    patterns.push('liuliushun');
    patternLabels.push(
      liuUnits > 1
        ? `${OPENING_HU_LABELS.liuliushun}×${liuUnits}`
        : OPENING_HU_LABELS.liuliushun,
    );
  }

  return {
    eligible: units > 0,
    units,
    patterns,
    patternLabels,
    details: {
      quadCount,
      tripletCount: exactTripletCount,
      missingSuitCount: missingSuits.length,
    },
  };
}

/**
 * Computes zero-sum instant score deltas for an opening small-win claim.
 * Scored as a Pinghu self-draw per unit: each non-claiming seat pays
 * `2 * basePoint` (+ `basePoint` if either claimer or payer is dealer).
 */
export function computeOpeningHuSettlement(claimerSeat, units, dealer, basePoint = 1) {
  const deltas = [0, 0, 0, 0];
  if (!Number.isInteger(units) || units <= 0) return deltas;

  for (let s = 0; s < 4; s += 1) {
    if (s === claimerSeat) continue;
    const dealerExtra = s === dealer || claimerSeat === dealer ? basePoint : 0;
    const pay = (2 * basePoint + dealerExtra) * units;
    deltas[s] -= pay;
    deltas[claimerSeat] += pay;
  }

  return deltas;
}

/**
 * Custom structural win shapes for Changsha Mahjong:
 * 1. 将将胡 (`jiangjianghu`): all concealed + exposed tiles are 2/5/8 (no standard melds needed).
 * 2. 七小对 (`seven_pairs`): closed 14-tile seven pairs allowing quads (豪华/双豪华/三豪华七小对).
 */
export function detectChangshaCustomShapes({ handTiles, melds = [], counts }) {
  const openMeldCount = Array.isArray(melds) ? melds.length : 0;
  const expectedHandLen = (4 - openMeldCount) * 3 + 2;
  if (!Array.isArray(handTiles) || handTiles.length !== expectedHandLen) {
    return [];
  }

  const shapes = [];

  // 1. 将将胡: every tile in hand and exposed melds is 2, 5, or 8
  let all258 = handTiles.length > 0;
  if (all258) {
    for (const t of handTiles) {
      const c = codeOf(t);
      if (!c || !is258Tile(c)) {
        all258 = false;
        break;
      }
    }
  }
  if (all258 && openMeldCount > 0) {
    for (const m of melds) {
      if (!Array.isArray(m?.tiles) || m.tiles.length === 0) {
        all258 = false;
        break;
      }
      if (m.type === 'chow') {
        all258 = false;
        break;
      }
      for (const t of m.tiles) {
        const c = codeOf(t);
        if (!c || !is258Tile(c)) {
          all258 = false;
          break;
        }
      }
      if (!all258) break;
    }
  }
  if (all258) {
    shapes.push({ shape: 'jiangjianghu', label: WIN_PATTERN_LABELS.jiangjianghu });
  }

  // 2. 七小对 (and 豪华/双豪华/三豪华七小对)
  if (openMeldCount === 0 && handTiles.length === 14 && Array.isArray(counts)) {
    const sp = detectSevenPairs(counts, 0, { strictDistinctPairs: false });
    if (sp) {
      const label =
        sp.quadCount >= 3
          ? WIN_PATTERN_LABELS.san_haohua_qixiaodui
          : sp.quadCount === 2
            ? WIN_PATTERN_LABELS.shuang_haohua_qixiaodui
            : sp.quadCount === 1
              ? WIN_PATTERN_LABELS.haohua_qixiaodui
              : WIN_PATTERN_LABELS.qixiaodui;
      shapes.push({
        shape: 'seven_pairs',
        label,
        pairs: sp.pairs,
        quadCount: sp.quadCount,
      });
    }
  }

  return shapes;
}

/**
 * Checks whether all tiles in hand + melds belong to a single suited color (清一色).
 */
export function isPureOneSuit(handTiles, melds = []) {
  let suit = null;
  for (const t of handTiles) {
    const c = codeOf(t);
    if (!c) return false;
    const s = c[1];
    if (s !== 'm' && s !== 'p' && s !== 's') return false;
    if (suit === null) suit = s;
    else if (suit !== s) return false;
  }
  for (const m of melds) {
    if (!Array.isArray(m?.tiles)) continue;
    for (const t of m.tiles) {
      const c = codeOf(t);
      if (!c) return false;
      const s = c[1];
      if (suit === null) suit = s;
      else if (suit !== s) return false;
    }
  }
  return suit !== null;
}

/**
 * Validates whether a structurally complete hand is a legal Changsha win,
 * classifying all applicable Big Wins (大胡, exempt from 2/5/8 pair) vs Pinghu
 * (平胡, requires a 2/5/8 pair).
 */
export function evaluateChangshaWin(ctx) {
  const {
    config = DEFAULT_CHANGSHA_OPTIONS,
    winType,
    winTile,
    handTiles = [],
    melds = [],
    structural,
    passedWinTiles = [],
    isAfterKongDraw = false,
    isAfterKongDiscard = false,
    isRobKong = false,
    isLastDraw = false,
    isLastDiscard = false,
  } = ctx;

  if (!structural || !structural.isWin) {
    return { ok: false, reason: '未成胡牌型' };
  }

  // Pass-win lock (过水不胡) within the same turn cycle on Ron
  if (
    winType === 'ron' &&
    config.enablePassWinLock !== false &&
    Array.isArray(passedWinTiles) &&
    winTile?.code &&
    passedWinTiles.includes(winTile.code)
  ) {
    return { ok: false, reason: '过水不胡：本巡已过该胡牌张' };
  }

  const patterns = [];
  let bigWinUnits = 0;

  // 1. 将将胡
  const isJiangJiangHu = structural.customShapes.some((s) => s.shape === 'jiangjianghu');
  if (isJiangJiangHu) {
    patterns.push('jiangjianghu');
    bigWinUnits += 1;
  }

  // 2. 七小对 / 豪华七小对 / 双豪华 / 三豪华
  const sevenPairsInfo =
    structural.sevenPairs ||
    structural.customShapes.find((s) => s.shape === 'seven_pairs') ||
    null;
  if (sevenPairsInfo) {
    const q = sevenPairsInfo.quadCount || 0;
    if (q >= 3) {
      patterns.push('san_haohua_qixiaodui');
      bigWinUnits += 4;
    } else if (q === 2) {
      patterns.push('shuang_haohua_qixiaodui');
      bigWinUnits += 3;
    } else if (q === 1) {
      patterns.push('haohua_qixiaodui');
      bigWinUnits += 2;
    } else {
      patterns.push('qixiaodui');
      bigWinUnits += 1;
    }
  }

  // 3. 碰碰胡 (no chow melds, standard decomposition of all triplets + pair)
  const hasNoChowMeld = melds.every((m) => m.type !== 'chow');
  const isPengPengHu =
    hasNoChowMeld &&
    structural.standardDecomps.some((d) => d.melds.every((m) => m.type === 'pong'));
  if (isPengPengHu) {
    patterns.push('pengpenghu');
    bigWinUnits += 1;
  }

  // 4. 清一色 (all tiles share one suit)
  const isQingYiSe = isPureOneSuit(handTiles, melds);
  if (isQingYiSe) {
    patterns.push('qingyise');
    bigWinUnits += 1;
  }

  // 5. 全求人 (4 open non-concealed-kong melds + single wait won on discard/rob-kong)
  const isQuanQiuRen =
    melds.length === 4 &&
    melds.every((m) => m.type !== 'concealed_kong') &&
    handTiles.length === 2 &&
    structural.standardDecomps.length > 0 &&
    (winType === 'ron' || winType === 'rob_kong');
  if (isQuanQiuRen) {
    patterns.push('quanqiuren');
    bigWinUnits += 1;
  }

  // 6. 杠上开花 / 杠上炮 / 抢杠胡
  if (isAfterKongDraw && winType === 'tsumo') {
    patterns.push('gangshangkaihua');
    bigWinUnits += 1;
  }
  if (isAfterKongDiscard && winType === 'ron') {
    patterns.push('gangshangpao');
    bigWinUnits += 1;
  }
  if (isRobKong) {
    patterns.push('qiangganghu');
    bigWinUnits += 1;
  }

  // 7. 海底捞月 / 海底炮
  if (config.enableHaiDi !== false) {
    if (isLastDraw && winType === 'tsumo') {
      patterns.push('haidilaoyue');
      bigWinUnits += 1;
    }
    if (isLastDiscard && winType === 'ron') {
      patterns.push('haidipao');
      bigWinUnits += 1;
    }
  }

  const pairCodes258 = [
    ...new Set(
      structural.standardDecomps
        .filter((d) => d.has258Pair)
        .map((d) => d.pair.code),
    ),
  ];
  const has258Pair = pairCodes258.length > 0;

  // Big Wins bypass 2/5/8 pair requirement
  if (bigWinUnits > 0) {
    return {
      ok: true,
      details: {
        isBigWin: true,
        bigWinUnits,
        patterns,
        patternLabels: patterns.map((p) => WIN_PATTERN_LABELS[p] || p),
        has258Pair,
        pairCodes258,
        bypasses258Pair: !has258Pair,
      },
    };
  }

  // Pinghu strictly requires a 2/5/8 pair
  if (!has258Pair) {
    return {
      ok: false,
      reason: '长沙平胡需以二、五、八作将（大胡可免将）',
      details: {
        isBigWin: false,
        bigWinUnits: 0,
        has258Pair: false,
      },
    };
  }

  return {
    ok: true,
    details: {
      isBigWin: false,
      bigWinUnits: 0,
      patterns: ['pinghu'],
      patternLabels: [WIN_PATTERN_LABELS.pinghu],
      has258Pair: true,
      pairCodes258,
      bypasses258Pair: false,
    },
  };
}

/**
 * Computes final win & bird-tile (扎鸟) settlement for single win or multi-Ron (一炮多响).
 * Strictly zero-sum across all 4 seats.
 */
export function computeWinAndBirdSettlement(scoreCtx) {
  const {
    state,
    config,
    winners,
    winType,
    winTile,
    fromSeat,
    remainingWall = [],
  } = scoreCtx;

  const basePoint = config.basePoint ?? DEFAULT_CHANGSHA_OPTIONS.basePoint;
  const birdCount = config.birdCount ?? DEFAULT_CHANGSHA_OPTIONS.birdCount;
  const birdMode = config.birdMode || DEFAULT_CHANGSHA_OPTIONS.birdMode;
  const birdRule = config.birdRule || DEFAULT_CHANGSHA_OPTIONS.birdRule;
  const dealer = state.dealer;

  // Select revealed bird tiles without mutating wall (preserves physical tile conservation)
  let rawBirds = [];
  let birdSource = 'disabled';
  if (birdCount > 0) {
    if (remainingWall.length > 0) {
      rawBirds = remainingWall
        .slice(0, Math.min(birdCount, remainingWall.length))
        .map((t) => ({ ...t }));
      birdSource = 'wall';
    } else if (winTile) {
      // Wall exhausted on 海底 win: use the final winning tile as the single bird tile
      rawBirds = [{ ...winTile }];
      birdSource = 'last_tile';
    }
  }

  const anchorSeat = winners.length === 1 ? winners[0].seat : fromSeat;
  const birds = rawBirds.map((tile) => {
    const offset = (tile.rank - 1) % 4;
    const targetSeat = (anchorSeat + offset) % 4;
    const is159 = tile.rank === 1 || tile.rank === 5 || tile.rank === 9;
    return {
      tile,
      offset,
      targetSeat,
      is159,
    };
  });

  const totalDeltas = [0, 0, 0, 0];
  const baseDeltas = [0, 0, 0, 0];
  const birdDeltas = [0, 0, 0, 0];
  const transfers = [];
  const winnerSummaries = [];

  for (const w of winners) {
    const details = w.validationDetails || evaluateChangshaWin(w).details || {
      isBigWin: false,
      bigWinUnits: 0,
      patterns: ['pinghu'],
      patternLabels: ['平胡'],
    };

    const payers =
      winType === 'tsumo'
        ? [0, 1, 2, 3].filter((s) => s !== w.seat)
        : [fromSeat];

    let winnerBaseTotal = 0;
    let winnerBirdTotal = 0;
    let winnerHitTotal = 0;

    for (const payer of payers) {
      const dealerExtra = w.seat === dealer || payer === dealer ? basePoint : 0;
      const basePay = details.isBigWin
        ? 6 * details.bigWinUnits * basePoint + dealerExtra
        : (winType === 'tsumo' ? 2 : 1) * basePoint + dealerExtra;

      const matchedBirds =
        birdRule === '159'
          ? birds.filter((b) => b.is159)
          : birds.filter((b) => b.targetSeat === w.seat || b.targetSeat === payer);

      const hits = matchedBirds.length;
      let totalPay = basePay;
      let birdExtra = 0;

      if (hits > 0) {
        if (birdMode === 'double') {
          totalPay = basePay * (2 ** hits);
          birdExtra = totalPay - basePay;
        } else {
          birdExtra = hits * 2 * basePoint;
          totalPay = basePay + birdExtra;
        }
      }

      baseDeltas[payer] -= basePay;
      baseDeltas[w.seat] += basePay;
      birdDeltas[payer] -= birdExtra;
      birdDeltas[w.seat] += birdExtra;
      totalDeltas[payer] -= totalPay;
      totalDeltas[w.seat] += totalPay;

      winnerBaseTotal += basePay;
      winnerBirdTotal += birdExtra;
      winnerHitTotal += hits;

      transfers.push({
        winner: w.seat,
        payer,
        basePay,
        birdHits: hits,
        birdExtra,
        totalPay,
      });
    }

    winnerSummaries.push({
      seat: w.seat,
      winTile: w.winTile.code,
      isBigWin: Boolean(details.isBigWin),
      bigWinUnits: details.bigWinUnits || 0,
      patterns: [...(details.patterns || ['pinghu'])],
      patternLabels: [...(details.patternLabels || ['平胡'])],
      bypasses258Pair: Boolean(details.bypasses258Pair),
      baseGain: winnerBaseTotal,
      birdGain: winnerBirdTotal,
      birdHits: winnerHitTotal,
      totalGain: winnerBaseTotal + winnerBirdTotal,
    });
  }

  const winLabel =
    winType === 'tsumo'
      ? '自摸'
      : winType === 'rob_kong'
        ? '抢杠胡'
        : winners.length > 1
          ? '一炮多响'
          : '点炮胡';

  const winnerText = winnerSummaries
    .map((ws) => `${ws.seat}号位（${ws.patternLabels.join('+')}）`)
    .join('、');

  const birdText =
    birds.length > 0
      ? `；扎鸟${birds.length}张（${birdRule === '159' ? '159中鸟' : '方位数鸟'}/${birdMode === 'double' ? '翻倍' : '加分'}）`
      : '；无扎鸟';

  return {
    scoreDeltas: totalDeltas,
    reason: `${winLabel}：${winnerText}${birdText}`,
    winners: winners.map((w) => w.seat),
    breakdown: {
      winType,
      fromSeat,
      dealer,
      basePoint,
      birdRule,
      birdMode,
      birdCount,
      birdSource,
      birdAnchorSeat: anchorSeat,
      birds,
      baseDeltas,
      birdDeltas,
      transfers,
      winners: winnerSummaries,
    },
  };
}
