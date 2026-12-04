/**
 * Reusable zero-leak Mahjong Bot, declarative signal extractor, and action evaluator.
 *
 * Operates STRICTLY on the sanitized observation returned by `observe(state, seat)`
 * and the `legalActions` list — never inspects wall tiles, RNG, or opponents' concealed hands.
 * Fully deterministic (never calls Math.random()).
 */

import {
  TILE_CODES_34,
  tileCodeToIndex,
  isHonorTile,
  isTerminalTile,
  isSimpleTile,
  isSuitTile,
} from './tiles.mjs';

import {
  estimateShanten,
  countVisibleTiles,
  calculateUkeire,
} from './hand.mjs';

function parseBotProfile(level) {
  if (typeof level === 'object' && level !== null) {
    const base = parseBotProfile(level.level || level.difficulty || 'normal');
    return {
      ...base,
      aggression:
        typeof level.aggression === 'number' ? level.aggression : base.aggression,
      defense: typeof level.defense === 'number' ? level.defense : base.defense,
      callTendency:
        typeof level.callTendency === 'number'
          ? level.callTendency
          : base.callTendency,
      riichiTendency:
        typeof level.riichiTendency === 'number'
          ? level.riichiTendency
          : base.riichiTendency,
    };
  }

  if (level === 'easy' || level === 1) {
    return {
      tier: 'easy',
      useUkeire: false,
      aggression: 0.5,
      defense: 0.0,
      callTendency: 0.65,
      riichiTendency: 0.8,
    };
  }

  if (level === 'hard' || level === 'expert' || (typeof level === 'number' && level >= 3)) {
    return {
      tier: 'hard',
      useUkeire: true,
      aggression: 0.75,
      defense: 1.0,
      callTendency: 0.45,
      riichiTendency: 0.95,
    };
  }

  return {
    tier: 'normal',
    useUkeire: true,
    aggression: 0.65,
    defense: 0.45,
    callTendency: 0.55,
    riichiTendency: 0.9,
  };
}

function getConcealedFromView(view) {
  const hand = Array.isArray(view.hand) ? view.hand : [];
  return view.drawnTile ? [...hand, view.drawnTile] : [...hand];
}

function getAllowedCodesFromView(view) {
  if (view.deckSize === 108) {
    return TILE_CODES_34.slice(0, 27);
  }
  if (view.deckSize === 112) {
    return [...TILE_CODES_34.slice(0, 27), '7z'];
  }
  return TILE_CODES_34;
}

function getShantenOpts(view, ruleset) {
  return {
    allowSevenPairs: ruleset?.allowSevenPairs ?? true,
    strictSevenPairs: ruleset?.strictSevenPairs ?? false,
    allowThirteenOrphans: ruleset?.allowThirteenOrphans ?? false,
    wildCodes: view.table?.wildTileCodes || [],
    allowedCodes: getAllowedCodesFromView(view),
  };
}

function computeTileSafety(view, code, visibleCounts) {
  const selfSeat = view.viewerSeat;
  let safety = 0;
  let threateningOpponents = 0;

  for (const p of view.players || []) {
    if (p.seat === selfSeat || !p.active) continue;
    const isThreat = p.riichi || (p.melds && p.melds.length >= 2 && view.wallRemaining <= 28);
    if (!isThreat) continue;
    threateningOpponents += 1;

    const inDiscardLog = (p.discardLog || []).some((d) => d.code === code);
    if (inDiscardLog) {
      safety += p.riichi ? 18 : 10; // Genbutsu (100% safe against this player)
    } else if (isHonorTile(code)) {
      const idx = tileCodeToIndex(code);
      const vis = idx >= 0 ? visibleCounts[idx] : 0;
      safety += vis >= 2 ? 7 : 2;
    } else if (isTerminalTile(code)) {
      safety += 3;
    } else {
      // Middle tiles 4-6 are most dangerous into Riichi
      const r = Number(code[0]);
      if (r >= 4 && r <= 6) safety -= p.riichi ? 6 : 2;
    }
  }

  return { safety, threateningOpponents };
}

function evaluateSuitStrength(tiles, suit) {
  const sTiles = tiles.filter((t) => t.suit === suit);
  const count = sTiles.length;
  const ranks = new Array(10).fill(0);
  for (const t of sTiles) ranks[t.rank] += 1;

  let pairs = 0;
  let seqLinks = 0;
  for (let r = 1; r <= 9; r += 1) {
    if (ranks[r] >= 2) pairs += 1;
    if (r <= 8 && ranks[r] > 0 && ranks[r + 1] > 0) seqLinks += 1;
  }
  return count * 3 + pairs * 2 + seqLinks * 1.5;
}

function evaluateTileConnectivity(tiles, targetTile) {
  const sameSuit = tiles.filter((t) => t.id !== targetTile.id && t.suit === targetTile.suit);
  let conn = 0;
  for (const t of sameSuit) {
    const diff = Math.abs(t.rank - targetTile.rank);
    if (diff === 0) conn += 3;
    else if (isSuitTile(targetTile.code) && diff === 1) conn += 2;
    else if (isSuitTile(targetTile.code) && diff === 2) conn += 1;
  }
  return conn;
}

function scoreSingleAction(view, action, ctx) {
  const {
    profile,
    ruleset,
    allTiles,
    selfPlayer,
    openMeldCount,
    shantenOpts,
    visibleCounts,
    doraSet,
    wildSet,
    baseShanten,
  } = ctx;

  // 1. Always take winning actions
  if (action.type === 'tsumo' || action.type === 'ron') {
    return 1000;
  }

  // 2. Setup: Ding Que (choose weakest suit)
  if (action.type === 'ding_que') {
    const strength = evaluateSuitStrength(allTiles, action.suit);
    return 100 - strength;
  }

  // 3. Setup: Swap Three (shed weakest eligible suit / most isolated tiles)
  if (action.type === 'swap_pick') {
    const suitStrength = evaluateSuitStrength(allTiles, action.suit);
    const tileConn = evaluateTileConnectivity(allTiles, action.tile);
    const terminalBonus = isTerminalTile(action.tile.code) ? 2 : 0;
    return 100 - suitStrength * 2 - tileConn * 3 + terminalBonus;
  }

  // 4. Riichi declaration
  if (action.type === 'riichi') {
    const waits = Array.isArray(action.waits) ? action.waits : [];
    let liveWaits = 0;
    for (const w of waits) {
      const idx = tileCodeToIndex(w);
      if (idx >= 0) liveWaits += Math.max(0, 4 - visibleCounts[idx]);
    }
    const { safety } = computeTileSafety(view, action.tile.code, visibleCounts);
    return (
      420 +
      liveWaits * 12 * profile.riichiTendency +
      safety * profile.defense
    );
  }

  // 5. Concealed / Added Kong
  if (action.type === 'ankan' || action.type === 'kakan') {
    if (wildSet.has(action.code)) return -100;
    if (selfPlayer?.voidSuit && action.code[1] === selfPlayer.voidSuit) return -100;
    const oppRiichi = (view.players || []).filter(
      (p) => p.seat !== view.viewerSeat && p.riichi,
    ).length;
    if (action.type === 'kakan' && oppRiichi > 0 && profile.defense > 0.6) {
      return -20; // Avoid getting robbed by Riichi opponent
    }
    return 180 + profile.aggression * 30;
  }

  // 6. Discard evaluation
  if (action.type === 'discard') {
    const tile = action.tile;
    const remaining = allTiles.filter((t) => t.id !== tile.id);
    let score = 0;

    // Never throw away wildcards unless forced
    if (wildSet.has(tile.code)) {
      score -= 250;
    }

    // Strongly shed Ding Que void suit tiles first
    if (selfPlayer?.voidSuit && tile.suit === selfPlayer.voidSuit) {
      score += 220;
    }

    const postShanten = estimateShanten(remaining, openMeldCount, shantenOpts);
    score -= postShanten * 38;

    if (profile.useUkeire) {
      const uke = calculateUkeire(remaining, openMeldCount, visibleCounts, shantenOpts);
      score += uke.totalRemaining * 1.8;
    }

    // Penalize discarding dora / red fives
    if (doraSet.has(tile.code)) score -= 8;
    if (tile.red) score -= 7;

    // Slight preference to shed isolated honors/terminals over central tiles
    if (isHonorTile(tile.code)) {
      const copies = allTiles.filter((t) => t.code === tile.code).length;
      if (copies === 1) score += 6;
      else if (copies >= 2) score -= 5;
    } else if (isTerminalTile(tile.code)) {
      score += 2.5;
    } else if (isSimpleTile(tile.code)) {
      const r = tile.rank;
      if (r >= 4 && r <= 6) score -= 2.5;
    }

    // Defensive folding against Riichi / menacing open hands
    if (profile.defense > 0) {
      const { safety, threateningOpponents } = computeTileSafety(
        view,
        tile.code,
        visibleCounts,
      );
      if (threateningOpponents > 0) {
        const foldMult = postShanten >= 1 ? 2.2 : 0.7;
        score += safety * profile.defense * foldMult;
      }
    }

    return score;
  }

  // 7. Claim window: Pass vs Pong / Chow / Kong
  if (action.type === 'pass') {
    return 10;
  }

  if (action.type === 'pong' || action.type === 'chow' || action.type === 'kong') {
    const code = action.code;
    if (selfPlayer?.voidSuit && code[1] === selfPlayer.voidSuit) {
      return -200;
    }
    if (wildSet.has(code)) {
      return -200;
    }

    const usedSet = new Set(action.tileIds || []);
    const afterHand = allTiles.filter((t) => !usedSet.has(t.id));
    const nextOpenCount = openMeldCount + 1;

    let bestPostShanten = 8;
    if (action.type === 'kong') {
      bestPostShanten = estimateShanten(afterHand, nextOpenCount, shantenOpts);
    } else {
      // Simulate best discard after pong/chow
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
    if (improvement <= 0) {
      return -15;
    }

    let callScore = 20 + improvement * 28 * profile.callTendency;

    // In Riichi-style rules, be careful breaking menzen unless yakuhai or tenpai
    if (ruleset?.allowRiichi && selfPlayer?.isMenzen) {
      const isDragon = code === '5z' || code === '6z' || code === '7z';
      const windMap = { E: '1z', S: '2z', W: '3z', N: '4z' };
      const isValuableWind =
        code === windMap[view.roundWind] || code === windMap[selfPlayer.seatWind];
      if (action.type === 'pong' && (isDragon || isValuableWind)) {
        callScore += 22;
      } else if (bestPostShanten > 0 && profile.tier === 'hard') {
        callScore -= 30;
      }
    }

    return callScore;
  }

  // 8. Custom actions (e.g. Changsha opening_hu, Riichi kyuushu_kyuuhai)
  if (
    !action.id.startsWith('pass') &&
    (action.id.startsWith('claim_') || action.id.includes('opening_hu'))
  ) {
    return 500;
  }
  if (action.id === 'kyuushu_kyuuhai') {
    return baseShanten >= 4 ? 120 : -50;
  }

  return 0;
}

function scoreAllActions(view, legalActions, profile, ruleset) {
  const allTiles = getConcealedFromView(view);
  const selfPlayer =
    view.viewerSeat !== null && Array.isArray(view.players)
      ? view.players[view.viewerSeat]
      : null;
  const openMeldCount = selfPlayer?.melds ? selfPlayer.melds.length : 0;
  const shantenOpts = getShantenOpts(view, ruleset);
  const visibleCounts = countVisibleTiles(view);
  const doraSet = new Set(view.doraCodes || []);
  const wildSet = new Set(view.table?.wildTileCodes || []);
  const baseShanten =
    allTiles.length > 0
      ? estimateShanten(allTiles, openMeldCount, shantenOpts)
      : 8;

  const ctx = {
    profile,
    ruleset,
    allTiles,
    selfPlayer,
    openMeldCount,
    shantenOpts,
    visibleCounts,
    doraSet,
    wildSet,
    baseShanten,
  };

  const scored = legalActions.map((action) => {
    let score = scoreSingleAction(view, action, ctx);
    if (typeof ruleset?.hooks?.botScoreAction === 'function') {
      const custom = ruleset.hooks.botScoreAction(view, action, score, ctx);
      if (typeof custom === 'number' && Number.isFinite(custom)) {
        score = custom;
      }
    }
    return { action, score };
  });

  // Deterministic tie-breaking by score descending, then canonical action id ascending
  scored.sort((a, b) => {
    if (Math.abs(b.score - a.score) > 1e-9) return b.score - a.score;
    return a.action.id < b.action.id ? -1 : a.action.id > b.action.id ? 1 : 0;
  });

  return { scored, ctx };
}

/**
 * Reusable zero-leak Mahjong bot conforming to CONTRACT.md `bot(stateView, legalActions, level)`.
 */
export function chooseMahjongBotAction(stateView, legalActions, level = 'normal', ruleset = null) {
  if (!Array.isArray(legalActions) || legalActions.length === 0) {
    throw new Error('chooseMahjongBotAction received empty legalActions');
  }
  if (legalActions.length === 1) {
    return legalActions[0].id;
  }

  const profile = parseBotProfile(level);
  const { scored } = scoreAllActions(stateView, legalActions, profile, ruleset);
  return scored[0].action.id;
}

/**
 * Extracts a flat scalar feature dictionary for declarative Bot rules (`signals(view, actionList)`).
 */
export function extractMahjongSignals(stateView, legalActions = [], ruleset = null) {
  const allTiles = getConcealedFromView(stateView);
  const selfPlayer =
    stateView.viewerSeat !== null && Array.isArray(stateView.players)
      ? stateView.players[stateView.viewerSeat]
      : null;
  const openMeldCount = selfPlayer?.melds ? selfPlayer.melds.length : 0;
  const shantenOpts = getShantenOpts(stateView, ruleset);
  const shanten =
    allTiles.length > 0
      ? estimateShanten(allTiles, openMeldCount, shantenOpts)
      : 8;

  const doraSet = new Set(stateView.doraCodes || []);
  let doraCount = 0;
  for (const t of allTiles) {
    if (doraSet.has(t.code)) doraCount += 1;
    if (t.red) doraCount += 1;
  }

  const voidSuit = selfPlayer?.voidSuit || null;
  const voidTileCount = voidSuit
    ? allTiles.filter((t) => t.suit === voidSuit).length
    : 0;

  const opponentRiichiCount = (stateView.players || []).filter(
    (p) => p.seat !== stateView.viewerSeat && p.riichi,
  ).length;

  const scores = (stateView.players || []).map((p) => p.score);
  const selfScore = selfPlayer ? selfPlayer.score : 0;
  const maxOppScore =
    scores.length > 1
      ? Math.max(
          ...(stateView.players || [])
            .filter((p) => p.seat !== stateView.viewerSeat)
            .map((p) => p.score),
        )
      : 0;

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
    wallRemaining: stateView.wallRemaining ?? 0,
    handCount: allTiles.length,
    meldCount: openMeldCount,
    isMenzen: selfPlayer?.isMenzen ? 1 : 0,
    isDealer: stateView.viewerSeat === stateView.dealer ? 1 : 0,
    opponentRiichiCount,
    voidTileCount,
    doraCount,
    score: selfScore,
    scoreLead: selfScore - maxOppScore,
    legalCount: legalActions.length,
  };
}

export const MAHJONG_EVALUATOR_VERSION = 'mahjong-shanten-utility-v1';

/**
 * Resolves a stable, algorithmically meaningful evaluator version string for
 * `mahjong-core` and any variant ruleset built on top of it.
 */
export function resolveMahjongEvaluatorVersion(ruleset = null) {
  if (
    typeof ruleset?.evaluatorVersion === 'string' &&
    ruleset.evaluatorVersion.trim().length > 0
  ) {
    return ruleset.evaluatorVersion.trim();
  }
  if (
    typeof ruleset?.hooks?.botScoreAction === 'function' &&
    typeof ruleset?.id === 'string' &&
    ruleset.id.trim().length > 0
  ) {
    return `${MAHJONG_EVALUATOR_VERSION}+${ruleset.id.trim()}`;
  }
  return MAHJONG_EVALUATOR_VERSION;
}

/**
 * Evaluates every legal action on a consistent `[0, 1]` expected-utility scale
 * conforming to CONTRACT.md `evaluate(view, actionList, budget)`.
 */
export function evaluateMahjongActions(
  stateView,
  legalActions = [],
  budget = {},
  ruleset = null,
) {
  const evaluatorVersion = resolveMahjongEvaluatorVersion(ruleset);

  if (!Array.isArray(legalActions) || legalActions.length === 0) {
    return {
      metric: 'expected_utility',
      calibrated: false,
      evaluatorVersion,
      samples: 0,
      values: {},
      bestAction: null,
    };
  }

  const profile = parseBotProfile(budget?.level || 'hard');
  const { scored } = scoreAllActions(stateView, legalActions, profile, ruleset);

  const values = {};
  const top = scored[0].score;
  const scale = 60;

  for (const { action, score } of scored) {
    // Smooth logistic projection relative to best action + absolute win anchor
    if (action.type === 'tsumo' || action.type === 'ron') {
      values[action.id] = 0.98;
    } else {
      const diff = (score - top) / scale;
      const baseWinProb = Math.max(0.05, Math.min(0.85, 0.5 + (score / 400)));
      const rel = 1 / (1 + Math.exp(-diff));
      const val = Number(
        Math.max(0.01, Math.min(0.95, baseWinProb * 0.5 + rel * 0.5)).toFixed(4),
      );
      values[action.id] = val;
    }
  }

  return {
    metric: 'expected_utility',
    calibrated: false,
    evaluatorVersion,
    samples: legalActions.length,
    values,
    bestAction: scored[0].action.id,
  };
}
