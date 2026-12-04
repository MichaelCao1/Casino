/**
 * Reusable pre-play setup phase builders and runner for four-seat Mahjong variants.
 *
 * Built-in phases:
 * - `createSwapThreePhase()` — Sichuan 换三张 (simultaneous 3-tile same-suit swap)
 * - `createDingQuePhase()`   — Sichuan 定缺 (simultaneous secret void-suit selection)
 *
 * Custom phases (e.g. Changsha 起手胡 opening hand bonus claims) follow the same
 * PhaseDefinition interface: `{ id, enabled?, init?, actors, legal, apply }`.
 */

import { PLAYABLE_SUITS, formatTileLabel, sortTiles } from './tiles.mjs';

const SUIT_LABELS_CN = Object.freeze({ m: '万', p: '筒', s: '条' });
const DIR_LABELS_CN = Object.freeze({
  clockwise: '顺时针',
  counterclockwise: '逆时针',
  across: '对家互换',
});

function resolveSwapDirection(directionOpt, dice) {
  if (
    directionOpt === 'clockwise' ||
    directionOpt === 'counterclockwise' ||
    directionOpt === 'across'
  ) {
    return directionOpt;
  }
  const sum = (dice?.[0] ?? 1) + (dice?.[1] ?? 1);
  const mod = sum % 3;
  if (mod === 0) return 'across';
  if (mod === 1) return 'clockwise';
  return 'counterclockwise';
}

function directionSeatOffset(direction) {
  if (direction === 'counterclockwise') return 1;
  if (direction === 'across') return 2;
  return 3; // clockwise (0 -> 3 -> 2 -> 1 -> 0)
}

function getAllPlayerTiles(player) {
  return player.drawnTile ? [...player.hand, player.drawnTile] : [...player.hand];
}

/**
 * Built-in simultaneous Swap Three (换三张) setup phase.
 * Each seat picks 3 tiles of the same suit one by one (<= 14 legal actions per step,
 * zero combinatorial explosion, strict physical tile conservation at every step).
 */
export function createSwapThreePhase(phaseOptions = {}) {
  const {
    id = 'swap_three',
    enabled = null,
    direction = 'dice',
  } = phaseOptions;

  return {
    id,
    title: '换三张',
    isEnabled(state) {
      if (typeof enabled === 'function') return Boolean(enabled(state));
      return state.config.swapThree !== false;
    },
    init(state) {
      const resolvedDirection = resolveSwapDirection(
        state.config.swapDirection || direction,
        state.wall.dice,
      );
      state.phaseState[id] = {
        direction: resolvedDirection,
        directionLabel: DIR_LABELS_CN[resolvedDirection],
        completed: false,
      };
      for (const p of state.players) {
        p.pendingSwapTiles = [];
        p.swapReceipt = null;
      }
    },
    actors(state) {
      if (state.phaseState[id]?.completed) return [];
      const list = [];
      for (let s = 0; s < state.seats; s += 1) {
        if (state.players[s].pendingSwapTiles.length < 3) list.push(s);
      }
      return list;
    },
    legal(state, seat) {
      const player = state.players[seat];
      if (!player || player.pendingSwapTiles.length >= 3) return [];
      const all = getAllPlayerTiles(player);
      const picked = player.pendingSwapTiles;

      let eligibleSuits;
      if (picked.length === 0) {
        const counts = { m: 0, p: 0, s: 0 };
        for (const t of all) {
          if (t.suit in counts) counts[t.suit] += 1;
        }
        eligibleSuits = new Set(
          PLAYABLE_SUITS.filter((su) => counts[su] >= 3),
        );
      } else {
        eligibleSuits = new Set([picked[0].suit]);
      }

      const actions = [];
      for (const tile of all) {
        if (!eligibleSuits.has(tile.suit)) continue;
        actions.push({
          id: `swap_pick:${tile.id}`,
          type: 'swap_pick',
          label: `换三张 选出 ${formatTileLabel(tile.code, tile.red)}`,
          tileId: tile.id,
          tile: { ...tile },
          suit: tile.suit,
          pickedCount: picked.length,
        });
      }
      return actions;
    },
    apply(state, seat, actionId) {
      if (typeof actionId !== 'string' || !actionId.startsWith('swap_pick:')) {
        throw new Error(`Illegal swap_three action: ${String(actionId)}`);
      }
      const tileId = Number(actionId.slice('swap_pick:'.length));
      const player = state.players[seat];

      let removed = null;
      if (player.drawnTile && player.drawnTile.id === tileId) {
        removed = player.drawnTile;
        player.drawnTile = null;
      } else {
        const idx = player.hand.findIndex((t) => t.id === tileId);
        if (idx >= 0) {
          removed = player.hand.splice(idx, 1)[0];
        }
      }
      if (!removed) {
        throw new Error(`Tile ${tileId} not found in seat ${seat} hand during swap_three`);
      }

      player.pendingSwapTiles.push(removed);

      const allReady = state.players.every((p) => p.pendingSwapTiles.length === 3);
      if (!allReady) {
        return { done: false };
      }

      const dir = state.phaseState[id].direction;
      const offset = directionSeatOffset(dir);
      const bundles = state.players.map((p) => [...p.pendingSwapTiles]);

      for (let s = 0; s < state.seats; s += 1) {
        state.players[s].pendingSwapTiles = [];
      }

      for (let s = 0; s < state.seats; s += 1) {
        const dest = (s + offset) % state.seats;
        const outgoing = bundles[s];
        const incoming = bundles[(s - offset + state.seats) % state.seats];
        const p = state.players[s];

        const merged = sortTiles([...getAllPlayerTiles(p), ...incoming]);
        if (s === state.dealer) {
          const drawn = merged.pop();
          p.hand = merged;
          p.drawnTile = drawn;
        } else {
          p.hand = merged;
          p.drawnTile = null;
        }

        p.swapReceipt = {
          direction: dir,
          toSeat: dest,
          fromSeat: (s - offset + state.seats) % state.seats,
          given: outgoing.map((t) => ({ ...t })),
          received: incoming.map((t) => ({ ...t })),
        };
      }

      state.phaseState[id].completed = true;
      state.events.push({
        type: 'swap_three_completed',
        turn: state.turnNumber,
        direction: dir,
        directionLabel: DIR_LABELS_CN[dir],
      });

      return { done: true };
    },
  };
}

/**
 * Built-in simultaneous Ding Que (定缺 / Void Suit) setup phase.
 * Each seat secretly chooses one suit (`m`, `p`, or `s`) to exclude from winning hands.
 * Choices remain hidden until all 4 seats submit, then reveal simultaneously.
 */
export function createDingQuePhase(phaseOptions = {}) {
  const {
    id = 'ding_que',
    enabled = null,
    suits = PLAYABLE_SUITS,
  } = phaseOptions;

  return {
    id,
    title: '定缺',
    isEnabled(state) {
      if (typeof enabled === 'function') return Boolean(enabled(state));
      return true;
    },
    init(state) {
      state.phaseState[id] = {
        completed: false,
        revealed: false,
      };
      for (const p of state.players) {
        p.voidSuit = null;
      }
    },
    actors(state) {
      if (state.phaseState[id]?.completed) return [];
      const list = [];
      for (let s = 0; s < state.seats; s += 1) {
        if (state.players[s].voidSuit === null) list.push(s);
      }
      return list;
    },
    legal(state, seat) {
      const player = state.players[seat];
      if (!player || player.voidSuit !== null) return [];
      return suits.map((suit) => ({
        id: `void:${suit}`,
        type: 'ding_que',
        suit,
        label: `定缺 ${SUIT_LABELS_CN[suit] || suit}`,
      }));
    },
    apply(state, seat, actionId) {
      if (typeof actionId !== 'string' || !actionId.startsWith('void:')) {
        throw new Error(`Illegal ding_que action: ${String(actionId)}`);
      }
      const suit = actionId.slice('void:'.length);
      if (!suits.includes(suit)) {
        throw new Error(`Illegal void suit: ${suit}`);
      }
      const player = state.players[seat];
      if (player.voidSuit !== null) {
        throw new Error(`Seat ${seat} already selected void suit`);
      }
      player.voidSuit = suit;

      const allChosen = state.players.every((p) => p.voidSuit !== null);
      if (!allChosen) {
        return { done: false };
      }

      state.phaseState[id].completed = true;
      state.phaseState[id].revealed = true;
      state.events.push({
        type: 'ding_que_completed',
        turn: state.turnNumber,
        voidSuits: state.players.map((p) => p.voidSuit),
      });

      return { done: true };
    },
  };
}

/**
 * Resolves the currently active setup phase definition (if `state.phase === 'setup'`).
 */
export function getActiveSetupPhase(state, setupPhases) {
  if (state.phase !== 'setup' || !Array.isArray(setupPhases)) return null;
  return setupPhases[state.setupPhaseIndex] || null;
}

/**
 * Advances through `setupPhases` starting from `state.setupPhaseIndex`, skipping
 * disabled phases or phases with 0 eligible actors. Transitions to `'play_turn'`
 * once all setup phases complete (unless a phase ended the hand early).
 */
export function advanceSetupPhases(state, setupPhases, ruleset) {
  const list = Array.isArray(setupPhases) ? setupPhases : [];

  while (state.setupPhaseIndex < list.length) {
    const phaseDef = list[state.setupPhaseIndex];
    const enabled =
      typeof phaseDef.isEnabled === 'function'
        ? phaseDef.isEnabled(state, ruleset)
        : true;

    if (!enabled) {
      state.setupPhaseIndex += 1;
      continue;
    }

    if (!state.phaseState[phaseDef.id]) {
      if (typeof phaseDef.init === 'function') {
        phaseDef.init(state, ruleset);
      } else {
        state.phaseState[phaseDef.id] = { initialized: true };
      }
    }

    if (state.phase === 'ended') return;

    const actingSeats = phaseDef.actors(state, ruleset);
    if (Array.isArray(actingSeats) && actingSeats.length > 0) {
      state.phase = 'setup';
      state.setupPhaseId = phaseDef.id;
      return;
    }

    // No seat needs to act in this setup phase; advance to next.
    state.setupPhaseIndex += 1;
  }

  state.phase = 'play_turn';
  state.setupPhaseId = null;
  state.currentSeat = state.dealer;
}
