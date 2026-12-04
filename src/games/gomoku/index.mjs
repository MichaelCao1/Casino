/**
 * Freestyle 15x15 Gomoku (五子棋 · 自由规则) game plugin.
 * Implements Development Contract v1 (CONTRACT.md) with:
 * - Deterministic 2-seat 15x15 freestyle rules (>= 5 in any of 4 directions wins; full board draws)
 * - JSON-serializable immutable state & visible-board-only observations
 * - Real tactical PVE bot (exact pattern recognition + tempo-aware alpha-beta search)
 * - Visible-board-only `signals` and `evaluate` helpers for declarative bots & decision-loss analysis
 */

export const BOARD_SIZE = 15;
export const WIN_LENGTH = 5;
export const RULESET = 'freestyle-15x15';
export const VERSION = '1.0.0';
export const EVALUATOR_VERSION = 'gomoku-tac-v1';

const COL_LETTERS = 'ABCDEFGHIJKLMNO';
const ACTION_ID_RE = /^r(0|[1-9]\d*)c(0|[1-9]\d*)$/;

const DIRECTIONS = Object.freeze([
  Object.freeze({ name: 'horizontal', dr: 0, dc: 1 }),
  Object.freeze({ name: 'vertical', dr: 1, dc: 0 }),
  Object.freeze({ name: 'diag-down', dr: 1, dc: 1 }),
  Object.freeze({ name: 'diag-up', dr: 1, dc: -1 }),
]);

const WIN_SCORE = 10_000_000;
const INF = 100_000_000;

/**
 * Precompute all 72 lines of length >= 5 on a 15x15 board (flat indices 0..224).
 */
function buildBoardLines(size) {
  const lines = [];
  // Horizontal
  for (let r = 0; r < size; r++) {
    const line = new Int16Array(size);
    for (let c = 0; c < size; c++) line[c] = r * size + c;
    lines.push(line);
  }
  // Vertical
  for (let c = 0; c < size; c++) {
    const line = new Int16Array(size);
    for (let r = 0; r < size; r++) line[r] = r * size + c;
    lines.push(line);
  }
  // Main diagonal (dr=1, dc=1)
  for (let startCol = 0; startCol <= size - WIN_LENGTH; startCol++) {
    const len = size - startCol;
    const line = new Int16Array(len);
    for (let k = 0; k < len; k++) line[k] = k * size + (startCol + k);
    lines.push(line);
  }
  for (let startRow = 1; startRow <= size - WIN_LENGTH; startRow++) {
    const len = size - startRow;
    const line = new Int16Array(len);
    for (let k = 0; k < len; k++) line[k] = (startRow + k) * size + k;
    lines.push(line);
  }
  // Anti-diagonal (dr=1, dc=-1)
  for (let startCol = WIN_LENGTH - 1; startCol < size; startCol++) {
    const len = startCol + 1;
    const line = new Int16Array(len);
    for (let k = 0; k < len; k++) line[k] = k * size + (startCol - k);
    lines.push(line);
  }
  for (let startRow = 1; startRow <= size - WIN_LENGTH; startRow++) {
    const len = size - startRow;
    const line = new Int16Array(len);
    for (let k = 0; k < len; k++) line[k] = (startRow + k) * size + (size - 1 - k);
    lines.push(line);
  }
  return lines;
}

const STANDARD_LINES = buildBoardLines(BOARD_SIZE);

export function formatActionId(row, col) {
  return `r${row}c${col}`;
}

export function formatCoord(row, col, size = BOARD_SIZE) {
  return `${COL_LETTERS[col]}${size - row}`;
}

export function parseActionId(actionId, size = BOARD_SIZE) {
  if (typeof actionId !== 'string') return null;
  const match = ACTION_ID_RE.exec(actionId);
  if (!match) return null;
  const row = Number(match[1]);
  const col = Number(match[2]);
  if (!Number.isInteger(row) || !Number.isInteger(col)) return null;
  if (row < 0 || row >= size || col < 0 || col >= size) return null;
  return { row, col };
}

function makeActionDescriptor(row, col, size = BOARD_SIZE) {
  const coord = formatCoord(row, col, size);
  return {
    id: formatActionId(row, col),
    label: `落子 ${coord}`,
    row,
    col,
    coord,
  };
}

function createEmptyBoard(size = BOARD_SIZE) {
  return Array.from({ length: size }, () => Array(size).fill(null));
}

function cloneBoard(board) {
  return board.map((row) => row.slice());
}

function isSeatIndex(seat) {
  return seat === 0 || seat === 1;
}

function seatColorLabel(seat, firstSeat) {
  return seat === firstSeat ? '黑方' : '白方';
}

function assertValidState(state) {
  if (!state || typeof state !== 'object' || !Array.isArray(state.board)) {
    throw new Error('无效的五子棋状态对象');
  }
  if (state.board.length !== BOARD_SIZE) {
    throw new Error(`棋盘尺寸必须为 ${BOARD_SIZE}x${BOARD_SIZE}`);
  }
}

function findWinningLine(board, row, col, seat, winLength = WIN_LENGTH) {
  const size = board.length;
  let best = null;

  for (const dir of DIRECTIONS) {
    let r = row;
    let c = col;
    while (
      r - dir.dr >= 0 && r - dir.dr < size &&
      c - dir.dc >= 0 && c - dir.dc < size &&
      board[r - dir.dr][c - dir.dc] === seat
    ) {
      r -= dir.dr;
      c -= dir.dc;
    }

    const line = [];
    while (
      r >= 0 && r < size &&
      c >= 0 && c < size &&
      board[r][c] === seat
    ) {
      line.push({ row: r, col: c });
      r += dir.dr;
      c += dir.dc;
    }

    if (line.length >= winLength) {
      if (!best || line.length > best.line.length) {
        best = { direction: dir.name, line };
      }
    }
  }

  return best;
}

function buildStatusMessage(state, viewerSeat) {
  if (state.outcome) {
    return state.outcome.reason;
  }
  const activeColor = seatColorLabel(state.turn, state.firstSeat);
  if (viewerSeat === state.turn) {
    return `轮到你（${activeColor}）落子`;
  }
  if (viewerSeat === null) {
    return `旁观中：轮到${activeColor}（${state.turn}号位）落子`;
  }
  return `等待对手（${activeColor}）落子`;
}

// ============================================================================
// Core Contract v1 Rules Engine
// ============================================================================

function create({ seats = 2, rng = null, options = {} } = {}) {
  if (!Number.isInteger(seats) || seats !== 2) {
    throw new RangeError(`五子棋仅支持 2 个席位，收到 seats=${String(seats)}`);
  }
  if (options !== null && typeof options !== 'object') {
    throw new TypeError('options 必须为对象');
  }
  const opts = options || {};
  if (opts.boardSize !== undefined && opts.boardSize !== BOARD_SIZE) {
    throw new RangeError(`当前规则包仅支持 ${BOARD_SIZE} 路棋盘，收到 boardSize=${String(opts.boardSize)}`);
  }
  if (opts.winLength !== undefined && opts.winLength !== WIN_LENGTH) {
    throw new RangeError(`当前规则包仅支持 ${WIN_LENGTH} 子连珠，收到 winLength=${String(opts.winLength)}`);
  }

  let firstSeat = 0;
  if (opts.firstSeat !== undefined) {
    if (!isSeatIndex(opts.firstSeat)) {
      throw new RangeError(`firstSeat 必须为 0 或 1，收到 ${String(opts.firstSeat)}`);
    }
    firstSeat = opts.firstSeat;
  } else if (opts.randomizeFirst === true && rng && typeof rng.int === 'function') {
    const drawn = rng.int(2);
    if (!isSeatIndex(drawn)) {
      throw new RangeError(`rng.int(2) 返回非法席位: ${String(drawn)}`);
    }
    firstSeat = drawn;
  }

  return {
    version: VERSION,
    ruleset: RULESET,
    seats: 2,
    size: BOARD_SIZE,
    winLength: WIN_LENGTH,
    firstSeat,
    turn: firstSeat,
    moveCount: 0,
    board: createEmptyBoard(BOARD_SIZE),
    lastMove: null,
    moves: [],
    winningLine: null,
    winningDirection: null,
    outcome: null,
  };
}

function observe(state, seat = null) {
  assertValidState(state);
  const normalizedSeat = seat === undefined ? null : seat;
  if (normalizedSeat !== null && !isSeatIndex(normalizedSeat)) {
    throw new RangeError(`无效的观察席位: ${String(seat)}`);
  }

  return {
    kind: 'gomoku',
    version: state.version ?? VERSION,
    ruleset: state.ruleset ?? RULESET,
    size: state.size ?? BOARD_SIZE,
    winLength: state.winLength ?? WIN_LENGTH,
    seat: normalizedSeat,
    turn: state.turn,
    firstSeat: state.firstSeat ?? 0,
    colors: (state.firstSeat ?? 0) === 0 ? ['black', 'white'] : ['white', 'black'],
    moveCount: state.moveCount ?? 0,
    board: cloneBoard(state.board),
    lastMove: state.lastMove ? { ...state.lastMove } : null,
    winningLine: state.winningLine ? state.winningLine.map((pt) => ({ row: pt.row, col: pt.col })) : null,
    winningDirection: state.winningDirection ?? null,
    outcome: state.outcome
      ? {
          winners: state.outcome.winners.slice(),
          scores: state.outcome.scores.slice(),
          reason: state.outcome.reason,
        }
      : null,
    message: buildStatusMessage(state, normalizedSeat),
  };
}

function actors(state) {
  assertValidState(state);
  if (state.outcome !== null || state.turn === null) {
    return [];
  }
  return [state.turn];
}

function legal(state, seat) {
  assertValidState(state);
  if (state.outcome !== null || state.turn === null || !isSeatIndex(seat) || seat !== state.turn) {
    return [];
  }
  const size = state.size ?? BOARD_SIZE;
  const actions = [];
  for (let row = 0; row < size; row++) {
    const boardRow = state.board[row];
    for (let col = 0; col < size; col++) {
      if (boardRow[col] === null) {
        actions.push(makeActionDescriptor(row, col, size));
      }
    }
  }
  return actions;
}

function resolveAction(state, seat, input) {
  assertValidState(state);
  if (state.outcome !== null || state.turn === null) {
    throw new Error('对局已结束，无法继续落子');
  }
  if (!isSeatIndex(seat)) {
    throw new Error(`非法席位: ${String(seat)}`);
  }
  if (seat !== state.turn) {
    throw new Error(`未轮到席位 ${seat} 行动，当前轮到席位 ${state.turn}`);
  }

  const size = state.size ?? BOARD_SIZE;
  let parsed = null;
  if (typeof input === 'string') {
    parsed = parseActionId(input, size);
  } else if (input && typeof input === 'object') {
    if (typeof input.id === 'string') {
      parsed = parseActionId(input.id, size);
    } else if (Number.isInteger(input.row) && Number.isInteger(input.col)) {
      if (input.row >= 0 && input.row < size && input.col >= 0 && input.col < size) {
        parsed = { row: input.row, col: input.col };
      }
    }
  }

  if (!parsed) {
    throw new Error(`非法落子动作: ${String(typeof input === 'object' ? JSON.stringify(input) : input)}`);
  }
  if (state.board[parsed.row][parsed.col] !== null) {
    throw new Error(`位置 ${formatActionId(parsed.row, parsed.col)} 已有棋子`);
  }
  return makeActionDescriptor(parsed.row, parsed.col, size);
}

function apply(state, seat, actionId) {
  assertValidState(state);
  if (state.outcome !== null || state.turn === null) {
    throw new Error('对局已结束，禁止继续提交动作');
  }
  if (!isSeatIndex(seat)) {
    throw new Error(`非法席位: ${String(seat)}`);
  }
  if (seat !== state.turn) {
    throw new Error(`非法行动顺序：当前轮到席位 ${state.turn}，收到席位 ${seat}`);
  }

  const size = state.size ?? BOARD_SIZE;
  const winLength = state.winLength ?? WIN_LENGTH;
  const parsed = parseActionId(actionId, size);
  if (!parsed) {
    throw new Error(`非法动作 ID: ${String(actionId)}`);
  }

  const { row, col } = parsed;
  if (state.board[row][col] !== null) {
    throw new Error(`位置 (${row}, ${col}) 已被占用`);
  }

  const nextBoard = cloneBoard(state.board);
  nextBoard[row][col] = seat;

  const nextMoveCount = (state.moveCount ?? 0) + 1;
  const moveEntry = {
    seat,
    row,
    col,
    actionId,
    coord: formatCoord(row, col, size),
    moveNumber: nextMoveCount,
  };

  const nextMoves = Array.isArray(state.moves) ? [...state.moves, moveEntry] : [moveEntry];
  const winInfo = findWinningLine(nextBoard, row, col, seat, winLength);

  let nextOutcome = null;
  let nextTurn = 1 - seat;
  let winningLine = null;
  let winningDirection = null;

  if (winInfo) {
    const color = seatColorLabel(seat, state.firstSeat ?? 0);
    const len = winInfo.line.length;
    const reason = len > winLength ? `${color}长连获胜（${len}连）` : `${color}五连获胜`;
    nextOutcome = {
      winners: [seat],
      scores: seat === 0 ? [1, 0] : [0, 1],
      reason,
    };
    nextTurn = null;
    winningLine = winInfo.line;
    winningDirection = winInfo.direction;
  } else if (nextMoveCount >= size * size) {
    nextOutcome = {
      winners: [],
      scores: [0.5, 0.5],
      reason: '满盘和棋',
    };
    nextTurn = null;
  }

  return {
    version: state.version ?? VERSION,
    ruleset: state.ruleset ?? RULESET,
    seats: 2,
    size,
    winLength,
    firstSeat: state.firstSeat ?? 0,
    turn: nextTurn,
    moveCount: nextMoveCount,
    board: nextBoard,
    lastMove: moveEntry,
    moves: nextMoves,
    winningLine,
    winningDirection,
    outcome: nextOutcome,
  };
}

function outcome(state) {
  assertValidState(state);
  if (!state.outcome) {
    return null;
  }
  return {
    winners: state.outcome.winners.slice(),
    scores: state.outcome.scores.slice(),
    reason: state.outcome.reason,
  };
}

// ============================================================================
// Visible-Board Analysis, Exact Pattern Recognition & Tactical Search Engine
// ============================================================================

/**
 * Extracts flat board and active seat strictly from the visible `view`.
 */
function extractVisibleContext(view) {
  if (!view || typeof view !== 'object' || !Array.isArray(view.board) || view.board.length === 0) {
    throw new Error('视图缺少有效的二维棋盘 board');
  }
  const board = view.board;
  const size = board.length;
  if (size !== BOARD_SIZE) {
    throw new Error(`棋盘尺寸必须为 ${BOARD_SIZE}x${BOARD_SIZE}`);
  }

  const cells = new Int8Array(size * size);
  let count0 = 0;
  let count1 = 0;

  for (let r = 0; r < size; r++) {
    const rowArr = board[r];
    if (!Array.isArray(rowArr) || rowArr.length !== size) {
      throw new Error(`棋盘第 ${r} 行长度无效`);
    }
    const base = r * size;
    for (let c = 0; c < size; c++) {
      const cell = rowArr[c];
      if (cell === 0) {
        cells[base + c] = 0;
        count0++;
      } else if (cell === 1) {
        cells[base + c] = 1;
        count1++;
      } else if (cell === null) {
        cells[base + c] = -1;
      } else {
        throw new Error(`棋盘格 (${r}, ${c}) 含非法值: ${String(cell)}`);
      }
    }
  }

  const firstSeat = isSeatIndex(view.firstSeat) ? view.firstSeat : 0;
  let activeSeat;
  if (isSeatIndex(view.turn)) {
    activeSeat = view.turn;
  } else if (isSeatIndex(view.seat)) {
    activeSeat = view.seat;
  } else {
    const firstCount = firstSeat === 0 ? count0 : count1;
    const secondCount = firstSeat === 0 ? count1 : count0;
    activeSeat = firstCount <= secondCount ? firstSeat : 1 - firstSeat;
  }

  const stoneCount = count0 + count1;
  return {
    size,
    cells,
    activeSeat,
    oppSeat: 1 - activeSeat,
    count0,
    count1,
    stoneCount,
    emptyCount: size * size - stoneCount,
    firstSeat,
  };
}

/**
 * Normalizes action list entries (descriptor objects or actionId strings) to unique legal empty points.
 */
function normalizeActionList(cells, size, actionList) {
  const result = [];
  const seen = new Uint8Array(size * size);

  if (actionList === undefined || actionList === null) {
    for (let r = 0; r < size; r++) {
      const base = r * size;
      for (let c = 0; c < size; c++) {
        const idx = base + c;
        if (cells[idx] === -1) {
          result.push({ id: formatActionId(r, c), row: r, col: c, idx });
        }
      }
    }
    return result;
  }

  if (!Array.isArray(actionList)) {
    throw new TypeError('actionList 必须为数组');
  }

  for (const item of actionList) {
    let id = null;
    let row = -1;
    let col = -1;
    if (typeof item === 'string') {
      const parsed = parseActionId(item, size);
      if (parsed) {
        id = item;
        row = parsed.row;
        col = parsed.col;
      }
    } else if (item && typeof item === 'object') {
      if (Number.isInteger(item.row) && Number.isInteger(item.col)) {
        if (item.row >= 0 && item.row < size && item.col >= 0 && item.col < size) {
          row = item.row;
          col = item.col;
          id = typeof item.id === 'string' ? item.id : formatActionId(row, col);
        }
      } else if (typeof item.id === 'string') {
        const parsed = parseActionId(item.id, size);
        if (parsed) {
          id = item.id;
          row = parsed.row;
          col = parsed.col;
        }
      }
    }

    if (id !== null && row >= 0 && col >= 0) {
      const idx = row * size + col;
      if (cells[idx] === -1 && !seen[idx]) {
        seen[idx] = 1;
        result.push({ id, row, col, idx });
      }
    }
  }

  return result;
}

// Reusable 11-cell strip buffer (no per-call allocation in hot loops).
const STRIP_BUF = new Int8Array(11);

/**
 * Exact pattern analysis of hypothetically placing `seat` on empty cell (row, col).
 * Detects:
 * - fives (length >= 5, including overline)
 * - openFours (creates >= 2 distinct immediate winning squares on this axis)
 * - rushFours (creates 1 immediate winning square on this axis, including split XX.XX / X.XXX)
 * - openThrees (exact 6-cell unblocked `.XXX..` / `.X.XX.` patterns)
 * - sleepThrees (blocked-side 3s in 5-cell unblocked windows)
 * - openTwos (exact 6-cell unblocked `.XX...` / `.X.X..` / `.X..X.` patterns)
 * - sleepTwos & openWindows
 */
function analyzePoint(cells, size, row, col, seat) {
  let fives = 0;
  let maxRun = 1;
  let openFours = 0;
  let rushFours = 0;
  let openThrees = 0;
  let sleepThrees = 0;
  let openTwos = 0;
  let sleepTwos = 0;
  let openWindows = 0;

  for (let d = 0; d < 4; d++) {
    const dr = DIRECTIONS[d].dr;
    const dc = DIRECTIONS[d].dc;

    STRIP_BUF[5] = 1;
    for (let k = -5; k <= 5; k++) {
      if (k === 0) continue;
      const nr = row + k * dr;
      const nc = col + k * dc;
      if (nr < 0 || nr >= size || nc < 0 || nc >= size) {
        STRIP_BUF[5 + k] = -1;
      } else {
        const v = cells[nr * size + nc];
        STRIP_BUF[5 + k] = v === seat ? 1 : v === -1 ? 0 : -1;
      }
    }

    // 1. Check contiguous run through center (index 5)
    let left = 0;
    while (5 - left - 1 >= 0 && STRIP_BUF[5 - left - 1] === 1) left++;
    let right = 0;
    while (5 + right + 1 <= 10 && STRIP_BUF[5 + right + 1] === 1) right++;
    const runLen = 1 + left + right;
    if (runLen > maxRun) maxRun = runLen;
    if (runLen >= WIN_LENGTH) {
      fives++;
      continue;
    }

    // 2. Count distinct empty squares j in 1..9 that become new >= 5 completions due to placing at 5
    let winThreats = 0;
    for (let j = 1; j <= 9; j++) {
      if (STRIP_BUF[j] !== 0) continue;
      STRIP_BUF[j] = 1;
      let tl = 0;
      while (5 - tl - 1 >= 0 && STRIP_BUF[5 - tl - 1] === 1) tl++;
      let tr = 0;
      while (5 + tr + 1 <= 10 && STRIP_BUF[5 + tr + 1] === 1) tr++;
      if (1 + tl + tr >= WIN_LENGTH) {
        // Verify j was NOT already a 5-in-a-row before placing at 5
        STRIP_BUF[5] = 0;
        let pl = 0;
        while (j - pl - 1 >= 0 && STRIP_BUF[j - pl - 1] === 1) pl++;
        let pr = 0;
        while (j + pr + 1 <= 10 && STRIP_BUF[j + pr + 1] === 1) pr++;
        STRIP_BUF[5] = 1;
        if (1 + pl + pr < WIN_LENGTH) {
          winThreats++;
        }
      }
      STRIP_BUF[j] = 0;
    }

    if (winThreats >= 2) {
      openFours++;
      continue;
    }
    if (winThreats === 1) {
      rushFours++;
      continue;
    }

    // 3. Exact 6-cell Open Three / Open Two windows with both outer ends empty
    let hasOpenThree = false;
    let hasOpenTwo = false;
    for (let s = 1; s <= 4; s++) {
      if (STRIP_BUF[s] === 0 && STRIP_BUF[s + 5] === 0) {
        let own = 0;
        let blocked = false;
        for (let t = s + 1; t <= s + 4; t++) {
          const val = STRIP_BUF[t];
          if (val === -1) {
            blocked = true;
            break;
          }
          if (val === 1) own++;
        }
        if (!blocked) {
          if (own === 3) hasOpenThree = true;
          else if (own === 2) hasOpenTwo = true;
        }
      }
    }

    // 4. 5-cell unblocked windows through center (index 5)
    let sleepThreeFound = false;
    let sleepTwoFound = false;
    for (let s = 1; s <= 5; s++) {
      let own = 0;
      let blocked = false;
      for (let t = s; t <= s + 4; t++) {
        const val = STRIP_BUF[t];
        if (val === -1) {
          blocked = true;
          break;
        }
        if (val === 1) own++;
      }
      if (!blocked) {
        openWindows++;
        if (own === 3) sleepThreeFound = true;
        else if (own === 2) sleepTwoFound = true;
      }
    }

    if (hasOpenThree) {
      openThrees++;
    } else if (sleepThreeFound) {
      sleepThrees++;
    } else if (hasOpenTwo) {
      openTwos++;
    } else if (sleepTwoFound) {
      sleepTwos++;
    }
  }

  return {
    fives,
    maxRun,
    openFours,
    rushFours,
    openThrees,
    sleepThrees,
    openTwos,
    sleepTwos,
    openWindows,
  };
}

function scoreSingleSidePattern(p) {
  if (p.fives > 0) return 50_000_000 + p.maxRun * 1_000;
  let score = 0;
  if (p.openFours > 0 || p.rushFours >= 2) {
    score += 5_000_000;
  }
  if (p.rushFours >= 1 && p.openThrees >= 1) {
    score += 1_500_000;
  }
  if (p.openThrees >= 2) {
    score += 650_000;
  }
  score += p.rushFours * 16_000;
  score += p.openThrees * 12_500;
  score += p.sleepThrees * 1_300;
  score += p.openTwos * 1_050;
  if (p.openTwos >= 2) score += 2_200;
  if (p.openThrees >= 1 && p.openTwos >= 1) score += 3_000;
  score += p.sleepTwos * 150;
  score += p.openWindows * 18;
  return score;
}

function centerBonus(row, col, size) {
  const mid = (size - 1) >> 1;
  const manhattan = Math.abs(row - mid) + Math.abs(col - mid);
  return (size - 1 - manhattan) * 4;
}

function combinedMoveHeuristic(myPat, oppPat, row, col, size) {
  if (myPat.fives > 0) {
    return 100_000_000 + myPat.maxRun * 1_000 + centerBonus(row, col, size);
  }
  if (oppPat.fives > 0) {
    return 50_000_000 + scoreSingleSidePattern(myPat) + centerBonus(row, col, size);
  }
  const myUnstoppable = myPat.openFours > 0 || myPat.rushFours >= 2;
  const oppUnstoppable = oppPat.openFours > 0 || oppPat.rushFours >= 2;
  if (myUnstoppable) {
    return 20_000_000 + scoreSingleSidePattern(myPat) + scoreSingleSidePattern(oppPat) * 0.25 + centerBonus(row, col, size);
  }

  let score = scoreSingleSidePattern(myPat) * 1.08 + scoreSingleSidePattern(oppPat) * 0.96;
  if (oppUnstoppable) {
    score += 4_000_000;
  }
  score += centerBonus(row, col, size);
  return score;
}

function compareCandidates(a, b, size) {
  if (b.heuristic !== a.heuristic) return b.heuristic - a.heuristic;
  const mid = (size - 1) >> 1;
  const aMan = Math.abs(a.row - mid) + Math.abs(a.col - mid);
  const bMan = Math.abs(b.row - mid) + Math.abs(b.col - mid);
  if (aMan !== bMan) return aMan - bMan;
  const aCheb = Math.max(Math.abs(a.row - mid), Math.abs(a.col - mid));
  const bCheb = Math.max(Math.abs(b.row - mid), Math.abs(b.col - mid));
  if (aCheb !== bCheb) return aCheb - bCheb;
  if (a.row !== b.row) return a.row - b.row;
  return a.col - b.col;
}

/**
 * Collects empty cells within Chebyshev distance `radius` of any occupied stone.
 */
function collectLocalCandidates(cells, size, radius = 2) {
  const mark = new Uint8Array(size * size);
  const out = [];
  let hasAnyStone = false;

  for (let r = 0; r < size; r++) {
    const base = r * size;
    for (let c = 0; c < size; c++) {
      if (cells[base + c] !== -1) {
        hasAnyStone = true;
        const rMin = r - radius < 0 ? 0 : r - radius;
        const rMax = r + radius >= size ? size - 1 : r + radius;
        const cMin = c - radius < 0 ? 0 : c - radius;
        const cMax = c + radius >= size ? size - 1 : c + radius;
        for (let nr = rMin; nr <= rMax; nr++) {
          const nBase = nr * size;
          for (let nc = cMin; nc <= cMax; nc++) {
            const nIdx = nBase + nc;
            if (cells[nIdx] === -1 && !mark[nIdx]) {
              mark[nIdx] = 1;
              out.push({ row: nr, col: nc, idx: nIdx });
            }
          }
        }
      }
    }
  }

  if (!hasAnyStone) {
    const mid = (size - 1) >> 1;
    out.push({ row: mid, col: mid, idx: mid * size + mid });
  }
  return out;
}

/**
 * Ultra-fast 72-line board evaluator for minimax leaves.
 * Returns score from `perspectiveSeat`'s viewpoint, accounting for who moves next (`activeSeat`).
 */
function evaluateBoardLeaf(cells, size, perspectiveSeat, activeSeat, ply) {
  let fives0 = 0;
  let fives1 = 0;
  let winSq0_0 = -1;
  let winSqCnt0 = 0;
  let winSq0_1 = -1;
  let winSqCnt1 = 0;
  let openThrees0 = 0;
  let openThrees1 = 0;
  let sleepThrees0 = 0;
  let sleepThrees1 = 0;
  let openTwos0 = 0;
  let openTwos1 = 0;
  let sleepTwos0 = 0;
  let sleepTwos1 = 0;
  let singles0 = 0;
  let singles1 = 0;

  for (let li = 0; li < STANDARD_LINES.length; li++) {
    const line = STANDARD_LINES[li];
    const len = line.length;

    let has0 = false;
    let has1 = false;
    for (let i = 0; i < len; i++) {
      const v = cells[line[i]];
      if (v === 0) has0 = true;
      else if (v === 1) has1 = true;
    }
    if (!has0 && !has1) continue;

    // 1. 5-cell windows for Fives, distinct winning Fours, Sleep Threes/Twos, Singles
    let c0 = 0;
    let c1 = 0;
    for (let i = 0; i < 5; i++) {
      const v = cells[line[i]];
      if (v === 0) c0++;
      else if (v === 1) c1++;
    }

    for (let i = 0; i <= len - 5; i++) {
      if (i > 0) {
        const outV = cells[line[i - 1]];
        if (outV === 0) c0--;
        else if (outV === 1) c1--;
        const inV = cells[line[i + 4]];
        if (inV === 0) c0++;
        else if (inV === 1) c1++;
      }

      if (c1 === 0 && c0 > 0) {
        if (c0 === 5) {
          fives0++;
        } else if (c0 === 4) {
          for (let k = i; k < i + 5; k++) {
            const sq = line[k];
            if (cells[sq] === -1) {
              if (winSqCnt0 === 0) {
                winSq0_0 = sq;
                winSqCnt0 = 1;
              } else if (sq !== winSq0_0) {
                winSqCnt0 = 2;
              }
              break;
            }
          }
        } else if (c0 === 3) {
          sleepThrees0++;
        } else if (c0 === 2) {
          sleepTwos0++;
        } else {
          singles0++;
        }
      } else if (c0 === 0 && c1 > 0) {
        if (c1 === 5) {
          fives1++;
        } else if (c1 === 4) {
          for (let k = i; k < i + 5; k++) {
            const sq = line[k];
            if (cells[sq] === -1) {
              if (winSqCnt1 === 0) {
                winSq0_1 = sq;
                winSqCnt1 = 1;
              } else if (sq !== winSq0_1) {
                winSqCnt1 = 2;
              }
              break;
            }
          }
        } else if (c1 === 3) {
          sleepThrees1++;
        } else if (c1 === 2) {
          sleepTwos1++;
        } else {
          singles1++;
        }
      }
    }

    // 2. 6-cell windows for exact Open Threes and Open Twos (deduplicated by rightmost stone pos)
    let lastOpen3Pos0 = -1;
    let lastOpen3Pos1 = -1;
    let lastOpen2Pos0 = -1;
    let lastOpen2Pos1 = -1;

    for (let i = 0; i <= len - 6; i++) {
      if (cells[line[i]] !== -1 || cells[line[i + 5]] !== -1) continue;
      let in0 = 0;
      let in1 = 0;
      let last0 = -1;
      let last1 = -1;
      for (let k = i + 1; k <= i + 4; k++) {
        const v = cells[line[k]];
        if (v === 0) {
          in0++;
          last0 = k;
        } else if (v === 1) {
          in1++;
          last1 = k;
        }
      }
      if (in1 === 0) {
        if (in0 === 3 && last0 !== lastOpen3Pos0) {
          openThrees0++;
          lastOpen3Pos0 = last0;
        } else if (in0 === 2 && last0 !== lastOpen2Pos0) {
          openTwos0++;
          lastOpen2Pos0 = last0;
        }
      } else if (in0 === 0) {
        if (in1 === 3 && last1 !== lastOpen3Pos1) {
          openThrees1++;
          lastOpen3Pos1 = last1;
        } else if (in1 === 2 && last1 !== lastOpen2Pos1) {
          openTwos1++;
          lastOpen2Pos1 = last1;
        }
      }
    }
  }

  const myFives = perspectiveSeat === 0 ? fives0 : fives1;
  const oppFives = perspectiveSeat === 0 ? fives1 : fives0;
  if (myFives > 0) return WIN_SCORE - ply;
  if (oppFives > 0) return -(WIN_SCORE - ply);

  const myWinCnt = perspectiveSeat === 0 ? winSqCnt0 : winSqCnt1;
  const oppWinCnt = perspectiveSeat === 0 ? winSqCnt1 : winSqCnt0;
  const myOpen3 = perspectiveSeat === 0 ? openThrees0 : openThrees1;
  const oppOpen3 = perspectiveSeat === 0 ? openThrees1 : openThrees0;

  // Tempo-aware forced tactical shortcuts (exact for freestyle Gomoku)
  if (activeSeat === perspectiveSeat) {
    if (myWinCnt >= 1) return WIN_SCORE - ply - 1;
    if (oppWinCnt >= 2) return -(WIN_SCORE - ply - 2);
    if (oppWinCnt === 0 && myOpen3 >= 1) return WIN_SCORE - ply - 3;
  } else {
    if (oppWinCnt >= 1) return -(WIN_SCORE - ply - 1);
    if (myWinCnt >= 2) return WIN_SCORE - ply - 2;
    if (myWinCnt === 0 && oppOpen3 >= 1) return -(WIN_SCORE - ply - 3);
  }

  const mySleep3 = perspectiveSeat === 0 ? sleepThrees0 : sleepThrees1;
  const oppSleep3 = perspectiveSeat === 0 ? sleepThrees1 : sleepThrees0;
  const myOpen2 = perspectiveSeat === 0 ? openTwos0 : openTwos1;
  const oppOpen2 = perspectiveSeat === 0 ? openTwos1 : openTwos0;
  const mySleep2 = perspectiveSeat === 0 ? sleepTwos0 : sleepTwos1;
  const oppSleep2 = perspectiveSeat === 0 ? sleepTwos1 : sleepTwos0;
  const mySingles = perspectiveSeat === 0 ? singles0 : singles1;
  const oppSingles = perspectiveSeat === 0 ? singles1 : singles0;

  let myScore =
    myWinCnt * 18_000 +
    myOpen3 * 5_500 +
    (myOpen3 >= 2 ? 18_000 : 0) +
    mySleep3 * 420 +
    myOpen2 * 480 +
    (myOpen2 >= 2 ? 950 : 0) +
    mySleep2 * 55 +
    mySingles * 8;

  let oppScore =
    oppWinCnt * 18_000 +
    oppOpen3 * 5_500 +
    (oppOpen3 >= 2 ? 18_000 : 0) +
    oppSleep3 * 420 +
    oppOpen2 * 480 +
    (oppOpen2 >= 2 ? 950 : 0) +
    oppSleep2 * 55 +
    oppSingles * 8;

  // Tempo bonus for the side to move next
  if (activeSeat === perspectiveSeat) {
    myScore *= 1.15;
  } else {
    oppScore *= 1.15;
  }

  return Math.round(myScore - oppScore);
}

/**
 * Deterministic alpha-beta negamax search.
 */
function negamax(cells, size, stoneCount, activeSeat, depth, alpha, beta, ply, branchFactor, stats) {
  stats.nodes++;

  if (stoneCount >= size * size) {
    return 0;
  }
  if (depth <= 0) {
    return evaluateBoardLeaf(cells, size, activeSeat, activeSeat, ply);
  }

  const oppSeat = 1 - activeSeat;
  const rawCands = collectLocalCandidates(cells, size, 2);
  if (rawCands.length === 0) {
    return 0;
  }

  const scored = [];
  const urgentBlocks = [];
  let hasUnstoppable = false;

  for (let i = 0; i < rawCands.length; i++) {
    const pt = rawCands[i];
    const myPat = analyzePoint(cells, size, pt.row, pt.col, activeSeat);
    if (myPat.fives > 0) {
      return WIN_SCORE - ply - 1;
    }
    const oppPat = analyzePoint(cells, size, pt.row, pt.col, oppSeat);
    const heuristic = combinedMoveHeuristic(myPat, oppPat, pt.row, pt.col, size);
    const entry = { row: pt.row, col: pt.col, idx: pt.idx, myPat, oppPat, heuristic };
    scored.push(entry);

    if (oppPat.fives > 0) {
      urgentBlocks.push(entry);
    }
    if (myPat.openFours > 0 || myPat.rushFours >= 2) {
      hasUnstoppable = true;
    }
  }

  // Forced tactical pruning
  if (urgentBlocks.length >= 2) {
    return -(WIN_SCORE - ply - 2);
  }

  let candidates;
  if (urgentBlocks.length === 1) {
    candidates = urgentBlocks;
  } else {
    if (hasUnstoppable) {
      return WIN_SCORE - ply - 2;
    }
    scored.sort((a, b) => compareCandidates(a, b, size));
    candidates = scored.length > branchFactor ? scored.slice(0, branchFactor) : scored;
  }

  let bestScore = -INF;
  const nextBranch = Math.max(6, branchFactor - 2);

  for (let i = 0; i < candidates.length; i++) {
    const cand = candidates[i];
    cells[cand.idx] = activeSeat;
    const score = -negamax(
      cells,
      size,
      stoneCount + 1,
      oppSeat,
      depth - 1,
      -beta,
      -alpha,
      ply + 1,
      nextBranch,
      stats,
    );
    cells[cand.idx] = -1;

    if (score > bestScore) {
      bestScore = score;
    }
    if (score > alpha) {
      alpha = score;
    }
    if (alpha >= beta) {
      break;
    }
  }

  return bestScore;
}

function resolveBotConfig(level) {
  if (typeof level === 'number' && Number.isFinite(level)) {
    if (level <= 1) return { depth: 1, rootCandidates: 8, branchFactor: 6 };
    if (level === 2) return { depth: 2, rootCandidates: 10, branchFactor: 8 };
    return { depth: 3, rootCandidates: 12, branchFactor: 8 };
  }
  const key = typeof level === 'string' ? level.trim().toLowerCase() : 'normal';
  if (key === 'easy' || key === 'beginner' || key === 'low' || key === '1') {
    return { depth: 1, rootCandidates: 8, branchFactor: 6 };
  }
  if (key === 'hard' || key === 'expert' || key === 'master' || key === 'high' || key === '3') {
    return { depth: 3, rootCandidates: 12, branchFactor: 8 };
  }
  return { depth: 2, rootCandidates: 10, branchFactor: 8 };
}

function buildRootCandidates(cells, size, activeSeat, oppSeat, normalizedActions, stoneCount) {
  // Fast path for empty board when center is legal
  if (stoneCount === 0) {
    const mid = (size - 1) >> 1;
    const midIdx = mid * size + mid;
    const scored = normalizedActions.map((a) => {
      const bonus = centerBonus(a.row, a.col, size) + (a.idx === midIdx ? 1_000 : 0);
      return {
        ...a,
        myPat: null,
        oppPat: null,
        heuristic: bonus,
      };
    });
    scored.sort((a, b) => compareCandidates(a, b, size));
    return { scored, wins: [], blocks: [], unstoppables: [] };
  }

  // Restrict to neighborhood of existing stones when available inside legalActions
  const localPts = collectLocalCandidates(cells, size, 2);
  const localMask = new Uint8Array(size * size);
  for (let i = 0; i < localPts.length; i++) localMask[localPts[i].idx] = 1;

  let pool = normalizedActions.filter((a) => localMask[a.idx] === 1);
  if (pool.length === 0) {
    pool = normalizedActions;
  }

  const scored = [];
  const wins = [];
  const blocks = [];
  const unstoppables = [];

  for (let i = 0; i < pool.length; i++) {
    const a = pool[i];
    const myPat = analyzePoint(cells, size, a.row, a.col, activeSeat);
    const oppPat = analyzePoint(cells, size, a.row, a.col, oppSeat);
    const heuristic = combinedMoveHeuristic(myPat, oppPat, a.row, a.col, size);
    const entry = { ...a, myPat, oppPat, heuristic };
    scored.push(entry);

    if (myPat.fives > 0) wins.push(entry);
    if (oppPat.fives > 0) blocks.push(entry);
    if (myPat.openFours > 0 || myPat.rushFours >= 2) unstoppables.push(entry);
  }

  const sortFn = (a, b) => compareCandidates(a, b, size);
  scored.sort(sortFn);
  wins.sort(sortFn);
  blocks.sort(sortFn);
  unstoppables.sort(sortFn);

  return { scored, wins, blocks, unstoppables };
}

/**
 * Deterministic tactical PVE bot. Uses ONLY `stateView` (visible board) and `legalActions`.
 */
function bot(stateView, legalActions, level = 'normal') {
  const ctx = extractVisibleContext(stateView);
  const actions = normalizeActionList(ctx.cells, ctx.size, legalActions);
  if (actions.length === 0) {
    throw new Error('无合法动作可供 Bot 选择');
  }
  if (actions.length === 1) {
    return actions[0].id;
  }

  // Opening center book move
  if (ctx.stoneCount === 0) {
    const { scored } = buildRootCandidates(
      ctx.cells,
      ctx.size,
      ctx.activeSeat,
      ctx.oppSeat,
      actions,
      0,
    );
    return scored[0].id;
  }

  const cfg = resolveBotConfig(level);
  const { scored, wins, blocks, unstoppables } = buildRootCandidates(
    ctx.cells,
    ctx.size,
    ctx.activeSeat,
    ctx.oppSeat,
    actions,
    ctx.stoneCount,
  );

  // Priority 1: Take immediate win (5 or overline)
  if (wins.length > 0) {
    return wins[0].id;
  }

  // Priority 2: Must block opponent's immediate win
  if (blocks.length > 0) {
    return blocks[0].id;
  }

  // Priority 3: Create unstoppable Open Four or Double Four
  if (unstoppables.length > 0) {
    return unstoppables[0].id;
  }

  // Level 1 (1-ply): return top tactical heuristic candidate directly
  if (cfg.depth <= 1) {
    return scored[0].id;
  }

  // Level 2+ (multi-ply negamax with alpha-beta pruning)
  const topCandidates = scored.slice(0, cfg.rootCandidates);
  const stats = { nodes: 0 };
  let bestAction = topCandidates[0];
  let bestScore = -INF;
  let alpha = -INF;

  for (let i = 0; i < topCandidates.length; i++) {
    const cand = topCandidates[i];
    ctx.cells[cand.idx] = ctx.activeSeat;
    const score = -negamax(
      ctx.cells,
      ctx.size,
      ctx.stoneCount + 1,
      ctx.oppSeat,
      cfg.depth - 1,
      -INF,
      -alpha,
      1,
      cfg.branchFactor,
      stats,
    );
    ctx.cells[cand.idx] = -1;

    if (score > bestScore) {
      bestScore = score;
      bestAction = cand;
    }
    if (score > alpha) {
      alpha = score;
    }
  }

  return bestAction.id;
}

// ============================================================================
// Optional `signals(view, actionList)` & `evaluate(view, actionList, budget)`
// ============================================================================

function scoreToExpected(rawScore) {
  if (rawScore >= WIN_SCORE) return 1;
  if (rawScore <= -WIN_SCORE) return 0;
  if (rawScore >= WIN_SCORE - 100) {
    const dist = WIN_SCORE - rawScore;
    return Math.max(0.95, Math.min(0.995, Number((1 - dist * 0.005).toFixed(4))));
  }
  if (rawScore <= -(WIN_SCORE - 100)) {
    const dist = WIN_SCORE + rawScore;
    return Math.max(0.005, Math.min(0.05, Number((dist * 0.005).toFixed(4))));
  }
  const prob = 1 / (1 + Math.exp(-rawScore / 4_500));
  return Math.max(0.05, Math.min(0.95, Number(prob.toFixed(4))));
}

/**
 * Scalar feature dictionary for declarative Bots, computed strictly from the visible board.
 */
function signals(view, actionList) {
  const ctx = extractVisibleContext(view);
  const isFinished = view.outcome !== null && view.outcome !== undefined;
  const actions = isFinished ? [] : normalizeActionList(ctx.cells, ctx.size, actionList);

  const mid = (ctx.size - 1) >> 1;
  const centerCell = ctx.cells[mid * ctx.size + mid];
  const centerEmpty = centerCell === -1 ? 1 : 0;
  const centerOwner = centerCell === -1 ? 0 : centerCell === ctx.activeSeat ? 1 : -1;

  let winningMoves = 0;
  let urgentBlocks = 0;
  let myOpenFours = 0;
  let oppOpenFours = 0;
  let myFourThrees = 0;
  let oppFourThrees = 0;
  let myDoubleThrees = 0;
  let oppDoubleThrees = 0;
  let myRushFours = 0;
  let oppRushFours = 0;
  let myOpenThrees = 0;
  let oppOpenThrees = 0;
  let myOpenTwos = 0;
  let oppOpenTwos = 0;

  if (!isFinished && actions.length > 0 && ctx.stoneCount > 0) {
    // Analyze neighborhood actions (non-neighborhood empty cells have 0 pattern counts)
    const localPts = collectLocalCandidates(ctx.cells, ctx.size, 2);
    const localMask = new Uint8Array(ctx.size * ctx.size);
    for (let i = 0; i < localPts.length; i++) localMask[localPts[i].idx] = 1;

    for (let i = 0; i < actions.length; i++) {
      const a = actions[i];
      if (!localMask[a.idx]) continue;
      const myPat = analyzePoint(ctx.cells, ctx.size, a.row, a.col, ctx.activeSeat);
      const oppPat = analyzePoint(ctx.cells, ctx.size, a.row, a.col, ctx.oppSeat);

      if (myPat.fives > 0) winningMoves++;
      if (oppPat.fives > 0) urgentBlocks++;
      if (myPat.openFours > 0 || myPat.rushFours >= 2) myOpenFours++;
      if (oppPat.openFours > 0 || oppPat.rushFours >= 2) oppOpenFours++;
      if (myPat.rushFours >= 1 && myPat.openThrees >= 1) myFourThrees++;
      if (oppPat.rushFours >= 1 && oppPat.openThrees >= 1) oppFourThrees++;
      if (myPat.openThrees >= 2) myDoubleThrees++;
      if (oppPat.openThrees >= 2) oppDoubleThrees++;
      if (myPat.rushFours > 0) myRushFours++;
      if (oppPat.rushFours > 0) oppRushFours++;
      if (myPat.openThrees > 0) myOpenThrees++;
      if (oppPat.openThrees > 0) oppOpenThrees++;
      if (myPat.openTwos > 0) myOpenTwos++;
      if (oppPat.openTwos > 0) oppOpenTwos++;
    }
  }

  let winEstimate = 0.5;
  if (isFinished && Array.isArray(view.outcome.scores) && view.outcome.scores.length === 2) {
    winEstimate = Number(view.outcome.scores[ctx.activeSeat]);
  } else if (winningMoves > 0) {
    winEstimate = 1;
  } else if (urgentBlocks >= 2) {
    winEstimate = 0.02;
  } else if (urgentBlocks === 0 && myOpenFours > 0) {
    winEstimate = 0.98;
  } else {
    const raw = evaluateBoardLeaf(ctx.cells, ctx.size, ctx.activeSeat, ctx.activeSeat, 0);
    winEstimate = scoreToExpected(raw);
  }

  const tacticalAdvantage = Number(((winEstimate - 0.5) * 2).toFixed(4));
  const myStones = ctx.activeSeat === 0 ? ctx.count0 : ctx.count1;
  const oppStones = ctx.activeSeat === 0 ? ctx.count1 : ctx.count0;

  return {
    moveCount: ctx.stoneCount,
    emptyCount: ctx.emptyCount,
    legalCount: actions.length,
    myStones,
    oppStones,
    centerEmpty,
    centerOwner,
    canWinNow: winningMoves > 0 ? 1 : 0,
    winningMoves,
    mustBlockNow: winningMoves === 0 && urgentBlocks > 0 ? 1 : 0,
    urgentBlocks,
    myOpenFours,
    oppOpenFours,
    myFourThrees,
    oppFourThrees,
    myDoubleThrees,
    oppDoubleThrees,
    myRushFours,
    oppRushFours,
    myOpenThrees,
    oppOpenThrees,
    myOpenTwos,
    oppOpenTwos,
    tacticalAdvantage,
    winEstimate,
  };
}

function parseEvalBudget(budget) {
  if (typeof budget === 'number' && Number.isFinite(budget)) {
    if (budget <= 16) return { depth: 1, topK: 8, branchFactor: 6 };
    if (budget >= 200) return { depth: 3, topK: 12, branchFactor: 8 };
    return { depth: 2, topK: 10, branchFactor: 8 };
  }
  if (budget && typeof budget === 'object') {
    const depth = Number.isInteger(budget.depth) ? Math.max(1, Math.min(3, budget.depth)) : 2;
    const topK = Number.isInteger(budget.maxCandidates) ? Math.max(1, Math.min(24, budget.maxCandidates)) : 10;
    const branchFactor = depth >= 3 ? 8 : 8;
    return { depth, topK, branchFactor };
  }
  return { depth: 2, topK: 10, branchFactor: 8 };
}

/**
 * Deterministic action-value evaluator for decision-loss analysis.
 * Uses ONLY the visible `view.board` and maps each legal action ID to an expected score in [0, 1].
 */
function evaluate(view, actionList, budget) {
  const ctx = extractVisibleContext(view);
  const isFinished = view.outcome !== null && view.outcome !== undefined;
  const actions = isFinished ? [] : normalizeActionList(ctx.cells, ctx.size, actionList);

  if (actions.length === 0) {
    return {
      metric: 'expected_score',
      evaluatorVersion: EVALUATOR_VERSION,
      calibrated: false,
      samples: 0,
      depth: 0,
      uncertainty: 0,
      bestAction: null,
      values: {},
    };
  }

  const cfg = parseEvalBudget(budget);
  const values = {};
  const stats = { nodes: 0 };

  // Empty board fast path: deterministic positional gradient centered at H8
  if (ctx.stoneCount === 0) {
    const mid = (ctx.size - 1) >> 1;
    let bestAction = actions[0].id;
    let bestVal = -1;
    for (let i = 0; i < actions.length; i++) {
      const a = actions[i];
      stats.nodes++;
      const dist = Math.abs(a.row - mid) + Math.abs(a.col - mid);
      const raw = (ctx.size - 1 - dist) * 45 - (dist === 0 ? 0 : 80);
      const val = scoreToExpected(raw);
      values[a.id] = val;
      if (val > bestVal) {
        bestVal = val;
        bestAction = a.id;
      }
    }
    return {
      metric: 'expected_score',
      evaluatorVersion: EVALUATOR_VERSION,
      calibrated: false,
      samples: stats.nodes,
      depth: 1,
      uncertainty: 0.15,
      bestAction,
      values,
    };
  }

  // Analyze neighborhood actions and detect global immediate threats
  const localPts = collectLocalCandidates(ctx.cells, ctx.size, 2);
  const localMask = new Uint8Array(ctx.size * ctx.size);
  for (let i = 0; i < localPts.length; i++) localMask[localPts[i].idx] = 1;

  // Count all opponent immediate win threats across the whole board (not just actionList)
  let totalOppImmediateWins = 0;
  const oppWinMask = new Uint8Array(ctx.size * ctx.size);
  for (let i = 0; i < localPts.length; i++) {
    const pt = localPts[i];
    const oppPat = analyzePoint(ctx.cells, ctx.size, pt.row, pt.col, ctx.oppSeat);
    if (oppPat.fives > 0) {
      totalOppImmediateWins++;
      oppWinMask[pt.idx] = 1;
    }
  }

  const scoredLocal = [];
  let hasImmediateWin = false;
  const baseLeaf = evaluateBoardLeaf(ctx.cells, ctx.size, ctx.activeSeat, ctx.oppSeat, 1);

  for (let i = 0; i < actions.length; i++) {
    const a = actions[i];
    if (!localMask[a.idx]) {
      // Quiet move away from all stones: forfeits tempo
      stats.nodes++;
      if (totalOppImmediateWins > 0) {
        values[a.id] = 0.02;
      } else {
        const quietRaw = baseLeaf - 650 + centerBonus(a.row, a.col, ctx.size) * 4;
        values[a.id] = scoreToExpected(quietRaw);
      }
      continue;
    }

    const myPat = analyzePoint(ctx.cells, ctx.size, a.row, a.col, ctx.activeSeat);
    const oppPat = analyzePoint(ctx.cells, ctx.size, a.row, a.col, ctx.oppSeat);
    const heuristic = combinedMoveHeuristic(myPat, oppPat, a.row, a.col, ctx.size);
    if (myPat.fives > 0) hasImmediateWin = true;
    scoredLocal.push({ ...a, myPat, oppPat, heuristic });
  }

  scoredLocal.sort((a, b) => compareCandidates(a, b, ctx.size));

  const searchLimit = cfg.depth <= 1 ? 0 : Math.min(cfg.topK, scoredLocal.length);

  for (let i = 0; i < scoredLocal.length; i++) {
    const cand = scoredLocal[i];
    if (cand.myPat.fives > 0) {
      stats.nodes++;
      values[cand.id] = 1;
      continue;
    }

    // If opponent has immediate winning square(s) not neutralized by this move
    const blocksOppWin = oppWinMask[cand.idx] === 1;
    if (totalOppImmediateWins >= 2 || (totalOppImmediateWins === 1 && !blocksOppWin)) {
      stats.nodes++;
      values[cand.id] = 0.02;
      continue;
    }

    // If we create an unstoppable Open Four / Double Four while opponent has no immediate win
    if (totalOppImmediateWins === 0 && (cand.myPat.openFours > 0 || cand.myPat.rushFours >= 2)) {
      stats.nodes++;
      values[cand.id] = 0.98;
      continue;
    }

    if (i < searchLimit) {
      ctx.cells[cand.idx] = ctx.activeSeat;
      const searchRaw = -negamax(
        ctx.cells,
        ctx.size,
        ctx.stoneCount + 1,
        ctx.oppSeat,
        cfg.depth - 1,
        -INF,
        INF,
        1,
        cfg.branchFactor,
        stats,
      );
      ctx.cells[cand.idx] = -1;
      values[cand.id] = scoreToExpected(searchRaw);
    } else {
      ctx.cells[cand.idx] = ctx.activeSeat;
      const leafRaw = evaluateBoardLeaf(
        ctx.cells,
        ctx.size,
        ctx.activeSeat,
        ctx.oppSeat,
        1,
      );
      ctx.cells[cand.idx] = -1;
      stats.nodes++;
      values[cand.id] = scoreToExpected(leafRaw);
    }
  }

  // Pick deterministic bestAction (highest value, tie-broken by candidate priority & board order)
  let bestAction = actions[0].id;
  let bestVal = -1;
  const orderPool = scoredLocal.length > 0 ? scoredLocal : actions;
  for (let i = 0; i < orderPool.length; i++) {
    const id = orderPool[i].id;
    const v = values[id];
    if (v > bestVal) {
      bestVal = v;
      bestAction = id;
    }
  }
  for (let i = 0; i < actions.length; i++) {
    const id = actions[i].id;
    const v = values[id];
    if (v > bestVal) {
      bestVal = v;
      bestAction = id;
    }
  }

  const uncertainty = hasImmediateWin || bestVal === 1 || bestVal === 0 ? 0 : cfg.depth >= 2 ? 0.12 : 0.18;

  return {
    metric: 'expected_score',
    evaluatorVersion: EVALUATOR_VERSION,
    calibrated: false,
    samples: stats.nodes,
    depth: cfg.depth,
    uncertainty,
    bestAction,
    values,
  };
}

export default {
  id: 'gomoku',
  title: '五子棋',
  minSeats: 2,
  maxSeats: 2,
  version: VERSION,
  ruleset: RULESET,
  create,
  observe,
  actors,
  legal,
  resolveAction,
  apply,
  outcome,
  bot,
  signals,
  evaluate,
};
