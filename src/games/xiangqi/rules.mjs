import {
  BLACK,
  BLACK_FILE_LABELS,
  BOARD_SIZE,
  CHAR_TO_PIECE,
  COLS,
  DEFAULT_NO_CAPTURE_LIMIT,
  INITIAL_FEN,
  PIECE_KIND,
  PIECE_META,
  PIECE_TO_CHAR,
  RED,
  RED_FILE_LABELS,
  RED_NUMERALS,
  ROWS,
  RULES_VERSION,
  idToMove,
  idxToCoord,
  idxToRc,
  moveToId,
  opponentSide,
  pieceCodeToInfo,
  rcToCoord,
  rcToIdx,
  sideLabel,
  sideSign,
} from './constants.mjs';

const ORTHO_DIRS = Object.freeze([
  [-1, 0],
  [1, 0],
  [0, -1],
  [0, 1],
]);

const DIAG_DIRS = Object.freeze([
  [-1, -1],
  [-1, 1],
  [1, -1],
  [1, 1],
]);

const HORSE_STEPS = Object.freeze([
  { legR: -1, legC: 0, dr: -2, dc: -1 },
  { legR: -1, legC: 0, dr: -2, dc: 1 },
  { legR: 1, legC: 0, dr: 2, dc: -1 },
  { legR: 1, legC: 0, dr: 2, dc: 1 },
  { legR: 0, legC: -1, dr: -1, dc: -2 },
  { legR: 0, legC: -1, dr: 1, dc: -2 },
  { legR: 0, legC: 1, dr: -1, dc: 2 },
  { legR: 0, legC: 1, dr: 1, dc: 2 },
]);

export function inBounds(row, col) {
  return row >= 0 && row < ROWS && col >= 0 && col < COLS;
}

export function inPalace(row, col, side) {
  if (col < 3 || col > 5) return false;
  return side === RED ? row >= 7 && row <= 9 : row >= 0 && row <= 2;
}

export function onOwnSide(row, side) {
  return side === RED ? row >= 5 && row <= 9 : row >= 0 && row <= 4;
}

export function hasCrossedRiver(row, side) {
  return side === RED ? row <= 4 : row >= 5;
}

export function parseFen(fen) {
  if (typeof fen !== 'string' || !fen.trim()) {
    throw new Error('无效 FEN：必须为非空字符串');
  }
  const parts = fen.trim().split(/\s+/);
  const placement = parts[0];
  const sideToken = (parts[1] || 'w').toLowerCase();
  const halfMoveRaw = parts[4] !== undefined ? Number(parts[4]) : 0;
  const fullMoveRaw = parts[5] !== undefined ? Number(parts[5]) : 1;

  const rowStrings = placement.split('/');
  if (rowStrings.length !== ROWS) {
    throw new Error(`无效 FEN：棋盘必须包含 ${ROWS} 行，实际为 ${rowStrings.length} 行`);
  }

  const board90 = new Int8Array(BOARD_SIZE);
  let redKings = 0;
  let blackKings = 0;

  for (let r = 0; r < ROWS; r += 1) {
    let c = 0;
    for (const ch of rowStrings[r]) {
      if (ch >= '1' && ch <= '9') {
        c += ch.charCodeAt(0) - 48;
      } else {
        const piece = CHAR_TO_PIECE[ch];
        if (piece === undefined) {
          throw new Error(`无效 FEN：未知棋子符号 "${ch}"`);
        }
        if (c >= COLS) {
          throw new Error(`无效 FEN：第 ${r + 1} 行列数超出 ${COLS}`);
        }
        if (piece === PIECE_KIND.GENERAL) {
          redKings += 1;
          if (!inPalace(r, c, RED)) {
            throw new Error('无效 FEN：红帅不在红方九宫内');
          }
        } else if (piece === -PIECE_KIND.GENERAL) {
          blackKings += 1;
          if (!inPalace(r, c, BLACK)) {
            throw new Error('无效 FEN：黑将不在黑方九宫内');
          }
        }
        board90[rcToIdx(r, c)] = piece;
        c += 1;
      }
    }
    if (c !== COLS) {
      throw new Error(`无效 FEN：第 ${r + 1} 行列数为 ${c}，应为 ${COLS}`);
    }
  }

  if (redKings !== 1 || blackKings !== 1) {
    throw new Error(`无效 FEN：双方必须各有 1 枚将/帅（红帅=${redKings}，黑将=${blackKings}）`);
  }

  let turnSide;
  if (sideToken === 'w' || sideToken === 'r' || sideToken === 'red') {
    turnSide = RED;
  } else if (sideToken === 'b' || sideToken === 'black') {
    turnSide = BLACK;
  } else {
    throw new Error(`无效 FEN：未知行棋方 "${parts[1]}"`);
  }

  const noCapturePlies = Number.isInteger(halfMoveRaw) && halfMoveRaw >= 0 ? halfMoveRaw : 0;
  const fullMove = Number.isInteger(fullMoveRaw) && fullMoveRaw >= 1 ? fullMoveRaw : 1;

  return {
    board90,
    grid: board90ToGrid(board90),
    turnSide,
    noCapturePlies,
    fullMove,
  };
}

export function board90ToGrid(board90) {
  const grid = [];
  for (let r = 0; r < ROWS; r += 1) {
    const row = [];
    for (let c = 0; c < COLS; c += 1) {
      const p = board90[rcToIdx(r, c)];
      row.push(p === 0 ? null : PIECE_TO_CHAR[p]);
    }
    grid.push(row);
  }
  return grid;
}

export function gridToBoard90(grid) {
  if (!Array.isArray(grid) || grid.length !== ROWS) {
    throw new Error('无效棋盘：必须为 10x9 二维数组');
  }
  const board90 = new Int8Array(BOARD_SIZE);
  for (let r = 0; r < ROWS; r += 1) {
    const row = grid[r];
    if (!Array.isArray(row) || row.length !== COLS) {
      throw new Error(`无效棋盘：第 ${r} 行长度不为 9`);
    }
    for (let c = 0; c < COLS; c += 1) {
      const cell = row[c];
      if (cell === null || cell === undefined || cell === '') {
        board90[rcToIdx(r, c)] = 0;
      } else {
        const code = typeof cell === 'string' ? cell : cell.code;
        const piece = CHAR_TO_PIECE[code];
        if (piece === undefined) {
          throw new Error(`无效棋盘：位置 (${r},${c}) 含非法棋子 "${String(code)}"`);
        }
        board90[rcToIdx(r, c)] = piece;
      }
    }
  }
  return board90;
}

export function board90ToViewBoard(board90) {
  const board = [];
  for (let r = 0; r < ROWS; r += 1) {
    const row = [];
    for (let c = 0; c < COLS; c += 1) {
      const p = board90[rcToIdx(r, c)];
      if (p === 0) {
        row.push(null);
      } else {
        const code = PIECE_TO_CHAR[p];
        const meta = PIECE_META[code];
        row.push({
          code: meta.code,
          type: meta.type,
          side: meta.side,
          label: meta.label,
          row: r,
          col: c,
          coord: rcToCoord(r, c),
        });
      }
    }
    board.push(row);
  }
  return board;
}

export function board90ToPlacement(board90) {
  const rows = [];
  for (let r = 0; r < ROWS; r += 1) {
    let line = '';
    let empty = 0;
    for (let c = 0; c < COLS; c += 1) {
      const p = board90[rcToIdx(r, c)];
      if (p === 0) {
        empty += 1;
      } else {
        if (empty > 0) {
          line += String(empty);
          empty = 0;
        }
        line += PIECE_TO_CHAR[p];
      }
    }
    if (empty > 0) line += String(empty);
    rows.push(line);
  }
  return rows.join('/');
}

export function positionKey(board90, turnSide) {
  return `${board90ToPlacement(board90)} ${turnSide === RED ? 'w' : 'b'}`;
}

export function board90ToFen(board90, turnSide, noCapturePlies = 0, fullMove = 1) {
  const sideChar = turnSide === BLACK ? 'b' : 'w';
  return `${board90ToPlacement(board90)} ${sideChar} - - ${noCapturePlies} ${fullMove}`;
}

export function findGeneral(board90, side) {
  const target = side === RED ? PIECE_KIND.GENERAL : -PIECE_KIND.GENERAL;
  const rowStart = side === RED ? 7 : 0;
  const rowEnd = side === RED ? 9 : 2;
  for (let r = rowStart; r <= rowEnd; r += 1) {
    for (let c = 3; c <= 5; c += 1) {
      const idx = r * COLS + c;
      if (board90[idx] === target) return idx;
    }
  }
  for (let idx = 0; idx < BOARD_SIZE; idx += 1) {
    if (board90[idx] === target) return idx;
  }
  return -1;
}

export function areGeneralsFacing(board90) {
  const redIdx = findGeneral(board90, RED);
  const blackIdx = findGeneral(board90, BLACK);
  if (redIdx === -1 || blackIdx === -1) return false;
  if (redIdx % COLS !== blackIdx % COLS) return false;
  const start = Math.min(redIdx, blackIdx) + COLS;
  const end = Math.max(redIdx, blackIdx);
  for (let idx = start; idx < end; idx += COLS) {
    if (board90[idx] !== 0) return false;
  }
  return true;
}

export function isSquareAttacked(board90, targetIdx, bySide) {
  const tr = Math.floor(targetIdx / COLS);
  const tc = targetIdx % COLS;
  const sign = sideSign(bySide);
  const enemyK = PIECE_KIND.GENERAL * sign;
  const enemyA = PIECE_KIND.ADVISOR * sign;
  const enemyB = PIECE_KIND.ELEPHANT * sign;
  const enemyN = PIECE_KIND.HORSE * sign;
  const enemyR = PIECE_KIND.CHARIOT * sign;
  const enemyC = PIECE_KIND.CANNON * sign;
  const enemyP = PIECE_KIND.SOLDIER * sign;

  // 1. Orthogonal rays: Chariot (0 screens) and Cannon (exact 1 screen)
  for (let d = 0; d < 4; d += 1) {
    const dr = ORTHO_DIRS[d][0];
    const dc = ORTHO_DIRS[d][1];
    let r = tr + dr;
    let c = tc + dc;
    let screenSeen = false;
    while (r >= 0 && r < ROWS && c >= 0 && c < COLS) {
      const p = board90[r * COLS + c];
      if (p !== 0) {
        if (!screenSeen) {
          if (p === enemyR) return true;
          screenSeen = true;
        } else {
          if (p === enemyC) return true;
          break;
        }
      }
      r += dr;
      c += dc;
    }
  }

  // 2. Horse attacks (leg is diagonally adjacent to target square, orthogonally adjacent to horse)
  for (let d = 0; d < 4; d += 1) {
    const sr = DIAG_DIRS[d][0];
    const sc = DIAG_DIRS[d][1];
    const lr = tr + sr;
    const lc = tc + sc;
    if (lr < 0 || lr >= ROWS || lc < 0 || lc >= COLS) continue;
    if (board90[lr * COLS + lc] !== 0) continue; // 马腿被蹩

    const hr1 = tr + 2 * sr;
    const hc1 = tc + sc;
    if (hr1 >= 0 && hr1 < ROWS && hc1 >= 0 && hc1 < COLS && board90[hr1 * COLS + hc1] === enemyN) {
      return true;
    }
    const hr2 = tr + sr;
    const hc2 = tc + 2 * sc;
    if (hr2 >= 0 && hr2 < ROWS && hc2 >= 0 && hc2 < COLS && board90[hr2 * COLS + hc2] === enemyN) {
      return true;
    }
  }

  // 3. Soldier attacks (forward always; sideways only after crossing river)
  if (bySide === RED) {
    if (tr + 1 < ROWS && board90[(tr + 1) * COLS + tc] === enemyP) return true;
    if (tr <= 4) {
      if (tc - 1 >= 0 && board90[tr * COLS + (tc - 1)] === enemyP) return true;
      if (tc + 1 < COLS && board90[tr * COLS + (tc + 1)] === enemyP) return true;
    }
  } else {
    if (tr - 1 >= 0 && board90[(tr - 1) * COLS + tc] === enemyP) return true;
    if (tr >= 5) {
      if (tc - 1 >= 0 && board90[tr * COLS + (tc - 1)] === enemyP) return true;
      if (tc + 1 < COLS && board90[tr * COLS + (tc + 1)] === enemyP) return true;
    }
  }

  // 4. General & Advisor attacks (inside attacker's own palace)
  if (inPalace(tr, tc, bySide)) {
    for (let d = 0; d < 4; d += 1) {
      const nr = tr + ORTHO_DIRS[d][0];
      const nc = tc + ORTHO_DIRS[d][1];
      if (inPalace(nr, nc, bySide) && board90[nr * COLS + nc] === enemyK) return true;
    }
    for (let d = 0; d < 4; d += 1) {
      const nr = tr + DIAG_DIRS[d][0];
      const nc = tc + DIAG_DIRS[d][1];
      if (inPalace(nr, nc, bySide) && board90[nr * COLS + nc] === enemyA) return true;
    }
  }

  // 5. Elephant attacks (on attacker's own side of river, with empty elephant eye)
  if (onOwnSide(tr, bySide)) {
    for (let d = 0; d < 4; d += 1) {
      const sr = DIAG_DIRS[d][0];
      const sc = DIAG_DIRS[d][1];
      const er = tr + 2 * sr;
      const ec = tc + 2 * sc;
      if (er >= 0 && er < ROWS && ec >= 0 && ec < COLS && onOwnSide(er, bySide)) {
        const mr = tr + sr;
        const mc = tc + sc;
        if (board90[mr * COLS + mc] === 0 && board90[er * COLS + ec] === enemyB) {
          return true;
        }
      }
    }
  }

  return false;
}

export function isInCheck(board90, side) {
  const kingIdx = findGeneral(board90, side);
  if (kingIdx === -1) return false;
  return isSquareAttacked(board90, kingIdx, opponentSide(side));
}

export function isKingSafe(board90, side) {
  if (areGeneralsFacing(board90)) return false;
  return !isInCheck(board90, side);
}

function collectPieceCandidates(board90, fromIdx, piece, side, capturesOnly, outTargets) {
  const r = Math.floor(fromIdx / COLS);
  const c = fromIdx % COLS;
  const sign = sideSign(side);
  const kind = Math.abs(piece);

  switch (kind) {
    case PIECE_KIND.GENERAL: {
      for (let d = 0; d < 4; d += 1) {
        const nr = r + ORTHO_DIRS[d][0];
        const nc = c + ORTHO_DIRS[d][1];
        if (!inPalace(nr, nc, side)) continue;
        const toIdx = nr * COLS + nc;
        const target = board90[toIdx];
        if (target * sign > 0) continue;
        if (capturesOnly && target === 0) continue;
        outTargets.push(toIdx);
      }
      break;
    }
    case PIECE_KIND.ADVISOR: {
      for (let d = 0; d < 4; d += 1) {
        const nr = r + DIAG_DIRS[d][0];
        const nc = c + DIAG_DIRS[d][1];
        if (!inPalace(nr, nc, side)) continue;
        const toIdx = nr * COLS + nc;
        const target = board90[toIdx];
        if (target * sign > 0) continue;
        if (capturesOnly && target === 0) continue;
        outTargets.push(toIdx);
      }
      break;
    }
    case PIECE_KIND.ELEPHANT: {
      for (let d = 0; d < 4; d += 1) {
        const sr = DIAG_DIRS[d][0];
        const sc = DIAG_DIRS[d][1];
        const nr = r + 2 * sr;
        const nc = c + 2 * sc;
        if (!inBounds(nr, nc) || !onOwnSide(nr, side)) continue;
        const eyeIdx = (r + sr) * COLS + (c + sc);
        if (board90[eyeIdx] !== 0) continue; // 塞象眼
        const toIdx = nr * COLS + nc;
        const target = board90[toIdx];
        if (target * sign > 0) continue;
        if (capturesOnly && target === 0) continue;
        outTargets.push(toIdx);
      }
      break;
    }
    case PIECE_KIND.HORSE: {
      for (let i = 0; i < HORSE_STEPS.length; i += 1) {
        const step = HORSE_STEPS[i];
        const nr = r + step.dr;
        const nc = c + step.dc;
        if (!inBounds(nr, nc)) continue;
        const legIdx = (r + step.legR) * COLS + (c + step.legC);
        if (board90[legIdx] !== 0) continue; // 蹩马腿
        const toIdx = nr * COLS + nc;
        const target = board90[toIdx];
        if (target * sign > 0) continue;
        if (capturesOnly && target === 0) continue;
        outTargets.push(toIdx);
      }
      break;
    }
    case PIECE_KIND.CHARIOT: {
      for (let d = 0; d < 4; d += 1) {
        const dr = ORTHO_DIRS[d][0];
        const dc = ORTHO_DIRS[d][1];
        let nr = r + dr;
        let nc = c + dc;
        while (nr >= 0 && nr < ROWS && nc >= 0 && nc < COLS) {
          const toIdx = nr * COLS + nc;
          const target = board90[toIdx];
          if (target === 0) {
            if (!capturesOnly) outTargets.push(toIdx);
          } else {
            if (target * sign < 0) outTargets.push(toIdx);
            break;
          }
          nr += dr;
          nc += dc;
        }
      }
      break;
    }
    case PIECE_KIND.CANNON: {
      for (let d = 0; d < 4; d += 1) {
        const dr = ORTHO_DIRS[d][0];
        const dc = ORTHO_DIRS[d][1];
        let nr = r + dr;
        let nc = c + dc;
        let screenSeen = false;
        while (nr >= 0 && nr < ROWS && nc >= 0 && nc < COLS) {
          const toIdx = nr * COLS + nc;
          const target = board90[toIdx];
          if (!screenSeen) {
            if (target === 0) {
              if (!capturesOnly) outTargets.push(toIdx);
            } else {
              screenSeen = true;
            }
          } else if (target !== 0) {
            if (target * sign < 0) outTargets.push(toIdx);
            break;
          }
          nr += dr;
          nc += dc;
        }
      }
      break;
    }
    case PIECE_KIND.SOLDIER: {
      const fwdR = side === RED ? r - 1 : r + 1;
      if (fwdR >= 0 && fwdR < ROWS) {
        const toIdx = fwdR * COLS + c;
        const target = board90[toIdx];
        if (target * sign <= 0 && (!capturesOnly || target !== 0)) {
          outTargets.push(toIdx);
        }
      }
      if (hasCrossedRiver(r, side)) {
        if (c - 1 >= 0) {
          const toIdx = r * COLS + (c - 1);
          const target = board90[toIdx];
          if (target * sign <= 0 && (!capturesOnly || target !== 0)) {
            outTargets.push(toIdx);
          }
        }
        if (c + 1 < COLS) {
          const toIdx = r * COLS + (c + 1);
          const target = board90[toIdx];
          if (target * sign <= 0 && (!capturesOnly || target !== 0)) {
            outTargets.push(toIdx);
          }
        }
      }
      break;
    }
    default:
      break;
  }
}

export function generateLegalMoves(board90, side, { capturesOnly = false } = {}) {
  const sign = sideSign(side);
  const moves = [];
  const targets = [];

  for (let fromIdx = 0; fromIdx < BOARD_SIZE; fromIdx += 1) {
    const piece = board90[fromIdx];
    if (piece * sign <= 0) continue;
    targets.length = 0;
    collectPieceCandidates(board90, fromIdx, piece, side, capturesOnly, targets);
    for (let i = 0; i < targets.length; i += 1) {
      const toIdx = targets[i];
      const captured = board90[toIdx];
      board90[toIdx] = piece;
      board90[fromIdx] = 0;
      const safe = isKingSafe(board90, side);
      board90[fromIdx] = piece;
      board90[toIdx] = captured;
      if (safe) {
        moves.push({ from: fromIdx, to: toIdx, piece, captured });
      }
    }
  }
  return moves;
}

export function hasAnyLegalMove(board90, side) {
  const sign = sideSign(side);
  const targets = [];
  for (let fromIdx = 0; fromIdx < BOARD_SIZE; fromIdx += 1) {
    const piece = board90[fromIdx];
    if (piece * sign <= 0) continue;
    targets.length = 0;
    collectPieceCandidates(board90, fromIdx, piece, side, false, targets);
    for (let i = 0; i < targets.length; i += 1) {
      const toIdx = targets[i];
      const captured = board90[toIdx];
      board90[toIdx] = piece;
      board90[fromIdx] = 0;
      const safe = isKingSafe(board90, side);
      board90[fromIdx] = piece;
      board90[toIdx] = captured;
      if (safe) return true;
    }
  }
  return false;
}

export function hasAttackingMaterial(board90) {
  for (let idx = 0; idx < BOARD_SIZE; idx += 1) {
    const kind = Math.abs(board90[idx]);
    if (kind >= PIECE_KIND.HORSE) return true;
  }
  return false;
}

export function formatMoveChinese(board90, fromIdx, toIdx) {
  const piece = board90[fromIdx];
  if (piece === 0) return moveToId(fromIdx, toIdx);
  const side = piece > 0 ? RED : BLACK;
  const kind = Math.abs(piece);
  const meta = PIECE_META[PIECE_TO_CHAR[piece]];
  const fromRow = Math.floor(fromIdx / COLS);
  const fromCol = fromIdx % COLS;
  const toRow = Math.floor(toIdx / COLS);
  const toCol = toIdx % COLS;

  const fileLabel = (col) => (side === RED ? RED_FILE_LABELS[col] : BLACK_FILE_LABELS[col]);
  const stepLabel = (steps) => (side === RED ? RED_NUMERALS[steps] : String(steps));

  let header = `${meta.label}${fileLabel(fromCol)}`;
  if (kind >= PIECE_KIND.HORSE) {
    const sameFileRows = [];
    for (let r = 0; r < ROWS; r += 1) {
      if (board90[r * COLS + fromCol] === piece) {
        sameFileRows.push(r);
      }
    }
    if (sameFileRows.length >= 2) {
      if (side === BLACK) sameFileRows.reverse(); // front (closest to opponent) first
      const pos = sameFileRows.indexOf(fromRow);
      if (sameFileRows.length === 2) {
        header = `${pos === 0 ? '前' : '后'}${meta.label}`;
      } else if (sameFileRows.length === 3) {
        header = `${['前', '中', '后'][pos]}${meta.label}`;
      } else {
        const ord = side === RED ? RED_NUMERALS[pos + 1] : String(pos + 1);
        header = `${ord}${meta.label}`;
      }
    }
  }

  let dir;
  let dest;
  if (toRow === fromRow) {
    dir = '平';
    dest = fileLabel(toCol);
  } else {
    const isForward = side === RED ? toRow < fromRow : toRow > fromRow;
    dir = isForward ? '进' : '退';
    const isLinear =
      kind === PIECE_KIND.GENERAL ||
      kind === PIECE_KIND.CHARIOT ||
      kind === PIECE_KIND.CANNON ||
      kind === PIECE_KIND.SOLDIER;
    dest = isLinear ? stepLabel(Math.abs(toRow - fromRow)) : fileLabel(toCol);
  }

  return `${header}${dir}${dest}`;
}

function classifyMoveTags(move, side, givesCheck, inCheckBefore, winsNow) {
  const tags = [];
  const kind = Math.abs(move.piece);
  const fromRow = Math.floor(move.from / COLS);
  const toRow = Math.floor(move.to / COLS);
  const toCol = move.to % COLS;

  if (winsNow) tags.push('winNow');
  if (move.captured !== 0) tags.push('captureBest');
  if (givesCheck) tags.push('deliverCheck');
  if (inCheckBefore) tags.push('escapeThreat');
  if (toCol >= 3 && toCol <= 5 && toRow >= 2 && toRow <= 7) {
    tags.push('controlCenter');
  }
  if (kind === PIECE_KIND.SOLDIER && ((side === RED && toRow < fromRow) || (side === BLACK && toRow > fromRow))) {
    tags.push('advanceSoldier');
  }
  const backRank = side === RED ? 9 : 0;
  const cannonRank = side === RED ? 7 : 2;
  if (
    (kind === PIECE_KIND.CHARIOT || kind === PIECE_KIND.HORSE) &&
    fromRow === backRank &&
    toRow !== backRank
  ) {
    tags.push('developPiece');
  } else if (kind === PIECE_KIND.CANNON && fromRow === cannonRank && (toCol === 4 || toRow !== cannonRank)) {
    tags.push('developPiece');
  }
  if (move.captured === 0 && !givesCheck) {
    tags.push('quietSafe');
  }
  return tags;
}

export function buildLegalActions(board90, side) {
  const inCheckBefore = isInCheck(board90, side);
  const opp = opponentSide(side);
  const rawMoves = generateLegalMoves(board90, side);
  const actions = [];

  for (let i = 0; i < rawMoves.length; i += 1) {
    const move = rawMoves[i];
    const label = formatMoveChinese(board90, move.from, move.to);

    board90[move.to] = move.piece;
    board90[move.from] = 0;
    const givesCheck = isInCheck(board90, opp);
    const winsNow = !hasAnyLegalMove(board90, opp);
    board90[move.from] = move.piece;
    board90[move.to] = move.captured;

    const fromRc = idxToRc(move.from);
    const toRc = idxToRc(move.to);
    const pieceCode = PIECE_TO_CHAR[move.piece];
    const captureCode = move.captured !== 0 ? PIECE_TO_CHAR[move.captured] : null;

    actions.push({
      id: moveToId(move.from, move.to),
      label,
      notation: label,
      from: { row: fromRc.row, col: fromRc.col, coord: idxToCoord(move.from) },
      to: { row: toRc.row, col: toRc.col, coord: idxToCoord(move.to) },
      piece: pieceCodeToInfo(pieceCode),
      capture: captureCode ? pieceCodeToInfo(captureCode) : null,
      givesCheck,
      tags: classifyMoveTags(move, side, givesCheck, inCheckBefore, winsNow),
    });
  }

  return actions;
}

/**
 * Evaluate repetition and long-check (长将) rules per CXA 2020 core tournament rules:
 * - On 3rd+ occurrence of a position key (same board & side to move) in reversibleHistory:
 *   Inspect all moves strictly inside the latest repeating cycle (prevIdx + 1 .. currIdx).
 *   - Sole perpetual checker (checked on every one of its moves in the cycle while opponent did not):
 *     - If offender just moved (completing 3rd occurrence of a checked position) OR occurrence >= 4:
 *       offender LOSES immediately (长将违例判负).
 *     - Otherwise (opponent just made an evasion returning to 3rd occurrence):
 *       issue a longCheckWarning giving offender one turn to vary (变着).
 *   - Mutual perpetual check (both sides checked on every move in the cycle): DRAW (不变作和).
 *   - Ordinary non-checking repetition: DRAW (三次重复局面，不变作和).
 */
export function evaluateRepetitionAndLongCheck(reversibleHistory, currentKey, moverSide) {
  const occIndices = [];
  for (let i = 0; i < reversibleHistory.length; i += 1) {
    if (reversibleHistory[i].key === currentKey) {
      occIndices.push(i);
    }
  }
  const count = occIndices.length;
  if (count < 3) {
    return { terminal: null, warning: null, count };
  }

  const prevIdx = occIndices[count - 2];
  const currIdx = occIndices[count - 1];
  let redMoves = 0;
  let redAllCheck = true;
  let blackMoves = 0;
  let blackAllCheck = true;

  for (let i = prevIdx + 1; i <= currIdx; i += 1) {
    const entry = reversibleHistory[i];
    if (entry.moverSide === RED) {
      redMoves += 1;
      if (!entry.gaveCheck) redAllCheck = false;
    } else if (entry.moverSide === BLACK) {
      blackMoves += 1;
      if (!entry.gaveCheck) blackAllCheck = false;
    }
  }

  const redPerpetual = redMoves > 0 && redAllCheck;
  const blackPerpetual = blackMoves > 0 && blackAllCheck;

  if (redPerpetual && !blackPerpetual) {
    if (moverSide === RED || count >= 4) {
      return {
        terminal: {
          kind: 'long_check_loss',
          winnerSide: BLACK,
          reason: '红方长将违例，黑方胜',
        },
        warning: null,
        count,
      };
    }
    return {
      terminal: null,
      warning: { offender: RED, positionKey: currentKey },
      count,
    };
  }

  if (blackPerpetual && !redPerpetual) {
    if (moverSide === BLACK || count >= 4) {
      return {
        terminal: {
          kind: 'long_check_loss',
          winnerSide: RED,
          reason: '黑方长将违例，红方胜',
        },
        warning: null,
        count,
      };
    }
    return {
      terminal: null,
      warning: { offender: BLACK, positionKey: currentKey },
      count,
    };
  }

  if (redPerpetual && blackPerpetual) {
    return {
      terminal: {
        kind: 'mutual_long_check_draw',
        winnerSide: null,
        reason: '双方长将循环（不变作和），和棋',
      },
      warning: null,
      count,
    };
  }

  return {
    terminal: {
      kind: 'repetition_draw',
      winnerSide: null,
      reason: '三次重复局面（不变作和），和棋',
    },
    warning: null,
    count,
  };
}

export function makeOutcome(winnerSide, sideSeats, reason) {
  if (winnerSide === null) {
    return { winners: [], scores: [0.5, 0.5], reason };
  }
  const winnerSeat = sideSeats[winnerSide];
  const scores = [0, 0];
  scores[winnerSeat] = 1;
  return { winners: [winnerSeat], scores, reason };
}

function finalizeInitialOrNextTerminal(board90, nextTurnSide, sideSeats, noCapturePlies, noCaptureLimit) {
  const opp = opponentSide(nextTurnSide);
  const nextInCheck = isInCheck(board90, nextTurnSide);
  if (!hasAnyLegalMove(board90, nextTurnSide)) {
    if (nextInCheck) {
      return {
        kind: 'checkmate',
        outcome: makeOutcome(opp, sideSeats, `${sideLabel(opp)}将死${sideLabel(nextTurnSide)}，${sideLabel(opp)}胜`),
      };
    }
    return {
      kind: 'stalemate',
      outcome: makeOutcome(
        opp,
        sideSeats,
        `${sideLabel(nextTurnSide)}无合法着法（困毙），${sideLabel(opp)}胜`,
      ),
    };
  }

  if (noCapturePlies >= noCaptureLimit) {
    const fullMoves = noCaptureLimit / 2;
    const limitText = Number.isInteger(fullMoves) ? `${fullMoves}回合` : `${noCaptureLimit}半回合`;
    return {
      kind: 'natural_limit_draw',
      outcome: makeOutcome(null, sideSeats, `双方连续${limitText}无吃子（自然限着），和棋`),
    };
  }

  if (!hasAttackingMaterial(board90)) {
    return {
      kind: 'insufficient_material_draw',
      outcome: makeOutcome(null, sideSeats, '双方均无进攻子力，和棋'),
    };
  }

  return null;
}

export function createPositionFromFen(
  fen = INITIAL_FEN,
  {
    seatSides = [RED, BLACK],
    noCaptureLimit = DEFAULT_NO_CAPTURE_LIMIT,
    randomFirst = false,
  } = {},
) {
  const parsed = parseFen(fen);
  const normalizedSeatSides = [seatSides[0], seatSides[1]];
  const sideSeats = {
    [normalizedSeatSides[0]]: 0,
    [normalizedSeatSides[1]]: 1,
  };

  if (areGeneralsFacing(parsed.board90)) {
    throw new Error('无效 FEN：初始局面存在将帅照面（飞将）');
  }

  const key = positionKey(parsed.board90, parsed.turnSide);
  const inCheck = {
    red: isInCheck(parsed.board90, RED),
    black: isInCheck(parsed.board90, BLACK),
  };

  const terminal = finalizeInitialOrNextTerminal(
    parsed.board90,
    parsed.turnSide,
    sideSeats,
    parsed.noCapturePlies,
    noCaptureLimit,
  );

  return {
    version: RULES_VERSION,
    seats: 2,
    options: {
      randomFirst: Boolean(randomFirst),
      noCaptureLimit,
    },
    seatSides: normalizedSeatSides,
    sideSeats,
    grid: parsed.grid,
    turnSide: terminal ? null : parsed.turnSide,
    turnSeat: terminal ? null : sideSeats[parsed.turnSide],
    ply: 0,
    noCapturePlies: parsed.noCapturePlies,
    inCheck,
    lastMove: null,
    capturedBy: { red: [], black: [] },
    reversibleHistory: [
      {
        ply: 0,
        key,
        moverSide: null,
        gaveCheck: false,
      },
    ],
    positionCounts: { [key]: 1 },
    longCheckWarning: null,
    terminationKind: terminal ? terminal.kind : null,
    outcome: terminal ? terminal.outcome : null,
  };
}

function explainIllegalMove(board90, side, actionId) {
  const parsed = idToMove(actionId);
  if (!parsed) {
    return `非法着法格式 "${String(actionId)}"：应为 4 位坐标如 "h2e2"`;
  }
  const piece = board90[parsed.fromIdx];
  if (piece === 0) {
    return `非法着法 ${actionId}：起点 ${actionId.slice(0, 2)} 无棋子`;
  }
  const sign = sideSign(side);
  if (piece * sign < 0) {
    return `非法着法 ${actionId}：不能移动对方棋子`;
  }
  const target = board90[parsed.toIdx];
  if (target * sign > 0) {
    return `非法着法 ${actionId}：终点 ${actionId.slice(2, 4)} 已有己方棋子`;
  }
  const candidates = [];
  collectPieceCandidates(board90, parsed.fromIdx, piece, side, false, candidates);
  if (!candidates.includes(parsed.toIdx)) {
    return `非法着法 ${actionId}：不符合${PIECE_META[PIECE_TO_CHAR[piece]].label}的走子规则（可能存在蹩马腿、塞象眼、缺炮架或越界）`;
  }
  board90[parsed.toIdx] = piece;
  board90[parsed.fromIdx] = 0;
  const facing = areGeneralsFacing(board90);
  const selfCheck = isInCheck(board90, side);
  board90[parsed.fromIdx] = piece;
  board90[parsed.toIdx] = target;
  if (facing) {
    return `非法着法 ${actionId}：禁止将帅照面（飞将）`;
  }
  if (selfCheck) {
    return `非法着法 ${actionId}：不能自陷将或未应将`;
  }
  return `非法着法 ${actionId}`;
}

export function applyMoveToState(state, seat, actionId) {
  if (!state || typeof state !== 'object' || !Array.isArray(state.grid)) {
    throw new Error('无效对局状态');
  }
  if (state.outcome !== null) {
    throw new Error('对局已结束，不能继续行棋');
  }
  if (!Number.isInteger(seat) || (seat !== 0 && seat !== 1)) {
    throw new Error(`无效座位号：${String(seat)}`);
  }
  if (seat !== state.turnSeat) {
    throw new Error(`当前轮到 ${state.turnSeat} 号位行棋，座位 ${seat} 不可操作`);
  }
  if (typeof actionId !== 'string') {
    throw new Error('动作 ID 必须是字符串');
  }

  const side = state.turnSide;
  const opp = opponentSide(side);
  const board90 = gridToBoard90(state.grid);
  const parsed = idToMove(actionId);

  if (!parsed) {
    throw new Error(explainIllegalMove(board90, side, actionId));
  }

  const legalMoves = generateLegalMoves(board90, side);
  const matched = legalMoves.find((m) => m.from === parsed.fromIdx && m.to === parsed.toIdx);
  if (!matched) {
    throw new Error(explainIllegalMove(board90, side, actionId));
  }

  const notation = formatMoveChinese(board90, matched.from, matched.to);
  const pieceCode = PIECE_TO_CHAR[matched.piece];
  const captureCode = matched.captured !== 0 ? PIECE_TO_CHAR[matched.captured] : null;

  board90[matched.to] = matched.piece;
  board90[matched.from] = 0;

  const nextPly = state.ply + 1;
  const isCapture = matched.captured !== 0;
  const nextNoCapturePlies = isCapture ? 0 : state.noCapturePlies + 1;

  const oppInCheck = isInCheck(board90, opp);
  const ownInCheck = isInCheck(board90, side);
  const nextInCheck = {
    red: opp === RED ? oppInCheck : ownInCheck,
    black: opp === BLACK ? oppInCheck : ownInCheck,
  };

  const nextCapturedBy = {
    red: [...state.capturedBy.red],
    black: [...state.capturedBy.black],
  };
  if (captureCode) {
    nextCapturedBy[side].push(captureCode);
  }

  const nextKey = positionKey(board90, opp);
  const historyEntry = {
    ply: nextPly,
    key: nextKey,
    moverSide: side,
    gaveCheck: oppInCheck,
  };

  let nextReversibleHistory;
  let nextPositionCounts;
  if (isCapture) {
    nextReversibleHistory = [historyEntry];
    nextPositionCounts = { [nextKey]: 1 };
  } else {
    nextReversibleHistory = [...state.reversibleHistory, historyEntry];
    nextPositionCounts = {
      ...state.positionCounts,
      [nextKey]: (state.positionCounts[nextKey] || 0) + 1,
    };
  }

  // Priority order per CXA 2020 rules:
  // 1. Checkmate / Stalemate (opponent has 0 legal moves)
  // 2. Long-check violation / Repetition draw
  // 3. 60-move (120 half-move) natural limit draw
  // 4. Insufficient attacking material draw
  let terminationKind = null;
  let nextOutcome = null;
  let longCheckWarning = null;

  if (!hasAnyLegalMove(board90, opp)) {
    if (oppInCheck) {
      terminationKind = 'checkmate';
      nextOutcome = makeOutcome(side, state.sideSeats, `${sideLabel(side)}将死${sideLabel(opp)}，${sideLabel(side)}胜`);
    } else {
      terminationKind = 'stalemate';
      nextOutcome = makeOutcome(
        side,
        state.sideSeats,
        `${sideLabel(opp)}无合法着法（困毙），${sideLabel(side)}胜`,
      );
    }
  } else {
    const rep = evaluateRepetitionAndLongCheck(nextReversibleHistory, nextKey, side);
    if (rep.terminal) {
      terminationKind = rep.terminal.kind;
      nextOutcome = makeOutcome(rep.terminal.winnerSide, state.sideSeats, rep.terminal.reason);
    } else {
      if (rep.warning) {
        longCheckWarning = {
          offender: rep.warning.offender,
          offenderSeat: state.sideSeats[rep.warning.offender],
          positionKey: rep.warning.positionKey,
        };
      }
      if (nextNoCapturePlies >= state.options.noCaptureLimit) {
        const fullMoves = state.options.noCaptureLimit / 2;
        const limitText = Number.isInteger(fullMoves)
          ? `${fullMoves}回合`
          : `${state.options.noCaptureLimit}半回合`;
        terminationKind = 'natural_limit_draw';
        nextOutcome = makeOutcome(null, state.sideSeats, `双方连续${limitText}无吃子（自然限着），和棋`);
        longCheckWarning = null;
      } else if (!hasAttackingMaterial(board90)) {
        terminationKind = 'insufficient_material_draw';
        nextOutcome = makeOutcome(null, state.sideSeats, '双方均无进攻子力，和棋');
        longCheckWarning = null;
      }
    }
  }

  const fromRc = idxToRc(matched.from);
  const toRc = idxToRc(matched.to);

  return {
    version: state.version,
    seats: state.seats,
    options: { ...state.options },
    seatSides: [...state.seatSides],
    sideSeats: { ...state.sideSeats },
    grid: board90ToGrid(board90),
    turnSide: nextOutcome ? null : opp,
    turnSeat: nextOutcome ? null : state.sideSeats[opp],
    ply: nextPly,
    noCapturePlies: nextNoCapturePlies,
    inCheck: nextInCheck,
    lastMove: {
      id: actionId,
      label: notation,
      notation,
      seat,
      side,
      from: { row: fromRc.row, col: fromRc.col, coord: idxToCoord(matched.from) },
      to: { row: toRc.row, col: toRc.col, coord: idxToCoord(matched.to) },
      piece: pieceCodeToInfo(pieceCode),
      capture: captureCode ? pieceCodeToInfo(captureCode) : null,
      givesCheck: oppInCheck,
      ply: nextPly,
    },
    capturedBy: nextCapturedBy,
    reversibleHistory: nextReversibleHistory,
    positionCounts: nextPositionCounts,
    longCheckWarning,
    terminationKind,
    outcome: nextOutcome,
  };
}
