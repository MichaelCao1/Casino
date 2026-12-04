/**
 * Authoritative four-seat Mahjong state machine (`engine.mjs`).
 *
 * Pure, immutable, JSON-serializable state transitions with explicit hooks for
 * all six independent Mahjong rulesets:
 *   mj-riichi, mj-sichuan, mj-guangdong, mj-tuidaohu, mj-hunan, mj-changsha.
 */

import {
  TILE_CODES_34,
  formatTileLabel,
  isSuitTile,
  isFlowerTile,
  sortTiles,
  buildWall,
} from './tiles.mjs';

import {
  checkWin,
  findWaits,
  findTenpaiDiscards,
  classifyWait,
} from './hand.mjs';

import {
  getActiveSetupPhase,
  advanceSetupPhases,
} from './phases.mjs';

import { observeState } from './observation.mjs';

export const PHASE = Object.freeze({
  SETUP: 'setup',
  PLAY_TURN: 'play_turn',
  CLAIM_WINDOW: 'claim_window',
  ROB_KONG_WINDOW: 'rob_kong_window',
  ENDED: 'ended',
});

export const ACTION_TYPE = Object.freeze({
  DISCARD: 'discard',
  RIICHI: 'riichi',
  TSUMO: 'tsumo',
  ANKAN: 'ankan',
  KAKAN: 'kakan',
  RON: 'ron',
  KONG: 'kong',
  PONG: 'pong',
  CHOW: 'chow',
  PASS: 'pass',
  CUSTOM: 'custom',
});

export const MELD_TYPE = Object.freeze({
  CHOW: 'chow',
  PONG: 'pong',
  OPEN_KONG: 'open_kong',
  CONCEALED_KONG: 'concealed_kong',
  ADDED_KONG: 'added_kong',
});

export const CLAIM_PRIORITY = Object.freeze({
  PASS: 0,
  CHOW: 1,
  PONG: 2,
  KONG: 2,
  WIN: 3,
});

const SEAT_WINDS = Object.freeze(['E', 'S', 'W', 'N']);

export const DEFAULT_RULESET_CONFIG = Object.freeze({
  deadWallSize: 0,
  initialDoraCount: 0,
  kanDoraTiming: 'none', // 'none' | 'immediate' | 'after_discard'
  autoReplaceFlowers: true,
  hideConcealedKongTiles: false,
  initialScore: 0,
  defaultDealer: 0,
  roundWind: 'E',
  honba: 0,
  riichiSticks: 0,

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
  riichiMinScore: 1000,
  riichiMinWall: 4,
  multiWinMode: 'all', // 'all' | 'head_bump' | 'abort_triple'
  continueAfterWin: false,
  minWallForKong: 1,
  maxTableKongs: 4,
  forbidKuikae: false,

  allowSevenPairs: true,
  strictSevenPairs: false,
  allowThirteenOrphans: false,
  require258Pair: false,
  wildTileCodes: [],
});

/**
 * Validates that a ruleset descriptor explicitly defines its identity and tile set.
 * Enforces that no anonymous/generic ruleset masquerades as a concrete variant.
 */
export function validateRuleset(ruleset) {
  if (!ruleset || typeof ruleset !== 'object') {
    throw new Error('createMahjongPlugin requires a ruleset object');
  }
  if (typeof ruleset.id !== 'string' || ruleset.id.trim().length === 0) {
    throw new Error('Ruleset must define a non-empty string `id`');
  }
  if (typeof ruleset.title !== 'string' || ruleset.title.trim().length === 0) {
    throw new Error(`Ruleset "${ruleset.id}" must define a non-empty string \`title\``);
  }
  if (!ruleset.tileSet) {
    throw new Error(`Ruleset "${ruleset.id}" must explicitly define \`tileSet\``);
  }
  const multiModes = ['all', 'head_bump', 'abort_triple'];
  if (ruleset.multiWinMode && !multiModes.includes(ruleset.multiWinMode)) {
    throw new Error(`Invalid multiWinMode: ${String(ruleset.multiWinMode)}`);
  }
}

/**
 * Merges static ruleset defaults with per-match `options` into a pure JSON config
 * persisted in `state.config`.
 */
export function resolveMatchConfig(ruleset, options = {}) {
  const base = {
    ...DEFAULT_RULESET_CONFIG,
    tileSet: ruleset.tileSet,
    deadWallSize: ruleset.deadWallSize ?? DEFAULT_RULESET_CONFIG.deadWallSize,
    initialDoraCount: ruleset.initialDoraCount ?? DEFAULT_RULESET_CONFIG.initialDoraCount,
    kanDoraTiming: ruleset.kanDoraTiming ?? DEFAULT_RULESET_CONFIG.kanDoraTiming,
    autoReplaceFlowers: ruleset.autoReplaceFlowers ?? DEFAULT_RULESET_CONFIG.autoReplaceFlowers,
    hideConcealedKongTiles:
      ruleset.hideConcealedKongTiles ?? DEFAULT_RULESET_CONFIG.hideConcealedKongTiles,
    initialScore: ruleset.initialScore ?? DEFAULT_RULESET_CONFIG.initialScore,
    defaultDealer: ruleset.defaultDealer ?? DEFAULT_RULESET_CONFIG.defaultDealer,
    roundWind: ruleset.roundWind ?? DEFAULT_RULESET_CONFIG.roundWind,
    honba: ruleset.honba ?? DEFAULT_RULESET_CONFIG.honba,
    riichiSticks: ruleset.riichiSticks ?? DEFAULT_RULESET_CONFIG.riichiSticks,

    allowChow: ruleset.allowChow ?? DEFAULT_RULESET_CONFIG.allowChow,
    allowPong: ruleset.allowPong ?? DEFAULT_RULESET_CONFIG.allowPong,
    allowOpenKong: ruleset.allowOpenKong ?? DEFAULT_RULESET_CONFIG.allowOpenKong,
    allowConcealedKong: ruleset.allowConcealedKong ?? DEFAULT_RULESET_CONFIG.allowConcealedKong,
    allowAddedKong: ruleset.allowAddedKong ?? DEFAULT_RULESET_CONFIG.allowAddedKong,
    allowRon: ruleset.allowRon ?? DEFAULT_RULESET_CONFIG.allowRon,
    allowTsumo: ruleset.allowTsumo ?? DEFAULT_RULESET_CONFIG.allowTsumo,
    allowRobKong: ruleset.allowRobKong ?? DEFAULT_RULESET_CONFIG.allowRobKong,
    allowRobConcealedKong:
      ruleset.allowRobConcealedKong ?? DEFAULT_RULESET_CONFIG.allowRobConcealedKong,
    allowRiichi: ruleset.allowRiichi ?? DEFAULT_RULESET_CONFIG.allowRiichi,
    riichiMinScore: ruleset.riichiMinScore ?? DEFAULT_RULESET_CONFIG.riichiMinScore,
    riichiMinWall: ruleset.riichiMinWall ?? DEFAULT_RULESET_CONFIG.riichiMinWall,
    multiWinMode: ruleset.multiWinMode ?? DEFAULT_RULESET_CONFIG.multiWinMode,
    continueAfterWin: ruleset.continueAfterWin ?? DEFAULT_RULESET_CONFIG.continueAfterWin,
    minWallForKong: ruleset.minWallForKong ?? DEFAULT_RULESET_CONFIG.minWallForKong,
    maxTableKongs: ruleset.maxTableKongs ?? DEFAULT_RULESET_CONFIG.maxTableKongs,
    forbidKuikae: ruleset.forbidKuikae ?? DEFAULT_RULESET_CONFIG.forbidKuikae,

    allowSevenPairs: ruleset.allowSevenPairs ?? DEFAULT_RULESET_CONFIG.allowSevenPairs,
    strictSevenPairs: ruleset.strictSevenPairs ?? DEFAULT_RULESET_CONFIG.strictSevenPairs,
    allowThirteenOrphans:
      ruleset.allowThirteenOrphans ?? DEFAULT_RULESET_CONFIG.allowThirteenOrphans,
    require258Pair: ruleset.require258Pair ?? DEFAULT_RULESET_CONFIG.require258Pair,
    wildTileCodes: Array.isArray(ruleset.wildTileCodes) ? [...ruleset.wildTileCodes] : [],
  };

  const resolved =
    typeof ruleset.resolveConfig === 'function'
      ? { ...base, ...ruleset.resolveConfig(options, base) }
      : { ...base };

  // Never serialize functions into state.config
  if (typeof resolved.tileSet === 'function') {
    resolved.tileSet = 'custom';
  }
  if (!Array.isArray(resolved.wildTileCodes)) {
    resolved.wildTileCodes = [];
  }
  if (!Number.isFinite(resolved.maxTableKongs)) {
    resolved.maxTableKongs = 99;
  }

  return resolved;
}

export function getPlayerConcealedTiles(player) {
  return player.drawnTile ? [...player.hand, player.drawnTile] : [...player.hand];
}

export function isPlayerMenzen(player) {
  return player.melds.every((m) => m.type === MELD_TYPE.CONCEALED_KONG);
}

export function seatDistance(fromSeat, toSeat, seats = 4) {
  return (toSeat - fromSeat + seats) % seats;
}

export function nextActiveSeat(state, fromSeat) {
  for (let step = 1; step <= state.seats; step += 1) {
    const candidate = (fromSeat + step) % state.seats;
    if (state.players[candidate].active) return candidate;
  }
  return fromSeat;
}

function getWildCodes(state, seat, ruleset) {
  if (typeof ruleset.wildTileCodes === 'function') {
    return ruleset.wildTileCodes(state, seat) || [];
  }
  return state.config.wildTileCodes || [];
}

function getStructuralOptions(state, seat, ruleset, customContext = null) {
  return {
    allowSevenPairs: state.config.allowSevenPairs,
    strictSevenPairs: state.config.strictSevenPairs,
    allowThirteenOrphans: state.config.allowThirteenOrphans,
    require258Pair: state.config.require258Pair,
    wildCodes: getWildCodes(state, seat, ruleset),
    allowedCodes: state.config.allowedCodes || TILE_CODES_34,
    customWinShapes: ruleset.hooks?.customWinShapes || null,
    customContext: customContext || { state, seat, player: state.players[seat] },
  };
}

/**
 * Evaluates Riichi-style Furiten status for `seat`:
 * - discardFuriten: any structural waiting tile appears in the player's own discardLog
 * - tempFuriten: player declined a winning discard since their last turn
 * - riichiFuriten: player declined a winning tile after declaring Riichi
 */
export function isPlayerFuriten(state, seat, ruleset) {
  const player = state.players[seat];
  const structOpts = getStructuralOptions(state, seat, ruleset);
  const waits = findWaits(player.hand, player.melds, structOpts);
  const waitCodes = waits.map((w) => w.code);
  const discardedSet = new Set(player.discardLog.map((d) => d.code));
  const discardFuriten = waitCodes.some((c) => discardedSet.has(c));

  return {
    isFuriten: discardFuriten || player.tempFuriten || player.riichiFuriten,
    discardFuriten,
    tempFuriten: player.tempFuriten,
    riichiFuriten: player.riichiFuriten,
    waitCodes,
  };
}

function buildWinContext(
  state,
  seat,
  winType,
  winTile,
  fromSeat,
  ruleset,
  structuralOverride = null,
  revealUraDora = false,
) {
  const player = state.players[seat];
  const standingTiles =
    winType === 'tsumo'
      ? [...player.hand]
      : [...player.hand];
  const handTiles =
    winType === 'tsumo'
      ? getPlayerConcealedTiles(player)
      : [...player.hand, winTile];

  const structOpts = getStructuralOptions(state, seat, ruleset, {
    state,
    seat,
    player,
    winType,
    winTile,
    fromSeat,
  });

  const structural =
    structuralOverride ||
    checkWin(handTiles, player.melds, {
      ...structOpts,
      winCode: winTile.code,
    });

  const waitTypesSet = new Set();
  for (const d of structural.standardDecomps) {
    for (const wt of classifyWait(d, winTile.code).all) waitTypesSet.add(wt);
  }
  if (structural.sevenPairs) waitTypesSet.add('tanki');
  if (structural.thirteenOrphans) {
    waitTypesSet.add(structural.thirteenOrphans.isThirteenWayWait ? 'kokushi13' : 'special');
  }
  if (structural.customShapes.length > 0) waitTypesSet.add('special');

  const furiten =
    winType === 'tsumo'
      ? { isFuriten: false, discardFuriten: false, tempFuriten: false, riichiFuriten: false, waitCodes: [] }
      : isPlayerFuriten(state, seat, ruleset);

  return {
    state,
    config: state.config,
    seat,
    player,
    winType,
    winTile: { ...winTile },
    fromSeat,
    handTiles,
    standingTiles,
    melds: player.melds,
    isMenzen: isPlayerMenzen(player),
    structural,
    waitTypes: [...waitTypesSet],
    isFirstTurn:
      state.turnNumber === 0 && !state.anyMeldCalled && player.discardLog.length === 0,
    isFirstUninterruptedTurn: !state.anyMeldCalled && player.discardLog.length === 0,
    isLastDraw: winType === 'tsumo' && state.wall.liveWall.length === 0,
    isLastDiscard: winType === 'ron' && state.wall.liveWall.length === 0,
    isAfterKongDraw: Boolean(state.turnFlags.afterKongDraw && winType === 'tsumo'),
    isAfterKongDiscard: Boolean(state.turnFlags.afterKongDiscard && winType === 'ron'),
    isAfterFlowerDraw: Boolean(state.turnFlags.afterFlowerDraw && winType === 'tsumo'),
    isRobKong: winType === 'rob_kong',
    isRobConcealedKong: Boolean(
      winType === 'rob_kong' && state.pendingKong?.kind === 'ankan',
    ),
    isRiichiDeclareDiscard: Boolean(
      winType === 'ron' && state.pendingDiscard?.isRiichiDeclare,
    ),
    furiten,
    isFuriten: furiten.isFuriten,
    passedWinTiles: [...player.passedWinTiles],
    doraIndicators: state.wall.doraIndicatorsPool
      .slice(0, state.wall.revealedDoraCount)
      .map((t) => ({ ...t })),
    uraDoraIndicators: revealUraDora
      ? state.wall.uraDoraIndicatorsPool
          .slice(0, state.wall.revealedDoraCount)
          .map((t) => ({ ...t }))
      : [],
    remainingWall: state.wall.liveWall.map((t) => ({ ...t })),
    wildTileCodes: getWildCodes(state, seat, ruleset),
    variantState: state.variantState,
  };
}

function validateWinWithHook(
  state,
  seat,
  winType,
  winTile,
  fromSeat,
  ruleset,
  revealUraDora = false,
) {
  const ctx = buildWinContext(
    state,
    seat,
    winType,
    winTile,
    fromSeat,
    ruleset,
    null,
    revealUraDora,
  );
  if (!ctx.structural.isWin) {
    return { ok: false, reason: '未成胡牌型', ctx };
  }
  if (typeof ruleset.hooks?.validateWin === 'function') {
    const res = ruleset.hooks.validateWin(ctx);
    if (!res || !res.ok) {
      return { ok: false, reason: res?.reason || '不满足该规则胡牌条件', details: res?.details, ctx };
    }
    return { ok: true, details: res.details || null, ctx };
  }
  return { ok: true, details: null, ctx };
}

function canDeclareKongWall(state) {
  if (state.tableKongs >= state.config.maxTableKongs) return false;
  if (state.wall.liveWall.length < state.config.minWallForKong) return false;
  if (state.config.deadWallSize > 0 && state.wall.rinshanTiles.length === 0) return false;
  return true;
}

function drawReplacementTile(state) {
  if (state.config.deadWallSize > 0 && state.wall.rinshanTiles.length > 0) {
    const tile = state.wall.rinshanTiles.shift();
    if (state.wall.liveWall.length > 0) {
      const shifted = state.wall.liveWall.pop();
      state.wall.deadWallOverflow.push(shifted);
    }
    return tile;
  }
  if (state.wall.liveWall.length > 0) {
    return state.wall.liveWall.pop();
  }
  return null;
}

function replaceFlowersForSeat(state, seat) {
  if (!state.config.autoReplaceFlowers) return false;
  const player = state.players[seat];
  let replacedAny = false;

  // Replace flowers in standing hand
  let idx = player.hand.findIndex((t) => isFlowerTile(t.code));
  while (idx >= 0) {
    const flower = player.hand.splice(idx, 1)[0];
    player.flowers.push(flower);
    replacedAny = true;
    state.events.push({
      type: 'flower',
      turn: state.turnNumber,
      seat,
      tile: { ...flower },
    });
    const rep = drawReplacementTile(state);
    if (rep) player.hand.push(rep);
    idx = player.hand.findIndex((t) => isFlowerTile(t.code));
  }
  player.hand = sortTiles(player.hand);

  // Replace flower in drawnTile
  while (player.drawnTile && isFlowerTile(player.drawnTile.code)) {
    const flower = player.drawnTile;
    player.flowers.push(flower);
    player.drawnTile = null;
    replacedAny = true;
    state.events.push({
      type: 'flower',
      turn: state.turnNumber,
      seat,
      tile: { ...flower },
    });
    player.drawnTile = drawReplacementTile(state);
  }

  return replacedAny;
}

function removeTilesFromHand(player, tileIds) {
  const removed = [];
  for (const id of tileIds) {
    if (player.drawnTile && player.drawnTile.id === id) {
      removed.push(player.drawnTile);
      player.drawnTile = null;
      continue;
    }
    const idx = player.hand.findIndex((t) => t.id === id);
    if (idx < 0) {
      throw new Error(`Tile id ${id} not found in seat ${player.seat} concealed hand`);
    }
    removed.push(player.hand.splice(idx, 1)[0]);
  }
  return removed;
}

function mergeDrawnTileIntoHand(player) {
  if (player.drawnTile) {
    player.hand = sortTiles([...player.hand, player.drawnTile]);
    player.drawnTile = null;
  }
}

function revealKanDora(state, count = 1) {
  const maxDora = state.wall.doraIndicatorsPool.length;
  for (let i = 0; i < count; i += 1) {
    if (state.wall.revealedDoraCount < maxDora) {
      state.wall.revealedDoraCount += 1;
      const ind = state.wall.doraIndicatorsPool[state.wall.revealedDoraCount - 1];
      state.events.push({
        type: 'kan_dora_revealed',
        turn: state.turnNumber,
        indicator: { ...ind },
      });
    }
  }
}

function finalizePendingRiichi(state, seat, meldInterrupted) {
  const player = state.players[seat];
  const isDouble =
    player.discardLog.length === 1 &&
    !state.anyMeldCalled;

  player.riichi = true;
  player.doubleRiichi = isDouble;
  player.ippatsu = !meldInterrupted;
  player.riichiTurn = state.turnNumber;
  player.score -= 1000;
  state.riichiSticks += 1;
  state.anyRiichiDeclared = true;

  state.events.push({
    type: 'riichi_declared',
    turn: state.turnNumber,
    seat,
    doubleRiichi: isDouble,
    riichiSticks: state.riichiSticks,
  });
}

function clearAllIppatsu(state) {
  for (const p of state.players) {
    p.ippatsu = false;
  }
}

function applyScoreDeltas(state, deltas) {
  if (!Array.isArray(deltas) || deltas.length !== state.seats) return;
  for (let s = 0; s < state.seats; s += 1) {
    const delta = deltas[s] ?? 0;
    if (typeof delta !== 'number' || !Number.isFinite(delta)) {
      throw new Error(`Invalid score delta for seat ${s}: ${String(delta)}`);
    }
    state.players[s].score += delta;
  }
}

function buildRevealedHandsSummary(state) {
  return state.players.map((p) => ({
    seat: p.seat,
    won: p.won,
    hand: p.hand.map((t) => ({ ...t })),
    drawnTile: p.drawnTile ? { ...p.drawnTile } : null,
    melds: p.melds.map((m) => ({
      type: m.type,
      code: m.code,
      fromSeat: m.fromSeat,
      tiles: m.tiles.map((t) => ({ ...t })),
    })),
    voidSuit: p.voidSuit,
    riichi: p.riichi,
    winRecord: p.winRecord ? structuredClone(p.winRecord) : null,
  }));
}

function checkAndApplyAbortiveDraw(state, trigger, info, ruleset) {
  if (typeof ruleset.hooks?.checkAbortiveDraw !== 'function') return false;
  const res = ruleset.hooks.checkAbortiveDraw({
    state,
    config: state.config,
    trigger,
    ...info,
    variantState: state.variantState,
  });
  if (!res) return false;

  const deltas = Array.isArray(res.scoreDeltas)
    ? [...res.scoreDeltas]
    : [0, 0, 0, 0];
  applyScoreDeltas(state, deltas);

  state.phase = PHASE.ENDED;
  state.pendingClaims = null;
  state.pendingKong = null;
  state.settlement = {
    kind: 'abortive_draw',
    code: res.code || 'abortive_draw',
    reason: res.reason || '中途流局',
    winners: [...state.handWinners],
    scoreDeltas: deltas,
    details: res.details || null,
    revealedHands: buildRevealedHandsSummary(state),
  };
  state.events.push({
    type: 'abortive_draw',
    turn: state.turnNumber,
    code: state.settlement.code,
    reason: state.settlement.reason,
  });
  return true;
}

function settleExhaustiveDraw(state, ruleset) {
  const tenpaiBySeat = state.players.map((p) => {
    if (!p.active) {
      return { seat: p.seat, active: false, isTenpai: false, waits: [] };
    }
    const structOpts = getStructuralOptions(state, p.seat, ruleset);
    const waits = findWaits(p.hand, p.melds, structOpts);
    return {
      seat: p.seat,
      active: true,
      isTenpai: waits.length > 0,
      waits: waits.map((w) => w.code),
      waitDetails: waits,
    };
  });

  let drawRes = {
    scoreDeltas: [0, 0, 0, 0],
    reason: '荒牌流局',
    winners: [...state.handWinners],
    breakdown: {
      tenpaiSeats: tenpaiBySeat.filter((t) => t.isTenpai).map((t) => t.seat),
    },
  };

  if (typeof ruleset.hooks?.settleExhaustiveDraw === 'function') {
    const custom = ruleset.hooks.settleExhaustiveDraw({
      state,
      config: state.config,
      tenpaiBySeat,
      variantState: state.variantState,
    });
    if (custom) {
      drawRes = {
        scoreDeltas: custom.scoreDeltas || [0, 0, 0, 0],
        reason: custom.reason || '荒牌流局',
        winners: Array.isArray(custom.winners) ? [...custom.winners] : [...state.handWinners],
        breakdown: custom.breakdown || null,
      };
    }
  }

  applyScoreDeltas(state, drawRes.scoreDeltas);

  state.phase = PHASE.ENDED;
  state.pendingClaims = null;
  state.pendingDiscard = null;
  state.pendingKong = null;
  state.settlement = {
    kind: 'exhaustive_draw',
    reason: drawRes.reason,
    winners: drawRes.winners,
    scoreDeltas: [...drawRes.scoreDeltas],
    tenpaiSeats: tenpaiBySeat.filter((t) => t.isTenpai).map((t) => t.seat),
    winHistory: structuredClone(state.winHistory),
    breakdown: drawRes.breakdown,
    revealedHands: buildRevealedHandsSummary(state),
  };

  state.events.push({
    type: 'exhaustive_draw',
    turn: state.turnNumber,
    reason: drawRes.reason,
    scoreDeltas: [...drawRes.scoreDeltas],
    tenpaiSeats: state.settlement.tenpaiSeats,
  });
}

function drawForSeat(state, seat, ruleset) {
  if (state.wall.liveWall.length === 0) {
    settleExhaustiveDraw(state, ruleset);
    return;
  }

  const tile = state.wall.liveWall.shift();
  const player = state.players[seat];
  player.drawnTile = tile;
  player.tempFuriten = false;
  player.passedWinTiles = [];

  state.currentSeat = seat;
  state.phase = PHASE.PLAY_TURN;
  state.turnNumber += 1;
  state.turnFlags = {
    afterKongDraw: false,
    afterKongDiscard: false,
    afterFlowerDraw: false,
    kuikaeBannedCodes: [],
  };

  if (replaceFlowersForSeat(state, seat)) {
    state.turnFlags.afterFlowerDraw = true;
  }

  if (player.drawnTile === null) {
    // Wall ran out during flower replacement
    settleExhaustiveDraw(state, ruleset);
    return;
  }

  state.events.push({
    type: 'draw',
    turn: state.turnNumber,
    seat,
    wallRemaining: state.wall.liveWall.length,
  });

  if (typeof ruleset.hooks?.onAfterDraw === 'function') {
    ruleset.hooks.onAfterDraw({
      state,
      seat,
      tile: player.drawnTile,
      variantState: state.variantState,
    });
  }
}

function defaultScoreWin(ctx) {
  const { winners, winType, fromSeat, state } = ctx;
  const deltas = [0, 0, 0, 0];
  const basePoints = 1000;

  for (const w of winners) {
    if (winType === 'tsumo') {
      const payers = state.players.filter((p) => p.active && p.seat !== w.seat);
      for (const payer of payers) {
        deltas[payer.seat] -= basePoints;
        deltas[w.seat] += basePoints;
      }
    } else {
      deltas[fromSeat] -= basePoints * 2;
      deltas[w.seat] += basePoints * 2;
    }
  }

  const sticksAwarded = ctx.riichiSticks || 0;
  if (sticksAwarded > 0 && winners.length > 0) {
    deltas[winners[0].seat] += sticksAwarded * 1000;
  }

  return {
    scoreDeltas: deltas,
    riichiSticksAwarded: sticksAwarded,
    reason:
      winType === 'tsumo'
        ? `${winners[0].seat}号位自摸胡牌`
        : winners.length > 1
          ? `一炮多响：${winners.map((w) => `${w.seat}号位`).join('、')}胡牌`
          : `${winners[0].seat}号位胡牌`,
    breakdown: {
      winType,
      fromSeat,
      winners: winners.map((w) => ({
        seat: w.seat,
        winTile: w.winTile.code,
        shapes: w.structural.shapes,
      })),
    },
  };
}

function resolveWinSettlement(state, winnerSeats, winType, winTile, fromSeat, ruleset) {
  const hasRiichiWinner = winnerSeats.some((s) => state.players[s].riichi);
  const winContexts = winnerSeats.map((s) => {
    const check = validateWinWithHook(
      state,
      s,
      winType,
      winTile,
      fromSeat,
      ruleset,
      Boolean(state.players[s].riichi),
    );
    return {
      ...check.ctx,
      validationDetails: check.details || null,
    };
  });

  const scoreCtx = {
    state,
    config: state.config,
    winners: winContexts,
    winType,
    winTile: { ...winTile },
    fromSeat,
    remainingWall: state.wall.liveWall.map((t) => ({ ...t })),
    doraIndicators: state.wall.doraIndicatorsPool
      .slice(0, state.wall.revealedDoraCount)
      .map((t) => ({ ...t })),
    uraDoraIndicators: hasRiichiWinner
      ? state.wall.uraDoraIndicatorsPool
          .slice(0, state.wall.revealedDoraCount)
          .map((t) => ({ ...t }))
      : [],
    riichiSticks: state.riichiSticks,
    honba: state.honba,
    variantState: state.variantState,
  };

  const rawScoreResult =
    typeof ruleset.hooks?.scoreWin === 'function'
      ? ruleset.hooks.scoreWin(scoreCtx)
      : defaultScoreWin(scoreCtx);
  const scoreResult =
    rawScoreResult && typeof rawScoreResult === 'object'
      ? rawScoreResult
      : defaultScoreWin(scoreCtx);

  const deltas = Array.isArray(scoreResult.scoreDeltas)
    ? [...scoreResult.scoreDeltas]
    : [0, 0, 0, 0];
  applyScoreDeltas(state, deltas);

  const rawSticksAwarded =
    typeof scoreResult.riichiSticksAwarded === 'number'
      ? scoreResult.riichiSticksAwarded
      : state.riichiSticks;
  const sticksAwarded = Math.min(state.riichiSticks, Math.max(0, rawSticksAwarded));
  if (sticksAwarded > 0) {
    state.riichiSticks = Math.max(0, state.riichiSticks - sticksAwarded);
  }

  for (const w of winContexts) {
    const p = state.players[w.seat];
    p.won = true;
    p.winRecord = {
      winType,
      winTile: { ...winTile },
      fromSeat,
      turn: state.turnNumber,
      scoreDelta: deltas[w.seat],
      shapes: [...w.structural.shapes],
      details: w.validationDetails,
    };
    if (!state.handWinners.includes(w.seat)) {
      state.handWinners.push(w.seat);
    }
  }

  state.winHistory.push({
    turn: state.turnNumber,
    winType,
    fromSeat,
    winTile: { ...winTile },
    winners: [...winnerSeats],
    scoreDeltas: deltas,
    reason: scoreResult.reason,
    breakdown: scoreResult.breakdown || null,
  });

  state.events.push({
    type: 'win',
    turn: state.turnNumber,
    winType,
    fromSeat,
    winTile: { ...winTile },
    winners: [...winnerSeats],
    scoreDeltas: deltas,
    reason: scoreResult.reason,
  });

  if (state.config.continueAfterWin) {
    for (const s of winnerSeats) {
      state.players[s].active = false;
    }
  }

  const activeCount = state.players.filter((p) => p.active).length;
  const defaultContinue = Boolean(state.config.continueAfterWin) && activeCount >= 2;

  const shouldContinue =
    typeof ruleset.hooks?.shouldContinueAfterWin === 'function'
      ? Boolean(
          ruleset.hooks.shouldContinueAfterWin({
            state,
            winners: winContexts,
            activeCount,
            winType,
            fromSeat,
            variantState: state.variantState,
          }),
        )
      : defaultContinue;

  state.pendingClaims = null;
  state.pendingDiscard = null;
  state.pendingKong = null;

  if (shouldContinue) {
    const nextSeat =
      typeof ruleset.hooks?.nextTurnAfterWin === 'function'
        ? ruleset.hooks.nextTurnAfterWin({
            state,
            winners: winContexts,
            fromSeat,
            winType,
            variantState: state.variantState,
          })
        : nextActiveSeat(
            state,
            winType === 'tsumo' ? winnerSeats[0] : winnerSeats[winnerSeats.length - 1],
          );

    drawForSeat(state, nextSeat, ruleset);
    return;
  }

  // Hand ends now
  if (winnerSeats.some((s) => state.players[s].riichi)) {
    state.uraDoraRevealed = true;
  }

  state.phase = PHASE.ENDED;
  state.settlement = {
    kind: 'win',
    winType,
    fromSeat,
    winTile: { ...winTile },
    winners: Array.isArray(scoreResult.winners)
      ? [...scoreResult.winners]
      : [...state.handWinners],
    reason: scoreResult.reason || '胡牌结算',
    scoreDeltas: deltas,
    winHistory: structuredClone(state.winHistory),
    breakdown: scoreResult.breakdown || null,
    revealedHands: buildRevealedHandsSummary(state),
  };
}

function buildDiscardClaimOptions(state, discarder, tile, ruleset) {
  const optionsBySeat = {};
  const eligibleSeats = [];
  const nextSeat = nextActiveSeat(state, discarder);

  for (let step = 1; step < state.seats; step += 1) {
    const s = (discarder + step) % state.seats;
    const player = state.players[s];
    if (!player.active) continue;

    const actions = [];
    const label = formatTileLabel(tile.code, tile.red);

    // 1. Ron
    if (state.config.allowRon) {
      const check = validateWinWithHook(state, s, 'ron', tile, discarder, ruleset);
      const claimAllowed =
        check.ok &&
        (typeof ruleset.hooks?.canClaim !== 'function' ||
          ruleset.hooks.canClaim({
            state,
            seat: s,
            claimType: 'ron',
            tile,
            fromSeat: discarder,
            winContext: check.ctx,
            variantState: state.variantState,
          }) !== false);

      if (claimAllowed) {
        actions.push({
          id: 'ron',
          type: ACTION_TYPE.RON,
          priority: CLAIM_PRIORITY.WIN,
          label: `荣和 ${label}`,
          code: tile.code,
          tile: { ...tile },
          fromSeat: discarder,
          winDetails: check.details || null,
        });
      }
    }

    // 2. Open Kong (明杠)
    if (
      state.config.allowOpenKong &&
      !player.riichi &&
      canDeclareKongWall(state)
    ) {
      const matches = player.hand.filter((t) => t.code === tile.code);
      if (matches.length === 3) {
        const allowed =
          typeof ruleset.hooks?.canClaim !== 'function' ||
          ruleset.hooks.canClaim({
            state,
            seat: s,
            claimType: 'kong',
            tile,
            fromSeat: discarder,
            useTiles: matches,
            variantState: state.variantState,
          }) !== false;

        if (allowed) {
          actions.push({
            id: 'kong',
            type: ACTION_TYPE.KONG,
            priority: CLAIM_PRIORITY.KONG,
            label: `明杠 ${label}`,
            code: tile.code,
            tileIds: matches.map((t) => t.id),
            fromSeat: discarder,
          });
        }
      }
    }

    // 3. Pong (碰)
    if (state.config.allowPong && !player.riichi) {
      const matches = player.hand.filter((t) => t.code === tile.code);
      if (matches.length >= 2) {
        const seenSigs = new Set();
        for (let i = 0; i < matches.length; i += 1) {
          for (let j = i + 1; j < matches.length; j += 1) {
            const pair = [matches[i], matches[j]];
            const sig = pair
              .map((t) => (t.red ? 'r' : 'n'))
              .sort()
              .join(',');
            if (seenSigs.has(sig)) continue;
            seenSigs.add(sig);

            const kuikaeBanned = state.config.forbidKuikae ? [tile.code] : [];
            if (state.config.forbidKuikae) {
              const rem = player.hand.filter((t) => t.id !== pair[0].id && t.id !== pair[1].id);
              if (rem.length > 0 && rem.every((t) => kuikaeBanned.includes(t.code))) {
                continue;
              }
            }

            const allowed =
              typeof ruleset.hooks?.canClaim !== 'function' ||
              ruleset.hooks.canClaim({
                state,
                seat: s,
                claimType: 'pong',
                tile,
                fromSeat: discarder,
                useTiles: pair,
                variantState: state.variantState,
              }) !== false;

            if (allowed) {
              const hasRed = pair.some((t) => t.red);
              actions.push({
                id: `pong:${pair[0].id},${pair[1].id}`,
                type: ACTION_TYPE.PONG,
                priority: CLAIM_PRIORITY.PONG,
                label: hasRed ? `碰 ${label}（含赤）` : `碰 ${label}`,
                code: tile.code,
                tileIds: [pair[0].id, pair[1].id],
                kuikaeBannedCodes: kuikaeBanned,
                fromSeat: discarder,
              });
            }
          }
        }
      }
    }

    // 4. Chow (吃) — strictly counterclockwise next active seat only
    if (
      state.config.allowChow &&
      !player.riichi &&
      s === nextSeat &&
      isSuitTile(tile.code)
    ) {
      const suit = tile.suit;
      const rank = tile.rank;
      const patterns = [
        { need: [rank - 2, rank - 1], suji: rank - 3 },
        { need: [rank - 1, rank + 1], suji: null },
        { need: [rank + 1, rank + 2], suji: rank + 3 },
      ];

      for (const pat of patterns) {
        const [r1, r2] = pat.need;
        if (r1 < 1 || r1 > 9 || r2 < 1 || r2 > 9) continue;
        const c1 = `${r1}${suit}`;
        const c2 = `${r2}${suit}`;
        const t1List = player.hand.filter((t) => t.code === c1);
        const t2List = player.hand.filter((t) => t.code === c2);
        if (t1List.length === 0 || t2List.length === 0) continue;

        const seenCombo = new Set();
        for (const a of t1List) {
          for (const b of t2List) {
            const sig = `${a.code}:${a.red ? 'r' : 'n'}|${b.code}:${b.red ? 'r' : 'n'}`;
            if (seenCombo.has(sig)) continue;
            seenCombo.add(sig);

            const kuikaeBanned = [];
            if (state.config.forbidKuikae) {
              kuikaeBanned.push(tile.code);
              if (pat.suji !== null && pat.suji >= 1 && pat.suji <= 9) {
                kuikaeBanned.push(`${pat.suji}${suit}`);
              }
              const rem = player.hand.filter((t) => t.id !== a.id && t.id !== b.id);
              if (rem.length > 0 && rem.every((t) => kuikaeBanned.includes(t.code))) {
                continue;
              }
            }

            const allowed =
              typeof ruleset.hooks?.canClaim !== 'function' ||
              ruleset.hooks.canClaim({
                state,
                seat: s,
                claimType: 'chow',
                tile,
                fromSeat: discarder,
                useTiles: [a, b],
                variantState: state.variantState,
              }) !== false;

            if (allowed) {
              const seqCodes = [c1, c2, tile.code].sort(
                (x, y) => Number(x[0]) - Number(y[0]),
              );
              const seqLabel = seqCodes.map((c) => formatTileLabel(c)).join('');
              actions.push({
                id: `chow:${a.id},${b.id}`,
                type: ACTION_TYPE.CHOW,
                priority: CLAIM_PRIORITY.CHOW,
                label: `吃 ${seqLabel}（用${formatTileLabel(a.code, a.red)}+${formatTileLabel(b.code, b.red)}）`,
                code: tile.code,
                tileIds: [a.id, b.id],
                sequenceCodes: seqCodes,
                kuikaeBannedCodes: kuikaeBanned,
                fromSeat: discarder,
              });
            }
          }
        }
      }
    }

    if (actions.length > 0) {
      actions.push({
        id: 'pass',
        type: ACTION_TYPE.PASS,
        priority: CLAIM_PRIORITY.PASS,
        label: '过',
      });
      optionsBySeat[s] = actions;
      eligibleSeats.push(s);
    }
  }

  return { eligibleSeats, optionsBySeat };
}

function buildRobKongClaimOptions(state, kongSeat, tile, kongKind, ruleset) {
  const allowRob =
    kongKind === 'ankan'
      ? state.config.allowRobConcealedKong
      : state.config.allowRobKong;
  if (!allowRob) return { eligibleSeats: [], optionsBySeat: {} };

  const optionsBySeat = {};
  const eligibleSeats = [];
  const label = formatTileLabel(tile.code, tile.red);

  for (let step = 1; step < state.seats; step += 1) {
    const s = (kongSeat + step) % state.seats;
    const player = state.players[s];
    if (!player.active) continue;

    const check = validateWinWithHook(state, s, 'rob_kong', tile, kongSeat, ruleset);
    const allowed =
      check.ok &&
      (typeof ruleset.hooks?.canClaim !== 'function' ||
        ruleset.hooks.canClaim({
          state,
          seat: s,
          claimType: 'rob_kong',
          tile,
          fromSeat: kongSeat,
          kongKind,
          winContext: check.ctx,
          variantState: state.variantState,
        }) !== false);

    if (allowed) {
      optionsBySeat[s] = [
        {
          id: 'ron',
          type: ACTION_TYPE.RON,
          priority: CLAIM_PRIORITY.WIN,
          label: `抢杠胡 ${label}`,
          code: tile.code,
          tile: { ...tile },
          fromSeat: kongSeat,
          isRobKong: true,
          winDetails: check.details || null,
        },
        {
          id: 'pass',
          type: ACTION_TYPE.PASS,
          priority: CLAIM_PRIORITY.PASS,
          label: '过',
        },
      ];
      eligibleSeats.push(s);
    }
  }

  return { eligibleSeats, optionsBySeat };
}

function canResolvePendingClaims(state) {
  const pc = state.pendingClaims;
  if (!pc) return false;

  const undecided = pc.eligibleSeats.filter((s) => !(s in pc.responses));
  if (undecided.length === 0) return true;

  const submittedNonPass = [];
  for (const s of pc.eligibleSeats) {
    const chosenId = pc.responses[s];
    if (!chosenId || chosenId === 'pass') continue;
    const action = pc.optionsBySeat[s].find((a) => a.id === chosenId);
    if (action) submittedNonPass.push({ seat: s, action });
  }

  if (submittedNonPass.length === 0) {
    // Nobody has claimed yet; must wait for undecided seats.
    return false;
  }

  const maxSubmittedPriority = Math.max(...submittedNonPass.map((x) => x.action.priority));

  if (maxSubmittedPriority === CLAIM_PRIORITY.CHOW) {
    // Wait if any undecided seat can Pong, Kong, or Win.
    for (const u of undecided) {
      if (pc.optionsBySeat[u].some((a) => a.priority >= CLAIM_PRIORITY.PONG)) {
        return false;
      }
    }
    return true;
  }

  if (maxSubmittedPriority === CLAIM_PRIORITY.PONG) {
    // Wait ONLY if any undecided seat can Win.
    for (const u of undecided) {
      if (pc.optionsBySeat[u].some((a) => a.priority >= CLAIM_PRIORITY.WIN)) {
        return false;
      }
    }
    return true;
  }

  if (maxSubmittedPriority === CLAIM_PRIORITY.WIN) {
    const multiMode = state.config.multiWinMode;
    if (multiMode === 'head_bump') {
      const winSeats = submittedNonPass
        .filter((x) => x.action.priority === CLAIM_PRIORITY.WIN)
        .map((x) => x.seat);
      const bestDist = Math.min(
        ...winSeats.map((ws) => seatDistance(pc.fromSeat, ws, state.seats)),
      );
      for (const u of undecided) {
        const uCanWin = pc.optionsBySeat[u].some((a) => a.priority === CLAIM_PRIORITY.WIN);
        if (uCanWin && seatDistance(pc.fromSeat, u, state.seats) < bestDist) {
          return false;
        }
      }
      return true;
    }

    // For 'all' and 'abort_triple', wait if any undecided seat can also Win.
    for (const u of undecided) {
      if (pc.optionsBySeat[u].some((a) => a.priority === CLAIM_PRIORITY.WIN)) {
        return false;
      }
    }
    return true;
  }

  return false;
}

function finalizeKongAfterNoRob(state, ruleset) {
  const pk = state.pendingKong;
  const seat = pk.seat;
  const player = state.players[seat];
  let meld;

  if (pk.kind === 'kakan') {
    meld = player.melds[pk.meldIndex];
    meld.type = MELD_TYPE.ADDED_KONG;
    meld.tiles.push(pk.tile);
  } else {
    // ankan: remove remaining 3 copies from hand/drawnTile
    const remaining3 = removeTilesFromHand(player, pk.otherTileIds);
    mergeDrawnTileIntoHand(player);
    meld = {
      type: MELD_TYPE.CONCEALED_KONG,
      code: pk.tile.code,
      fromSeat: seat,
      calledTileId: null,
      tiles: sortTiles([pk.tile, ...remaining3]),
    };
    player.melds.push(meld);
  }

  state.pendingKong = null;
  state.pendingClaims = null;
  state.tableKongs += 1;
  state.anyMeldCalled = true;
  clearAllIppatsu(state);

  state.events.push({
    type: pk.kind,
    turn: state.turnNumber,
    seat,
    code:
      pk.kind === 'ankan' && state.config.hideConcealedKongTiles
        ? null
        : meld.code,
  });

  if (typeof ruleset.hooks?.onKong === 'function') {
    const kongRes = ruleset.hooks.onKong({
      state,
      seat,
      kongType: pk.kind === 'kakan' ? MELD_TYPE.ADDED_KONG : MELD_TYPE.CONCEALED_KONG,
      code: meld.code,
      fromSeat: seat,
      meld,
      variantState: state.variantState,
    });
    if (kongRes?.scoreDeltas) {
      applyScoreDeltas(state, kongRes.scoreDeltas);
    }
  }

  if (
    checkAndApplyAbortiveDraw(
      state,
      'after_kong',
      { seat, kongType: pk.kind, code: meld.code },
      ruleset,
    )
  ) {
    return;
  }

  if (state.config.kanDoraTiming === 'immediate') {
    revealKanDora(state, 1);
  } else if (state.config.kanDoraTiming === 'after_discard') {
    // In Riichi, ankan reveals kan dora immediately; kakan/open_kong reveal after discard
    if (pk.kind === 'ankan') {
      revealKanDora(state, 1);
    } else {
      state.pendingKanDora += 1;
    }
  }

  const rep = drawReplacementTile(state);
  if (!rep) {
    settleExhaustiveDraw(state, ruleset);
    return;
  }

  player.drawnTile = rep;
  player.tempFuriten = false;
  player.passedWinTiles = [];
  state.currentSeat = seat;
  state.phase = PHASE.PLAY_TURN;
  state.turnFlags = {
    afterKongDraw: true,
    afterKongDiscard: false,
    afterFlowerDraw: false,
    kuikaeBannedCodes: [],
  };

  if (replaceFlowersForSeat(state, seat)) {
    state.turnFlags.afterFlowerDraw = true;
  }
  if (!player.drawnTile) {
    settleExhaustiveDraw(state, ruleset);
  }
}

function resolvePendingClaims(state, ruleset) {
  const pc = state.pendingClaims;
  const isRobKong = state.phase === PHASE.ROB_KONG_WINDOW;

  const chosen = [];
  for (const s of pc.eligibleSeats) {
    const actionId = pc.responses[s];
    if (!actionId || actionId === 'pass') continue;
    const action = pc.optionsBySeat[s].find((a) => a.id === actionId);
    if (action) chosen.push({ seat: s, action });
  }

  // Case 1: One or more Win claims
  const winClaims = chosen
    .filter((c) => c.action.priority === CLAIM_PRIORITY.WIN)
    .sort(
      (a, b) =>
        seatDistance(pc.fromSeat, a.seat, state.seats) -
        seatDistance(pc.fromSeat, b.seat, state.seats),
    );

  if (winClaims.length > 0) {
    if (isRobKong) {
      const robTile = state.pendingKong.tile;
      const fromSeat = state.pendingKong.seat;
      if (state.config.multiWinMode === 'abort_triple' && winClaims.length >= 3) {
        // Return tile to kong declarer's hand for conservation before abortive draw
        state.players[fromSeat].hand = sortTiles([...state.players[fromSeat].hand, robTile]);
        state.pendingKong = null;
        state.pendingClaims = null;
        state.phase = PHASE.ENDED;
        state.settlement = {
          kind: 'abortive_draw',
          code: 'sanchahou',
          reason: '三家和了流局',
          winners: [...state.handWinners],
          scoreDeltas: [0, 0, 0, 0],
          revealedHands: buildRevealedHandsSummary(state),
        };
        return;
      }

      const activeWins =
        state.config.multiWinMode === 'head_bump' ? [winClaims[0]] : winClaims;
      state.tableWonTiles.push(robTile);
      resolveWinSettlement(
        state,
        activeWins.map((w) => w.seat),
        'rob_kong',
        robTile,
        fromSeat,
        ruleset,
      );
      return;
    }

    // Discard Ron
    const disc = state.pendingDiscard;
    const discarder = state.players[disc.seat];
    discarder.discards.push(disc.tile);
    const lastLog = discarder.discardLog[discarder.discardLog.length - 1];

    // Riichi declaration is aborted when its discard is Ron'd
    state.pendingRiichiSeat = null;

    if (state.config.multiWinMode === 'abort_triple' && winClaims.length >= 3) {
      state.pendingDiscard = null;
      state.pendingClaims = null;
      state.phase = PHASE.ENDED;
      state.settlement = {
        kind: 'abortive_draw',
        code: 'sanchahou',
        reason: '三家和了流局',
        winners: [...state.handWinners],
        scoreDeltas: [0, 0, 0, 0],
        revealedHands: buildRevealedHandsSummary(state),
      };
      state.events.push({
        type: 'abortive_draw',
        turn: state.turnNumber,
        code: 'sanchahou',
        reason: '三家和了流局',
      });
      return;
    }

    const activeWins =
      state.config.multiWinMode === 'head_bump' ? [winClaims[0]] : winClaims;
    if (lastLog) {
      lastLog.claimedBy = activeWins.map((w) => w.seat);
      lastLog.claimType = 'ron';
    }

    resolveWinSettlement(
      state,
      activeWins.map((w) => w.seat),
      'ron',
      disc.tile,
      disc.seat,
      ruleset,
    );
    return;
  }

  // Case 2: All passed in Rob-Kong window
  if (isRobKong) {
    finalizeKongAfterNoRob(state, ruleset);
    return;
  }

  // Case 3: Highest-priority non-win meld claim (Kong/Pong > Chow)
  chosen.sort((a, b) => {
    if (b.action.priority !== a.action.priority) {
      return b.action.priority - a.action.priority;
    }
    return (
      seatDistance(pc.fromSeat, a.seat, state.seats) -
      seatDistance(pc.fromSeat, b.seat, state.seats)
    );
  });

  if (chosen.length > 0) {
    const winner = chosen[0];
    const disc = state.pendingDiscard;
    const discarder = state.players[disc.seat];
    const claimer = state.players[winner.seat];

    // If discarder declared Riichi and was NOT Ron'd, Riichi succeeds (but ippatsu is broken by meld)
    if (state.pendingKanDora > 0) {
      revealKanDora(state, state.pendingKanDora);
      state.pendingKanDora = 0;
    }

    if (state.pendingRiichiSeat !== null) {
      finalizePendingRiichi(state, state.pendingRiichiSeat, true);
      state.pendingRiichiSeat = null;
    }

    clearAllIppatsu(state);
    state.anyMeldCalled = true;

    const lastLog = discarder.discardLog[discarder.discardLog.length - 1];
    if (lastLog) {
      lastLog.claimedBy = [winner.seat];
      lastLog.claimType = winner.action.type;
    }

    const usedHandTiles = removeTilesFromHand(claimer, winner.action.tileIds);
    const meldType =
      winner.action.type === ACTION_TYPE.KONG
        ? MELD_TYPE.OPEN_KONG
        : winner.action.type === ACTION_TYPE.PONG
          ? MELD_TYPE.PONG
          : MELD_TYPE.CHOW;

    const meld = {
      type: meldType,
      code: winner.action.code,
      fromSeat: disc.seat,
      calledTileId: disc.tile.id,
      tiles: sortTiles([...usedHandTiles, disc.tile]),
    };
    claimer.melds.push(meld);
    claimer.tempFuriten = false;
    claimer.passedWinTiles = [];

    state.pendingDiscard = null;
    state.pendingClaims = null;

    state.events.push({
      type: winner.action.type,
      turn: state.turnNumber,
      seat: winner.seat,
      fromSeat: disc.seat,
      code: meld.code,
      tile: { ...disc.tile },
    });

    if (typeof ruleset.hooks?.onAfterMeld === 'function') {
      ruleset.hooks.onAfterMeld({
        state,
        seat: winner.seat,
        fromSeat: disc.seat,
        meld,
        variantState: state.variantState,
      });
    }

    if (meldType === MELD_TYPE.OPEN_KONG) {
      state.tableKongs += 1;
      if (typeof ruleset.hooks?.onKong === 'function') {
        const kongRes = ruleset.hooks.onKong({
          state,
          seat: winner.seat,
          kongType: MELD_TYPE.OPEN_KONG,
          code: meld.code,
          fromSeat: disc.seat,
          meld,
          variantState: state.variantState,
        });
        if (kongRes?.scoreDeltas) applyScoreDeltas(state, kongRes.scoreDeltas);
      }

      if (
        checkAndApplyAbortiveDraw(
          state,
          'after_kong',
          { seat: winner.seat, kongType: 'open_kong', code: meld.code },
          ruleset,
        )
      ) {
        return;
      }

      if (state.config.kanDoraTiming === 'immediate') {
        revealKanDora(state, 1);
      } else if (state.config.kanDoraTiming === 'after_discard') {
        state.pendingKanDora += 1;
      }

      const rep = drawReplacementTile(state);
      if (!rep) {
        settleExhaustiveDraw(state, ruleset);
        return;
      }
      claimer.drawnTile = rep;
      state.currentSeat = winner.seat;
      state.phase = PHASE.PLAY_TURN;
      state.turnFlags = {
        afterKongDraw: true,
        afterKongDiscard: false,
        afterFlowerDraw: false,
        kuikaeBannedCodes: [],
      };
      if (replaceFlowersForSeat(state, winner.seat)) {
        state.turnFlags.afterFlowerDraw = true;
      }
      if (!claimer.drawnTile) {
        settleExhaustiveDraw(state, ruleset);
      }
      return;
    }

    // Pong or Chow: claimer must now discard
    state.currentSeat = winner.seat;
    state.phase = PHASE.PLAY_TURN;
    state.turnFlags = {
      afterKongDraw: false,
      afterKongDiscard: false,
      afterFlowerDraw: false,
      kuikaeBannedCodes: winner.action.kuikaeBannedCodes || [],
    };
    return;
  }

  // Case 4: All passed on discard
  completeUnclaimedDiscard(state, ruleset);
}

function completeUnclaimedDiscard(state, ruleset) {
  const disc = state.pendingDiscard;
  const discarder = state.players[disc.seat];

  discarder.discards.push(disc.tile);
  state.pendingDiscard = null;
  state.pendingClaims = null;

  if (state.pendingKanDora > 0) {
    revealKanDora(state, state.pendingKanDora);
    state.pendingKanDora = 0;
  }

  if (state.pendingRiichiSeat !== null) {
    finalizePendingRiichi(state, state.pendingRiichiSeat, false);
    state.pendingRiichiSeat = null;
  }

  if (typeof ruleset.hooks?.onAfterDiscard === 'function') {
    ruleset.hooks.onAfterDiscard({
      state,
      seat: disc.seat,
      tile: disc.tile,
      isRiichiDeclare: disc.isRiichiDeclare,
      isTsumogiri: disc.isTsumogiri,
      variantState: state.variantState,
    });
  }

  if (
    checkAndApplyAbortiveDraw(
      state,
      'after_discard',
      { seat: disc.seat, tile: disc.tile },
      ruleset,
    )
  ) {
    return;
  }

  const nextSeat = nextActiveSeat(state, disc.seat);
  drawForSeat(state, nextSeat, ruleset);
}

/**
 * Computes legal actions for `seat` during `play_turn`.
 */
function computePlayTurnLegal(state, seat, ruleset) {
  if (state.currentSeat !== seat) return [];
  const player = state.players[seat];
  const allTiles = getPlayerConcealedTiles(player);
  const actions = [];

  // 1. Tsumo (only when player holds a freshly drawn tile)
  if (state.config.allowTsumo && player.drawnTile) {
    const check = validateWinWithHook(
      state,
      seat,
      'tsumo',
      player.drawnTile,
      seat,
      ruleset,
    );
    if (check.ok) {
      actions.push({
        id: 'tsumo',
        type: ACTION_TYPE.TSUMO,
        label: `自摸胡 ${formatTileLabel(player.drawnTile.code, player.drawnTile.red)}`,
        tile: { ...player.drawnTile },
        winDetails: check.details || null,
      });
    }
  }

  // 2. Concealed Kong (Ankan)
  if (
    state.config.allowConcealedKong &&
    player.drawnTile &&
    canDeclareKongWall(state)
  ) {
    const byCode = new Map();
    for (const t of allTiles) {
      if (!byCode.has(t.code)) byCode.set(t.code, []);
      byCode.get(t.code).push(t);
    }

    for (const [code, list] of byCode.entries()) {
      if (list.length !== 4) continue;

      if (player.riichi) {
        // Riichi ankan rule: must be drawn tile and must not alter waits
        if (player.drawnTile.code !== code) continue;
        const structOpts = getStructuralOptions(state, seat, ruleset);
        const beforeWaits = findWaits(player.hand, player.melds, structOpts)
          .map((w) => w.code)
          .sort()
          .join(',');
        const handAfterAnkan = allTiles.filter((t) => t.code !== code);
        const fakeMelds = [...player.melds, { type: MELD_TYPE.CONCEALED_KONG, code, tiles: list }];
        const afterWaits = findWaits(handAfterAnkan, fakeMelds, structOpts)
          .map((w) => w.code)
          .sort()
          .join(',');
        if (beforeWaits.length === 0 || beforeWaits !== afterWaits) continue;
      }

      const allowed =
        typeof ruleset.hooks?.canClaim !== 'function' ||
        ruleset.hooks.canClaim({
          state,
          seat,
          claimType: 'ankan',
          code,
          useTiles: list,
          variantState: state.variantState,
        }) !== false;

      if (allowed) {
        actions.push({
          id: `ankan:${code}`,
          type: ACTION_TYPE.ANKAN,
          label: `暗杠 ${formatTileLabel(code)}`,
          code,
          tileIds: list.map((t) => t.id),
        });
      }
    }
  }

  // 3. Added Kong (Kakan)
  if (
    state.config.allowAddedKong &&
    player.drawnTile &&
    !player.riichi &&
    canDeclareKongWall(state)
  ) {
    for (let mIdx = 0; mIdx < player.melds.length; mIdx += 1) {
      const meld = player.melds[mIdx];
      if (meld.type !== MELD_TYPE.PONG) continue;
      const match = allTiles.find((t) => t.code === meld.code);
      if (!match) continue;

      const allowed =
        typeof ruleset.hooks?.canClaim !== 'function' ||
        ruleset.hooks.canClaim({
          state,
          seat,
          claimType: 'kakan',
          code: meld.code,
          meldIndex: mIdx,
          tile: match,
          variantState: state.variantState,
        }) !== false;

      if (allowed) {
        actions.push({
          id: `kakan:${mIdx}:${match.id}`,
          type: ACTION_TYPE.KAKAN,
          label: `补杠 ${formatTileLabel(match.code, match.red)}`,
          code: match.code,
          meldIndex: mIdx,
          tileId: match.id,
          tile: { ...match },
        });
      }
    }
  }

  // 4. Riichi Declaration
  if (
    state.config.allowRiichi &&
    !player.riichi &&
    isPlayerMenzen(player) &&
    player.drawnTile &&
    player.score >= state.config.riichiMinScore &&
    state.wall.liveWall.length >= state.config.riichiMinWall
  ) {
    const structOpts = getStructuralOptions(state, seat, ruleset);
    const tenpaiMap = findTenpaiDiscards(allTiles, player.melds, structOpts);

    for (const tile of allTiles) {
      const waits = tenpaiMap[tile.code];
      if (!waits || waits.length === 0) continue;

      const allowed =
        typeof ruleset.hooks?.canDeclareRiichi !== 'function' ||
        ruleset.hooks.canDeclareRiichi({
          state,
          seat,
          tile,
          waits,
          variantState: state.variantState,
        }) !== false;

      if (allowed) {
        actions.push({
          id: `riichi:${tile.id}`,
          type: ACTION_TYPE.RIICHI,
          label: `立直 打出 ${formatTileLabel(tile.code, tile.red)}`,
          tileId: tile.id,
          tile: { ...tile },
          waits: waits.map((w) => w.code),
          isTsumogiri: Boolean(player.drawnTile && player.drawnTile.id === tile.id),
        });
      }
    }
  }

  // 5. Extra custom turn actions (e.g. Riichi 九种九牌, Changsha 开杠 / 海底)
  if (typeof ruleset.hooks?.extraTurnActions === 'function') {
    const extras = ruleset.hooks.extraTurnActions({
      state,
      seat,
      player,
      variantState: state.variantState,
    });
    if (Array.isArray(extras)) {
      for (const act of extras) {
        if (act && typeof act.id === 'string') {
          actions.push({
            type: ACTION_TYPE.CUSTOM,
            ...act,
          });
        }
      }
    }
  }

  // 6. Discards
  let discardCandidates;
  if (player.riichi && player.drawnTile) {
    discardCandidates = [player.drawnTile];
  } else {
    discardCandidates = allTiles;
    if (
      state.config.forbidKuikae &&
      Array.isArray(state.turnFlags.kuikaeBannedCodes) &&
      state.turnFlags.kuikaeBannedCodes.length > 0
    ) {
      const filtered = discardCandidates.filter(
        (t) => !state.turnFlags.kuikaeBannedCodes.includes(t.code),
      );
      if (filtered.length > 0) discardCandidates = filtered;
    }

    if (typeof ruleset.hooks?.filterDiscardTiles === 'function') {
      const filtered = ruleset.hooks.filterDiscardTiles({
        state,
        seat,
        player,
        candidates: discardCandidates,
        variantState: state.variantState,
      });
      if (Array.isArray(filtered) && filtered.length > 0) {
        discardCandidates = filtered;
      }
    }
  }

  for (const tile of discardCandidates) {
    actions.push({
      id: `discard:${tile.id}`,
      type: ACTION_TYPE.DISCARD,
      label: `打出 ${formatTileLabel(tile.code, tile.red)}`,
      tileId: tile.id,
      tile: { ...tile },
      isTsumogiri: Boolean(player.drawnTile && player.drawnTile.id === tile.id),
    });
  }

  return actions;
}

/**
 * Constructs the core authoritative Mahjong engine bound to `ruleset`.
 */
export function createMahjongEngine(ruleset) {
  validateRuleset(ruleset);
  const setupPhases = Array.isArray(ruleset.setupPhases) ? ruleset.setupPhases : [];

  function create({ seats = 4, rng = null, options = {} } = {}) {
    if (seats !== 4) {
      throw new Error(`Mahjong ruleset "${ruleset.id}" requires exactly 4 seats, got ${String(seats)}`);
    }

    const config = resolveMatchConfig(ruleset, options);
    const tileSetInput =
      typeof ruleset.resolveTileSet === 'function'
        ? ruleset.resolveTileSet(options, config)
        : options.tileSet || ruleset.tileSet;

    const wall = buildWall({
      tileSet: tileSetInput,
      rng,
      wallSpec: options.wallSpec || null,
      diceOverride: options.dice || null,
      deadWallSize: config.deadWallSize,
      initialDoraCount: config.initialDoraCount,
    });

    // Compute playable non-flower codes present in this deck for accurate wait/ukeire queries
    const allWallTiles = [
      ...wall.liveWall,
      ...wall.rinshanTiles,
      ...wall.doraIndicatorsPool,
      ...wall.uraDoraIndicatorsPool,
      ...wall.deadWallOverflow,
    ];
    const allowedCodeSet = new Set();
    for (const t of allWallTiles) {
      if (!isFlowerTile(t.code)) allowedCodeSet.add(t.code);
    }
    config.allowedCodes = TILE_CODES_34.filter((c) => allowedCodeSet.has(c));

    if (
      options.dealer !== undefined &&
      options.dealer !== null &&
      (!Number.isInteger(options.dealer) || options.dealer < 0 || options.dealer >= 4)
    ) {
      throw new Error(`Invalid dealer seat: ${String(options.dealer)}`);
    }
    const dealer =
      Number.isInteger(options.dealer) && options.dealer >= 0 && options.dealer < 4
        ? options.dealer
        : config.defaultDealer;

    if (options.initialScores !== undefined && options.initialScores !== null) {
      if (
        !Array.isArray(options.initialScores) ||
        options.initialScores.length !== 4 ||
        !options.initialScores.every((n) => typeof n === 'number' && Number.isFinite(n))
      ) {
        throw new Error(
          `Invalid initialScores: expected 4 finite numbers, got ${JSON.stringify(options.initialScores)}`,
        );
      }
    }

    const roundWind = options.roundWind || config.roundWind;
    const honba = Number.isInteger(options.honba) ? options.honba : config.honba;
    const riichiSticks = Number.isInteger(options.riichiSticks)
      ? options.riichiSticks
      : config.riichiSticks;

    const players = [];
    for (let s = 0; s < 4; s += 1) {
      players.push({
        seat: s,
        seatWind: SEAT_WINDS[(s - dealer + 4) % 4],
        score: Array.isArray(options.initialScores)
          ? options.initialScores[s]
          : config.initialScore,
        active: true,
        won: false,
        riichi: false,
        doubleRiichi: false,
        ippatsu: false,
        riichiTurn: null,
        tempFuriten: false,
        riichiFuriten: false,
        passedWinTiles: [],
        voidSuit: null,
        hand: [],
        drawnTile: null,
        melds: [],
        discards: [],
        discardLog: [],
        flowers: [],
        pendingSwapTiles: [],
        swapReceipt: null,
        winRecord: null,
      });
    }

    // Standard deal: 13 tiles per seat (in order from dealer), plus 14th tile into dealer.drawnTile
    for (let round = 0; round < 3; round += 1) {
      for (let step = 0; step < 4; step += 1) {
        const s = (dealer + step) % 4;
        for (let k = 0; k < 4; k += 1) {
          players[s].hand.push(wall.liveWall.shift());
        }
      }
    }
    for (let step = 0; step < 4; step += 1) {
      const s = (dealer + step) % 4;
      players[s].hand.push(wall.liveWall.shift());
    }
    for (let s = 0; s < 4; s += 1) {
      players[s].hand = sortTiles(players[s].hand);
    }
    players[dealer].drawnTile = wall.liveWall.shift();

    const state = {
      gameId: ruleset.id,
      version: ruleset.version || '1.0.0',
      seats: 4,
      config,
      phase: PHASE.PLAY_TURN,
      setupPhaseIndex: 0,
      setupPhaseId: null,
      phaseState: {},
      dealer,
      roundWind,
      initialScores: players.map((p) => p.score),
      currentSeat: dealer,
      turnNumber: 0,
      honba,
      riichiSticks,
      tableKongs: 0,
      pendingKanDora: 0,
      pendingRiichiSeat: null,
      anyMeldCalled: false,
      anyRiichiDeclared: false,
      uraDoraRevealed: false,
      wall,
      players,
      pendingDiscard: null,
      pendingKong: null,
      pendingClaims: null,
      tableWonTiles: [],
      turnFlags: {
        afterKongDraw: false,
        afterKongDiscard: false,
        afterFlowerDraw: false,
        kuikaeBannedCodes: [],
      },
      handWinners: [],
      winHistory: [],
      settlement: null,
      variantState: {},
      events: [
        {
          type: 'deal',
          turn: 0,
          dealer,
          roundWind,
          dice: [...wall.dice],
          wallRemaining: wall.liveWall.length,
        },
      ],
    };

    // Auto-replace dealt flowers (if deck has flower tiles and autoReplaceFlowers is true)
    if (config.autoReplaceFlowers) {
      for (let step = 0; step < 4; step += 1) {
        const s = (dealer + step) % 4;
        replaceFlowersForSeat(state, s);
      }
    }

    if (typeof ruleset.hooks?.initVariantState === 'function') {
      const initVS = ruleset.hooks.initVariantState({ state, config, options });
      if (initVS && typeof initVS === 'object') {
        state.variantState = structuredClone(initVS);
      }
    }

    // Enter pre-play setup phases (e.g. swap_three, ding_que, opening_hu) if configured
    if (setupPhases.length > 0) {
      advanceSetupPhases(state, setupPhases, ruleset);
    }

    return state;
  }

  function observe(state, seat) {
    return observeState(state, seat, ruleset);
  }

  function actors(state) {
    if (state.phase === PHASE.ENDED) return [];
    if (state.phase === PHASE.SETUP) {
      const phaseDef = getActiveSetupPhase(state, setupPhases);
      return phaseDef ? phaseDef.actors(state, ruleset) : [];
    }
    if (state.phase === PHASE.PLAY_TURN) {
      return [state.currentSeat];
    }
    if (state.phase === PHASE.CLAIM_WINDOW || state.phase === PHASE.ROB_KONG_WINDOW) {
      if (!state.pendingClaims) return [];
      return state.pendingClaims.eligibleSeats.filter(
        (s) => !(s in state.pendingClaims.responses),
      );
    }
    return [];
  }

  function legal(state, seat) {
    if (!Number.isInteger(seat) || seat < 0 || seat >= state.seats) return [];
    if (state.phase === PHASE.ENDED) return [];

    if (state.phase === PHASE.SETUP) {
      const phaseDef = getActiveSetupPhase(state, setupPhases);
      if (!phaseDef) return [];
      const acting = phaseDef.actors(state, ruleset);
      if (!acting.includes(seat)) return [];
      return phaseDef.legal(state, seat, ruleset);
    }

    if (state.phase === PHASE.PLAY_TURN) {
      return computePlayTurnLegal(state, seat, ruleset);
    }

    if (state.phase === PHASE.CLAIM_WINDOW || state.phase === PHASE.ROB_KONG_WINDOW) {
      const pc = state.pendingClaims;
      if (!pc || !pc.eligibleSeats.includes(seat) || seat in pc.responses) {
        return [];
      }
      return pc.optionsBySeat[seat].map((a) => ({ ...a }));
    }

    return [];
  }

  function apply(prevState, seat, actionId) {
    if (!Number.isInteger(seat) || seat < 0 || seat >= prevState.seats) {
      throw new Error(`Invalid seat: ${String(seat)}`);
    }
    if (prevState.phase === PHASE.ENDED) {
      throw new Error('Cannot apply action to an ended Mahjong hand');
    }

    const activeActors = actors(prevState);
    if (!activeActors.includes(seat)) {
      throw new Error(
        `Seat ${seat} is not an active actor (expected one of [${activeActors.join(', ')}])`,
      );
    }

    const legalList = legal(prevState, seat);
    const chosenAction = legalList.find((a) => a.id === actionId);
    if (!chosenAction) {
      throw new Error(
        `Illegal action "${String(actionId)}" for seat ${seat} in phase "${prevState.phase}"`,
      );
    }

    // Pure immutable transition: clone state before mutating
    const state = structuredClone(prevState);

    // 1. Setup phase dispatch
    if (state.phase === PHASE.SETUP) {
      const phaseDef = getActiveSetupPhase(state, setupPhases);
      const res = phaseDef.apply(state, seat, actionId, ruleset);
      if (state.phase !== PHASE.ENDED && res?.done) {
        state.setupPhaseIndex += 1;
        advanceSetupPhases(state, setupPhases, ruleset);
      }
      return state;
    }

    // 2. Claim window / Rob-kong window response
    if (state.phase === PHASE.CLAIM_WINDOW || state.phase === PHASE.ROB_KONG_WINDOW) {
      const pc = state.pendingClaims;
      const player = state.players[seat];

      // Declining a legal Ron/RobKong activates temporary furiten / passedWinTiles (and riichiFuriten)
      if (chosenAction.priority < CLAIM_PRIORITY.WIN) {
        const hadWin = pc.optionsBySeat[seat].some(
          (a) => a.priority === CLAIM_PRIORITY.WIN,
        );
        if (hadWin) {
          player.tempFuriten = true;
          if (player.riichi) player.riichiFuriten = true;
          if (!player.passedWinTiles.includes(pc.tile.code)) {
            player.passedWinTiles.push(pc.tile.code);
          }
        }
      }

      pc.responses[seat] = actionId;
      if (canResolvePendingClaims(state)) {
        resolvePendingClaims(state, ruleset);
      }
      return state;
    }

    // 3. Play-turn actions
    const player = state.players[seat];

    // If player in Riichi declines Tsumo and discards/kans instead -> riichiFuriten
    if (player.riichi && chosenAction.type !== ACTION_TYPE.TSUMO) {
      const hadTsumo = legalList.some((a) => a.type === ACTION_TYPE.TSUMO);
      if (hadTsumo) {
        player.riichiFuriten = true;
      }
    }

    if (chosenAction.type === ACTION_TYPE.TSUMO) {
      resolveWinSettlement(state, [seat], 'tsumo', player.drawnTile, seat, ruleset);
      return state;
    }

    if (chosenAction.type === ACTION_TYPE.ANKAN) {
      const code = chosenAction.code;
      const all = getPlayerConcealedTiles(player);
      const four = all.filter((t) => t.code === code);
      const probeTile = four[0];
      const otherIds = four.slice(1).map((t) => t.id);

      // Remove probeTile into pendingKong to preserve conservation during rob-kong window
      removeTilesFromHand(player, [probeTile.id]);
      mergeDrawnTileIntoHand(player);
      state.pendingKong = {
        kind: 'ankan',
        seat,
        tile: probeTile,
        otherTileIds: otherIds,
        meldIndex: null,
      };

      const rob = buildRobKongClaimOptions(state, seat, probeTile, 'ankan', ruleset);
      if (rob.eligibleSeats.length > 0) {
        state.phase = PHASE.ROB_KONG_WINDOW;
        state.pendingClaims = {
          fromSeat: seat,
          tile: { ...probeTile },
          eligibleSeats: rob.eligibleSeats,
          optionsBySeat: rob.optionsBySeat,
          responses: {},
        };
        return state;
      }

      finalizeKongAfterNoRob(state, ruleset);
      return state;
    }

    if (chosenAction.type === ACTION_TYPE.KAKAN) {
      const tile = removeTilesFromHand(player, [chosenAction.tileId])[0];
      mergeDrawnTileIntoHand(player);
      state.pendingKong = {
        kind: 'kakan',
        seat,
        tile,
        meldIndex: chosenAction.meldIndex,
        otherTileIds: [],
      };

      const rob = buildRobKongClaimOptions(state, seat, tile, 'kakan', ruleset);
      if (rob.eligibleSeats.length > 0) {
        state.phase = PHASE.ROB_KONG_WINDOW;
        state.pendingClaims = {
          fromSeat: seat,
          tile: { ...tile },
          eligibleSeats: rob.eligibleSeats,
          optionsBySeat: rob.optionsBySeat,
          responses: {},
        };
        return state;
      }

      finalizeKongAfterNoRob(state, ruleset);
      return state;
    }

    if (chosenAction.type === ACTION_TYPE.CUSTOM) {
      if (typeof ruleset.hooks?.applyExtraAction !== 'function') {
        throw new Error(`No applyExtraAction hook registered for custom action "${actionId}"`);
      }
      const res = ruleset.hooks.applyExtraAction({
        state,
        seat,
        action: chosenAction,
        variantState: state.variantState,
        helpers: {
          settleExhaustiveDraw: () => settleExhaustiveDraw(state, ruleset),
          drawForSeat: (s) => drawForSeat(state, s, ruleset),
          applyScoreDeltas: (d) => applyScoreDeltas(state, d),
          buildRevealedHandsSummary: () => buildRevealedHandsSummary(state),
        },
      });
      return res || state;
    }

    if (
      chosenAction.type === ACTION_TYPE.DISCARD ||
      chosenAction.type === ACTION_TYPE.RIICHI
    ) {
      const isRiichiDeclare = chosenAction.type === ACTION_TYPE.RIICHI;
      const isTsumogiri = Boolean(
        player.drawnTile && player.drawnTile.id === chosenAction.tileId,
      );

      // Player's own discard ends their own ippatsu window (unless this IS the riichi declaration)
      if (!isRiichiDeclare) {
        player.ippatsu = false;
      }

      const discardedTile = removeTilesFromHand(player, [chosenAction.tileId])[0];
      mergeDrawnTileIntoHand(player);

      const wasAfterKongDraw = Boolean(state.turnFlags.afterKongDraw);
      state.turnFlags = {
        afterKongDraw: false,
        afterKongDiscard: wasAfterKongDraw,
        afterFlowerDraw: false,
        kuikaeBannedCodes: [],
      };

      if (isRiichiDeclare) {
        state.pendingRiichiSeat = seat;
      }

      player.discardLog.push({
        tileId: discardedTile.id,
        code: discardedTile.code,
        red: discardedTile.red,
        turn: state.turnNumber,
        isRiichiDeclare,
        isTsumogiri,
        claimedBy: null,
        claimType: null,
      });

      state.pendingDiscard = {
        seat,
        tile: discardedTile,
        isRiichiDeclare,
        isTsumogiri,
        afterKongDiscard: wasAfterKongDraw,
      };

      state.events.push({
        type: isRiichiDeclare ? 'riichi_discard' : 'discard',
        turn: state.turnNumber,
        seat,
        tile: { ...discardedTile },
        isTsumogiri,
      });

      const claims = buildDiscardClaimOptions(state, seat, discardedTile, ruleset);
      if (claims.eligibleSeats.length > 0) {
        state.phase = PHASE.CLAIM_WINDOW;
        state.pendingClaims = {
          fromSeat: seat,
          tile: { ...discardedTile },
          eligibleSeats: claims.eligibleSeats,
          optionsBySeat: claims.optionsBySeat,
          responses: {},
        };
        return state;
      }

      completeUnclaimedDiscard(state, ruleset);
      return state;
    }

    throw new Error(`Unhandled action type: ${String(chosenAction.type)}`);
  }

  function outcome(state) {
    if (state.phase !== PHASE.ENDED) return null;

    const scores = state.players.map((p) => p.score);
    const deltas = state.players.map(
      (p, idx) =>
        p.score -
        (Array.isArray(state.initialScores)
          ? state.initialScores[idx]
          : state.config.initialScore),
    );
    const defaultOutcome = {
      winners: state.settlement?.winners ? [...state.settlement.winners] : [...state.handWinners],
      scores,
      deltas,
      reason: state.settlement?.reason || '本局结束',
      settlement: state.settlement ? structuredClone(state.settlement) : null,
    };

    if (typeof ruleset.hooks?.formatOutcome === 'function') {
      const custom = ruleset.hooks.formatOutcome({
        state,
        defaultOutcome,
        variantState: state.variantState,
      });
      if (custom && typeof custom === 'object') {
        return { ...defaultOutcome, ...custom };
      }
    }

    return defaultOutcome;
  }

  return {
    create,
    observe,
    actors,
    legal,
    apply,
    outcome,
  };
}
