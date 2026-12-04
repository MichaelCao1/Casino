/**
 * Strict private/spectator observation builder and programmatic information-leak verifier.
 *
 * Guarantees:
 * - Never exposes liveWall, rinshanTiles, deadWallOverflow, unrevealed dora/ura-dora, or RNG.
 * - Never exposes other seats' concealed hands, drawn tiles, pending swap picks, or hidden claim options.
 * - Produces 100% JSON-serializable observations conforming to CONTRACT.md `observe(state, seat)`.
 */

import { formatTileLabel, nextDoraCode, WIND_NAMES } from './tiles.mjs';

function cloneTile(tile) {
  return tile ? { ...tile } : null;
}

function projectSwapTileFace(tile) {
  if (!tile || typeof tile !== 'object') return null;
  return {
    code: tile.code,
    suit: tile.suit,
    rank: tile.rank,
    red: Boolean(tile.red),
    label: formatTileLabel(tile.code, Boolean(tile.red)),
  };
}

function sanitizeSwapReceipt(receipt) {
  if (!receipt || typeof receipt !== 'object') return null;
  return {
    direction: receipt.direction ?? null,
    toSeat: receipt.toSeat ?? null,
    fromSeat: receipt.fromSeat ?? null,
    given: Array.isArray(receipt.given)
      ? receipt.given.map(projectSwapTileFace).filter(Boolean)
      : [],
    received: Array.isArray(receipt.received)
      ? receipt.received.map(projectSwapTileFace).filter(Boolean)
      : [],
  };
}

function sanitizeMeld(meld, isOwner, hideConcealedKong, isEnded) {
  const shouldHide =
    hideConcealedKong &&
    meld.type === 'concealed_kong' &&
    !isOwner &&
    !isEnded;

  return {
    type: meld.type,
    code: shouldHide ? null : meld.code,
    fromSeat: meld.fromSeat ?? null,
    calledTileId: shouldHide ? null : (meld.calledTileId ?? null),
    tiles: shouldHide
      ? meld.tiles.map(() => ({ hidden: true }))
      : meld.tiles.map((t) => ({ ...t })),
  };
}

function buildStatusMessage(state, viewerSeat) {
  if (state.phase === 'ended') {
    return state.settlement?.reason || '本局结束';
  }
  if (state.phase === 'setup') {
    if (state.setupPhaseId === 'swap_three') {
      return '换三张阶段：请选择三张同花色手牌交换';
    }
    if (state.setupPhaseId === 'ding_que') {
      return '定缺阶段：请选择本局缺门花色';
    }
    return `开局准备阶段：${state.setupPhaseId || ''}`.trim();
  }
  if (state.phase === 'claim_window' && state.pendingDiscard) {
    const lbl = formatTileLabel(
      state.pendingDiscard.tile.code,
      state.pendingDiscard.tile.red,
    );
    const needs =
      viewerSeat !== null &&
      state.pendingClaims &&
      state.pendingClaims.eligibleSeats.includes(viewerSeat) &&
      !(viewerSeat in state.pendingClaims.responses);
    return needs
      ? `${state.pendingDiscard.seat}号位打出 ${lbl}，请选择吃/碰/杠/胡或过`
      : `${state.pendingDiscard.seat}号位打出 ${lbl}，等待他家响应`;
  }
  if (state.phase === 'rob_kong_window' && state.pendingKong) {
    const lbl = formatTileLabel(
      state.pendingKong.tile.code,
      state.pendingKong.tile.red,
    );
    const needs =
      viewerSeat !== null &&
      state.pendingClaims &&
      state.pendingClaims.eligibleSeats.includes(viewerSeat) &&
      !(viewerSeat in state.pendingClaims.responses);
    return needs
      ? `${state.pendingKong.seat}号位杠牌 ${lbl}，可选择抢杠胡或过`
      : `${state.pendingKong.seat}号位杠牌 ${lbl}，等待响应`;
  }
  return `轮到 ${state.currentSeat} 号位行动（余牌 ${state.wall.liveWall.length} 张）`;
}

/**
 * Projects full authoritative engine `state` into a sanitized view for `seat`
 * (`0..3` for a player, or `null` for a spectator).
 */
export function observeState(state, seat, ruleset) {
  if (
    seat !== null &&
    (!Number.isInteger(seat) || seat < 0 || seat >= state.seats)
  ) {
    throw new Error(`Invalid observation seat: ${String(seat)}`);
  }

  const isEnded = state.phase === 'ended';
  const hideConcealedKong = Boolean(state.config.hideConcealedKongTiles);
  const dingQueRevealed =
    state.phaseState?.ding_que ? Boolean(state.phaseState.ding_que.revealed) : true;

  const doraIndicators = state.wall.doraIndicatorsPool
    .slice(0, state.wall.revealedDoraCount)
    .map(cloneTile);

  const uraDoraIndicators =
    isEnded && state.uraDoraRevealed
      ? state.wall.uraDoraIndicatorsPool
          .slice(0, state.wall.revealedDoraCount)
          .map(cloneTile)
      : [];

  const players = state.players.map((p) => {
    const isSelf = seat === p.seat;
    const showVoid = isSelf || dingQueRevealed || isEnded;

    return {
      seat: p.seat,
      seatWind: p.seatWind,
      seatWindLabel: WIND_NAMES[p.seatWind] || p.seatWind,
      score: p.score,
      active: p.active,
      won: p.won,
      riichi: p.riichi,
      doubleRiichi: p.doubleRiichi,
      ippatsu: p.ippatsu,
      isMenzen: p.melds.every((m) => m.type === 'concealed_kong'),
      handCount: p.hand.length + (p.drawnTile ? 1 : 0),
      standingCount: p.hand.length,
      hasDrawnTile: p.drawnTile !== null,
      hand: isSelf ? p.hand.map(cloneTile) : null,
      drawnTile: isSelf ? cloneTile(p.drawnTile) : null,
      pendingSwapTiles: isSelf ? p.pendingSwapTiles.map(cloneTile) : null,
      pendingSwapCount: p.pendingSwapTiles.length,
      swapReceipt: isSelf && p.swapReceipt ? sanitizeSwapReceipt(p.swapReceipt) : null,
      voidSuit: showVoid ? p.voidSuit : null,
      voidSuitSelected: p.voidSuit !== null,
      melds: p.melds.map((m) => sanitizeMeld(m, isSelf, hideConcealedKong, isEnded)),
      discards: p.discards.map(cloneTile),
      discardLog: p.discardLog.map((d) => ({ ...d })),
      flowers: p.flowers.map(cloneTile),
      winRecord: p.winRecord ? structuredClone(p.winRecord) : null,
      // Self-only diagnostic flags (never leaked to other seats)
      ...(isSelf
        ? {
            tempFuriten: p.tempFuriten,
            riichiFuriten: p.riichiFuriten,
          }
        : {}),
    };
  });

  const viewerPlayer = seat !== null ? players[seat] : null;
  const viewerNeedsClaimResponse = Boolean(
    seat !== null &&
      state.pendingClaims &&
      state.pendingClaims.eligibleSeats.includes(seat) &&
      !(seat in state.pendingClaims.responses),
  );

  const claimWindow =
    (state.phase === 'claim_window' || state.phase === 'rob_kong_window') &&
    state.pendingClaims
      ? {
          active: true,
          kind: state.phase === 'rob_kong_window' ? 'rob_kong' : 'discard',
          fromSeat: state.pendingClaims.fromSeat,
          tile: cloneTile(state.pendingClaims.tile),
          viewerNeedsResponse: viewerNeedsClaimResponse,
        }
      : null;

  const baseView = {
    kind: 'mahjong',
    gameId: state.gameId,
    variant: state.gameId,
    version: state.version,
    phase: state.phase,
    setupPhaseId: state.setupPhaseId,
    seats: state.seats,
    viewerSeat: seat,
    roundWind: state.roundWind,
    roundWindLabel: WIND_NAMES[state.roundWind] || state.roundWind,
    dealer: state.dealer,
    currentSeat: state.currentSeat,
    activeSeats: state.players.filter((p) => p.active).map((p) => p.seat),
    turnNumber: state.turnNumber,
    dice: [...state.wall.dice],
    deckSize: state.wall.deckSize,
    wallRemaining: state.wall.liveWall.length,
    deadWallCount:
      state.wall.rinshanTiles.length +
      state.wall.doraIndicatorsPool.length +
      state.wall.uraDoraIndicatorsPool.length +
      state.wall.deadWallOverflow.length,
    rinshanRemaining: state.wall.rinshanTiles.length,
    doraIndicators,
    doraCodes: doraIndicators.map((t) => nextDoraCode(t.code)),
    uraDoraIndicators,
    riichiSticks: state.riichiSticks,
    honba: state.honba,
    tableKongs: state.tableKongs,
    hand: viewerPlayer ? viewerPlayer.hand : null,
    drawnTile: viewerPlayer ? viewerPlayer.drawnTile : null,
    pendingDiscard: state.pendingDiscard
      ? {
          seat: state.pendingDiscard.seat,
          tile: cloneTile(state.pendingDiscard.tile),
          isRiichiDeclare: Boolean(state.pendingDiscard.isRiichiDeclare),
          isTsumogiri: Boolean(state.pendingDiscard.isTsumogiri),
        }
      : null,
    claimWindow,
    table: {
      players,
      wildTileCodes: [...state.config.wildTileCodes],
      swapDirection: state.phaseState?.swap_three?.direction || null,
    },
    players,
    recentEvents: state.events.slice(-24).map((e) => structuredClone(e)),
    settlement: isEnded && state.settlement ? structuredClone(state.settlement) : null,
    ruleSummary: ruleset?.ruleSummary ? structuredClone(ruleset.ruleSummary) : {},
    message: buildStatusMessage(state, seat),
  };

  if (ruleset?.hooks && typeof ruleset.hooks.augmentObservation === 'function') {
    const extra = ruleset.hooks.augmentObservation(baseView, state, seat);
    if (extra && typeof extra === 'object') {
      return { ...baseView, ...extra };
    }
  }

  return baseView;
}

/**
 * Security audit helper for golden tests: recursively inspects a serialized
 * observation view and confirms zero leakage of hidden wall tiles, RNG fields,
 * hidden claim states, or other players' concealed hand tiles.
 */
export function assertNoInformationLeak(view, state, seat) {
  const issues = [];
  const isEnded = state.phase === 'ended';

  const forbiddenIds = new Set();

  // Wall tiles that MUST NEVER leak during play (and liveWall/deadWall unrevealed tiles)
  const revealedSettlementTileIds = new Set();
  if (isEnded && state.settlement) {
    const scanSettlement = (node) => {
      if (!node || typeof node !== 'object') return;
      if (Array.isArray(node)) {
        for (const item of node) scanSettlement(item);
        return;
      }
      if (typeof node.id === 'number' && typeof node.code === 'string') {
        revealedSettlementTileIds.add(node.id);
      }
      for (const val of Object.values(node)) scanSettlement(val);
    };
    scanSettlement(state.settlement);
  }

  for (const t of state.wall.liveWall) {
    if (!revealedSettlementTileIds.has(t.id)) forbiddenIds.add(t.id);
  }
  for (const t of state.wall.rinshanTiles) {
    forbiddenIds.add(t.id);
  }
  for (const t of state.wall.deadWallOverflow) {
    forbiddenIds.add(t.id);
  }
  for (let i = state.wall.revealedDoraCount; i < state.wall.doraIndicatorsPool.length; i += 1) {
    forbiddenIds.add(state.wall.doraIndicatorsPool[i].id);
  }
  if (!(isEnded && state.uraDoraRevealed)) {
    for (const t of state.wall.uraDoraIndicatorsPool) {
      forbiddenIds.add(t.id);
    }
  } else {
    for (let i = state.wall.revealedDoraCount; i < state.wall.uraDoraIndicatorsPool.length; i += 1) {
      forbiddenIds.add(state.wall.uraDoraIndicatorsPool[i].id);
    }
  }

  // Other players' concealed tiles MUST NEVER leak during play
  // (Exception: a player who already won mid-hand in continueAfterWin publicly revealed their winning drawnTile)
  if (!isEnded) {
    for (const p of state.players) {
      if (p.seat === seat) continue;
      for (const t of p.hand) forbiddenIds.add(t.id);
      if (p.drawnTile) {
        const isPublicWinTile =
          p.won && p.winRecord?.winTile?.id === p.drawnTile.id;
        if (!isPublicWinTile) forbiddenIds.add(p.drawnTile.id);
      }
      for (const t of p.pendingSwapTiles) forbiddenIds.add(t.id);
      if (state.config?.hideConcealedKongTiles) {
        for (const m of p.melds) {
          if (m.type === 'concealed_kong') {
            for (const t of m.tiles) forbiddenIds.add(t.id);
          }
        }
      }
    }
  }

  const forbiddenKeys = new Set([
    'liveWall',
    'rinshanTiles',
    'doraIndicatorsPool',
    'uraDoraIndicatorsPool',
    'deadWallOverflow',
    'eligibleSeats',
    '_rng',
  ]);

  const walk = (node, path) => {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) {
      for (let i = 0; i < node.length; i += 1) walk(node[i], `${path}[${i}]`);
      return;
    }
    if (
      typeof node.id === 'number' &&
      typeof node.code === 'string' &&
      typeof node.suit === 'string' &&
      forbiddenIds.has(node.id)
    ) {
      issues.push(`Leaked hidden tile id=${node.id} (${node.code}) at ${path}`);
    }
    if (typeof node.tileId === 'number' && forbiddenIds.has(node.tileId)) {
      issues.push(`Leaked hidden tileId=${node.tileId} at ${path}.tileId`);
    }
    if (typeof node.calledTileId === 'number' && forbiddenIds.has(node.calledTileId)) {
      issues.push(`Leaked hidden calledTileId=${node.calledTileId} at ${path}.calledTileId`);
    }
    for (const [k, v] of Object.entries(node)) {
      if (forbiddenKeys.has(k)) {
        issues.push(`Forbidden internal key "${k}" exposed at ${path}.${k}`);
      }
      walk(v, `${path}.${k}`);
    }
  };

  walk(view, 'view');

  return {
    ok: issues.length === 0,
    issues,
  };
}
