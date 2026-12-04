/**
 * Riichi-specific zero-leak signals, action metadata enricher, botContract,
 * monotonic integer 1..10 Bot with explicit search budgets, and versioned
 * action evaluator for `mj-riichi`.
 *
 * Security invariant:
 * - `extractRiichiSignals`, `chooseRiichiBotAction`, and `evaluateRiichiActions`
 *   consume ONLY sanitized `stateView` and `legalActions`.
 * - `enrichRiichiLegalActions` consumes ONLY `state.players[seat]` (self) and
 *   publicly revealed table data (discards, open/public melds, revealed dora,
 *   riichi status, round wind). Never reads opponents' concealed hands, live
 *   wall, rinshan, or hidden dora/ura-dora.
 * - 100% deterministic (never calls Math.random() or Date.now()).
 */

import {
  TILE_CODES_34,
  tileCodeToIndex,
  isSuitTile,
  isHonorTile,
  isTerminalTile,
  isSimpleTile,
  nextDoraCode,
  estimateShanten,
  countVisibleTiles,
  calculateUkeire,
} from '../mahjong-core/index.mjs';

import { WIND_TO_CODE } from './scoring.mjs';

export const RIICHI_SIGNAL_LABELS = Object.freeze({
  shanten: '当前向听数（-1=和牌，0=听牌）',
  isTenpai: '是否听牌（0/1）',
  canWin: '是否可立即自摸或荣和（0/1）',
  canRiichi: '是否可宣告立直（0/1）',
  canClaim: '是否可吃/碰/明杠（0/1）',
  isRiichi: '己方是否已立直（0/1）',
  isFuriten: '己方是否振听（0/1）',
  riichiSticks: '场上供托立直棒数量',
  honba: '当前本场数',
  doraCount: '己方手牌与副露中的宝牌及赤宝牌总数',
  akaDoraCount: '己方手牌与副露中的赤宝牌数',
  yakuhaiPairOrTriplet: '己方役牌对子或刻子组数（三元/场风/自风）',
  opponentRiichiCount: '对手已立直人数',
  safeDiscardCount: '当前合法切牌中对立直对手绝对安全（现物）张数',
  wallRemaining: '牌山剩余可摸张数',
  isMenzen: '己方是否门清（0/1）',
  isDealer: '己方是否为庄家（0/1）',
  meldCount: '己方副露与杠子数',
  score: '己方当前点数',
  scoreLead: '己方领先最高分对手的分差',
  legalCount: '当前合法动作数',
});

export const RIICHI_ACTION_LABELS = Object.freeze({
  tsumo: '自摸和牌',
  ron: '荣和 / 抢杠和',
  riichi: '宣告立直并切牌',
  discard: '打出指定手牌',
  pong: '碰牌',
  chow: '吃牌',
  kong: '明杠（大明杠）',
  ankan: '暗杠',
  kakan: '加杠（补杠）',
  pass: '过（放弃鸣牌或荣和）',
  kyuushu_kyuuhai: '九种九牌流局（仅开启途中流局桌规）',
});

export const RIICHI_EVALUATOR_VERSION = 'mj-riichi-eval-v2.0.0';
export const RIICHI_BOT_MIN_LEVEL = 1;
export const RIICHI_BOT_MAX_LEVEL = 10;

export const RIICHI_BOT_CONTRACT = Object.freeze({
  signals: Object.freeze(Object.keys(RIICHI_SIGNAL_LABELS)),
  actions: Object.freeze(Object.keys(RIICHI_ACTION_LABELS)),
  signalLabels: RIICHI_SIGNAL_LABELS,
  actionLabels: RIICHI_ACTION_LABELS,
  levelRange: Object.freeze({ min: RIICHI_BOT_MIN_LEVEL, max: RIICHI_BOT_MAX_LEVEL }),
  evaluatorVersion: RIICHI_EVALUATOR_VERSION,
});

const RIICHI_SHANTEN_OPTS = Object.freeze({
  allowSevenPairs: true,
  strictSevenPairs: true,
  allowThirteenOrphans: true,
  wildCodes: [],
  allowedCodes: TILE_CODES_34,
});

/**
 * Strictly monotonic integer 1..10 Bot strength & search-budget table.
 * Authoritative API `level` and Bot `profile.intelligence` use integer 1..10
 * (1 = lowest / shallow heuristic, 10 = highest / full ukeire + lookahead + defense).
 */
export const RIICHI_BOT_LEVEL_TABLE = Object.freeze([
  null, // 1-indexed (levels 1..10)
  Object.freeze({
    intelligenceLevel: 1,
    intelligence: 0,
    tier: 'easy',
    searchDepth: 0,
    candidateLimit: 0,
    lookaheadWidth: 0,
    evaluationBudget: 20,
    useUkeire: false,
    ukeireWeight: 0,
    shantenWeight: 24,
    defenseWeight: 0,
    sujiAwareness: false,
    kabeAwareness: false,
    doraWeight: 0.15,
    yakuDiscipline: 0,
    furitenAvoidance: false,
    aggression: 0.4,
    callTendency: 0.78,
    riichiTendency: 0.65,
  }),
  Object.freeze({
    intelligenceLevel: 2,
    intelligence: Number((1 / 9).toFixed(4)),
    tier: 'easy',
    searchDepth: 1,
    candidateLimit: 2,
    lookaheadWidth: 0,
    evaluationBudget: 32,
    useUkeire: true,
    ukeireWeight: 0.45,
    shantenWeight: 26.5,
    defenseWeight: 0,
    sujiAwareness: false,
    kabeAwareness: false,
    doraWeight: 0.32,
    yakuDiscipline: Number((1 / 9).toFixed(4)),
    furitenAvoidance: false,
    aggression: 0.44,
    callTendency: 0.75,
    riichiTendency: 0.69,
  }),
  Object.freeze({
    intelligenceLevel: 3,
    intelligence: Number((2 / 9).toFixed(4)),
    tier: 'easy',
    searchDepth: 1,
    candidateLimit: 4,
    lookaheadWidth: 0,
    evaluationBudget: 46,
    useUkeire: true,
    ukeireWeight: 0.75,
    shantenWeight: 29,
    defenseWeight: 0.18,
    sujiAwareness: false,
    kabeAwareness: false,
    doraWeight: 0.5,
    yakuDiscipline: Number((2 / 9).toFixed(4)),
    furitenAvoidance: false,
    aggression: 0.49,
    callTendency: 0.71,
    riichiTendency: 0.73,
  }),
  Object.freeze({
    intelligenceLevel: 4,
    intelligence: Number((3 / 9).toFixed(4)),
    tier: 'normal',
    searchDepth: 1,
    candidateLimit: 6,
    lookaheadWidth: 0,
    evaluationBudget: 62,
    useUkeire: true,
    ukeireWeight: 1.05,
    shantenWeight: 31.5,
    defenseWeight: 0.38,
    sujiAwareness: false,
    kabeAwareness: false,
    doraWeight: 0.68,
    yakuDiscipline: Number((3 / 9).toFixed(4)),
    furitenAvoidance: false,
    aggression: 0.53,
    callTendency: 0.68,
    riichiTendency: 0.77,
  }),
  Object.freeze({
    intelligenceLevel: 5,
    intelligence: Number((4 / 9).toFixed(4)),
    tier: 'normal',
    searchDepth: 1,
    candidateLimit: 8,
    lookaheadWidth: 0,
    evaluationBudget: 80,
    useUkeire: true,
    ukeireWeight: 1.35,
    shantenWeight: 34,
    defenseWeight: 0.6,
    sujiAwareness: false,
    kabeAwareness: false,
    doraWeight: 0.86,
    yakuDiscipline: Number((4 / 9).toFixed(4)),
    furitenAvoidance: true,
    aggression: 0.58,
    callTendency: 0.64,
    riichiTendency: 0.81,
  }),
  Object.freeze({
    intelligenceLevel: 6,
    intelligence: Number((5 / 9).toFixed(4)),
    tier: 'normal',
    searchDepth: 2,
    candidateLimit: 10,
    lookaheadWidth: 2,
    evaluationBudget: 105,
    useUkeire: true,
    ukeireWeight: 1.65,
    shantenWeight: 36.5,
    defenseWeight: 0.84,
    sujiAwareness: true,
    kabeAwareness: false,
    doraWeight: 1.04,
    yakuDiscipline: Number((5 / 9).toFixed(4)),
    furitenAvoidance: true,
    aggression: 0.62,
    callTendency: 0.61,
    riichiTendency: 0.84,
  }),
  Object.freeze({
    intelligenceLevel: 7,
    intelligence: Number((6 / 9).toFixed(4)),
    tier: 'hard',
    searchDepth: 2,
    candidateLimit: 12,
    lookaheadWidth: 4,
    evaluationBudget: 135,
    useUkeire: true,
    ukeireWeight: 1.95,
    shantenWeight: 39,
    defenseWeight: 1.08,
    sujiAwareness: true,
    kabeAwareness: false,
    doraWeight: 1.22,
    yakuDiscipline: Number((6 / 9).toFixed(4)),
    furitenAvoidance: true,
    aggression: 0.67,
    callTendency: 0.58,
    riichiTendency: 0.88,
  }),
  Object.freeze({
    intelligenceLevel: 8,
    intelligence: Number((7 / 9).toFixed(4)),
    tier: 'hard',
    searchDepth: 2,
    candidateLimit: 14,
    lookaheadWidth: 6,
    evaluationBudget: 170,
    useUkeire: true,
    ukeireWeight: 2.25,
    shantenWeight: 41.5,
    defenseWeight: 1.32,
    sujiAwareness: true,
    kabeAwareness: true,
    doraWeight: 1.4,
    yakuDiscipline: Number((7 / 9).toFixed(4)),
    furitenAvoidance: true,
    aggression: 0.71,
    callTendency: 0.54,
    riichiTendency: 0.92,
  }),
  Object.freeze({
    intelligenceLevel: 9,
    intelligence: Number((8 / 9).toFixed(4)),
    tier: 'expert',
    searchDepth: 3,
    candidateLimit: 14,
    lookaheadWidth: 10,
    evaluationBudget: 215,
    useUkeire: true,
    ukeireWeight: 2.55,
    shantenWeight: 44.5,
    defenseWeight: 1.52,
    sujiAwareness: true,
    kabeAwareness: true,
    doraWeight: 1.6,
    yakuDiscipline: Number((8 / 9).toFixed(4)),
    furitenAvoidance: true,
    aggression: 0.76,
    callTendency: 0.51,
    riichiTendency: 0.96,
  }),
  Object.freeze({
    intelligenceLevel: 10,
    intelligence: 1,
    tier: 'expert',
    searchDepth: 3,
    candidateLimit: 14,
    lookaheadWidth: 14,
    evaluationBudget: 270,
    useUkeire: true,
    ukeireWeight: 2.85,
    shantenWeight: 48,
    defenseWeight: 1.72,
    sujiAwareness: true,
    kabeAwareness: true,
    doraWeight: 1.8,
    yakuDiscipline: 1,
    furitenAvoidance: true,
    aggression: 0.8,
    callTendency: 0.48,
    riichiTendency: 1,
  }),
]);

function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

function resolveIntegerLevel(raw, explicitScale = null) {
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    if (explicitScale === 'unit') {
      return clamp(1 + Math.round(clamp(raw, 0, 1) * 9), RIICHI_BOT_MIN_LEVEL, RIICHI_BOT_MAX_LEVEL);
    }
    if (explicitScale === 'percent') {
      return clamp(
        1 + Math.round((clamp(raw, 0, 100) / 100) * 9),
        RIICHI_BOT_MIN_LEVEL,
        RIICHI_BOT_MAX_LEVEL,
      );
    }
    // Authoritative unambiguous 1..10 scale: 1 is ALWAYS lowest, 10 is ALWAYS highest
    return clamp(Math.round(raw), RIICHI_BOT_MIN_LEVEL, RIICHI_BOT_MAX_LEVEL);
  }

  if (typeof raw === 'string') {
    const key = raw.trim().toLowerCase();
    if (key === 'easy' || key === 'beginner' || key === 'low') return 2;
    if (key === 'normal' || key === 'medium' || key === 'default') return 5;
    if (key === 'hard' || key === 'strong' || key === 'high') return 8;
    if (key === 'expert' || key === 'master' || key === 'max') return 10;
    const parsed = Number(key);
    if (key.length > 0 && Number.isFinite(parsed)) {
      return resolveIntegerLevel(parsed, explicitScale);
    }
  }

  return 5;
}

/**
 * Normalizes authoritative integer `1..10` `level` / `profile.intelligence`
 * (1 = lowest, 10 = highest), string tiers (`easy` / `normal` / `hard` / `expert`),
 * or strategy profile objects into a strictly monotonic Riichi Bot profile with
 * explicit search/evaluation budgets.
 *
 * Unambiguous numeric convention:
 * - Bare numbers and `{ intelligence: n }` / `{ level: n }` ALWAYS use the
 *   authoritative 1..10 integer scale (clamped & rounded to 1..10).
 * - Other scales (`'unit'` 0..1 or `'percent'` 0..100) are ONLY accepted when
 *   explicitly tagged via `{ intelligenceScale: 'unit' | 'percent', intelligence }`,
 *   preventing any ambiguity on overlapping numbers like 1, 2, or 10.
 */
export function normalizeRiichiBotProfile(level = 5) {
  let raw = level;
  let overrides = {};
  let explicitScale = null;

  if (typeof level === 'object' && level !== null) {
    overrides = level;
    if (
      level.intelligenceScale === 'unit' ||
      level.intelligenceScale === 'percent' ||
      level.intelligenceScale === 'level10'
    ) {
      explicitScale = level.intelligenceScale;
    }
    raw =
      level.intelligence ??
      level.level ??
      level.difficulty ??
      5;
  }

  const levelInt = resolveIntegerLevel(raw, explicitScale);
  const base = RIICHI_BOT_LEVEL_TABLE[levelInt];

  const candidateLimit =
    typeof overrides.candidateLimit === 'number' && Number.isFinite(overrides.candidateLimit)
      ? Math.max(0, Math.floor(overrides.candidateLimit))
      : base.candidateLimit;

  const lookaheadWidth =
    typeof overrides.lookaheadWidth === 'number' && Number.isFinite(overrides.lookaheadWidth)
      ? Math.max(0, Math.floor(overrides.lookaheadWidth))
      : base.lookaheadWidth;

  const explicitBudget = overrides.maxEvaluations ?? overrides.evaluationBudget;
  const evaluationBudget =
    typeof explicitBudget === 'number' && Number.isFinite(explicitBudget)
      ? Math.max(1, Math.floor(explicitBudget))
      : base.evaluationBudget;

  return {
    ...base,
    candidateLimit,
    lookaheadWidth,
    evaluationBudget,
    useUkeire: candidateLimit > 0 && base.ukeireWeight > 0,
    aggression:
      typeof overrides.aggression === 'number' && Number.isFinite(overrides.aggression)
        ? overrides.aggression
        : base.aggression,
    defenseWeight:
      typeof overrides.defense === 'number' && Number.isFinite(overrides.defense)
        ? overrides.defense * 1.72
        : base.defenseWeight,
    callTendency:
      typeof overrides.callTendency === 'number' && Number.isFinite(overrides.callTendency)
        ? overrides.callTendency
        : base.callTendency,
    riichiTendency:
      typeof overrides.riichiTendency === 'number' && Number.isFinite(overrides.riichiTendency)
        ? overrides.riichiTendency
        : base.riichiTendency,
  };
}

/**
 * Builds the set of 100% safe genbutsu tile codes against a specific Riichi opponent,
 * using strictly public `discardLog` information across all players.
 */
export function buildGenbutsuSetForOpponent(players, oppSeat) {
  const opp = players?.[oppSeat];
  const safe = new Set();
  if (!opp) return safe;

  let riichiTurn = null;
  for (const d of opp.discardLog || []) {
    safe.add(d.code);
    if (d.isRiichiDeclare && riichiTurn === null) {
      riichiTurn = d.turn;
    }
  }

  // Any tile discarded AFTER opp declared Riichi (and not Ron'd) is also 100% genbutsu
  if (riichiTurn !== null) {
    for (const p of players) {
      for (const d of p.discardLog || []) {
        if (typeof d.turn === 'number' && d.turn > riichiTurn) {
          safe.add(d.code);
        }
      }
    }
  }

  return safe;
}

/**
 * Computes Suji safety rating for `code` against an opponent's genbutsu set.
 * Returns `2` (double suji / 1-9 terminal suji), `1` (single/half suji), or `0`.
 */
function getSujiScore(code, genbutsuSet) {
  if (!isSuitTile(code)) return 0;
  const r = Number(code[0]);
  const s = code[1];
  const has = (rank) => genbutsuSet.has(`${rank}${s}`);

  if (r === 1) return has(4) ? 2 : 0;
  if (r === 9) return has(6) ? 2 : 0;
  if (r === 2) return has(5) ? 1.5 : 0;
  if (r === 8) return has(5) ? 1.5 : 0;
  if (r === 3) return has(6) ? 1.5 : 0;
  if (r === 7) return has(4) ? 1.5 : 0;
  if (r === 4) return (has(1) ? 1 : 0) + (has(7) ? 1 : 0);
  if (r === 5) return (has(2) ? 1 : 0) + (has(8) ? 1 : 0);
  if (r === 6) return (has(3) ? 1 : 0) + (has(9) ? 1 : 0);
  return 0;
}

function getYakuhaiCodes(roundWind, seatWind) {
  const set = new Set(['5z', '6z', '7z']);
  if (WIND_TO_CODE[roundWind]) set.add(WIND_TO_CODE[roundWind]);
  if (WIND_TO_CODE[seatWind]) set.add(WIND_TO_CODE[seatWind]);
  return set;
}

function getConcealedFromView(view) {
  const hand = Array.isArray(view?.hand) ? view.hand : [];
  return view?.drawnTile ? [...hand, view.drawnTile] : [...hand];
}

function countOwnDoraFromView(view, selfPlayer) {
  const doraCodes = Array.isArray(view?.doraCodes) ? view.doraCodes : [];
  const allOwn = [
    ...getConcealedFromView(view),
    ...(selfPlayer?.melds || []).flatMap((m) =>
      Array.isArray(m.tiles) ? m.tiles.filter((t) => t && !t.hidden && t.code) : [],
    ),
  ];

  let dora = 0;
  let aka = 0;
  for (const t of allOwn) {
    for (const dc of doraCodes) {
      if (t.code === dc) dora += 1;
    }
    if (t.red) aka += 1;
  }
  return { dora, aka, total: dora + aka };
}

/**
 * Enriches `legal(state, seat)` actions with Riichi-specific public/self-only
 * action metadata (dora/aka flags, genbutsu safety against Riichi opponents,
 * yakuhai indicator, wait count, furiten warning on Riichi, and win summary).
 *
 * Strictly zero-leak: reads ONLY `state.players[seat]` and publicly visible table fields.
 */
export function enrichRiichiLegalActions(state, seat, legalActions) {
  if (!Array.isArray(legalActions) || legalActions.length === 0) return [];
  const selfPlayer = state.players[seat];
  if (!selfPlayer) return legalActions;

  const revealedIndicators = state.wall.doraIndicatorsPool.slice(
    0,
    state.wall.revealedDoraCount,
  );
  const doraSet = new Set(revealedIndicators.map((t) => nextDoraCode(t.code)));
  const yakuhaiSet = getYakuhaiCodes(state.roundWind, selfPlayer.seatWind);
  const selfDiscardedSet = new Set(selfPlayer.discardLog.map((d) => d.code));

  const riichiOppGenbutsu = [];
  for (const p of state.players) {
    if (p.seat !== seat && p.active && p.riichi) {
      riichiOppGenbutsu.push(buildGenbutsuSetForOpponent(state.players, p.seat));
    }
  }

  return legalActions.map((act) => {
    const meta = { ...act };

    if (act.type === 'tsumo' || act.type === 'ron') {
      meta.actionCategory = 'win';
      const d = act.winDetails;
      if (d) {
        meta.yakuNames = Array.isArray(d.yakuNames) ? [...d.yakuNames] : [];
        meta.totalHan = d.totalHan ?? 0;
        meta.fu = d.fu ?? null;
        meta.points = d.payment?.total ?? 0;
        meta.isYakuman = Boolean(d.isYakuman);
        meta.limitName = d.limitName ?? null;
      }
      return meta;
    }

    if (act.type === 'discard' || act.type === 'riichi') {
      const code = act.tile?.code;
      const safeCount = code
        ? riichiOppGenbutsu.filter((set) => set.has(code)).length
        : 0;
      meta.actionCategory = act.type === 'riichi' ? 'riichi' : 'discard';
      meta.isDora = Boolean(code && doraSet.has(code));
      meta.isAkaDora = Boolean(act.tile?.red);
      meta.isYakuhai = Boolean(code && yakuhaiSet.has(code));
      meta.safeAgainstRiichiCount = safeCount;
      meta.isGenbutsu = riichiOppGenbutsu.length > 0 && safeCount === riichiOppGenbutsu.length;

      if (act.type === 'riichi') {
        const waits = Array.isArray(act.waits) ? act.waits : [];
        meta.waitCount = waits.length;
        meta.willBeFuriten = waits.some((w) => w === code || selfDiscardedSet.has(w));
      }
      return meta;
    }

    if (act.type === 'pong' || act.type === 'chow') {
      meta.actionCategory = 'meld';
      meta.isYakuhai = Boolean(act.code && yakuhaiSet.has(act.code));
      meta.isDora = Boolean(act.code && doraSet.has(act.code));
      return meta;
    }

    if (act.type === 'kong' || act.type === 'ankan' || act.type === 'kakan') {
      meta.actionCategory = 'kong';
      meta.isYakuhai = Boolean(act.code && yakuhaiSet.has(act.code));
      meta.isDora = Boolean(act.code && doraSet.has(act.code));
      return meta;
    }

    if (act.type === 'pass') {
      meta.actionCategory = 'pass';
      return meta;
    }

    if (act.id === 'kyuushu_kyuuhai') {
      meta.actionCategory = 'abortive_draw';
      return meta;
    }

    meta.actionCategory = meta.actionCategory || 'custom';
    return meta;
  });
}

/**
 * Extracts Riichi-specific flat scalar signals strictly matching `RIICHI_BOT_CONTRACT.signals`.
 * Uses ONLY sanitized `stateView` and `legalActions`.
 */
export function extractRiichiSignals(stateView, legalActions = []) {
  const allTiles = getConcealedFromView(stateView);
  const viewerSeat = stateView?.viewerSeat ?? null;
  const players = Array.isArray(stateView?.players) ? stateView.players : [];
  const selfPlayer = viewerSeat !== null ? players[viewerSeat] || null : null;
  const openMeldCount = selfPlayer?.melds ? selfPlayer.melds.length : 0;

  const shanten =
    allTiles.length > 0
      ? estimateShanten(allTiles, openMeldCount, RIICHI_SHANTEN_OPTS)
      : 8;

  const { total: doraCount, aka: akaDoraCount } = countOwnDoraFromView(
    stateView,
    selfPlayer,
  );

  // Count Yakuhai pairs / triplets / melds held by self
  const yakuhaiSet = selfPlayer
    ? getYakuhaiCodes(stateView.roundWind, selfPlayer.seatWind)
    : new Set(['5z', '6z', '7z']);
  const yakuhaiCounts = new Map();
  for (const t of allTiles) {
    if (yakuhaiSet.has(t.code)) {
      yakuhaiCounts.set(t.code, (yakuhaiCounts.get(t.code) || 0) + 1);
    }
  }
  let yakuhaiPairOrTriplet = 0;
  for (const cnt of yakuhaiCounts.values()) {
    if (cnt >= 2) yakuhaiPairOrTriplet += 1;
  }
  for (const m of selfPlayer?.melds || []) {
    if (m.code && yakuhaiSet.has(m.code)) {
      yakuhaiPairOrTriplet += 1;
    }
  }

  const riichiOpponents = players.filter(
    (p) => p.seat !== viewerSeat && p.active && p.riichi,
  );
  const opponentRiichiCount = riichiOpponents.length;

  let safeDiscardCount = 0;
  if (opponentRiichiCount > 0) {
    const genSets = riichiOpponents.map((opp) =>
      buildGenbutsuSetForOpponent(players, opp.seat),
    );
    for (const a of legalActions) {
      if (a.type === 'discard' && a.tile?.code) {
        if (genSets.every((s) => s.has(a.tile.code))) {
          safeDiscardCount += 1;
        }
      }
    }
  }

  const selfScore = selfPlayer ? selfPlayer.score : 0;
  const oppScores = players
    .filter((p) => p.seat !== viewerSeat)
    .map((p) => p.score);
  const maxOppScore = oppScores.length > 0 ? Math.max(...oppScores) : selfScore;

  const isFuriten = Boolean(
    stateView?.selfFuriten?.isFuriten ||
      selfPlayer?.tempFuriten ||
      selfPlayer?.riichiFuriten,
  );

  return {
    shanten,
    isTenpai: shanten <= 0 ? 1 : 0,
    canWin: legalActions.some((a) => a.type === 'tsumo' || a.type === 'ron') ? 1 : 0,
    canRiichi: legalActions.some((a) => a.type === 'riichi') ? 1 : 0,
    canClaim: legalActions.some(
      (a) => a.type === 'pong' || a.type === 'chow' || a.type === 'kong',
    )
      ? 1
      : 0,
    isRiichi: selfPlayer?.riichi ? 1 : 0,
    isFuriten: isFuriten ? 1 : 0,
    riichiSticks: stateView?.riichiSticks ?? 0,
    honba: stateView?.honba ?? 0,
    doraCount,
    akaDoraCount,
    yakuhaiPairOrTriplet,
    opponentRiichiCount,
    safeDiscardCount,
    wallRemaining: stateView?.wallRemaining ?? 0,
    isMenzen: selfPlayer?.isMenzen ? 1 : 0,
    isDealer: viewerSeat !== null && viewerSeat === stateView?.dealer ? 1 : 0,
    meldCount: openMeldCount,
    score: selfScore,
    scoreLead: selfScore - maxOppScore,
    legalCount: legalActions.length,
  };
}

function computeRiichiTileSafety(view, code, visibleCounts, profile) {
  const players = view.players || [];
  const selfSeat = view.viewerSeat;
  let safety = 0;
  let riichiThreatCount = 0;
  let openThreatCount = 0;

  for (const opp of players) {
    if (opp.seat === selfSeat || !opp.active) continue;
    const isRiichi = Boolean(opp.riichi);
    const isOpenThreat =
      !isRiichi &&
      Array.isArray(opp.melds) &&
      opp.melds.length >= 2 &&
      (view.wallRemaining ?? 70) <= 32;

    if (!isRiichi && !isOpenThreat) continue;
    if (isRiichi) riichiThreatCount += 1;
    else openThreatCount += 1;

    const genSet = buildGenbutsuSetForOpponent(players, opp.seat);
    if (genSet.has(code)) {
      safety += isRiichi ? 42 : 16;
      continue;
    }

    if (isHonorTile(code)) {
      const idx = tileCodeToIndex(code);
      const vis = idx >= 0 ? visibleCounts[idx] : 0;
      if (vis >= 3) safety += isRiichi ? 26 : 12;
      else if (vis === 2) safety += isRiichi ? 16 : 8;
      else if (vis === 1) safety += isRiichi ? 4 : 2;
      else safety -= isRiichi ? 6 : 2; // live yakuhai/honor
      continue;
    }

    if (profile.sujiAwareness) {
      const suji = getSujiScore(code, genSet);
      if (suji > 0) {
        safety += isRiichi ? suji * 9 : suji * 4;
      }
    }

    if (profile.kabeAwareness && isSuitTile(code)) {
      const r = Number(code[0]);
      const s = code[1];
      const vis = (rank) => {
        const idx = tileCodeToIndex(`${rank}${s}`);
        return idx >= 0 ? visibleCounts[idx] : 0;
      };
      if (r === 1 && vis(2) >= 4) safety += isRiichi ? 14 : 6;
      else if (r === 2 && vis(3) >= 4) safety += isRiichi ? 10 : 4;
      else if (r === 9 && vis(8) >= 4) safety += isRiichi ? 14 : 6;
      else if (r === 8 && vis(7) >= 4) safety += isRiichi ? 10 : 4;
    }

    const r = Number(code[0]);
    if (r === 1 || r === 9) {
      safety += isRiichi ? 4 : 2;
    } else if (r >= 4 && r <= 6) {
      safety -= isRiichi ? 18 : 6;
    } else {
      safety -= isRiichi ? 10 : 3;
    }
  }

  return { safety, riichiThreatCount, openThreatCount };
}

function scoreRiichiSingleAction(view, action, ctx) {
  const {
    profile,
    allTiles,
    selfPlayer,
    openMeldCount,
    visibleCounts,
    doraSet,
    yakuhaiSet,
    baseShanten,
    kuitan,
  } = ctx;

  // 1. Always win when legal (prefer higher-scoring win if somehow multiple)
  if (action.type === 'tsumo' || action.type === 'ron') {
    const pts = action.points ?? action.winDetails?.payment?.total ?? 1000;
    return 10000 + pts / 100;
  }

  // 2. Riichi declaration
  if (action.type === 'riichi') {
    const waits = Array.isArray(action.waits) ? action.waits : [];
    let liveWaits = 0;
    for (const w of waits) {
      const idx = tileCodeToIndex(w);
      if (idx >= 0) liveWaits += Math.max(0, 4 - visibleCounts[idx]);
    }

    const { safety, riichiThreatCount } = computeRiichiTileSafety(
      view,
      action.tile.code,
      visibleCounts,
      profile,
    );

    let score = 460 + liveWaits * (5 + profile.intelligence * 14) * profile.riichiTendency;

    // Penalize furiten Riichi when higher intelligence has non-furiten options
    if (profile.furitenAvoidance && action.willBeFuriten) {
      score -= 85 * profile.intelligence;
    }
    // Penalize throwing dora/aka to declare Riichi if another wait exists
    if (doraSet.has(action.tile.code)) score -= 18 * profile.doraWeight;
    if (action.tile.red) score -= 16 * profile.doraWeight;

    // Consider danger of the Riichi declaration tile against existing Riichi
    if (riichiThreatCount > 0 && profile.defenseWeight > 0) {
      score += safety * profile.defenseWeight * 0.6;
    }

    // If 0 live waits (karaten) and high intelligence, prefer keeping flexibility unless late
    if (liveWaits === 0 && profile.intelligence >= 0.7 && (view.wallRemaining ?? 70) > 12) {
      score -= 260;
    }

    return score;
  }

  // 3. Concealed / Added Kong
  if (action.type === 'ankan' || action.type === 'kakan') {
    const oppRiichi = (view.players || []).filter(
      (p) => p.seat !== view.viewerSeat && p.active && p.riichi,
    ).length;

    if (action.type === 'kakan' && oppRiichi > 0 && profile.defenseWeight > 0.5) {
      // High-intelligence bot avoids getting robbed (Chankan) or feeding kan dora to Riichi
      return -120 * profile.defenseWeight;
    }
    if (oppRiichi > 0 && baseShanten >= 1 && profile.defenseWeight > 0.6) {
      return -60 * profile.defenseWeight;
    }
    return 140 + profile.aggression * 45 + (yakuhaiSet.has(action.code) ? 20 : 0);
  }

  // 4. Discard Stage-1 fast base evaluation (Stage-2 ukeire & Stage-3 lookahead run under budget)
  if (action.type === 'discard') {
    const tile = action.tile;
    const remaining = allTiles.filter((t) => t.id !== tile.id);
    const postShanten = estimateShanten(remaining, openMeldCount, RIICHI_SHANTEN_OPTS);

    let score = -postShanten * profile.shantenWeight;

    // Dora & Aka-dora retention scaled by intelligence
    if (doraSet.has(tile.code)) score -= 11 * profile.doraWeight;
    if (tile.red) score -= 10 * profile.doraWeight;

    // Tile shape value (yakuhai pairs, middle tiles vs isolated guest winds/terminals)
    if (isHonorTile(tile.code)) {
      const copies = allTiles.filter((t) => t.code === tile.code).length;
      const isValuable = yakuhaiSet.has(tile.code);
      if (copies === 1) {
        score += isValuable ? 2 : 9;
      } else if (copies >= 2) {
        score -= isValuable ? 12 * (0.4 + profile.yakuDiscipline) : 5;
      }
    } else if (isTerminalTile(tile.code)) {
      score += 3.5;
    } else if (isSimpleTile(tile.code)) {
      const r = tile.rank;
      if (r >= 4 && r <= 6) score -= 3;
    }

    // Defensive Betaori (弃和/兜牌) against opponent Riichi / dangerous open hands
    if (profile.defenseWeight > 0) {
      const { safety, riichiThreatCount, openThreatCount } = computeRiichiTileSafety(
        view,
        tile.code,
        visibleCounts,
        profile,
      );
      if (riichiThreatCount > 0) {
        // When >= 1 shanten vs Riichi, high-intelligence bot strongly prioritizes genbutsu/suji/kabe
        const foldMult =
          postShanten >= 2 ? 3.2 : postShanten === 1 ? 2.1 : 0.65;
        score += safety * profile.defenseWeight * foldMult;
      } else if (openThreatCount > 0) {
        const foldMult = postShanten >= 2 ? 1.2 : 0.4;
        score += safety * profile.defenseWeight * foldMult;
      }
    }

    return { score, remaining, postShanten };
  }

  // 5. Claim window: Pass vs Pong / Chow / Open Kong
  if (action.type === 'pass') {
    return 15;
  }

  if (action.type === 'pong' || action.type === 'chow' || action.type === 'kong') {
    const code = action.code;
    const usedSet = new Set(action.tileIds || []);
    const afterHand = allTiles.filter((t) => !usedSet.has(t.id));
    const nextOpenCount = openMeldCount + 1;

    let bestPostShanten = 8;
    if (action.type === 'kong') {
      bestPostShanten = estimateShanten(afterHand, nextOpenCount, RIICHI_SHANTEN_OPTS);
    } else {
      const seen = new Set();
      for (const t of afterHand) {
        if (seen.has(t.code)) continue;
        seen.add(t.code);
        const rem = afterHand.filter((x) => x.id !== t.id);
        const sh = estimateShanten(rem, nextOpenCount, RIICHI_SHANTEN_OPTS);
        if (sh < bestPostShanten) bestPostShanten = sh;
      }
    }

    const improvement = baseShanten - bestPostShanten;
    if (improvement <= 0) {
      return -35;
    }

    let callScore = 20 + improvement * 30 * profile.callTendency;

    // Riichi Yaku Discipline: avoid breaking menzen without a clear open yaku path!
    const isYakuhaiCall =
      (action.type === 'pong' || action.type === 'kong') && yakuhaiSet.has(code);
    const alreadyHasOpenYakuhai = (selfPlayer?.melds || []).some(
      (m) => (m.type === 'pong' || m.type.includes('kong')) && yakuhaiSet.has(m.code),
    );
    const allMeldAndHandSimples =
      kuitan &&
      isSimpleTile(code) &&
      (action.sequenceCodes
        ? action.sequenceCodes.every((c) => isSimpleTile(c))
        : true) &&
      afterHand.filter((t) => !isSimpleTile(t.code)).length <= 1;

    if (selfPlayer?.isMenzen) {
      if (isYakuhaiCall) {
        callScore += 28 + profile.yakuDiscipline * 20;
      } else if (allMeldAndHandSimples) {
        callScore += 10;
      } else {
        // Breaking menzen without clear yakuhai/tanyao: high-intelligence bot strongly refuses!
        callScore -= 58 * profile.yakuDiscipline;
      }
    } else if (alreadyHasOpenYakuhai || isYakuhaiCall || allMeldAndHandSimples) {
      callScore += 16;
    }

    // Avoid open-kong feeding extra kan dora when an opponent is in Riichi
    const oppRiichi = (view.players || []).filter(
      (p) => p.seat !== view.viewerSeat && p.active && p.riichi,
    ).length;
    if (action.type === 'kong' && oppRiichi > 0 && profile.defenseWeight > 0.5) {
      callScore -= 90 * profile.defenseWeight;
    }

    return callScore;
  }

  // 6. Optional house-rule Kyuushu Kyuuhai
  if (action.id === 'kyuushu_kyuuhai') {
    // High intelligence keeps 13-orphans-close hands (shanten <= 3), aborts awful hands
    return baseShanten >= 4 ? 140 : -80;
  }

  return 0;
}

function computeDiscardLookaheadBonus(entry, ctx) {
  const { uke, postShanten } = entry;
  const { doraSet, yakuhaiSet, selfDiscardedSet, profile } = ctx;
  if (!uke || !Array.isArray(uke.effectiveCodes) || uke.effectiveCodes.length === 0) {
    return 0;
  }

  let bonus = 0;
  let furitenHits = 0;
  let goodShapeDraws = 0;

  for (const eff of uke.effectiveCodes) {
    if (postShanten === 0 && selfDiscardedSet.has(eff.code)) {
      furitenHits += 1;
    }
    if (doraSet.has(eff.code)) {
      bonus += eff.remaining * 0.9 * profile.doraWeight;
    }
    if (yakuhaiSet.has(eff.code)) {
      bonus += eff.remaining * 0.6 * profile.yakuDiscipline;
    }
    if (isSimpleTile(eff.code)) {
      const r = Number(eff.code[0]);
      if (r >= 3 && r <= 7) goodShapeDraws += eff.remaining;
    }
  }

  if (postShanten === 0) {
    // Reward wide multi-waits and penalize furiten tenpai
    if (uke.effectiveCodes.length >= 2) {
      bonus += Math.min(uke.effectiveCodes.length, 4) * 4.5 * profile.intelligence;
    }
    if (furitenHits > 0 && profile.furitenAvoidance) {
      bonus -= 28 * profile.intelligence;
    }
  } else {
    // Reward effective draws that keep central/simple shape connectivity
    bonus += goodShapeDraws * 0.35 * profile.intelligence;
  }

  return bonus;
}

function scoreAllRiichiActions(view, legalActions, profile) {
  const allTiles = getConcealedFromView(view);
  const selfPlayer =
    view?.viewerSeat !== null && Array.isArray(view?.players)
      ? view.players[view.viewerSeat]
      : null;
  const openMeldCount = selfPlayer?.melds ? selfPlayer.melds.length : 0;
  const visibleCounts = countVisibleTiles(view);
  const doraSet = new Set(view?.doraCodes || []);
  const yakuhaiSet = selfPlayer
    ? getYakuhaiCodes(view.roundWind, selfPlayer.seatWind)
    : new Set(['5z', '6z', '7z']);
  const selfDiscardedSet = new Set(
    Array.isArray(selfPlayer?.discardLog) ? selfPlayer.discardLog.map((d) => d.code) : [],
  );
  const kuitan = view?.riichiConfig?.kuitan !== false;

  const baseShanten =
    allTiles.length > 0
      ? estimateShanten(allTiles, openMeldCount, RIICHI_SHANTEN_OPTS)
      : 8;

  const ctx = {
    profile,
    allTiles,
    selfPlayer,
    openMeldCount,
    visibleCounts,
    doraSet,
    yakuhaiSet,
    selfDiscardedSet,
    baseShanten,
    kuitan,
  };

  const metrics = {
    evaluationsUsed: 0,
    ukeireEvaluations: 0,
    lookaheadEvaluations: 0,
  };

  // Stage 1: Base evaluation across all legal actions (1 budget unit per action)
  const scored = legalActions.map((action) => {
    metrics.evaluationsUsed += 1;
    const raw = scoreRiichiSingleAction(view, action, ctx);
    if (typeof raw === 'object' && raw !== null) {
      return {
        action,
        score: raw.score,
        remaining: raw.remaining,
        postShanten: raw.postShanten,
        uke: null,
      };
    }
    return { action, score: raw, remaining: null, postShanten: null, uke: null };
  });

  const sortDeterministic = (arr) => {
    arr.sort((a, b) => {
      if (Math.abs(b.score - a.score) > 1e-9) return b.score - a.score;
      return a.action.id < b.action.id ? -1 : a.action.id > b.action.id ? 1 : 0;
    });
  };

  // Stage 2: Budget-controlled exact Ukeire evaluation on top discard candidates
  const discardEntries = scored.filter((e) => e.action.type === 'discard' && e.remaining);
  if (profile.useUkeire && profile.candidateLimit > 0 && discardEntries.length > 0) {
    sortDeterministic(discardEntries);
    const ukeCap = Math.min(profile.candidateLimit, discardEntries.length);
    for (let i = 0; i < ukeCap; i += 1) {
      if (metrics.evaluationsUsed + 4 > profile.evaluationBudget) break;
      const entry = discardEntries[i];
      const uke = calculateUkeire(
        entry.remaining,
        openMeldCount,
        visibleCounts,
        RIICHI_SHANTEN_OPTS,
      );
      entry.uke = uke;
      entry.score += uke.totalRemaining * profile.ukeireWeight;
      metrics.ukeireEvaluations += 1;
      metrics.evaluationsUsed += 4;
    }
  }

  // Stage 3: Budget-controlled wait/shape/dora lookahead on top discard candidates (levels 6..10)
  if (profile.lookaheadWidth > 0 && discardEntries.length > 0) {
    sortDeterministic(discardEntries);
    const lookCap = Math.min(profile.lookaheadWidth, discardEntries.length);
    for (let i = 0; i < lookCap; i += 1) {
      if (metrics.evaluationsUsed + 6 > profile.evaluationBudget) break;
      const entry = discardEntries[i];
      if (!entry.uke) continue;
      entry.score += computeDiscardLookaheadBonus(entry, ctx);
      metrics.lookaheadEvaluations += 1;
      metrics.evaluationsUsed += 6;
    }
  }

  // Final deterministic tie-breaking: score descending, then canonical id ascending
  sortDeterministic(scored);

  return { scored, ctx, metrics };
}

/**
 * Deterministic, zero-leak Riichi Bot accepting authoritative integer `1..10`
 * `level` / `profile.intelligence` (1 = lowest, 10 = highest), string tiers,
 * or profile objects.
 */
export function chooseRiichiBotAction(stateView, legalActions, level = 5) {
  if (!Array.isArray(legalActions) || legalActions.length === 0) {
    throw new Error('chooseRiichiBotAction received empty legalActions');
  }
  if (legalActions.length === 1) {
    return legalActions[0].id;
  }
  const profile = normalizeRiichiBotProfile(level);
  const { scored } = scoreAllRiichiActions(stateView, legalActions, profile);
  return scored[0].action.id;
}

/**
 * Evaluates every legal Riichi action on a `[0, 1]` expected-utility scale
 * conforming to CONTRACT.md `evaluate(view, actionList, budget)`.
 * Always returns stable `evaluatorVersion` and `version` in BOTH normal and
 * empty-action branches so analytics can group cleanly by evaluator identity.
 */
export function evaluateRiichiActions(stateView, legalActions = [], budget = {}) {
  const levelInput =
    typeof budget === 'number' || typeof budget === 'string'
      ? budget
      : budget &&
          typeof budget === 'object' &&
          (budget.intelligence !== undefined ||
            budget.level !== undefined ||
            budget.difficulty !== undefined)
        ? budget
        : {
            ...(budget && typeof budget === 'object' ? budget : {}),
            level: RIICHI_BOT_MAX_LEVEL,
          };
  const profile = normalizeRiichiBotProfile(levelInput);

  if (!Array.isArray(legalActions) || legalActions.length === 0) {
    return {
      evaluatorVersion: RIICHI_EVALUATOR_VERSION,
      version: RIICHI_EVALUATOR_VERSION,
      metric: 'expected_utility',
      calibrated: false,
      samples: 0,
      values: {},
      bestAction: null,
      level: profile.intelligenceLevel,
      searchBudget: profile.evaluationBudget,
      budgetUsed: 0,
      ukeireEvaluations: 0,
      lookaheadEvaluations: 0,
    };
  }

  const { scored, metrics } = scoreAllRiichiActions(stateView, legalActions, profile);

  const values = {};
  const top = scored[0].score;
  const scale = 65;

  for (const { action, score } of scored) {
    if (action.type === 'tsumo' || action.type === 'ron') {
      values[action.id] = 0.99;
    } else {
      const diff = (score - top) / scale;
      const baseProb = clamp(0.5 + score / 450, 0.05, 0.88);
      const rel = 1 / (1 + Math.exp(-diff));
      values[action.id] = Number(clamp(baseProb * 0.45 + rel * 0.55, 0.01, 0.96).toFixed(4));
    }
  }

  return {
    evaluatorVersion: RIICHI_EVALUATOR_VERSION,
    version: RIICHI_EVALUATOR_VERSION,
    metric: 'expected_utility',
    calibrated: false,
    samples: legalActions.length,
    values,
    bestAction: scored[0].action.id,
    level: profile.intelligenceLevel,
    searchBudget: profile.evaluationBudget,
    budgetUsed: metrics.evaluationsUsed,
    ukeireEvaluations: metrics.ukeireEvaluations,
    lookaheadEvaluations: metrics.lookaheadEvaluations,
  };
}
