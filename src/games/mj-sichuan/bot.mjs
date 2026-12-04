/**
 * Sichuan Chengdu Bloody Battle Mahjong (mj-sichuan)
 * Declarative Bot contract, variant-visible scalar signals, numeric intelligence
 * mapping, zero-leak tactical bot, and action evaluator.
 *
 * Strictly consumes ONLY sanitized `observe(state, seat)` views and `legalActions`.
 * Never reads live wall, RNG, or other seats' concealed hands. 100% deterministic.
 */

import {
  tileCodeToIndex,
  isTerminalTile,
  isSimpleTile,
  isSuitTile,
  checkWin,
  estimateShanten,
  countVisibleTiles,
  calculateUkeire,
} from '../mahjong-core/index.mjs';

import {
  SICHUAN_CODES_27,
  countRoots,
  evaluateSichuanHand,
  normalizeSichuanEvalConfig,
} from './rules.mjs';

export const SICHUAN_EVALUATOR_VERSION = 'mj-sichuan-utility-v1';

/**
 * Authoritative Bot contract exposed to UI, strategy validator, and guardrails.
 * Every signal key strictly matches `extractSichuanSignals()` output keys.
 */
export const BOT_CONTRACT = Object.freeze({
  signals: Object.freeze([
    'shanten',
    'isTenpai',
    'canWin',
    'canClaim',
    'canKong',
    'wallRemaining',
    'handCount',
    'meldCount',
    'isMenzen',
    'isDealer',
    'score',
    'scoreLead',
    'legalCount',
    'voidTileCount',
    'isHuaZhuRisk',
    'activeOpponents',
    'wonSeatsCount',
    'rootCount',
    'maxSuitRatio',
    'pairCount',
    'kongNetIncome',
    'setupStage',
    'winActionMaxFan',
  ]),
  actions: Object.freeze([
    'swap_pick',
    'ding_que',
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
    shanten: '向听数',
    isTenpai: '已打缺听牌',
    canWin: '可胡牌',
    canClaim: '可碰/明杠',
    canKong: '可开杠',
    wallRemaining: '余牌数',
    handCount: '手牌张数',
    meldCount: '副露数',
    isMenzen: '门清状态',
    isDealer: '庄家标记',
    score: '当前积分',
    scoreLead: '分差领先',
    legalCount: '合法动作数',
    voidTileCount: '缺门余张',
    isHuaZhuRisk: '花猪风险',
    activeOpponents: '在场对手数',
    wonSeatsCount: '已胡人数',
    rootCount: '本席根数',
    maxSuitRatio: '清一色纯度',
    pairCount: '手牌对子数',
    kongNetIncome: '刮风下雨净收支',
    setupStage: '对局阶段',
    winActionMaxFan: '可胡最高番',
  }),
  actionLabels: Object.freeze({
    swap_pick: '换三张选牌',
    ding_que: '定缺选花色',
    tsumo: '自摸胡牌',
    ron: '点炮/抢杠胡',
    discard: '打出牌张',
    pong: '碰牌',
    kong: '明杠（直杠）',
    ankan: '暗杠（下雨）',
    kakan: '补杠（巴杠）',
    pass: '过',
  }),
});

const UKEIRE_CANDIDATE_LIMITS = Object.freeze([0, 0, 0, 3, 5, 7, 9, 11, 13, 14, 14]);
const TWO_PLY_CANDIDATE_LIMITS = Object.freeze([0, 0, 0, 0, 0, 2, 2, 3, 4, 6, 8]);
const WAIT_EVAL_LIMITS = Object.freeze([0, 0, 0, 0, 0, 4, 6, 9, 14, 20, 27]);
const SEARCH_BUDGETS = Object.freeze([0, 1, 2, 4, 6, 10, 14, 22, 32, 48, 64]);

function parseCanonicalLevel(raw) {
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    return Math.max(1, Math.min(10, raw));
  }
  if (typeof raw === 'string') {
    const s = raw.trim().toLowerCase();
    if (s === 'easy' || s === 'novice' || s === 'low') return 2;
    if (s === 'normal' || s === 'medium' || s === 'default') return 5;
    if (s === 'hard' || s === 'strong' || s === 'high') return 8;
    if (s === 'expert' || s === 'master' || s === 'max') return 10;
    if (/^-?\d+(\.\d+)?$/.test(s)) {
      const n = Number(s);
      if (Number.isFinite(n)) return Math.max(1, Math.min(10, n));
    }
    return 5;
  }
  return 5;
}

/**
 * Normalizes authoritative integer levels (`1..10`, where `1` is lowest and `10` is highest),
 * named string tiers (`'easy' | 'normal' | 'hard' | 'expert'`), or strategy profile objects
 * `{ intelligence, level, aggression, defense, callTendency, maxCandidates }` onto a single
 * unambiguous, strictly monotonic `1..10` -> `[0, 1]` scale and real search/tactical budgets.
 *
 * Out-of-range numbers are clamped monotonically to `[1, 10]` so no value ever changes scale
 * or drops non-monotonically (e.g., `1` is always lowest and never treated as 100%).
 */
export function normalizeIntelligence(level = 5) {
  let rawLevel = 5;
  let overrides = null;

  if (typeof level === 'object' && level !== null) {
    overrides = level;
    if (level.intelligence !== undefined && level.intelligence !== null) {
      rawLevel = parseCanonicalLevel(level.intelligence);
    } else if (level.level !== undefined && level.level !== null) {
      rawLevel = parseCanonicalLevel(level.level);
    } else if (level.difficulty !== undefined && level.difficulty !== null) {
      rawLevel = parseCanonicalLevel(level.difficulty);
    }
  } else if (level !== undefined && level !== null) {
    rawLevel = parseCanonicalLevel(level);
  }

  const intelligenceLevel = Math.max(1, Math.min(10, rawLevel));
  const roundedLevel = Math.max(1, Math.min(10, Math.round(intelligenceLevel)));
  const intel = Number(((intelligenceLevel - 1) / 9).toFixed(4));
  const tier =
    intelligenceLevel <= 3
      ? 'easy'
      : intelligenceLevel <= 6
        ? 'normal'
        : intelligenceLevel < 10
          ? 'hard'
          : 'expert';

  const baseProfile = {
    intelligenceLevel,
    intel,
    tier,
    useConnectivity: intelligenceLevel >= 4,
    useUkeire: intelligenceLevel >= 3,
    ukeireWeight:
      intelligenceLevel < 3 ? 0 : Number((0.6 + intel * 2.4).toFixed(4)),
    highFanWeight:
      intelligenceLevel < 4
        ? 0
        : Number((((intelligenceLevel - 3) / 7) * 1.6).toFixed(4)),
    defenseWeight:
      intelligenceLevel < 4
        ? 0
        : Number((((intelligenceLevel - 3) / 7) * 1.6).toFixed(4)),
    waitFanWeight:
      intelligenceLevel < 5
        ? 0
        : Number((((intelligenceLevel - 4) / 6) * 1.5).toFixed(4)),
    callDiscipline: intel,
    aggression: Number((0.35 + intel * 0.45).toFixed(4)),
    defense: intelligenceLevel < 4 ? 0 : intel,
    callTendency: Number((0.85 - intel * 0.4).toFixed(4)),
    ukeireCandidateLimit: UKEIRE_CANDIDATE_LIMITS[roundedLevel],
    lookaheadDepth: intelligenceLevel <= 2 ? 0 : intelligenceLevel <= 6 ? 1 : 2,
    twoPlyCandidates: TWO_PLY_CANDIDATE_LIMITS[roundedLevel],
    waitEvalLimit: WAIT_EVAL_LIMITS[roundedLevel],
    searchBudget: SEARCH_BUDGETS[roundedLevel],
  };

  if (overrides) {
    if (typeof overrides.aggression === 'number' && Number.isFinite(overrides.aggression)) {
      baseProfile.aggression = Math.max(0, Math.min(1, overrides.aggression));
    }
    if (typeof overrides.defense === 'number' && Number.isFinite(overrides.defense)) {
      baseProfile.defense = Math.max(0, Math.min(1, overrides.defense));
      baseProfile.defenseWeight = Number((baseProfile.defense * 1.6).toFixed(4));
    }
    if (typeof overrides.callTendency === 'number' && Number.isFinite(overrides.callTendency)) {
      baseProfile.callTendency = Math.max(0, Math.min(1, overrides.callTendency));
    }
    if (Number.isInteger(overrides.maxCandidates) && overrides.maxCandidates > 0) {
      baseProfile.ukeireCandidateLimit = Math.min(
        baseProfile.ukeireCandidateLimit,
        overrides.maxCandidates,
      );
      baseProfile.twoPlyCandidates = Math.min(
        baseProfile.twoPlyCandidates,
        overrides.maxCandidates,
      );
    }
  }

  return baseProfile;
}

function getConcealedFromView(view) {
  const hand = Array.isArray(view?.hand) ? view.hand : [];
  return view?.drawnTile ? [...hand, view.drawnTile] : [...hand];
}

function getSelfPlayer(view) {
  if (view?.viewerSeat === null || view?.viewerSeat === undefined) return null;
  return Array.isArray(view?.players) ? view.players[view.viewerSeat] || null : null;
}

function getAllowedCodesForSeat(voidSuit) {
  if (!voidSuit) return SICHUAN_CODES_27;
  return SICHUAN_CODES_27.filter((c) => c[1] !== voidSuit);
}

function countPairsExcludingVoid(tiles, voidSuit) {
  const counts = Object.create(null);
  for (const t of tiles) {
    if (voidSuit && t.suit === voidSuit) continue;
    counts[t.code] = (counts[t.code] || 0) + 1;
  }
  let pairs = 0;
  for (const cnt of Object.values(counts)) {
    pairs += Math.floor(cnt / 2);
  }
  return pairs;
}

function computeSuitStats(tiles, melds = [], voidSuit = null) {
  const suitCounts = { m: 0, p: 0, s: 0 };
  let total = 0;
  for (const t of tiles) {
    if (t.suit in suitCounts) {
      suitCounts[t.suit] += 1;
      total += 1;
    }
  }
  for (const m of melds) {
    for (const t of m.tiles || []) {
      if (t.suit in suitCounts) {
        suitCounts[t.suit] += 1;
        total += 1;
      }
    }
  }
  let bestSuit = null;
  let bestCount = 0;
  for (const su of ['m', 'p', 's']) {
    if (su === voidSuit) continue;
    if (suitCounts[su] > bestCount) {
      bestCount = suitCounts[su];
      bestSuit = su;
    }
  }
  return {
    suitCounts,
    total,
    dominantSuit: bestSuit,
    maxSuitRatio: total > 0 ? Number((bestCount / total).toFixed(4)) : 0,
  };
}

function computeSichuanShanten(allTiles, openMeldCount, voidSuit) {
  if (allTiles.length === 0) return 8;
  const voidCount = voidSuit ? allTiles.filter((t) => t.suit === voidSuit).length : 0;
  const baseShanten = estimateShanten(allTiles, openMeldCount, {
    allowSevenPairs: true,
    strictSevenPairs: false,
    allowThirteenOrphans: false,
    allowedCodes: getAllowedCodesForSeat(voidSuit),
  });
  if (voidCount > 0) {
    return Math.max(1, baseShanten + voidCount);
  }
  return baseShanten;
}

/**
 * Extracts flat scalar signals for declarative Bot rules (`signals(stateView, legalActions)`).
 * Strictly zero-leak: reads only `stateView` and `legalActions`.
 */
export function extractSichuanSignals(stateView, legalActions = []) {
  const actions = Array.isArray(legalActions) ? legalActions : [];
  const allTiles = getConcealedFromView(stateView);
  const selfPlayer = getSelfPlayer(stateView);
  const melds = selfPlayer?.melds || [];
  const openMeldCount = melds.length;
  const voidSuit = selfPlayer?.voidSuit || null;
  const voidTileCount = voidSuit
    ? allTiles.filter((t) => t.suit === voidSuit).length
    : 0;

  const shanten = computeSichuanShanten(allTiles, openMeldCount, voidSuit);
  const isTenpai = voidTileCount === 0 && shanten <= 0 ? 1 : 0;

  const players = Array.isArray(stateView?.players) ? stateView.players : [];
  const selfScore = selfPlayer ? Number(selfPlayer.score) : 0;
  const otherPlayers = players.filter((p) => p.seat !== stateView?.viewerSeat);
  const maxOppScore =
    otherPlayers.length > 0 ? Math.max(...otherPlayers.map((p) => Number(p.score))) : 0;
  const activeOpponents = otherPlayers.filter((p) => p.active).length;
  const wonSeatsCount = players.filter((p) => p.won).length;

  const rootCount = countRoots(allTiles, melds);
  const { maxSuitRatio } = computeSuitStats(allTiles, melds, voidSuit);
  const pairCount = countPairsExcludingVoid(allTiles, voidSuit);

  const kongNetIncome =
    stateView?.viewerSeat !== null &&
    stateView?.viewerSeat !== undefined &&
    Array.isArray(stateView?.sichuan?.kongNetBySeat)
      ? Number(stateView.sichuan.kongNetBySeat[stateView.viewerSeat] ?? 0)
      : 0;

  let setupStage = 0;
  if (stateView?.phase === 'ended') setupStage = 3;
  else if (stateView?.setupPhaseId === 'swap_three') setupStage = 1;
  else if (stateView?.setupPhaseId === 'ding_que') setupStage = 2;

  let winActionMaxFan = 0;
  for (const act of actions) {
    if (act.type === 'tsumo' || act.type === 'ron') {
      const f = Number(act.cappedFan ?? act.fan ?? act.winDetails?.cappedFan ?? 0);
      if (f > winActionMaxFan) winActionMaxFan = f;
    }
  }

  return {
    shanten,
    isTenpai,
    canWin: actions.some((a) => a.type === 'tsumo' || a.type === 'ron') ? 1 : 0,
    canClaim: actions.some((a) => a.type === 'pong' || a.type === 'kong') ? 1 : 0,
    canKong: actions.some((a) => a.type === 'kong' || a.type === 'ankan' || a.type === 'kakan') ? 1 : 0,
    wallRemaining: Number(stateView?.wallRemaining ?? 0),
    handCount: allTiles.length,
    meldCount: openMeldCount,
    isMenzen: selfPlayer?.isMenzen ? 1 : 0,
    isDealer:
      stateView?.viewerSeat !== null && stateView?.viewerSeat === stateView?.dealer ? 1 : 0,
    score: selfScore,
    scoreLead: selfScore - maxOppScore,
    legalCount: actions.length,
    voidTileCount,
    isHuaZhuRisk: voidSuit && voidTileCount > 0 ? 1 : 0,
    activeOpponents,
    wonSeatsCount,
    rootCount,
    maxSuitRatio,
    pairCount,
    kongNetIncome,
    setupStage,
    winActionMaxFan,
  };
}

function evaluateSuitStrengthFull(tiles, suit) {
  const sTiles = tiles.filter((t) => t.suit === suit);
  const count = sTiles.length;
  const ranks = new Array(10).fill(0);
  for (const t of sTiles) ranks[t.rank] += 1;

  let pairs = 0;
  let triplets = 0;
  let roots = 0;
  let adjLinks = 0;
  for (let r = 1; r <= 9; r += 1) {
    if (ranks[r] === 2) pairs += 1;
    else if (ranks[r] === 3) triplets += 1;
    else if (ranks[r] >= 4) roots += 1;
    if (r <= 8 && ranks[r] > 0 && ranks[r + 1] > 0) adjLinks += 1;
  }
  return count * 3.2 + pairs * 2.4 + triplets * 4.5 + roots * 7.0 + adjLinks * 1.6;
}

function evaluateTileConnectivity(tiles, targetTile) {
  let conn = 0;
  for (const t of tiles) {
    if (t.id === targetTile.id || t.suit !== targetTile.suit) continue;
    const diff = Math.abs(t.rank - targetTile.rank);
    if (diff === 0) conn += 3.5;
    else if (isSuitTile(targetTile.code) && diff === 1) conn += 2.2;
    else if (isSuitTile(targetTile.code) && diff === 2) conn += 0.9;
  }
  return conn;
}

function computeSichuanDiscardSafety(view, tile, visibleCounts) {
  const selfSeat = view?.viewerSeat;
  const players = Array.isArray(view?.players) ? view.players : [];
  const wallRem = Number(view?.wallRemaining ?? 55);
  let safety = 0;

  for (const opp of players) {
    if (opp.seat === selfSeat || !opp.active) continue;
    const openThreat = (opp.melds?.length || 0) >= 2 || wallRem <= 20;

    // 1. Tile matches opponent's public voidSuit -> 100% safe against this opponent!
    if (opp.voidSuit && opp.voidSuit === tile.suit) {
      safety += openThreat ? 14 : 6;
      continue;
    }

    // 2. Genbutsu (already discarded by this opponent)
    const inOppDiscards = (opp.discardLog || []).some((d) => d.code === tile.code);
    if (inOppDiscards) {
      safety += openThreat ? 8 : 3;
      continue;
    }

    // 3. Threatening open-meld opponent + live middle tile in non-void suit
    if (openThreat) {
      const idx = tileCodeToIndex(tile.code);
      const vis = idx >= 0 ? visibleCounts[idx] : 0;
      if (vis >= 3) {
        safety += 5;
      } else if (tile.rank >= 3 && tile.rank <= 7) {
        safety -= (opp.melds?.length || 0) >= 2 ? 9 : 4;
      } else if (isTerminalTile(tile.code)) {
        safety += 2;
      }
    }
  }

  return safety;
}

function buildBotContext(stateView, profile) {
  const allTiles = getConcealedFromView(stateView);
  const selfPlayer = getSelfPlayer(stateView);
  const melds = selfPlayer?.melds || [];
  const openMeldCount = melds.length;
  const voidSuit = selfPlayer?.voidSuit || null;
  const voidTileCount = voidSuit
    ? allTiles.filter((t) => t.suit === voidSuit).length
    : 0;
  const visibleCounts = countVisibleTiles(stateView);
  const shantenOpts = {
    allowSevenPairs: true,
    strictSevenPairs: false,
    allowThirteenOrphans: false,
    allowedCodes: getAllowedCodesForSeat(voidSuit),
  };
  const baseShanten = computeSichuanShanten(allTiles, openMeldCount, voidSuit);
  const suitStats = computeSuitStats(allTiles, melds, voidSuit);
  const pairCount = countPairsExcludingVoid(allTiles, voidSuit);
  const wallRemaining = Number(stateView?.wallRemaining ?? 55);
  const evalConfig = normalizeSichuanEvalConfig(stateView?.sichuan?.options);
  const menQingEnabled = evalConfig.menQingZhongZhang;
  const activeOpponents = (stateView?.players || []).filter(
    (p) => p.active && p.seat !== stateView?.viewerSeat,
  ).length;

  return {
    profile,
    allTiles,
    selfPlayer,
    melds,
    openMeldCount,
    voidSuit,
    voidTileCount,
    visibleCounts,
    shantenOpts,
    baseShanten,
    suitStats,
    pairCount,
    wallRemaining,
    evalConfig,
    menQingEnabled,
    activeOpponents,
    discardAnalysis: null,
    searchStats: {
      ukeireEvaluated: 0,
      waitsEvaluated: 0,
    },
  };
}

function prepareDiscardSearchPlan(legalActions, ctx) {
  const {
    profile,
    allTiles,
    melds,
    openMeldCount,
    voidSuit,
    visibleCounts,
    shantenOpts,
    suitStats,
    pairCount,
    evalConfig,
    searchStats,
  } = ctx;

  const byCode = new Map();
  for (const act of legalActions) {
    if (act.type !== 'discard' || !act.tile) continue;
    if (voidSuit && act.tile.suit === voidSuit) continue;
    if (byCode.has(act.tile.code)) continue;
    const remaining = allTiles.filter((t) => t.id !== act.tile.id);
    const postShanten = computeSichuanShanten(remaining, openMeldCount, voidSuit);
    byCode.set(act.tile.code, {
      code: act.tile.code,
      remaining,
      postShanten,
      uke: null,
      waitValue: 0,
      twoPlyBonus: 0,
    });
  }

  if (byCode.size === 0) {
    ctx.discardAnalysis = byCode;
    return byCode;
  }

  const ordered = [...byCode.values()].sort((a, b) => {
    if (a.postShanten !== b.postShanten) return a.postShanten - b.postShanten;
    return a.code < b.code ? -1 : a.code > b.code ? 1 : 0;
  });

  // 1-ply visible ukeire search bounded by `profile.ukeireCandidateLimit`
  if (profile.useUkeire && profile.ukeireCandidateLimit > 0) {
    const limit = Math.min(profile.ukeireCandidateLimit, ordered.length);
    for (let i = 0; i < limit; i += 1) {
      const entry = ordered[i];
      entry.uke = calculateUkeire(entry.remaining, openMeldCount, visibleCounts, shantenOpts);
      searchStats.ukeireEvaluated += 1;
    }
  }

  // 2-ply / Tenpai exact Sichuan wait-fan lookahead bounded by `twoPlyCandidates` & `waitEvalLimit`
  if (profile.twoPlyCandidates > 0 && profile.waitEvalLimit > 0) {
    const deepRanked = ordered
      .filter((e) => e.uke && e.uke.effectiveCodes.length > 0 && e.postShanten <= 1)
      .sort((a, b) => {
        if (a.postShanten !== b.postShanten) return a.postShanten - b.postShanten;
        const uDiff = (b.uke?.totalRemaining || 0) - (a.uke?.totalRemaining || 0);
        if (uDiff !== 0) return uDiff;
        return a.code < b.code ? -1 : a.code > b.code ? 1 : 0;
      });

    const deepLimit = Math.min(profile.twoPlyCandidates, deepRanked.length);
    for (let i = 0; i < deepLimit; i += 1) {
      const entry = deepRanked[i];
      const sortedWaits = [...entry.uke.effectiveCodes].sort((a, b) => {
        if (b.remaining !== a.remaining) return b.remaining - a.remaining;
        return a.code < b.code ? -1 : a.code > b.code ? 1 : 0;
      });

      if (entry.postShanten === 0) {
        const waitSlice = sortedWaits.slice(0, profile.waitEvalLimit);
        let waitValue = 0;
        for (const w of waitSlice) {
          const fakeTile = {
            id: -1,
            code: w.code,
            suit: w.code[1],
            rank: Number(w.code[0]),
            red: false,
          };
          const candHand = [...entry.remaining, fakeTile];
          const structural = checkWin(candHand, melds, {
            allowSevenPairs: true,
            strictSevenPairs: false,
            allowThirteenOrphans: false,
            winCode: w.code,
          });
          const ev = evaluateSichuanHand({
            handTiles: candHand,
            melds,
            structural,
            winType: 'ron',
            config: evalConfig,
          });
          searchStats.waitsEvaluated += 1;
          if (ev) {
            waitValue += w.remaining * (1 + ev.cappedFan * 0.75);
          }
        }
        entry.waitValue = waitValue;
      } else if (entry.postShanten === 1 && profile.lookaheadDepth >= 2) {
        const probeSlice = sortedWaits.slice(0, Math.min(profile.waitEvalLimit, 8));
        let twoPlyBonus = 0;
        for (const w of probeSlice) {
          const copiesInHand = entry.remaining.filter((t) => t.code === w.code).length;
          let stepVal = 0.6;
          if (copiesInHand >= 3) stepVal += 1.2; // completes a 4-of-a-kind 根
          if (suitStats.dominantSuit && w.code[1] === suitStats.dominantSuit && suitStats.maxSuitRatio >= 0.68) {
            stepVal += 0.9; // advances 清一色
          }
          if (openMeldCount === 0 && pairCount >= 4 && copiesInHand === 1) {
            stepVal += 0.8; // advances 七对
          }
          twoPlyBonus += w.remaining * stepVal;
          searchStats.waitsEvaluated += 1;
        }
        entry.twoPlyBonus = twoPlyBonus;
      }
    }
  }

  ctx.discardAnalysis = byCode;
  return byCode;
}

/**
 * Scores a single legal Sichuan action given the sanitized observation and intelligence profile.
 */
export function scoreSichuanAction(view, action, ctx) {
  const {
    profile,
    allTiles,
    melds,
    openMeldCount,
    voidSuit,
    visibleCounts,
    shantenOpts,
    baseShanten,
    suitStats,
    pairCount,
    wallRemaining,
    menQingEnabled,
  } = ctx;

  // 1. Always take winning actions (prefer higher fan if multiple)
  if (action.type === 'tsumo' || action.type === 'ron') {
    const fanBonus = Number(action.cappedFan ?? action.winDetails?.cappedFan ?? 0) * 20;
    return 1000 + fanBonus;
  }

  // 2. Ding Que (定缺)
  if (action.type === 'ding_que') {
    const rawCount = allTiles.filter((t) => t.suit === action.suit).length;
    if (!profile.useConnectivity) {
      // Low intelligence: raw tile count only
      return 100 - rawCount * 10;
    }
    const strength = evaluateSuitStrengthFull(allTiles, action.suit);
    return 120 - strength;
  }

  // 3. Swap Three (换三张)
  if (action.type === 'swap_pick') {
    const rawCount = allTiles.filter((t) => t.suit === action.suit).length;
    if (!profile.useConnectivity) {
      // Low intelligence: shed from shortest eligible suit without connectivity preservation
      return 100 - rawCount * 8 - (action.tile?.rank || 5) * 0.2;
    }
    const suitStrength = evaluateSuitStrengthFull(allTiles, action.suit);
    const tileConn = evaluateTileConnectivity(allTiles, action.tile);
    const terminalBonus = isTerminalTile(action.tile.code) ? 2.5 : 0;
    return 120 - suitStrength * 1.8 - tileConn * 4.0 + terminalBonus;
  }

  // 4. Discard evaluation
  if (action.type === 'discard') {
    const tile = action.tile;
    const remaining = allTiles.filter((t) => t.id !== tile.id);
    let score = 0;

    // 4a. Shed void suit tiles first to avoid 花猪
    if (voidSuit && tile.suit === voidSuit) {
      const urgency = wallRemaining <= 16 ? 290 : 230;
      score += urgency;
      if (profile.defenseWeight > 0) {
        score += computeSichuanDiscardSafety(view, tile, visibleCounts) * profile.defenseWeight * 0.6;
      }
      return score;
    }

    // 4b. Core shanten efficiency (dominant over higher-shanten raw ukeire volume)
    const cached = ctx.discardAnalysis?.get(tile.code) || null;
    const postShanten = cached
      ? cached.postShanten
      : computeSichuanShanten(remaining, openMeldCount, voidSuit);
    score -= postShanten * 68;

    // 4c. Visible-adjusted ukeire & wait-fan / 2-ply lookahead (bounded by intelligence 1..10 budget)
    // Discount ukeire by postShanten because 1+/2+-shanten hands naturally have far more
    // advancement tiles (~25-55) than a tenpai hand's direct winning waits (~2-10).
    if (profile.useUkeire) {
      const uke = cached
        ? cached.uke
        : calculateUkeire(remaining, openMeldCount, visibleCounts, shantenOpts);
      if (uke) {
        const ukeShantenScale = postShanten <= 0 ? 1 : postShanten === 1 ? 0.3 : 0.18;
        score += uke.totalRemaining * profile.ukeireWeight * ukeShantenScale;
      }
    }
    if (cached && profile.waitFanWeight > 0) {
      if (cached.waitValue > 0) {
        score += cached.waitValue * profile.waitFanWeight;
      }
      if (cached.twoPlyBonus > 0) {
        score += cached.twoPlyBonus * profile.waitFanWeight * 0.2;
      }
    }

    // 4d. Sichuan high-fan value shaping (清一色 / 保根 / 七对 / 中张)
    if (profile.highFanWeight > 0) {
      const copiesInHand = allTiles.filter((t) => t.code === tile.code).length;
      const copiesInMelds = melds.reduce(
        (acc, m) => acc + (m.tiles || []).filter((t) => t.code === tile.code).length,
        0,
      );
      if (copiesInHand + copiesInMelds >= 4) {
        // Protect 4-of-a-kind 根 (+1 番)
        score -= 18 * profile.highFanWeight;
      }

      // Qingyise (清一色) shaping when >= 68% of tiles belong to one non-void suit
      if (suitStats.dominantSuit && suitStats.maxSuitRatio >= 0.68) {
        if (tile.suit !== suitStats.dominantSuit) {
          score += 18 * profile.highFanWeight;
        } else {
          score -= 10 * profile.highFanWeight;
        }
      }

      // Seven Pairs (七对) protection when closed with >= 4 pairs
      if (openMeldCount === 0 && pairCount >= 4) {
        if (copiesInHand === 1) score += 12 * profile.highFanWeight;
        else if (copiesInHand === 2) score -= 14 * profile.highFanWeight;
      }

      // Slight Zhongzhang (中张) preference when enabled
      if (menQingEnabled && isTerminalTile(tile.code)) {
        score += 3 * profile.highFanWeight;
      } else if (isSimpleTile(tile.code) && tile.rank >= 4 && tile.rank <= 6) {
        score -= 1.5;
      }
    } else {
      // Low intelligence: simple terminal-shedding tie-breaker
      if (isTerminalTile(tile.code)) score += 2;
    }

    // 4e. Sichuan defense (opponent void-suit safety + open-meld danger + late-wall 查叫 push)
    if (profile.defenseWeight > 0) {
      const safety = computeSichuanDiscardSafety(view, tile, visibleCounts);
      const mult = postShanten >= 1 ? 1.3 : 0.45;
      score += safety * profile.defenseWeight * mult;

      // Late-wall 查叫 urgency: strongly hold tenpai
      if (wallRemaining <= 14 && postShanten <= 0) {
        score += 24 * profile.defenseWeight;
      }
    }

    return score;
  }

  // 5. Pass
  if (action.type === 'pass') {
    return 12;
  }

  // 6. Kongs (Ankan / Kakan / Open Kong)
  if (action.type === 'ankan' || action.type === 'kakan' || action.type === 'kong') {
    if (voidSuit && action.code?.[1] === voidSuit) return -200;
    const immediateGain = Number(action.immediateGain ?? 2);

    if (profile.intelligenceLevel <= 3) {
      // Low intelligence (1..3) eagerly declares any legal kong
      return 160 + immediateGain * 10;
    }

    let score = 95 + immediateGain * 14 + 18 * profile.highFanWeight;

    // Late-wall risk: un-tenpai kong risks 退税 + 杠上炮呼叫转移
    if (wallRemaining <= 10 && baseShanten >= 2) {
      score -= 110 * profile.defenseWeight;
    }

    // Kakan rob-kong risk against menacing open-meld opponents
    if (action.type === 'kakan' && wallRemaining <= 18) {
      const menacingOpps = (view?.players || []).filter(
        (p) => p.seat !== view?.viewerSeat && p.active && (p.melds?.length || 0) >= 2 && p.voidSuit !== action.code?.[1],
      ).length;
      if (menacingOpps > 0 && baseShanten >= 1) {
        score -= menacingOpps * 45 * profile.defenseWeight;
      }
    }

    // Open Kong breaks Seven Pairs & Menzen if hand is already 5+ pairs closed
    if (action.type === 'kong' && openMeldCount === 0 && pairCount >= 5) {
      score -= 140 * profile.highFanWeight;
    }

    return score;
  }

  // 7. Pong
  if (action.type === 'pong') {
    if (voidSuit && action.code?.[1] === voidSuit) return -200;

    const usedSet = new Set(action.tileIds || []);
    const afterHand = allTiles.filter((t) => !usedSet.has(t.id));
    const nextOpenCount = openMeldCount + 1;

    let bestPostShanten = 8;
    const seen = new Set();
    for (const t of afterHand) {
      if (seen.has(t.code)) continue;
      seen.add(t.code);
      const rem = afterHand.filter((x) => x.id !== t.id);
      const sh = computeSichuanShanten(rem, nextOpenCount, voidSuit);
      if (sh < bestPostShanten) bestPostShanten = sh;
    }

    const improvement = baseShanten - bestPostShanten;

    // Low intelligence (1..3) calls Pong eagerly whenever shanten doesn't worsen
    if (profile.intelligenceLevel <= 3) {
      return improvement >= 0 ? 40 + improvement * 24 : -10;
    }

    // High intelligence protects Seven Pairs (七对 / 龙七对) when closed with >= 5 pairs
    if (openMeldCount === 0 && pairCount >= 5) {
      return -40 * profile.highFanWeight;
    }

    if (improvement <= 0) {
      // Only call shanten-neutral Pong if committing to Qingyise
      const isQingyisePush =
        suitStats.dominantSuit === action.code?.[1] && suitStats.maxSuitRatio >= 0.72;
      if (!isQingyisePush) return -25;
      return 16 * profile.highFanWeight;
    }

    let callScore = 18 + improvement * 32 * profile.callTendency;

    // Protect Menzen (+1 番) early unless pushing Qingyise or reaching Tenpai
    if (openMeldCount === 0 && menQingEnabled && bestPostShanten > 0 && wallRemaining > 22) {
      const isQingyisePush =
        suitStats.dominantSuit === action.code?.[1] && suitStats.maxSuitRatio >= 0.72;
      if (!isQingyisePush) {
        callScore -= 28 * profile.highFanWeight;
      }
    }

    // Extra urgency to reach Tenpai late in wall to avoid 查叫
    if (bestPostShanten <= 0 && wallRemaining <= 16) {
      callScore += 28 * profile.defenseWeight;
    }

    return callScore;
  }

  return 0;
}

function scoreAllSichuanActions(stateView, legalActions, profile) {
  const ctx = buildBotContext(stateView, profile);
  prepareDiscardSearchPlan(legalActions, ctx);
  const scored = legalActions.map((action) => ({
    action,
    score: scoreSichuanAction(stateView, action, ctx),
  }));

  scored.sort((a, b) => {
    if (Math.abs(b.score - a.score) > 1e-9) return b.score - a.score;
    return a.action.id < b.action.id ? -1 : a.action.id > b.action.id ? 1 : 0;
  });

  return { scored, ctx };
}

/**
 * Runs the deterministic zero-leak Sichuan bot and returns its chosen action ID
 * together with the resolved `1..10` profile and actual search-budget execution stats.
 */
export function analyzeSichuanBotDecision(stateView, legalActions, level = 5) {
  if (!Array.isArray(legalActions) || legalActions.length === 0) {
    throw new Error('mj-sichuan bot received empty legalActions');
  }
  const profile = normalizeIntelligence(level);
  if (legalActions.length === 1) {
    return {
      actionId: legalActions[0].id,
      profile,
      searchStats: { ukeireEvaluated: 0, waitsEvaluated: 0 },
    };
  }
  const { scored, ctx } = scoreAllSichuanActions(stateView, legalActions, profile);
  return {
    actionId: scored[0].action.id,
    profile,
    searchStats: { ...ctx.searchStats },
  };
}

/**
 * Deterministic zero-leak Sichuan Mahjong bot (`bot(stateView, legalActions, level)`).
 * Accepts authoritative integer levels `1..10`, profile objects `{ intelligence: 1..10 }`,
 * or named tiers `'easy' | 'normal' | 'hard' | 'expert'`.
 */
export function chooseSichuanBotAction(stateView, legalActions, level = 5) {
  return analyzeSichuanBotDecision(stateView, legalActions, level).actionId;
}

/**
 * Evaluates all legal Sichuan actions on a consistent `[0, 1]` expected-utility scale.
 * Both normal and empty-candidate branches report stable `evaluatorVersion` and `version`.
 */
export function evaluateSichuanActions(stateView, legalActions = [], budget = {}) {
  if (!Array.isArray(legalActions) || legalActions.length === 0) {
    return {
      metric: 'expected_utility',
      calibrated: false,
      evaluatorVersion: SICHUAN_EVALUATOR_VERSION,
      version: SICHUAN_EVALUATOR_VERSION,
      samples: 0,
      values: {},
      bestAction: null,
    };
  }

  const safeBudget = budget && typeof budget === 'object' ? budget : {};
  const levelArg =
    safeBudget.intelligence !== undefined && safeBudget.intelligence !== null
      ? { ...safeBudget, intelligence: safeBudget.intelligence }
      : safeBudget.level !== undefined && safeBudget.level !== null
        ? { ...safeBudget, level: safeBudget.level }
        : { ...safeBudget, intelligence: 8 };
  const profile = normalizeIntelligence(levelArg);
  const { scored } = scoreAllSichuanActions(stateView, legalActions, profile);

  const values = {};
  const top = scored[0].score;
  const scale = 60;

  for (const { action, score } of scored) {
    if (action.type === 'tsumo' || action.type === 'ron') {
      values[action.id] = 0.98;
    } else {
      const diff = (score - top) / scale;
      const baseUtil = Math.max(0.05, Math.min(0.85, 0.5 + score / 420));
      const rel = 1 / (1 + Math.exp(-diff));
      values[action.id] = Number(
        Math.max(0.01, Math.min(0.95, baseUtil * 0.5 + rel * 0.5)).toFixed(4),
      );
    }
  }

  return {
    metric: 'expected_utility',
    calibrated: false,
    evaluatorVersion: SICHUAN_EVALUATOR_VERSION,
    version: SICHUAN_EVALUATOR_VERSION,
    samples: legalActions.length,
    values,
    bestAction: scored[0].action.id,
  };
}
