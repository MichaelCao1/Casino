export const BOARD_WIDTH = 10;
export const BOARD_HEIGHT = 20;
export const BUFFER_TOP = -2;
export const FULL_ROW_MASK = (1 << BOARD_WIDTH) - 1;
export const RULES_VERSION = 'tetris-srs-7bag-v1';

export const TETROMINO_TYPES = Object.freeze(['I', 'O', 'T', 'S', 'Z', 'J', 'L']);

export const MAX_GROUND_MOVES = 15;
export const MAX_ACTIONS_PER_PIECE = 48;

export const ACTION_TIME_MS = Object.freeze({
  left: 250,
  right: 250,
  rotate_cw: 250,
  rotate_ccw: 250,
  soft_drop: 200,
  hard_drop: 350,
  lock: 350,
  pause: 0,
  resume: 0,
});

export const GHOST_LEVEL_TIMING = Object.freeze({
  1: { perActionMs: 520, lockOverheadMs: 420 },
  2: { perActionMs: 380, lockOverheadMs: 320 },
  3: { perActionMs: 280, lockOverheadMs: 240 },
  4: { perActionMs: 210, lockOverheadMs: 180 },
});

// Official Tetris Guideline SRS shapes in screen coordinates (+x right, +y down).
// Rotation states: 0 = North (spawn), 1 = East (CW), 2 = South (180), 3 = West (CCW).
export const SHAPES = Object.freeze({
  I: Object.freeze([
    Object.freeze([[0, 1], [1, 1], [2, 1], [3, 1]]),
    Object.freeze([[2, 0], [2, 1], [2, 2], [2, 3]]),
    Object.freeze([[0, 2], [1, 2], [2, 2], [3, 2]]),
    Object.freeze([[1, 0], [1, 1], [1, 2], [1, 3]]),
  ]),
  O: Object.freeze([
    Object.freeze([[1, 0], [2, 0], [1, 1], [2, 1]]),
    Object.freeze([[1, 0], [2, 0], [1, 1], [2, 1]]),
    Object.freeze([[1, 0], [2, 0], [1, 1], [2, 1]]),
    Object.freeze([[1, 0], [2, 0], [1, 1], [2, 1]]),
  ]),
  T: Object.freeze([
    Object.freeze([[1, 0], [0, 1], [1, 1], [2, 1]]),
    Object.freeze([[1, 0], [1, 1], [2, 1], [1, 2]]),
    Object.freeze([[0, 1], [1, 1], [2, 1], [1, 2]]),
    Object.freeze([[1, 0], [0, 1], [1, 1], [1, 2]]),
  ]),
  S: Object.freeze([
    Object.freeze([[1, 0], [2, 0], [0, 1], [1, 1]]),
    Object.freeze([[1, 0], [1, 1], [2, 1], [2, 2]]),
    Object.freeze([[1, 1], [2, 1], [0, 2], [1, 2]]),
    Object.freeze([[0, 0], [0, 1], [1, 1], [1, 2]]),
  ]),
  Z: Object.freeze([
    Object.freeze([[0, 0], [1, 0], [1, 1], [2, 1]]),
    Object.freeze([[2, 0], [1, 1], [2, 1], [1, 2]]),
    Object.freeze([[0, 1], [1, 1], [1, 2], [2, 2]]),
    Object.freeze([[1, 0], [0, 1], [1, 1], [0, 2]]),
  ]),
  J: Object.freeze([
    Object.freeze([[0, 0], [0, 1], [1, 1], [2, 1]]),
    Object.freeze([[1, 0], [2, 0], [1, 1], [1, 2]]),
    Object.freeze([[0, 1], [1, 1], [2, 1], [2, 2]]),
    Object.freeze([[1, 0], [1, 1], [0, 2], [1, 2]]),
  ]),
  L: Object.freeze([
    Object.freeze([[2, 0], [0, 1], [1, 1], [2, 1]]),
    Object.freeze([[1, 0], [1, 1], [1, 2], [2, 2]]),
    Object.freeze([[0, 1], [1, 1], [2, 1], [0, 2]]),
    Object.freeze([[0, 0], [1, 0], [1, 1], [1, 2]]),
  ]),
});

// Official SRS Wall Kick offsets converted to screen coordinates (+x right, +y down).
export const JLSTZ_KICKS = Object.freeze({
  '0>1': Object.freeze([[0, 0], [-1, 0], [-1, -1], [0, 2], [-1, 2]]),
  '1>0': Object.freeze([[0, 0], [1, 0], [1, 1], [0, -2], [1, -2]]),
  '1>2': Object.freeze([[0, 0], [1, 0], [1, 1], [0, -2], [1, -2]]),
  '2>1': Object.freeze([[0, 0], [-1, 0], [-1, -1], [0, 2], [-1, 2]]),
  '2>3': Object.freeze([[0, 0], [1, 0], [1, -1], [0, 2], [1, 2]]),
  '3>2': Object.freeze([[0, 0], [-1, 0], [-1, 1], [0, -2], [-1, -2]]),
  '3>0': Object.freeze([[0, 0], [-1, 0], [-1, 1], [0, -2], [-1, -2]]),
  '0>3': Object.freeze([[0, 0], [1, 0], [1, -1], [0, 2], [1, 2]]),
});

export const I_KICKS = Object.freeze({
  '0>1': Object.freeze([[0, 0], [-2, 0], [1, 0], [-2, 1], [1, -2]]),
  '1>0': Object.freeze([[0, 0], [2, 0], [-1, 0], [2, -1], [-1, 2]]),
  '1>2': Object.freeze([[0, 0], [-1, 0], [2, 0], [-1, -2], [2, 1]]),
  '2>1': Object.freeze([[0, 0], [1, 0], [-2, 0], [1, 2], [-2, -1]]),
  '2>3': Object.freeze([[0, 0], [2, 0], [-1, 0], [2, -1], [-1, 2]]),
  '3>2': Object.freeze([[0, 0], [-2, 0], [1, 0], [-2, 1], [1, -2]]),
  '3>0': Object.freeze([[0, 0], [1, 0], [-2, 0], [1, 2], [-2, -1]]),
  '0>3': Object.freeze([[0, 0], [-1, 0], [2, 0], [-1, -2], [2, 1]]),
});

export const O_KICKS = Object.freeze([[0, 0]]);

export function getKickTable(type, fromRot, toRot) {
  if (type === 'O') return O_KICKS;
  const key = `${fromRot}>${toRot}`;
  return type === 'I' ? I_KICKS[key] : JLSTZ_KICKS[key];
}

// Serializable sfc32 PRNG for deterministic bag extension without retaining closures.
export function createPrngState(seedMaterial) {
  const prng = {
    a: (seedMaterial[0] >>> 0),
    b: (seedMaterial[1] >>> 0),
    c: (seedMaterial[2] >>> 0),
    d: ((seedMaterial[3] >>> 0) | 1) >>> 0,
  };
  for (let i = 0; i < 12; i += 1) {
    nextUint32(prng);
  }
  return prng;
}

export function nextUint32(prng) {
  let a = prng.a >>> 0;
  let b = prng.b >>> 0;
  let c = prng.c >>> 0;
  let d = prng.d >>> 0;
  const t = (a + b) >>> 0;
  a = (b ^ (b >>> 9)) >>> 0;
  b = (c + (c << 3)) >>> 0;
  c = (((c << 21) | (c >>> 11)) + t) >>> 0;
  d = (d + 1) >>> 0;
  const out = (t + d) >>> 0;
  prng.a = a;
  prng.b = b;
  prng.c = c;
  prng.d = d;
  return out;
}

export function nextIntUnbiased(prng, n) {
  if (!Number.isInteger(n) || n <= 1) return 0;
  const limit = Math.floor(0x100000000 / n) * n;
  let r = nextUint32(prng);
  while (r >= limit) {
    r = nextUint32(prng);
  }
  return r % n;
}

export function shuffleWithPrng(prng, array) {
  const out = array.slice();
  for (let i = out.length - 1; i > 0; i -= 1) {
    const j = nextIntUnbiased(prng, i + 1);
    const tmp = out[i];
    out[i] = out[j];
    out[j] = tmp;
  }
  return out;
}

export function computeSequenceFingerprint(seedMaterial, initialBagsCount, firstBag) {
  // Deterministic FNV-1a 32-bit commitment over seed material and first bag (non-reversible).
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  const mix = (val) => {
    h1 ^= (val & 0xff);
    h1 = Math.imul(h1, 0x01000193) >>> 0;
    h2 ^= ((val >>> 8) & 0xff);
    h2 = Math.imul(h2, 0x01000193) >>> 0;
  };
  for (let i = 0; i < seedMaterial.length; i += 1) {
    const v = seedMaterial[i] >>> 0;
    mix(v & 0xff);
    mix((v >>> 8) & 0xff);
    mix((v >>> 16) & 0xff);
    mix((v >>> 24) & 0xff);
  }
  mix(initialBagsCount & 0xff);
  for (let i = 0; i < firstBag.length; i += 1) {
    mix(firstBag[i].charCodeAt(0));
  }
  const hex1 = h1.toString(16).padStart(8, '0');
  const hex2 = h2.toString(16).padStart(8, '0');
  return `7bag-${hex1}${hex2}`;
}

export function ensureSequenceLength(privateData, minLength) {
  while (privateData.sequence.length < minLength) {
    const bag = shuffleWithPrng(privateData.prngState, TETROMINO_TYPES);
    for (let i = 0; i < bag.length; i += 1) {
      privateData.sequence.push(bag[i]);
    }
    privateData.bagsGenerated += 1;
  }
}

export function createEmptyBoard() {
  const board = [];
  for (let r = 0; r < BOARD_HEIGHT; r += 1) {
    board.push(new Array(BOARD_WIDTH).fill(null));
  }
  return board;
}

export function cloneBoard(board) {
  const out = new Array(BOARD_HEIGHT);
  for (let r = 0; r < BOARD_HEIGHT; r += 1) {
    out[r] = board[r].slice();
  }
  return out;
}

export function boardToRowMasks(board) {
  const masks = new Array(BOARD_HEIGHT);
  for (let r = 0; r < BOARD_HEIGHT; r += 1) {
    let m = 0;
    const row = board[r];
    for (let c = 0; c < BOARD_WIDTH; c += 1) {
      if (row[c] !== null) m |= (1 << c);
    }
    masks[r] = m;
  }
  return masks;
}

export function getPieceCells(type, rot, x, y) {
  const shape = SHAPES[type][rot];
  return [
    [x + shape[0][0], y + shape[0][1]],
    [x + shape[1][0], y + shape[1][1]],
    [x + shape[2][0], y + shape[2][1]],
    [x + shape[3][0], y + shape[3][1]],
  ];
}

export function collides(board, type, rot, x, y) {
  const shape = SHAPES[type][rot];
  for (let i = 0; i < 4; i += 1) {
    const cx = x + shape[i][0];
    const cy = y + shape[i][1];
    if (cx < 0 || cx >= BOARD_WIDTH || cy >= BOARD_HEIGHT || cy < BUFFER_TOP) {
      return true;
    }
    if (cy >= 0 && board[cy][cx] !== null) {
      return true;
    }
  }
  return false;
}

export function collidesMasks(rowMasks, type, rot, x, y) {
  const shape = SHAPES[type][rot];
  for (let i = 0; i < 4; i += 1) {
    const cx = x + shape[i][0];
    const cy = y + shape[i][1];
    if (cx < 0 || cx >= BOARD_WIDTH || cy >= BOARD_HEIGHT || cy < BUFFER_TOP) {
      return true;
    }
    if (cy >= 0 && (rowMasks[cy] & (1 << cx)) !== 0) {
      return true;
    }
  }
  return false;
}

export function canMoveDown(board, active) {
  return !collides(board, active.type, active.rot, active.x, active.y + 1);
}

export function canMoveDownMasks(rowMasks, type, rot, x, y) {
  return !collidesMasks(rowMasks, type, rot, x, y + 1);
}

export function getDropDistance(board, active) {
  let dist = 0;
  while (!collides(board, active.type, active.rot, active.x, active.y + dist + 1)) {
    dist += 1;
  }
  return dist;
}

export function getDropDistanceMasks(rowMasks, type, rot, x, y) {
  let dist = 0;
  while (!collidesMasks(rowMasks, type, rot, x, y + dist + 1)) {
    dist += 1;
  }
  return dist;
}

export function getGhostPiece(board, active) {
  if (!active) return null;
  const dropDistance = getDropDistance(board, active);
  const y = active.y + dropDistance;
  return {
    type: active.type,
    x: active.x,
    y,
    rot: active.rot,
    dropDistance,
    cells: getPieceCells(active.type, active.rot, active.x, y),
  };
}

export function tryRotate(board, active, direction) {
  const fromRot = active.rot;
  const toRot = (fromRot + (direction > 0 ? 1 : 3)) & 3;
  const kicks = getKickTable(active.type, fromRot, toRot);
  for (let i = 0; i < kicks.length; i += 1) {
    const [kx, ky] = kicks[i];
    const nx = active.x + kx;
    const ny = active.y + ky;
    if (!collides(board, active.type, toRot, nx, ny)) {
      return {
        ok: true,
        x: nx,
        y: ny,
        rot: toRot,
        kickIndex: i,
        kickOffset: [kx, ky],
      };
    }
  }
  return { ok: false, x: active.x, y: active.y, rot: fromRot, kickIndex: -1, kickOffset: [0, 0] };
}

export function tryRotateMasks(rowMasks, type, rot, x, y, direction) {
  const toRot = (rot + (direction > 0 ? 1 : 3)) & 3;
  const kicks = getKickTable(type, rot, toRot);
  for (let i = 0; i < kicks.length; i += 1) {
    const [kx, ky] = kicks[i];
    const nx = x + kx;
    const ny = y + ky;
    if (!collidesMasks(rowMasks, type, toRot, nx, ny)) {
      return { ok: true, x: nx, y: ny, rot: toRot, kickIndex: i };
    }
  }
  return { ok: false, x, y, rot, kickIndex: -1 };
}

export function spawnPiece(board, type) {
  const x = 3;
  const y = type === 'I' ? -1 : 0;
  const piece = {
    type,
    rot: 0,
    x,
    y,
    actionsOnPiece: 0,
    movesSinceGravity: 0,
    groundMoves: 0,
    softDropCells: 0,
    wallKickUsed: false,
  };
  const blocked = collides(board, type, 0, x, y);
  return { piece, blocked };
}

export function gravityIntervalForLevel(gameLevel) {
  const lvl = Math.max(1, Math.floor(gameLevel || 1));
  return Math.max(1, 5 - Math.floor((lvl - 1) / 2));
}

export function computeLineClearScore({ linesCleared, gameLevel, prevCombo, prevBackToBack, perfectClear }) {
  if (linesCleared <= 0) {
    return {
      scoreDelta: 0,
      nextCombo: -1,
      nextBackToBack: prevBackToBack,
      isBackToBackBonus: false,
    };
  }
  const baseTable = [0, 100, 300, 500, 800];
  let base = (baseTable[linesCleared] || 800) * gameLevel;
  let isBackToBackBonus = false;
  let nextBackToBack = false;
  if (linesCleared === 4) {
    if (prevBackToBack) {
      base = Math.floor(base * 1.5);
      isBackToBackBonus = true;
    }
    nextBackToBack = true;
  } else {
    nextBackToBack = false;
  }
  const nextCombo = prevCombo + 1;
  const comboBonus = nextCombo > 0 ? 50 * nextCombo * gameLevel : 0;
  const perfectClearBonus = perfectClear ? 1800 * gameLevel : 0;
  return {
    scoreDelta: base + comboBonus + perfectClearBonus,
    nextCombo,
    nextBackToBack,
    isBackToBackBonus,
  };
}

export function lockPieceOnBoard(board, active) {
  const nextBoard = cloneBoard(board);
  const cells = getPieceCells(active.type, active.rot, active.x, active.y);
  let lockedAboveTop = false;
  let minRow = BOARD_HEIGHT;
  let maxRow = BUFFER_TOP;

  for (let i = 0; i < 4; i += 1) {
    const [cx, cy] = cells[i];
    if (cy < 0) {
      lockedAboveTop = true;
    } else if (cy < BOARD_HEIGHT && cx >= 0 && cx < BOARD_WIDTH) {
      nextBoard[cy][cx] = active.type;
    }
    if (cy < minRow) minRow = cy;
    if (cy > maxRow) maxRow = cy;
  }

  if (lockedAboveTop) {
    return {
      board: nextBoard,
      linesCleared: 0,
      clearedRows: [],
      perfectClear: false,
      lockedAboveTop: true,
      landingHeight: BOARD_HEIGHT,
    };
  }

  const clearedRows = [];
  const remaining = [];
  for (let r = 0; r < BOARD_HEIGHT; r += 1) {
    let full = true;
    for (let c = 0; c < BOARD_WIDTH; c += 1) {
      if (nextBoard[r][c] === null) {
        full = false;
        break;
      }
    }
    if (full) {
      clearedRows.push(r);
    } else {
      remaining.push(nextBoard[r]);
    }
  }

  while (remaining.length < BOARD_HEIGHT) {
    remaining.unshift(new Array(BOARD_WIDTH).fill(null));
  }

  let perfectClear = false;
  if (clearedRows.length > 0) {
    perfectClear = true;
    outer: for (let r = 0; r < BOARD_HEIGHT; r += 1) {
      for (let c = 0; c < BOARD_WIDTH; c += 1) {
        if (remaining[r][c] !== null) {
          perfectClear = false;
          break outer;
        }
      }
    }
  }

  return {
    board: remaining,
    linesCleared: clearedRows.length,
    clearedRows,
    perfectClear,
    lockedAboveTop: false,
    landingHeight: BOARD_HEIGHT - (minRow + maxRow) / 2,
  };
}

export function lockPieceOnMasks(rowMasks, type, rot, x, y) {
  const nextRows = rowMasks.slice();
  const shape = SHAPES[type][rot];
  let lockedAboveTop = false;
  let minRow = BOARD_HEIGHT;
  let maxRow = BUFFER_TOP;

  for (let i = 0; i < 4; i += 1) {
    const cx = x + shape[i][0];
    const cy = y + shape[i][1];
    if (cy < 0) {
      lockedAboveTop = true;
    } else if (cy < BOARD_HEIGHT) {
      nextRows[cy] |= (1 << cx);
    }
    if (cy < minRow) minRow = cy;
    if (cy > maxRow) maxRow = cy;
  }

  if (lockedAboveTop) {
    return {
      rows: nextRows,
      linesCleared: 0,
      perfectClear: false,
      lockedAboveTop: true,
      landingHeight: BOARD_HEIGHT,
    };
  }

  let linesCleared = 0;
  const compacted = [];
  for (let r = 0; r < BOARD_HEIGHT; r += 1) {
    if (nextRows[r] === FULL_ROW_MASK) {
      linesCleared += 1;
    } else {
      compacted.push(nextRows[r]);
    }
  }
  while (compacted.length < BOARD_HEIGHT) {
    compacted.unshift(0);
  }

  let perfectClear = false;
  if (linesCleared > 0) {
    perfectClear = true;
    for (let r = 0; r < BOARD_HEIGHT; r += 1) {
      if (compacted[r] !== 0) {
        perfectClear = false;
        break;
      }
    }
  }

  return {
    rows: compacted,
    linesCleared,
    perfectClear,
    lockedAboveTop: false,
    landingHeight: BOARD_HEIGHT - (minRow + maxRow) / 2,
  };
}

export function computeMaskMetrics(rowMasks) {
  const columnHeights = new Array(BOARD_WIDTH).fill(0);
  let aggregateHeight = 0;
  let maxHeight = 0;
  let holes = 0;
  let holeDepth = 0;
  let colTransitions = 0;
  let filledCells = 0;

  for (let c = 0; c < BOARD_WIDTH; c += 1) {
    const bit = 1 << c;
    let seenBlock = false;
    let blocksAbove = 0;
    let prevFilled = false;
    for (let r = 0; r < BOARD_HEIGHT; r += 1) {
      const filled = (rowMasks[r] & bit) !== 0;
      if (filled !== prevFilled) colTransitions += 1;
      prevFilled = filled;
      if (filled) {
        filledCells += 1;
        if (!seenBlock) {
          const h = BOARD_HEIGHT - r;
          columnHeights[c] = h;
          aggregateHeight += h;
          if (h > maxHeight) maxHeight = h;
          seenBlock = true;
        }
        blocksAbove += 1;
      } else if (seenBlock) {
        holes += 1;
        holeDepth += blocksAbove;
      }
    }
    if (!prevFilled) colTransitions += 1;
  }

  let rowTransitions = 0;
  for (let r = 0; r < BOARD_HEIGHT; r += 1) {
    const mask = rowMasks[r];
    let prevFilled = true;
    for (let c = 0; c < BOARD_WIDTH; c += 1) {
      const filled = (mask & (1 << c)) !== 0;
      if (filled !== prevFilled) rowTransitions += 1;
      prevFilled = filled;
    }
    if (!prevFilled) rowTransitions += 1;
  }

  let bumpiness = 0;
  for (let c = 0; c < BOARD_WIDTH - 1; c += 1) {
    bumpiness += Math.abs(columnHeights[c] - columnHeights[c + 1]);
  }

  let wellSums = 0;
  let wellDepth = 0;
  for (let c = 0; c < BOARD_WIDTH; c += 1) {
    const leftH = c === 0 ? BOARD_HEIGHT : columnHeights[c - 1];
    const rightH = c === BOARD_WIDTH - 1 ? BOARD_HEIGHT : columnHeights[c + 1];
    const openDepth = Math.min(leftH, rightH) - columnHeights[c];
    if (openDepth > wellDepth) wellDepth = openDepth;

    const bit = 1 << c;
    const leftBit = c > 0 ? (1 << (c - 1)) : 0;
    const rightBit = c < BOARD_WIDTH - 1 ? (1 << (c + 1)) : 0;
    let run = 0;
    for (let r = 0; r < BOARD_HEIGHT; r += 1) {
      const mask = rowMasks[r];
      const emptyHere = (mask & bit) === 0;
      const leftFilled = c === 0 || (mask & leftBit) !== 0;
      const rightFilled = c === BOARD_WIDTH - 1 || (mask & rightBit) !== 0;
      if (emptyHere && leftFilled && rightFilled) {
        run += 1;
        wellSums += run;
      } else {
        run = 0;
      }
    }
  }

  return {
    columnHeights,
    aggregateHeight,
    maxHeight,
    holes,
    holeDepth,
    bumpiness,
    rowTransitions,
    colTransitions,
    wellSums,
    wellDepth,
    filledCells,
  };
}

export function computeBoardMetrics(board) {
  return computeMaskMetrics(boardToRowMasks(board));
}

// Pure deterministic single-action simulation on an active piece (no board mutation).
// Returns { ok, locked, active, dropBonus, softDropAdded, hardDropAdded, kickIndex, kickOffset, autoLocked }.
export function stepActivePiece(board, active, actionId, gameLevel) {
  const next = {
    type: active.type,
    rot: active.rot,
    x: active.x,
    y: active.y,
    actionsOnPiece: active.actionsOnPiece,
    movesSinceGravity: active.movesSinceGravity,
    groundMoves: active.groundMoves,
    softDropCells: active.softDropCells,
    wallKickUsed: active.wallKickUsed,
  };

  if (actionId === 'hard_drop') {
    const dist = getDropDistance(board, next);
    next.y += dist;
    next.actionsOnPiece += 1;
    return {
      ok: true,
      locked: true,
      autoLocked: false,
      active: next,
      dropBonus: dist * 2,
      softDropAdded: 0,
      hardDropAdded: dist,
      kickIndex: -1,
      kickOffset: [0, 0],
    };
  }

  if (actionId === 'lock') {
    if (canMoveDown(board, next)) {
      return { ok: false };
    }
    next.actionsOnPiece += 1;
    return {
      ok: true,
      locked: true,
      autoLocked: false,
      active: next,
      dropBonus: 0,
      softDropAdded: 0,
      hardDropAdded: 0,
      kickIndex: -1,
      kickOffset: [0, 0],
    };
  }

  if (actionId === 'soft_drop') {
    if (!canMoveDown(board, next)) {
      return { ok: false };
    }
    next.y += 1;
    next.softDropCells += 1;
    next.actionsOnPiece += 1;
    next.movesSinceGravity = 0;
    let locked = false;
    let autoLocked = false;
    if (next.actionsOnPiece >= MAX_ACTIONS_PER_PIECE) {
      const dist = getDropDistance(board, next);
      next.y += dist;
      locked = true;
      autoLocked = true;
    }
    return {
      ok: true,
      locked,
      autoLocked,
      active: next,
      dropBonus: 1,
      softDropAdded: 1,
      hardDropAdded: 0,
      kickIndex: -1,
      kickOffset: [0, 0],
    };
  }

  let kickIndex = -1;
  let kickOffset = [0, 0];

  if (actionId === 'left') {
    if (collides(board, next.type, next.rot, next.x - 1, next.y)) {
      return { ok: false };
    }
    next.x -= 1;
  } else if (actionId === 'right') {
    if (collides(board, next.type, next.rot, next.x + 1, next.y)) {
      return { ok: false };
    }
    next.x += 1;
  } else if (actionId === 'rotate_cw') {
    const res = tryRotate(board, next, 1);
    if (!res.ok) return { ok: false };
    next.x = res.x;
    next.y = res.y;
    next.rot = res.rot;
    kickIndex = res.kickIndex;
    kickOffset = res.kickOffset;
    if (kickIndex > 0) next.wallKickUsed = true;
  } else if (actionId === 'rotate_ccw') {
    const res = tryRotate(board, next, -1);
    if (!res.ok) return { ok: false };
    next.x = res.x;
    next.y = res.y;
    next.rot = res.rot;
    kickIndex = res.kickIndex;
    kickOffset = res.kickOffset;
    if (kickIndex > 0) next.wallKickUsed = true;
  } else {
    return { ok: false };
  }

  next.actionsOnPiece += 1;
  next.movesSinceGravity += 1;

  const gravInterval = gravityIntervalForLevel(gameLevel);
  let locked = false;
  let autoLocked = false;

  if (!canMoveDown(board, next)) {
    next.groundMoves += 1;
    if (next.groundMoves >= MAX_GROUND_MOVES || next.actionsOnPiece >= MAX_ACTIONS_PER_PIECE) {
      locked = true;
      autoLocked = true;
    }
  } else {
    if (next.movesSinceGravity >= gravInterval) {
      next.y += 1;
      next.movesSinceGravity = 0;
    }
    if (next.actionsOnPiece >= MAX_ACTIONS_PER_PIECE) {
      const dist = getDropDistance(board, next);
      next.y += dist;
      locked = true;
      autoLocked = true;
    }
  }

  return {
    ok: true,
    locked,
    autoLocked,
    active: next,
    dropBonus: 0,
    softDropAdded: 0,
    hardDropAdded: 0,
    kickIndex,
    kickOffset,
  };
}
