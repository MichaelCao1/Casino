import * as chessModule from './vendor/chess.mjs';

const Chess = chessModule.Chess ?? chessModule.default?.Chess ?? chessModule.default;
if (typeof Chess !== 'function') {
  throw new Error('无法从 ./vendor/chess.mjs 加载 Chess 构造函数');
}

const CLAIM_DRAW_ACTION_ID = 'claim_draw';
const CLAIM_DRAW_MOVE_PREFIX = 'claim_draw:';
export const EVALUATOR_VERSION = 'chess-alphabeta-qsearch-v1';
const SCORE_INF = 1000000;
const SCORE_MATE = 100000;
const MATE_THRESHOLD = 90000;

function isDrawClaimActionId(id) {
  return (
    id === CLAIM_DRAW_ACTION_ID ||
    (typeof id === 'string' && id.startsWith(CLAIM_DRAW_MOVE_PREFIX))
  );
}

const TT_EXACT = 0;
const TT_LOWER = 1;
const TT_UPPER = 2;

const PIECE_VALUE = {
  p: 100,
  n: 320,
  b: 330,
  r: 500,
  q: 900,
  k: 0,
};

const PHASE_WEIGHT = {
  p: 0,
  n: 1,
  b: 1,
  r: 2,
  q: 4,
  k: 0,
};
const MAX_PHASE = 24;

// Piece-square tables oriented from White's view: row 0 = rank 8, row 7 = rank 1.
// Black vertically mirrors row index (7 - r) while preserving file c.
const PST_PAWN_MG = [
   0,   0,   0,   0,   0,   0,   0,   0,
  50,  50,  50,  50,  50,  50,  50,  50,
  12,  14,  22,  32,  32,  22,  14,  12,
   6,   6,  12,  27,  27,  12,   6,   6,
   0,   0,   4,  24,  24,   4,   0,   0,
   5,  -4,  -8,   2,   2,  -8,  -4,   5,
   5,  10,  10, -20, -20,  10,  10,   5,
   0,   0,   0,   0,   0,   0,   0,   0,
];

const PST_PAWN_EG = [
   0,   0,   0,   0,   0,   0,   0,   0,
  85,  85,  85,  85,  85,  85,  85,  85,
  50,  50,  50,  50,  50,  50,  50,  50,
  30,  30,  30,  32,  32,  30,  30,  30,
  15,  15,  15,  18,  18,  15,  15,  15,
   5,   5,   5,   5,   5,   5,   5,   5,
   0,   0,   0,   0,   0,   0,   0,   0,
   0,   0,   0,   0,   0,   0,   0,   0,
];

const PST_KNIGHT = [
 -50, -40, -30, -30, -30, -30, -40, -50,
 -40, -20,   0,   2,   2,   0, -20, -40,
 -30,   4,  12,  16,  16,  12,   4, -30,
 -30,   6,  16,  22,  22,  16,   6, -30,
 -30,   2,  16,  22,  22,  16,   2, -30,
 -30,   5,  12,  15,  15,  12,   5, -30,
 -40, -20,   0,   5,   5,   0, -20, -40,
 -50, -40, -30, -30, -30, -30, -40, -50,
];

const PST_BISHOP = [
 -20, -10, -10, -10, -10, -10, -10, -20,
 -10,   0,   0,   0,   0,   0,   0, -10,
 -10,   2,   8,  12,  12,   8,   2, -10,
 -10,   6,   6,  12,  12,   6,   6, -10,
 -10,   2,  10,  12,  12,  10,   2, -10,
 -10,  10,  10,  10,  10,  10,  10, -10,
 -10,   6,   0,   0,   0,   0,   6, -10,
 -20, -10, -10, -10, -10, -10, -10, -20,
];

const PST_ROOK = [
   0,   0,   2,   5,   5,   2,   0,   0,
   8,  12,  12,  12,  12,  12,  12,   8,
  -5,   0,   0,   0,   0,   0,   0,  -5,
  -5,   0,   0,   0,   0,   0,   0,  -5,
  -5,   0,   0,   0,   0,   0,   0,  -5,
  -5,   0,   0,   0,   0,   0,   0,  -5,
  -5,   0,   0,   0,   0,   0,   0,  -5,
   0,   0,   2,   8,   8,   2,   0,   0,
];

const PST_QUEEN = [
 -20, -10, -10,  -5,  -5, -10, -10, -20,
 -10,   0,   0,   0,   0,   0,   0, -10,
 -10,   0,   6,   6,   6,   6,   0, -10,
  -5,   0,   6,   8,   8,   6,   0,  -5,
   0,   0,   6,   8,   8,   6,   0,  -5,
 -10,   4,   6,   6,   6,   6,   0, -10,
 -10,   0,   4,   0,   0,   0,   0, -10,
 -20, -10, -10,  -5,  -5, -10, -10, -20,
];

const PST_KING_MG = [
 -30, -40, -40, -50, -50, -40, -40, -30,
 -30, -40, -40, -50, -50, -40, -40, -30,
 -30, -40, -40, -50, -50, -40, -40, -30,
 -30, -40, -40, -50, -50, -40, -40, -30,
 -20, -30, -30, -40, -40, -30, -30, -20,
 -10, -20, -20, -20, -20, -20, -20, -10,
  18,  18,   0,   0,   0,   0,  18,  18,
  20,  32,  14,   0,   0,  10,  32,  20,
];

const PST_KING_EG = [
 -50, -35, -25, -20, -20, -25, -35, -50,
 -30, -15,  -5,   0,   0,  -5, -15, -30,
 -25,  -5,  15,  22,  22,  15,  -5, -25,
 -20,   0,  22,  32,  32,  22,   0, -20,
 -20,   0,  22,  32,  32,  22,   0, -20,
 -25,  -5,  15,  22,  22,  15,  -5, -25,
 -30, -20,  -5,   0,   0,  -5, -20, -30,
 -50, -35, -25, -20, -20, -25, -35, -50,
];

const CENTER_SQUARES = new Set(['d4', 'd5', 'e4', 'e5']);
const EXTENDED_CENTER = new Set([
  'c3', 'c4', 'c5', 'c6',
  'd3', 'd6', 'e3', 'e6',
  'f3', 'f4', 'f5', 'f6',
]);

function isInCheck(chess) {
  return typeof chess.inCheck === 'function' ? chess.inCheck() : chess.in_check();
}

function isInsufficientMaterial(chess) {
  return typeof chess.isInsufficientMaterial === 'function'
    ? chess.isInsufficientMaterial()
    : chess.insufficient_material();
}

function moveToUci(move) {
  return `${move.from}${move.to}${move.promotion || ''}`;
}

function toMoveInput(move) {
  return move.promotion
    ? { from: move.from, to: move.to, promotion: move.promotion }
    : { from: move.from, to: move.to };
}

function extractActionId(action) {
  if (typeof action === 'string') return action;
  if (action && typeof action.id === 'string') return action.id;
  return null;
}

function getKeyAndHalfmove(chess, cachedMoves = null) {
  const fen = chess.fen();
  const parts = fen.split(' ');
  let ep = '-';
  if (parts[3] && parts[3] !== '-') {
    const moves = cachedMoves ?? chess.moves({ verbose: true });
    if (moves.some((m) => typeof m.flags === 'string' && m.flags.includes('e'))) {
      ep = parts[3];
    }
  }
  const key = `${parts[0]} ${parts[1]} ${parts[2]} ${ep}`;
  const halfmoveClock = Number.parseInt(parts[4] || '0', 10) || 0;
  return { key, halfmoveClock };
}

function centerManhattanDistance(r, c) {
  const dc = Math.max(3 - c, c - 4);
  const dr = Math.max(3 - r, r - 4);
  return dc + dr;
}

function pstScoreFor(piece, color, r, c, egWeight) {
  const idx = color === 'w' ? r * 8 + c : (7 - r) * 8 + c;
  switch (piece) {
    case 'p': {
      const mg = PST_PAWN_MG[idx];
      const eg = PST_PAWN_EG[idx];
      return mg + (eg - mg) * egWeight;
    }
    case 'n':
      return PST_KNIGHT[idx];
    case 'b':
      return PST_BISHOP[idx];
    case 'r':
      return PST_ROOK[idx];
    case 'q':
      return PST_QUEEN[idx];
    case 'k': {
      const mg = PST_KING_MG[idx];
      const eg = PST_KING_EG[idx];
      return mg + (eg - mg) * egWeight;
    }
    default:
      return 0;
  }
}

function resolveStyleWeights(style) {
  const norm = typeof style === 'string' ? style.trim().toLowerCase() : 'balanced';
  switch (norm) {
    case 'aggressive':
    case 'attack':
    case 'attacking':
    case '进攻':
    case '积极进攻':
    case '强攻':
    case '激进':
      return {
        style: 'aggressive',
        positionalScale: 1.0,
        kingSafetyScale: 0.85,
        passedPawnScale: 1.15,
        attackScale: 1.25,
        drawContempt: 60,
        claimDrawThreshold: -60,
      };
    case 'solid':
    case 'defensive':
    case 'safe':
    case 'defend':
    case '防守':
    case '稳健':
    case '稳健防守':
    case '保守':
    case '安全':
      return {
        style: 'defensive',
        positionalScale: 1.1,
        kingSafetyScale: 1.35,
        passedPawnScale: 1.0,
        attackScale: 0.9,
        drawContempt: 10,
        claimDrawThreshold: -10,
      };
    default:
      return {
        style: 'balanced',
        positionalScale: 1.0,
        kingSafetyScale: 1.0,
        passedPawnScale: 1.0,
        attackScale: 1.0,
        drawContempt: 25,
        claimDrawThreshold: -25,
      };
  }
}

export const NUMERIC_LEVEL_BUDGETS = Object.freeze({
  1: Object.freeze({ level: 1, maxDepth: 1, quiescenceDepth: 0, nodeBudget: 150 }),
  2: Object.freeze({ level: 2, maxDepth: 2, quiescenceDepth: 2, nodeBudget: 650 }),
  3: Object.freeze({ level: 3, maxDepth: 3, quiescenceDepth: 4, nodeBudget: 3000 }),
  4: Object.freeze({ level: 4, maxDepth: 3, quiescenceDepth: 5, nodeBudget: 5000 }),
  5: Object.freeze({ level: 5, maxDepth: 3, quiescenceDepth: 6, nodeBudget: 7500 }),
  6: Object.freeze({ level: 6, maxDepth: 4, quiescenceDepth: 6, nodeBudget: 10500 }),
  7: Object.freeze({ level: 7, maxDepth: 4, quiescenceDepth: 6, nodeBudget: 14000 }),
  8: Object.freeze({ level: 8, maxDepth: 4, quiescenceDepth: 7, nodeBudget: 18000 }),
  9: Object.freeze({ level: 9, maxDepth: 5, quiescenceDepth: 7, nodeBudget: 22000 }),
  10: Object.freeze({ level: 10, maxDepth: 5, quiescenceDepth: 8, nodeBudget: 28000 }),
});

export const LEGACY_NAMED_LEVELS = Object.freeze({
  easy: Object.freeze({ name: 'easy', level: 1, maxDepth: 1, quiescenceDepth: 0, nodeBudget: 150 }),
  novice: Object.freeze({ name: 'novice', level: 1, maxDepth: 1, quiescenceDepth: 0, nodeBudget: 150 }),
  beginner: Object.freeze({ name: 'beginner', level: 1, maxDepth: 1, quiescenceDepth: 0, nodeBudget: 150 }),
  casual: Object.freeze({ name: 'casual', level: 2, maxDepth: 2, quiescenceDepth: 2, nodeBudget: 650 }),
  medium: Object.freeze({ name: 'medium', level: 3, maxDepth: 3, quiescenceDepth: 4, nodeBudget: 3000 }),
  normal: Object.freeze({ name: 'normal', level: 3, maxDepth: 3, quiescenceDepth: 4, nodeBudget: 3000 }),
  standard: Object.freeze({ name: 'standard', level: 3, maxDepth: 3, quiescenceDepth: 4, nodeBudget: 3000 }),
  hard: Object.freeze({ name: 'hard', level: 4, maxDepth: 3, quiescenceDepth: 6, nodeBudget: 6000 }),
  strong: Object.freeze({ name: 'strong', level: 4, maxDepth: 3, quiescenceDepth: 6, nodeBudget: 6000 }),
  expert: Object.freeze({ name: 'expert', level: 5, maxDepth: 4, quiescenceDepth: 6, nodeBudget: 12000 }),
  master: Object.freeze({ name: 'master', level: 5, maxDepth: 4, quiescenceDepth: 6, nodeBudget: 12000 }),
});

export function resolveLevelConfig(level) {
  let base = NUMERIC_LEVEL_BUDGETS[3];
  let style = 'balanced';
  let customDepth = null;
  let customBudget = null;
  let customContempt = null;
  let customClaimThreshold = null;

  if (typeof level === 'number' && Number.isFinite(level)) {
    const numericLevel = Math.max(1, Math.min(10, Math.round(level)));
    base = NUMERIC_LEVEL_BUDGETS[numericLevel];
  } else if (typeof level === 'string') {
    const norm = level.trim().toLowerCase();
    if (/^\d+$/.test(norm)) {
      const numericLevel = Math.max(1, Math.min(10, Number.parseInt(norm, 10)));
      base = NUMERIC_LEVEL_BUDGETS[numericLevel];
    } else if (Object.hasOwn(LEGACY_NAMED_LEVELS, norm)) {
      base = LEGACY_NAMED_LEVELS[norm];
    }
  } else if (level && typeof level === 'object') {
    const rawLevel = level.intelligence !== undefined ? level.intelligence : level.level;
    if (typeof rawLevel === 'number' || typeof rawLevel === 'string') {
      const sub = resolveLevelConfig(rawLevel);
      base = {
        level: sub.level,
        maxDepth: sub.maxDepth,
        quiescenceDepth: sub.quiescenceDepth,
        nodeBudget: sub.nodeBudget,
      };
    }
    if (typeof level.style === 'string') {
      style = level.style.trim().toLowerCase();
    }
    if (Number.isInteger(level.depth) && level.depth >= 1 && level.depth <= 6) {
      customDepth = level.depth;
    }
    if (Number.isInteger(level.nodeBudget) && level.nodeBudget >= 50) {
      customBudget = Math.min(32000, level.nodeBudget);
    }
    if (typeof level.drawContempt === 'number' && Number.isFinite(level.drawContempt)) {
      customContempt = level.drawContempt;
    }
    if (
      typeof level.claimDrawThreshold === 'number' &&
      Number.isFinite(level.claimDrawThreshold)
    ) {
      customClaimThreshold = level.claimDrawThreshold;
    }
  }

  const weights = resolveStyleWeights(style);
  if (customContempt !== null) {
    weights.drawContempt = customContempt;
    weights.claimDrawThreshold =
      customContempt > 0 ? -customContempt : Math.min(0, customContempt);
  }
  if (customClaimThreshold !== null) {
    weights.claimDrawThreshold = Math.min(0, customClaimThreshold);
  }

  return {
    level: base.level,
    maxDepth: customDepth ?? base.maxDepth,
    quiescenceDepth: base.quiescenceDepth,
    nodeBudget: customBudget ?? base.nodeBudget,
    weights,
  };
}

/**
 * Static board evaluation in centipawns from the side-to-move's perspective.
 */
export function evaluateStatic(chess, weights = resolveStyleWeights('balanced')) {
  const board = chess.board();
  let phase = 0;
  let whiteMaterial = 0;
  let blackMaterial = 0;
  let whiteNonPawn = 0;
  let blackNonPawn = 0;
  let whiteBishops = 0;
  let blackBishops = 0;
  let whiteKing = null;
  let blackKing = null;
  let totalPieces = 0;

  const whitePawnsByFile = [0, 0, 0, 0, 0, 0, 0, 0];
  const blackPawnsByFile = [0, 0, 0, 0, 0, 0, 0, 0];
  const whitePawnMaxRow = [-1, -1, -1, -1, -1, -1, -1, -1];
  const blackPawnMinRow = [8, 8, 8, 8, 8, 8, 8, 8];
  const pieces = [];

  for (let r = 0; r < 8; r += 1) {
    for (let c = 0; c < 8; c += 1) {
      const cell = board[r][c];
      if (!cell) continue;
      totalPieces += 1;
      phase += PHASE_WEIGHT[cell.type] || 0;
      const val = PIECE_VALUE[cell.type] || 0;
      pieces.push({ type: cell.type, color: cell.color, r, c });

      if (cell.color === 'w') {
        whiteMaterial += val;
        if (cell.type !== 'p' && cell.type !== 'k') whiteNonPawn += val;
        if (cell.type === 'b') whiteBishops += 1;
        if (cell.type === 'k') whiteKing = { r, c };
        if (cell.type === 'p') {
          whitePawnsByFile[c] += 1;
          if (r > whitePawnMaxRow[c]) whitePawnMaxRow[c] = r;
        }
      } else {
        blackMaterial += val;
        if (cell.type !== 'p' && cell.type !== 'k') blackNonPawn += val;
        if (cell.type === 'b') blackBishops += 1;
        if (cell.type === 'k') blackKing = { r, c };
        if (cell.type === 'p') {
          blackPawnsByFile[c] += 1;
          if (r < blackPawnMinRow[c]) blackPawnMinRow[c] = r;
        }
      }
    }
  }

  const clampedPhase = Math.min(MAX_PHASE, phase);
  const egWeight = 1 - clampedPhase / MAX_PHASE;
  const mgWeight = 1 - egWeight;

  let whiteScore = whiteMaterial;
  let blackScore = blackMaterial;

  // Piece-square tables + rook file activity + passed pawns
  const passedBonusByAdv = [0, 0, 12, 20, 35, 62, 105, 0];

  for (let i = 0; i < pieces.length; i += 1) {
    const p = pieces[i];
    const pst = pstScoreFor(p.type, p.color, p.r, p.c, egWeight) * weights.positionalScale;
    if (p.color === 'w') {
      whiteScore += pst;
      if (p.type === 'r') {
        if (whitePawnsByFile[p.c] === 0) {
          whiteScore += blackPawnsByFile[p.c] === 0 ? 20 : 10;
        }
      } else if (p.type === 'p') {
        // Passed pawn check: no black pawn in front (row < p.r) on c-1, c, c+1
        let passed = true;
        for (let df = -1; df <= 1; df += 1) {
          const fc = p.c + df;
          if (fc >= 0 && fc < 8 && blackPawnMinRow[fc] < p.r) {
            passed = false;
            break;
          }
        }
        if (passed) {
          const adv = 7 - p.r; // rank 2 -> 1, rank 7 -> 6
          whiteScore += passedBonusByAdv[adv] * (0.7 + 0.8 * egWeight) * weights.passedPawnScale;
        }
      }
    } else {
      blackScore += pst;
      if (p.type === 'r') {
        if (blackPawnsByFile[p.c] === 0) {
          blackScore += whitePawnsByFile[p.c] === 0 ? 20 : 10;
        }
      } else if (p.type === 'p') {
        // Passed pawn check: no white pawn in front (row > p.r) on c-1, c, c+1
        let passed = true;
        for (let df = -1; df <= 1; df += 1) {
          const fc = p.c + df;
          if (fc >= 0 && fc < 8 && whitePawnMaxRow[fc] > p.r) {
            passed = false;
            break;
          }
        }
        if (passed) {
          const adv = p.r; // rank 7 -> 1, rank 2 -> 6
          blackScore += passedBonusByAdv[adv] * (0.7 + 0.8 * egWeight) * weights.passedPawnScale;
        }
      }
    }
  }

  // Bishop pair
  if (whiteBishops >= 2) whiteScore += 35;
  if (blackBishops >= 2) blackScore += 35;

  // Pawn structure (doubled & isolated)
  for (let c = 0; c < 8; c += 1) {
    if (whitePawnsByFile[c] > 1) {
      whiteScore -= 14 * (whitePawnsByFile[c] - 1);
    }
    if (whitePawnsByFile[c] > 0) {
      const left = c > 0 ? whitePawnsByFile[c - 1] : 0;
      const right = c < 7 ? whitePawnsByFile[c + 1] : 0;
      if (left === 0 && right === 0) whiteScore -= 12 * whitePawnsByFile[c];
    }

    if (blackPawnsByFile[c] > 1) {
      blackScore -= 14 * (blackPawnsByFile[c] - 1);
    }
    if (blackPawnsByFile[c] > 0) {
      const left = c > 0 ? blackPawnsByFile[c - 1] : 0;
      const right = c < 7 ? blackPawnsByFile[c + 1] : 0;
      if (left === 0 && right === 0) blackScore -= 12 * blackPawnsByFile[c];
    }
  }

  // Middlegame castled king pawn shield
  if (mgWeight > 0.15) {
    if (whiteKing && whiteKing.r === 7 && (whiteKing.c >= 5 || whiteKing.c <= 2)) {
      let shield = 0;
      const startC = Math.max(0, whiteKing.c - 1);
      const endC = Math.min(7, whiteKing.c + 1);
      for (let fc = startC; fc <= endC; fc += 1) {
        const p2 = board[6][fc];
        const p3 = board[5][fc];
        if (p2 && p2.color === 'w' && p2.type === 'p') shield += 14;
        else if (p3 && p3.color === 'w' && p3.type === 'p') shield += 7;
        else shield -= 10;
      }
      whiteScore += shield * mgWeight * weights.kingSafetyScale;
    }
    if (blackKing && blackKing.r === 0 && (blackKing.c >= 5 || blackKing.c <= 2)) {
      let shield = 0;
      const startC = Math.max(0, blackKing.c - 1);
      const endC = Math.min(7, blackKing.c + 1);
      for (let fc = startC; fc <= endC; fc += 1) {
        const p7 = board[1][fc];
        const p6 = board[2][fc];
        if (p7 && p7.color === 'b' && p7.type === 'p') shield += 14;
        else if (p6 && p6.color === 'b' && p6.type === 'p') shield += 7;
        else shield -= 10;
      }
      blackScore += shield * mgWeight * weights.kingSafetyScale;
    }
  }

  // Endgame mop-up evaluation: corner losing king and bring winning king closer
  // Distance weight (35) exceeds the largest single-step PST_KING_EG edge drop (30),
  // ensuring the winning king strictly marches into corners to deliver checkmate.
  if (whiteKing && blackKing) {
    const md = Math.abs(whiteKing.r - blackKing.r) + Math.abs(whiteKing.c - blackKing.c);
    if (whiteMaterial - blackMaterial >= 400 && blackNonPawn <= 350 && totalPieces <= 10) {
      const cmd = centerManhattanDistance(blackKing.r, blackKing.c);
      whiteScore += cmd * 35 + (14 - md) * 35;
    } else if (blackMaterial - whiteMaterial >= 400 && whiteNonPawn <= 350 && totalPieces <= 10) {
      const cmd = centerManhattanDistance(whiteKing.r, whiteKing.c);
      blackScore += cmd * 35 + (14 - md) * 35;
    }
  }

  const diffWhite = whiteScore - blackScore;
  return chess.turn() === 'w' ? diffWhite : -diffWhite;
}

function scoreMoveForOrdering(move, ttBestUci, weights, halfmoveClock = 0) {
  const uci = moveToUci(move);
  if (move.san.endsWith('#')) return 2000000;
  if (ttBestUci && uci === ttBestUci) return 1500000;

  let score = 0;
  if (move.promotion) {
    score += 900000 + (PIECE_VALUE[move.promotion] || 0);
  }
  if (move.captured) {
    const victim = PIECE_VALUE[move.captured] || 100;
    const attacker = PIECE_VALUE[move.piece] || 100;
    score += 100000 + victim * 10 - attacker;
  }
  if (move.san.endsWith('+')) {
    score += Math.round(45000 * weights.attackScale);
  }
  // Near the 50-move threshold, prioritize pawn moves early so clock-resetting wins are searched first.
  if (halfmoveClock >= 96 && move.piece === 'p') {
    score += 12000;
  }
  if (move.flags.includes('k') || move.flags.includes('q')) {
    score += 3000;
  }
  if (CENTER_SQUARES.has(move.to)) {
    score += 200;
  } else if (EXTENDED_CENTER.has(move.to)) {
    score += 80;
  }
  return score;
}

function quiesce(chess, alpha, beta, qDepth, ply, ctx, precomputedMoves = null) {
  ctx.nodes += 1;
  if (ctx.canAbort && ctx.nodes >= ctx.nodeBudget) {
    ctx.aborted = true;
    return 0;
  }

  if (isInsufficientMaterial(chess)) {
    return 0;
  }

  const inCheck = isInCheck(chess);
  const moves = precomputedMoves ?? chess.moves({ verbose: true });
  if (moves.length === 0) {
    return inCheck ? -(SCORE_MATE - ply) : 0;
  }

  // Immediate checkmate in 1 detection in quiescence
  for (let i = 0; i < moves.length; i += 1) {
    if (moves[i].san.endsWith('#')) {
      return SCORE_MATE - (ply + 1);
    }
  }

  let bestAlpha = alpha;
  let standPat = -SCORE_INF;
  let bestScore = -SCORE_INF;

  if (!inCheck) {
    standPat = evaluateStatic(chess, ctx.weights);
    bestScore = standPat;
    if (bestScore >= beta) {
      return bestScore;
    }
    if (bestScore > bestAlpha) {
      bestAlpha = bestScore;
    }
    if (qDepth <= 0) {
      return bestScore;
    }
  } else if (qDepth <= 0) {
    return evaluateStatic(chess, ctx.weights) - 25;
  }

  const candidates = inCheck
    ? moves
    : moves.filter((m) => Boolean(m.captured) || m.promotion === 'q');

  if (candidates.length === 0) {
    return bestScore;
  }

  candidates.sort((a, b) => {
    const sb = scoreMoveForOrdering(b, null, ctx.weights, 0);
    const sa = scoreMoveForOrdering(a, null, ctx.weights, 0);
    if (sb !== sa) return sb - sa;
    const ua = moveToUci(a);
    const ub = moveToUci(b);
    return ua < ub ? -1 : ua > ub ? 1 : 0;
  });

  for (let i = 0; i < candidates.length; i += 1) {
    const m = candidates[i];
    if (!inCheck && !m.promotion) {
      const gain = PIECE_VALUE[m.captured] || 100;
      if (standPat + gain + 200 < bestAlpha) {
        continue;
      }
    }

    chess.move(toMoveInput(m));
    const score = -quiesce(chess, -beta, -bestAlpha, qDepth - 1, ply + 1, ctx);
    chess.undo();

    if (ctx.aborted) {
      return bestScore;
    }
    if (score > bestScore) {
      bestScore = score;
    }
    if (score > bestAlpha) {
      bestAlpha = score;
    }
    if (bestAlpha >= beta) {
      return bestScore;
    }
  }

  return bestScore;
}

function negamax(chess, depth, alpha, beta, ply, ctx) {
  ctx.nodes += 1;
  if (ctx.canAbort && ctx.nodes >= ctx.nodeBudget) {
    ctx.aborted = true;
    return 0;
  }

  if (isInsufficientMaterial(chess)) {
    return 0;
  }

  const moves = chess.moves({ verbose: true });
  if (moves.length === 0) {
    return isInCheck(chess) ? -(SCORE_MATE - ply) : 0;
  }

  const { key, halfmoveClock } = getKeyAndHalfmove(chess, moves);
  const repCount = ctx.pathCounts.get(key) || 0;

  // FIDE Art. 9.6 automatic draws (checked AFTER checkmate/stalemate!)
  if (repCount >= 5 || halfmoveClock >= 150) {
    return 0;
  }

  // Immediate checkmate-in-1 detection (O(n) scan of SAN, zero recursion!)
  for (let i = 0; i < moves.length; i += 1) {
    if (moves[i].san.endsWith('#')) {
      return SCORE_MATE - (ply + 1);
    }
  }

  const canClaimFiftyByIntended =
    halfmoveClock === 99 &&
    moves.some((m) => m.piece !== 'p' && !m.captured && !m.san.endsWith('#'));
  const canClaimDraw =
    !ctx.ignoreDrawClaims &&
    ply > 0 &&
    (repCount >= 3 || halfmoveClock >= 100 || canClaimFiftyByIntended);

  if (depth <= 0) {
    if (canClaimDraw && 0 >= beta) {
      return 0;
    }
    const qAlpha = canClaimDraw ? Math.max(alpha, 0) : alpha;
    const qScore = quiesce(chess, qAlpha, beta, ctx.quiescenceDepth, ply, ctx, moves);
    let leafScore = canClaimDraw ? Math.max(0, qScore) : qScore;
    if (
      !ctx.ignoreDrawClaims &&
      ply > 0 &&
      repCount === 2 &&
      leafScore < -40 &&
      leafScore > -MATE_THRESHOLD
    ) {
      leafScore += 35;
    }
    return leafScore;
  }

  const origAlpha = alpha;
  const origBeta = beta;
  let bestAlpha = alpha;

  // If the current side can legally claim a FIDE draw, 0 is a guaranteed fail-soft floor.
  if (canClaimDraw) {
    if (0 >= beta) return 0;
    if (0 > bestAlpha) bestAlpha = 0;
  }

  const useTT = !ctx.ignoreDrawClaims && repCount <= 1 && halfmoveClock < 96;
  let ttBestUci = null;
  if (useTT) {
    const ttEntry = ctx.tt.get(key);
    if (ttEntry) {
      ttBestUci = ttEntry.bestMoveUci;
      if (ttEntry.depth >= depth) {
        let ttScore = ttEntry.score;
        if (ttScore > MATE_THRESHOLD) ttScore -= ply;
        else if (ttScore < -MATE_THRESHOLD) ttScore += ply;
        if (ttEntry.flag === TT_EXACT) return ttScore;
        if (ttEntry.flag === TT_LOWER && ttScore >= beta) return ttScore;
        if (ttEntry.flag === TT_UPPER && ttScore <= bestAlpha) return ttScore;
      }
    }
  }

  moves.sort((a, b) => {
    const sb = scoreMoveForOrdering(b, ttBestUci, ctx.weights, halfmoveClock);
    const sa = scoreMoveForOrdering(a, ttBestUci, ctx.weights, halfmoveClock);
    if (sb !== sa) return sb - sa;
    const ua = moveToUci(a);
    const ub = moveToUci(b);
    return ua < ub ? -1 : ua > ub ? 1 : 0;
  });

  let bestScore = canClaimDraw ? 0 : -SCORE_INF;
  let bestMoveUci = null;

  for (let i = 0; i < moves.length; i += 1) {
    const m = moves[i];
    chess.move(toMoveInput(m));
    const childMeta = getKeyAndHalfmove(chess);
    const prevCount = ctx.pathCounts.get(childMeta.key) || 0;
    ctx.pathCounts.set(childMeta.key, prevCount + 1);

    const score = -negamax(chess, depth - 1, -beta, -bestAlpha, ply + 1, ctx);

    if (prevCount === 0) ctx.pathCounts.delete(childMeta.key);
    else ctx.pathCounts.set(childMeta.key, prevCount);
    chess.undo();

    if (ctx.aborted) {
      return bestScore;
    }

    if (score > bestScore) {
      bestScore = score;
      bestMoveUci = moveToUci(m);
    }
    if (score > bestAlpha) {
      bestAlpha = score;
    }
    if (bestAlpha >= beta) {
      break;
    }
  }

  if (useTT && !ctx.aborted && bestMoveUci !== null) {
    if (ctx.tt.size < 12000 || ctx.tt.has(key)) {
      let storeScore = bestScore;
      if (storeScore > MATE_THRESHOLD) storeScore += ply;
      else if (storeScore < -MATE_THRESHOLD) storeScore -= ply;

      let flag = TT_EXACT;
      if (bestScore <= origAlpha) flag = TT_UPPER;
      else if (bestScore >= origBeta) flag = TT_LOWER;

      ctx.tt.set(key, {
        depth,
        score: storeScore,
        flag,
        bestMoveUci,
      });
    }
  }

  if (
    !ctx.ignoreDrawClaims &&
    ply > 0 &&
    repCount === 2 &&
    bestScore < -40 &&
    bestScore > -MATE_THRESHOLD
  ) {
    return bestScore + 35;
  }

  return bestScore;
}

function buildInitialPathCounts(stateView, chess) {
  const counts = new Map();
  if (stateView && stateView.positionCounts && typeof stateView.positionCounts === 'object') {
    for (const [k, v] of Object.entries(stateView.positionCounts)) {
      if (typeof v === 'number' && v > 0) {
        counts.set(k, v);
      }
    }
  }
  const { key } = getKeyAndHalfmove(chess);
  if (!counts.has(key)) {
    counts.set(key, stateView?.repetitionCount || 1);
  }
  return counts;
}

function scoreToExpected(scoreCp) {
  if (scoreCp >= SCORE_MATE - 1) return 1.0;
  if (scoreCp > MATE_THRESHOLD) {
    const matePlies = Math.max(1, SCORE_MATE - scoreCp);
    return Number(Math.max(0.95, 0.999 - matePlies * 0.002).toFixed(4));
  }
  if (scoreCp <= -(SCORE_MATE - 1)) return 0.0;
  if (scoreCp < -MATE_THRESHOLD) {
    const matePlies = Math.max(1, SCORE_MATE + scoreCp);
    return Number(Math.min(0.05, 0.001 + matePlies * 0.002).toFixed(4));
  }
  const prob = 1 / (1 + Math.exp(-scoreCp / 350));
  return Number(Math.max(0.001, Math.min(0.999, prob)).toFixed(4));
}

const PIECE_POINTS = {
  p: 1,
  n: 3,
  b: 3,
  r: 5,
  q: 9,
  k: 0,
};

function normalizeLookupKey(raw) {
  if (typeof raw !== 'string') return '';
  return raw.trim().toLowerCase().replace(/[\s_-]+/g, '');
}

function resolveSeatColor(view, chess) {
  if (view && (view.seat === 0 || view.seat === 1)) {
    if (view.perspectiveColor === 'w' || view.perspectiveColor === 'b') {
      return view.perspectiveColor;
    }
    if (
      Array.isArray(view.seatColors) &&
      (view.seatColors[view.seat] === 'w' || view.seatColors[view.seat] === 'b')
    ) {
      return view.seatColors[view.seat];
    }
  }
  if (
    view &&
    view.seat === undefined &&
    (view.perspectiveColor === 'w' || view.perspectiveColor === 'b')
  ) {
    return view.perspectiveColor;
  }
  if (view && (view.turnColor === 'w' || view.turnColor === 'b')) {
    return view.turnColor;
  }
  return chess.turn();
}

function runRootSearch(chess, stateView, rootMoves, config, opts = {}) {
  const ignoreDrawClaims = Boolean(opts.ignoreDrawClaims);
  const maxDepth = opts.maxDepthOverride ?? config.maxDepth;
  const quiescenceDepth = opts.quiescenceDepthOverride ?? config.quiescenceDepth;
  const nodeBudget = opts.nodeBudgetOverride ?? config.nodeBudget;
  const { halfmoveClock: rootHalfmoveClock } = getKeyAndHalfmove(chess);

  const ctx = {
    nodes: 0,
    nodeBudget,
    quiescenceDepth,
    weights: config.weights,
    tt: new Map(),
    pathCounts: buildInitialPathCounts(stateView, chess),
    canAbort: false,
    aborted: false,
    ignoreDrawClaims,
  };

  let lastOrder = [...rootMoves];
  lastOrder.sort((a, b) => {
    const sb = scoreMoveForOrdering(b, null, config.weights, rootHalfmoveClock);
    const sa = scoreMoveForOrdering(a, null, config.weights, rootHalfmoveClock);
    if (sb !== sa) return sb - sa;
    const ua = moveToUci(a);
    const ub = moveToUci(b);
    return ua < ub ? -1 : ua > ub ? 1 : 0;
  });

  let bestMoveUci = moveToUci(lastOrder[0]);
  let bestScore = -SCORE_INF;
  let completedScoredMoves = [];

  for (let depth = 1; depth <= maxDepth; depth += 1) {
    ctx.canAbort = depth > 1;
    ctx.aborted = false;

    let iterBestUci = moveToUci(lastOrder[0]);
    let iterBestScore = -SCORE_INF;
    let alpha = -SCORE_INF;
    const scoredMoves = [];
    let foundForcedMate = false;

    for (let i = 0; i < lastOrder.length; i += 1) {
      const m = lastOrder[i];
      const uci = moveToUci(m);

      chess.move(toMoveInput(m));
      const childMeta = getKeyAndHalfmove(chess);
      const prevCount = ctx.pathCounts.get(childMeta.key) || 0;
      ctx.pathCounts.set(childMeta.key, prevCount + 1);

      const score = -negamax(chess, depth - 1, -SCORE_INF, -alpha, 1, ctx);

      if (prevCount === 0) ctx.pathCounts.delete(childMeta.key);
      else ctx.pathCounts.set(childMeta.key, prevCount);
      chess.undo();

      if (ctx.aborted) {
        break;
      }

      scoredMoves.push({ move: m, uci, score });

      if (score > iterBestScore) {
        iterBestScore = score;
        iterBestUci = uci;
      }
      if (score > alpha) {
        alpha = score;
      }
      if (score > MATE_THRESHOLD) {
        foundForcedMate = true;
        break;
      }
    }

    if (!ctx.aborted || foundForcedMate) {
      bestMoveUci = iterBestUci;
      bestScore = iterBestScore;
      completedScoredMoves = scoredMoves;
      scoredMoves.sort((a, b) => {
        if (a.uci === iterBestUci && b.uci !== iterBestUci) return -1;
        if (b.uci === iterBestUci && a.uci !== iterBestUci) return 1;
        if (b.score !== a.score) return b.score - a.score;
        return a.uci < b.uci ? -1 : a.uci > b.uci ? 1 : 0;
      });
      const seen = new Set(scoredMoves.map((item) => item.uci));
      const remainder = lastOrder.filter((m) => !seen.has(moveToUci(m)));
      lastOrder = [...scoredMoves.map((item) => item.move), ...remainder];
      if (foundForcedMate) {
        break;
      }
    } else {
      break;
    }
  }

  return {
    bestMoveUci,
    bestScore,
    scoredMoves: completedScoredMoves,
    nodes: ctx.nodes,
  };
}

function chooseTacticalMove(stateView, legalActions, level = 3) {
  if (!Array.isArray(legalActions) || legalActions.length === 0) {
    throw new Error('没有可执行的合法动作');
  }
  const legalIds = legalActions.map(extractActionId).filter(Boolean);
  if (legalIds.length === 0) {
    throw new Error('合法动作列表格式无效');
  }
  if (legalIds.length === 1) {
    return legalIds[0];
  }

  const legalSet = new Set(legalIds);
  const drawClaimIds = legalIds.filter(isDrawClaimActionId);
  const hasDrawClaim = drawClaimIds.length > 0;
  const preferredDrawClaimId = legalSet.has(CLAIM_DRAW_ACTION_ID)
    ? CLAIM_DRAW_ACTION_ID
    : drawClaimIds[0] || null;

  if (!stateView || typeof stateView.fen !== 'string') {
    return legalIds[0];
  }

  const chess = new Chess(stateView.fen);
  const config = resolveLevelConfig(level);
  const allVerbose = chess.moves({ verbose: true });
  const rootMoves = allVerbose.filter((m) => legalSet.has(moveToUci(m)));

  if (rootMoves.length === 0) {
    return legalIds[0];
  }

  // Immediate checkmate in 1 short-circuit (every difficulty takes mate-in-1)
  const mateMoves = rootMoves.filter((m) => m.san.endsWith('#'));
  if (mateMoves.length > 0) {
    mateMoves.sort((a, b) => (moveToUci(a) < moveToUci(b) ? -1 : 1));
    return moveToUci(mateMoves[0]);
  }

  const primary = runRootSearch(chess, stateView, rootMoves, config, {
    ignoreDrawClaims: false,
  });

  let chosenUci = primary.bestMoveUci;

  if (hasDrawClaim && preferredDrawClaimId) {
    const claimThreshold = config.weights.claimDrawThreshold;
    if (primary.bestScore <= claimThreshold) {
      return preferredDrawClaimId;
    }
    if (primary.bestScore <= 0) {
      // Score is ~0 (either opponent can claim draw on ply 1 despite our advantage,
      // or we are losing and search delayed our own draw claim to ply 2).
      // Re-evaluate ignoring mid-search draw claims so winning sides decline draws
      // and choose the strongest non-blunder move, while losing sides claim draw now.
      const nonLosing = primary.scoredMoves
        .filter((entry) => entry.score > claimThreshold)
        .map((entry) => entry.move);
      const secondaryCandidates = nonLosing.length > 0 ? nonLosing : rootMoves;
      const secondary = runRootSearch(chess, stateView, secondaryCandidates, config, {
        ignoreDrawClaims: true,
        maxDepthOverride: Math.min(config.maxDepth, 2),
        quiescenceDepthOverride: Math.min(config.quiescenceDepth, 4),
        nodeBudgetOverride: Math.min(config.nodeBudget, 1500),
      });
      if (secondary.bestScore <= claimThreshold) {
        return preferredDrawClaimId;
      }
      chosenUci = secondary.bestMoveUci;
    }
  } else if (primary.bestScore === 0 && evaluateStatic(chess, config.weights) > 150) {
    // Winning side facing opponent draw claims on the horizon (e.g. halfmoveClock 98):
    // break 0-score ties with ignoreDrawClaims so we never hang material.
    const nonLosing = primary.scoredMoves
      .filter((entry) => entry.score >= 0)
      .map((entry) => entry.move);
    if (nonLosing.length > 1) {
      const secondary = runRootSearch(chess, stateView, nonLosing, config, {
        ignoreDrawClaims: true,
        maxDepthOverride: Math.min(config.maxDepth, 2),
        quiescenceDepthOverride: Math.min(config.quiescenceDepth, 4),
        nodeBudgetOverride: Math.min(config.nodeBudget, 1500),
      });
      chosenUci = secondary.bestMoveUci;
    }
  }

  return legalSet.has(chosenUci) ? chosenUci : legalIds[0];
}

const SIGNAL_SPECS = [
  {
    id: 'inCheck',
    key: 'inCheck',
    name: 'inCheck',
    label: '被将军',
    type: 'number',
    min: 0,
    max: 1,
    aliases: ['被将军', '受将', '将军状态', '是否被将军', '己方被将军', 'in_check'],
    description: '己方王当前是否处于被将军状态（1=被将军，0=安全）',
  },
  {
    id: 'materialAdvantage',
    key: 'materialAdvantage',
    name: 'materialAdvantage',
    label: '子力优势',
    type: 'number',
    min: -39,
    max: 39,
    aliases: [
      '子力优势',
      '子力差',
      '物质优势',
      '子力领先',
      '子力净胜',
      'material_advantage',
      'materialDiff',
      'material_diff',
    ],
    description: '己方总子力减去对方总子力（兵=1，马/象=3，车=5，后=9）',
  },
  {
    id: 'myMaterial',
    key: 'myMaterial',
    name: 'myMaterial',
    label: '己方子力',
    type: 'number',
    min: 0,
    max: 39,
    aliases: ['己方子力', '我方子力', 'my_material', 'ownMaterial'],
    description: '己方在棋盘上的总子力值',
  },
  {
    id: 'opponentMaterial',
    key: 'opponentMaterial',
    name: 'opponentMaterial',
    label: '对方子力',
    type: 'number',
    min: 0,
    max: 39,
    aliases: ['对方子力', '敌方子力', 'opponent_material', 'enemyMaterial'],
    description: '对方在棋盘上的总子力值',
  },
  {
    id: 'evalCp',
    key: 'evalCp',
    name: 'evalCp',
    label: '局面评分',
    type: 'number',
    min: -10000,
    max: 10000,
    aliases: ['局面评分', '局势分', '评估分', '厘兵优势', 'eval_cp', 'scoreCp', 'positionScore'],
    description: '己方视角的静态局面评估分值（厘兵，正值占优，负值劣势）',
  },
  {
    id: 'legalCount',
    key: 'legalCount',
    name: 'legalCount',
    label: '合法着法数',
    type: 'number',
    min: 0,
    max: 218,
    aliases: ['合法着法数', '着法数', '机动性', '可行步数', 'legal_count', 'mobility'],
    description: '己方当前合法动作总数',
  },
  {
    id: 'canCheckmate',
    key: 'canCheckmate',
    name: 'canCheckmate',
    label: '可一步杀',
    type: 'number',
    min: 0,
    max: 1,
    aliases: ['可一步杀', '能将死', '有杀棋', 'can_checkmate', 'hasMateInOne'],
    description: '当前是否存在一步将死着法（1=是，0=否）',
  },
  {
    id: 'checkmateMoveCount',
    key: 'checkmateMoveCount',
    name: 'checkmateMoveCount',
    label: '一步杀数量',
    type: 'number',
    min: 0,
    max: 32,
    aliases: ['一步杀数量', '将死着法数', 'checkmate_move_count'],
    description: '当前合法的一步将死着法数量',
  },
  {
    id: 'canCapture',
    key: 'canCapture',
    name: 'canCapture',
    label: '可吃子',
    type: 'number',
    min: 0,
    max: 1,
    aliases: ['可吃子', '能吃子', '有吃子', 'can_capture'],
    description: '当前是否存在合法吃子着法（1=是，0=否）',
  },
  {
    id: 'captureCount',
    key: 'captureCount',
    name: 'captureCount',
    label: '可吃子着法数',
    type: 'number',
    min: 0,
    max: 64,
    aliases: ['可吃子着法数', '吃子着法数', 'capture_count'],
    description: '当前合法吃子着法数量',
  },
  {
    id: 'canWinningCapture',
    key: 'canWinningCapture',
    name: 'canWinningCapture',
    label: '可有利吃子',
    type: 'number',
    min: 0,
    max: 1,
    aliases: ['可有利吃子', '有白吃', '可赚子', 'can_winning_capture'],
    description: '是否存在赚子、等值兑子或吃无保护子的着法（1=是，0=否）',
  },
  {
    id: 'winningCaptureCount',
    key: 'winningCaptureCount',
    name: 'winningCaptureCount',
    label: '有利吃子数',
    type: 'number',
    min: 0,
    max: 64,
    aliases: ['有利吃子数', '赚子着法数', 'winning_capture_count'],
    description: '当前有利吃子着法数量',
  },
  {
    id: 'bestCaptureValue',
    key: 'bestCaptureValue',
    name: 'bestCaptureValue',
    label: '最大可吃子价值',
    type: 'number',
    min: 0,
    max: 9,
    aliases: ['最大可吃子价值', '可吃最大子力', '最高吃子值', 'best_capture_value'],
    description: '当前可直接吃掉的敌方棋子最高子力值（0/1/3/5/9）',
  },
  {
    id: 'canCheck',
    key: 'canCheck',
    name: 'canCheck',
    label: '可将军',
    type: 'number',
    min: 0,
    max: 1,
    aliases: ['可将军', '能将军', '有将军', 'can_check'],
    description: '当前是否存在可将军对手的着法（1=是，0=否）',
  },
  {
    id: 'checkMoveCount',
    key: 'checkMoveCount',
    name: 'checkMoveCount',
    label: '可将军着法数',
    type: 'number',
    min: 0,
    max: 64,
    aliases: ['可将军着法数', '将军着法数', 'check_move_count'],
    description: '当前合法将军着法数量',
  },
  {
    id: 'canPromote',
    key: 'canPromote',
    name: 'canPromote',
    label: '可升变',
    type: 'number',
    min: 0,
    max: 1,
    aliases: ['可升变', '能升变', '兵可升变', 'can_promote', 'canPromotion'],
    description: '当前是否存在合法兵升变着法（1=是，0=否）',
  },
  {
    id: 'promotionCount',
    key: 'promotionCount',
    name: 'promotionCount',
    label: '升变着法数',
    type: 'number',
    min: 0,
    max: 32,
    aliases: ['升变着法数', '可升变数', 'promotion_count'],
    description: '当前合法兵升变着法数量',
  },
  {
    id: 'canCastle',
    key: 'canCastle',
    name: 'canCastle',
    label: '可易位',
    type: 'number',
    min: 0,
    max: 1,
    aliases: ['可易位', '能易位', '可王车易位', 'can_castle'],
    description: '当前回合是否可立即执行王车易位（1=是，0=否）',
  },
  {
    id: 'centerMoveCount',
    key: 'centerMoveCount',
    name: 'centerMoveCount',
    label: '中心着法数',
    type: 'number',
    min: 0,
    max: 32,
    aliases: ['中心着法数', '可占中心数', 'center_move_count'],
    description: '落点位于中心四格（d4/d5/e4/e5）的合法着法数',
  },
  {
    id: 'developmentMoveCount',
    key: 'developmentMoveCount',
    name: 'developmentMoveCount',
    label: '出子着法数',
    type: 'number',
    min: 0,
    max: 32,
    aliases: ['出子着法数', '可出子数', 'development_move_count'],
    description: '初始底线轻子（马/象）出子的合法着法数',
  },
  {
    id: 'pawnMoveCount',
    key: 'pawnMoveCount',
    name: 'pawnMoveCount',
    label: '推兵着法数',
    type: 'number',
    min: 0,
    max: 32,
    aliases: ['推兵着法数', '兵着法数', 'pawn_move_count'],
    description: '己方合法兵着法数量',
  },
  {
    id: 'canClaimDraw',
    key: 'canClaimDraw',
    name: 'canClaimDraw',
    label: '可申诉和棋',
    type: 'number',
    min: 0,
    max: 1,
    aliases: ['可申诉和棋', '可提和', '可和棋', '能否申诉和棋', 'can_claim_draw'],
    description: '当前是否满足 FIDE 9.2/9.3 三次重复或五十步规则（当前局面或声明下一着）并可执行申诉和棋（1=是，0=否）',
  },
  {
    id: 'canClaimCurrentDraw',
    key: 'canClaimCurrentDraw',
    name: 'canClaimCurrentDraw',
    label: '当前局面可申诉和棋',
    type: 'number',
    min: 0,
    max: 1,
    aliases: ['当前局面可申诉和棋', '当前可提和', 'can_claim_current_draw'],
    description: '当前已呈现局面是否直接满足三次重复（9.2.1.2）或五十步规则（9.3.2）和棋申诉条件（1=是，0=否）',
  },
  {
    id: 'canClaimIntendedDraw',
    key: 'canClaimIntendedDraw',
    name: 'canClaimIntendedDraw',
    label: '声明着法可申诉和棋',
    type: 'number',
    min: 0,
    max: 1,
    aliases: ['声明着法可申诉和棋', '预申报可提和', 'can_claim_intended_draw'],
    description: '是否存在可声明下一着触发三次重复（9.2.1.1）或五十步规则（9.3.1）的合法和棋申诉（1=是，0=否）',
  },
  {
    id: 'halfmoveClock',
    key: 'halfmoveClock',
    name: 'halfmoveClock',
    label: '五十步计数',
    type: 'number',
    min: 0,
    max: 150,
    aliases: ['五十步计数', '无吃子半步数', '半步时钟', 'halfmove_clock'],
    description: '连续无吃子无兵进的半步计数（满 100 可申诉和棋，满 150 自动和棋）',
  },
  {
    id: 'repetitionCount',
    key: 'repetitionCount',
    name: 'repetitionCount',
    label: '重复局面次数',
    type: 'number',
    min: 1,
    max: 5,
    aliases: ['重复局面次数', '重复次数', '局面重复', 'repetition_count'],
    description: '当前规范局面已出现的次数（满 3 可申诉和棋，满 5 自动和棋）',
  },
  {
    id: 'attackedValue',
    key: 'attackedValue',
    name: 'attackedValue',
    label: '受攻最高子力',
    type: 'number',
    min: 0,
    max: 9,
    aliases: ['受攻最高子力', '受威胁子力', '被攻击子力', '受攻子力', 'attacked_value'],
    description: '己方正受敌方攻击的非王棋子最高价值（0/1/3/5/9）',
  },
  {
    id: 'attackedPieceCount',
    key: 'attackedPieceCount',
    name: 'attackedPieceCount',
    label: '受攻子数',
    type: 'number',
    min: 0,
    max: 15,
    aliases: ['受攻子数', '受威胁棋子数', 'attacked_piece_count'],
    description: '己方正受敌方攻击的非王棋子数量',
  },
  {
    id: 'pieceCount',
    key: 'pieceCount',
    name: 'pieceCount',
    label: '棋盘总子数',
    type: 'number',
    min: 2,
    max: 32,
    aliases: ['棋盘总子数', '剩余总子数', '总棋子数', 'piece_count'],
    description: '棋盘上双方剩余棋子总数',
  },
  {
    id: 'myPieceCount',
    key: 'myPieceCount',
    name: 'myPieceCount',
    label: '己方子数',
    type: 'number',
    min: 1,
    max: 16,
    aliases: ['己方子数', '我方棋子数', 'my_piece_count'],
    description: '己方在棋盘上的剩余棋子数量',
  },
  {
    id: 'opponentPieceCount',
    key: 'opponentPieceCount',
    name: 'opponentPieceCount',
    label: '对方子数',
    type: 'number',
    min: 1,
    max: 16,
    aliases: ['对方子数', '敌方棋子数', 'opponent_piece_count'],
    description: '对方在棋盘上的剩余棋子数量',
  },
  {
    id: 'ply',
    key: 'ply',
    name: 'ply',
    label: '已行半步数',
    type: 'number',
    min: 0,
    max: 600,
    aliases: ['已行半步数', '总步数', '半步数'],
    description: '本局累计已执行的半步数',
  },
  {
    id: 'fullmoveNumber',
    key: 'fullmoveNumber',
    name: 'fullmoveNumber',
    label: '当前回合数',
    type: 'number',
    min: 1,
    max: 300,
    aliases: ['当前回合数', '回合数', '回合', 'fullmove_number', 'turnNumber'],
    description: '国际象棋标准完整回合编号（从 1 开始）',
  },
  {
    id: 'isOpening',
    key: 'isOpening',
    name: 'isOpening',
    label: '开局阶段',
    type: 'number',
    min: 0,
    max: 1,
    aliases: ['开局阶段', '是否开局', '开局', 'is_opening'],
    description: '是否处于开局阶段（1=是，0=否）',
  },
  {
    id: 'isEndgame',
    key: 'isEndgame',
    name: 'isEndgame',
    label: '残局阶段',
    type: 'number',
    min: 0,
    max: 1,
    aliases: ['残局阶段', '是否残局', '残局', 'is_endgame'],
    description: '是否处于残局阶段（1=是，0=否）',
  },
  {
    id: 'isMyTurn',
    key: 'isMyTurn',
    name: 'isMyTurn',
    label: '轮到己方',
    type: 'number',
    min: 0,
    max: 1,
    aliases: ['轮到己方', '己方回合', 'is_my_turn'],
    description: '当前是否轮到己方行棋（1=是，0=否）',
  },
];

const SIGNAL_ALIAS_MAP = {};
const SIGNAL_NORMALIZED_LOOKUP = new Map();
for (const spec of SIGNAL_SPECS) {
  SIGNAL_NORMALIZED_LOOKUP.set(spec.id, spec.id);
  SIGNAL_NORMALIZED_LOOKUP.set(normalizeLookupKey(spec.id), spec.id);
  for (const alias of spec.aliases) {
    SIGNAL_ALIAS_MAP[alias] = spec.id;
    SIGNAL_NORMALIZED_LOOKUP.set(alias, spec.id);
    SIGNAL_NORMALIZED_LOOKUP.set(normalizeLookupKey(alias), spec.id);
  }
}

export function resolveSignalName(raw) {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (SIGNAL_NORMALIZED_LOOKUP.has(trimmed)) {
    return SIGNAL_NORMALIZED_LOOKUP.get(trimmed);
  }
  const norm = normalizeLookupKey(trimmed);
  return SIGNAL_NORMALIZED_LOOKUP.get(norm) ?? null;
}

function buildEmptySeatSignals() {
  return {
    inCheck: 0,
    materialAdvantage: 0,
    myMaterial: 0,
    opponentMaterial: 0,
    evalCp: 0,
    legalCount: 0,
    canCheckmate: 0,
    checkmateMoveCount: 0,
    canCapture: 0,
    captureCount: 0,
    canWinningCapture: 0,
    winningCaptureCount: 0,
    bestCaptureValue: 0,
    canCheck: 0,
    checkMoveCount: 0,
    canPromote: 0,
    promotionCount: 0,
    canCastle: 0,
    centerMoveCount: 0,
    developmentMoveCount: 0,
    pawnMoveCount: 0,
    canClaimDraw: 0,
    canClaimCurrentDraw: 0,
    canClaimIntendedDraw: 0,
    halfmoveClock: 0,
    repetitionCount: 1,
    attackedValue: 0,
    attackedPieceCount: 0,
    pieceCount: 0,
    myPieceCount: 0,
    opponentPieceCount: 0,
    ply: 0,
    fullmoveNumber: 1,
    isOpening: 0,
    isEndgame: 0,
    isMyTurn: 0,
  };
}

/**
 * Seat-relative flat scalar numeric signals for declarative Bot strategies (CONTRACT.md).
 */
export function computeSignals(view, actionList = undefined) {
  if (!view || typeof view.fen !== 'string') {
    return buildEmptySeatSignals();
  }

  let chess;
  try {
    chess = new Chess(view.fen);
  } catch {
    return buildEmptySeatSignals();
  }

  const myColor = resolveSeatColor(view, chess);
  const oppColor = myColor === 'w' ? 'b' : 'w';
  const isMyTurn = chess.turn() === myColor;
  const myStartRank = myColor === 'w' ? '1' : '8';
  const board = chess.board();
  const hasIsAttacked = typeof chess.isAttacked === 'function';

  let myMaterial = 0;
  let opponentMaterial = 0;
  let myPieceCount = 0;
  let opponentPieceCount = 0;
  let myQueenAlive = 0;
  let opponentQueenAlive = 0;
  let myKingSquare = null;
  let attackedValue = 0;
  let attackedPieceCount = 0;

  for (let r = 0; r < 8; r += 1) {
    for (let c = 0; c < 8; c += 1) {
      const cell = board[r][c];
      if (!cell) continue;
      const pts = PIECE_POINTS[cell.type] || 0;
      if (cell.color === myColor) {
        myMaterial += pts;
        myPieceCount += 1;
        if (cell.type === 'q') myQueenAlive = 1;
        if (cell.type === 'k') {
          myKingSquare = cell.square;
        } else if (hasIsAttacked && chess.isAttacked(cell.square, oppColor)) {
          attackedPieceCount += 1;
          if (pts > attackedValue) attackedValue = pts;
        }
      } else {
        opponentMaterial += pts;
        opponentPieceCount += 1;
        if (cell.type === 'q') opponentQueenAlive = 1;
      }
    }
  }

  const pieceCount = myPieceCount + opponentPieceCount;
  const materialAdvantage = myMaterial - opponentMaterial;
  const inCheck =
    myKingSquare && hasIsAttacked
      ? chess.isAttacked(myKingSquare, oppColor)
        ? 1
        : 0
      : isMyTurn && isInCheck(chess)
        ? 1
        : 0;

  const rawStaticEval = evaluateStatic(chess);
  const evalCp = Math.round(chess.turn() === myColor ? rawStaticEval : -rawStaticEval);

  const verboseMoves = isMyTurn ? chess.moves({ verbose: true }) : [];
  const verboseByUci = new Map(verboseMoves.map((m) => [moveToUci(m), m]));

  let legalIds;
  if (Array.isArray(actionList)) {
    legalIds = actionList.map(extractActionId).filter(Boolean);
  } else {
    legalIds = verboseMoves.map(moveToUci);
    if (isMyTurn && view.drawClaim) {
      const hasCurrent =
        typeof view.drawClaim.current === 'boolean'
          ? view.drawClaim.current
          : Boolean(view.drawClaim.available);
      if (hasCurrent) {
        legalIds.push(CLAIM_DRAW_ACTION_ID);
      }
      if (Array.isArray(view.drawClaim.intendedMoves)) {
        for (let j = 0; j < view.drawClaim.intendedMoves.length; j += 1) {
          const entry = view.drawClaim.intendedMoves[j];
          const cid = typeof entry === 'string' ? entry : entry?.actionId;
          if (typeof cid === 'string' && cid) {
            legalIds.push(cid);
          }
        }
      }
    }
  }

  let canClaimDraw = 0;
  let canClaimCurrentDraw = 0;
  let canClaimIntendedDraw = 0;
  let captureCount = 0;
  let winningCaptureCount = 0;
  let bestCaptureValue = 0;
  let checkMoveCount = 0;
  let checkmateMoveCount = 0;
  let promotionCount = 0;
  let castleMoveCount = 0;
  let centerMoveCount = 0;
  let developmentMoveCount = 0;
  let pawnMoveCount = 0;

  for (let i = 0; i < legalIds.length; i += 1) {
    const id = legalIds[i];
    if (id === CLAIM_DRAW_ACTION_ID) {
      canClaimDraw = 1;
      canClaimCurrentDraw = 1;
      continue;
    }
    if (id.startsWith(CLAIM_DRAW_MOVE_PREFIX)) {
      canClaimDraw = 1;
      canClaimIntendedDraw = 1;
      continue;
    }
    const m = verboseByUci.get(id);
    if (!m) continue;

    if (m.captured) {
      captureCount += 1;
      const victimPts = PIECE_POINTS[m.captured] || 1;
      const attackerPts = PIECE_POINTS[m.piece] || 1;
      if (victimPts > bestCaptureValue) bestCaptureValue = victimPts;
      const targetDefended = hasIsAttacked ? chess.isAttacked(m.to, oppColor) : true;
      if (victimPts >= attackerPts || !targetDefended || Boolean(m.promotion)) {
        winningCaptureCount += 1;
      }
    }
    if (m.san.endsWith('#')) {
      checkmateMoveCount += 1;
      checkMoveCount += 1;
    } else if (m.san.endsWith('+')) {
      checkMoveCount += 1;
    }
    if (m.promotion) {
      promotionCount += 1;
    }
    if (m.flags.includes('k') || m.flags.includes('q')) {
      castleMoveCount += 1;
    }
    if (CENTER_SQUARES.has(m.to)) {
      centerMoveCount += 1;
    }
    if ((m.piece === 'n' || m.piece === 'b') && m.from[1] === myStartRank) {
      developmentMoveCount += 1;
    }
    if (m.piece === 'p') {
      pawnMoveCount += 1;
    }
  }

  const fenParts = view.fen.trim().split(/\s+/);
  const fenHalfmove = Number.parseInt(fenParts[4] ?? '0', 10) || 0;
  const fenFullmove = Number.parseInt(fenParts[5] ?? '1', 10) || 1;
  const halfmoveClock = Number.isFinite(view.halfmoveClock) ? view.halfmoveClock : fenHalfmove;
  const fullmoveNumber = Number.isFinite(view.fullmoveNumber) ? view.fullmoveNumber : fenFullmove;
  const repetitionCount = Number.isFinite(view.repetitionCount) ? view.repetitionCount : 1;
  const ply = Number.isFinite(view.ply)
    ? view.ply
    : Math.max(0, (fullmoveNumber - 1) * 2 + (chess.turn() === 'b' ? 1 : 0));

  const isOpening = fullmoveNumber <= 10 && pieceCount >= 24 ? 1 : 0;
  const isEndgame =
    pieceCount <= 12 || (myQueenAlive === 0 && opponentQueenAlive === 0 && pieceCount <= 18)
      ? 1
      : 0;

  return {
    inCheck,
    materialAdvantage,
    myMaterial,
    opponentMaterial,
    evalCp,
    legalCount: legalIds.length,
    canCheckmate: checkmateMoveCount > 0 ? 1 : 0,
    checkmateMoveCount,
    canCapture: captureCount > 0 ? 1 : 0,
    captureCount,
    canWinningCapture: winningCaptureCount > 0 ? 1 : 0,
    winningCaptureCount,
    bestCaptureValue,
    canCheck: checkMoveCount > 0 ? 1 : 0,
    checkMoveCount,
    canPromote: promotionCount > 0 ? 1 : 0,
    promotionCount,
    canCastle: castleMoveCount > 0 ? 1 : 0,
    centerMoveCount,
    developmentMoveCount,
    pawnMoveCount,
    canClaimDraw,
    canClaimCurrentDraw,
    canClaimIntendedDraw,
    halfmoveClock,
    repetitionCount,
    attackedValue,
    attackedPieceCount,
    pieceCount,
    myPieceCount,
    opponentPieceCount,
    ply,
    fullmoveNumber,
    isOpening,
    isEndgame,
    isMyTurn: isMyTurn ? 1 : 0,
  };
}

/**
 * Per-action feature helper (auxiliary utility; not the seat-level scalar signals dictionary).
 */
export function computeActionFeatures(view, actionList) {
  const result = {};
  if (!view || typeof view.fen !== 'string' || !Array.isArray(actionList)) {
    return result;
  }

  const chess = new Chess(view.fen);
  const baseEval = evaluateStatic(chess);
  const verboseByUci = new Map(chess.moves({ verbose: true }).map((m) => [moveToUci(m), m]));
  const counts = buildInitialPathCounts(view, chess);

  for (let i = 0; i < actionList.length; i += 1) {
    const id = extractActionId(actionList[i]);
    if (!id) continue;

    if (isDrawClaimActionId(id)) {
      result[id] = {
        evalCp: 0,
        winProb: 0.5,
        materialDelta: 0,
        isCapture: 0,
        isCheck: 0,
        isCheckmate: 0,
        isPromotion: 0,
        isCastle: 0,
        centerControl: 0,
        development: 0,
        isDrawClaim: 1,
        repetitionRisk: 0,
      };
      continue;
    }

    const m = verboseByUci.get(id);
    if (!m) continue;

    const isCheckmateMove = m.san.endsWith('#');
    const isCheckMove = m.san.endsWith('+') || isCheckmateMove;
    const isCapture = m.captured ? 1 : 0;
    const isPromotion = m.promotion ? 1 : 0;
    const isCastle = m.flags.includes('k') || m.flags.includes('q') ? 1 : 0;
    const centerControl = CENTER_SQUARES.has(m.to) ? 1 : EXTENDED_CENTER.has(m.to) ? 0.5 : 0;
    const startRank = m.color === 'w' ? '1' : '8';
    const development =
      (m.piece === 'n' || m.piece === 'b') && m.from[1] === startRank ? 1 : 0;

    let materialDelta = 0;
    if (m.captured) materialDelta += (PIECE_VALUE[m.captured] || 100) / 100;
    if (m.promotion) materialDelta += ((PIECE_VALUE[m.promotion] || 0) - 100) / 100;

    chess.move(toMoveInput(m));
    const childMeta = getKeyAndHalfmove(chess);
    const nextCount = (counts.get(childMeta.key) || 0) + 1;
    let evalCp;
    if (isCheckmateMove) {
      evalCp = SCORE_MATE - 1;
    } else if (
      isInsufficientMaterial(chess) ||
      nextCount >= 5 ||
      childMeta.halfmoveClock >= 150
    ) {
      evalCp = 0;
    } else {
      const oppMoves = chess.moves({ verbose: true });
      if (oppMoves.length === 0) {
        evalCp = isInCheck(chess) ? SCORE_MATE - 1 : 0;
      } else {
        evalCp = -evaluateStatic(chess);
      }
    }
    chess.undo();

    result[id] = {
      evalCp: Math.round(evalCp),
      evalDelta: Math.round(evalCp - baseEval),
      winProb: scoreToExpected(evalCp),
      materialDelta: Number(materialDelta.toFixed(2)),
      isCapture,
      isCheck: isCheckMove ? 1 : 0,
      isCheckmate: isCheckmateMove ? 1 : 0,
      isPromotion,
      isCastle,
      centerControl,
      development,
      isDrawClaim: 0,
      repetitionRisk: nextCount >= 2 ? 1 : 0,
    };
  }

  return result;
}

/**
 * Compute per-legal-action semantic contract tags so platform `chooseBotAction`
 * binds each declared tactical action ID (including `tactical`, `aggressive`,
 * `defensive`, `evade_check`, `promote`, `develop`, `center`, `claim_draw`, etc.)
 * to the strongest currently legal representative move without perturbing the
 * deterministic alphabetical ordering of `legal(state, seat)`.
 */
export function computeLegalSemanticTagMap(chess, state, verboseMoves, drawClaim) {
  const tagMap = new Map();
  const addTag = (actionId, tag) => {
    if (!actionId || !tag) return;
    let list = tagMap.get(actionId);
    if (!list) {
      list = [];
      tagMap.set(actionId, list);
    }
    if (!list.includes(tag)) {
      list.push(tag);
    }
  };

  if (!Array.isArray(verboseMoves) || verboseMoves.length === 0) {
    return tagMap;
  }

  const preferredDrawClaimId = drawClaim?.current
    ? CLAIM_DRAW_ACTION_ID
    : drawClaim?.intended &&
        Array.isArray(drawClaim.intendedMoves) &&
        drawClaim.intendedMoves.length > 0
      ? drawClaim.intendedMoves[0].actionId
      : null;

  if (preferredDrawClaimId) {
    addTag(preferredDrawClaimId, 'claim_draw');
  }

  const turnColor = chess.turn();
  const oppColor = turnColor === 'w' ? 'b' : 'w';
  const startRank = turnColor === 'w' ? '1' : '8';
  const inCheck = isInCheck(chess);
  const hasIsAttacked = typeof chess.isAttacked === 'function';

  const balWeights = resolveStyleWeights('balanced');
  const aggWeights = resolveStyleWeights('aggressive');
  const defWeights = resolveStyleWeights('defensive');

  const pathCounts = buildInitialPathCounts(state, chess);
  const rootStaticBal = evaluateStatic(chess, balWeights);

  const scored = [];

  for (let i = 0; i < verboseMoves.length; i += 1) {
    const m = verboseMoves[i];
    const uci = moveToUci(m);
    const isCheckmateMove = m.san.endsWith('#');
    const isCheckMove = isCheckmateMove || m.san.endsWith('+');
    const isCapture = Boolean(m.captured);
    const isCastle = m.flags.includes('k') || m.flags.includes('q');
    const isPromotion = Boolean(m.promotion);

    let isWinningCapture = false;
    if (isCapture) {
      const victimPts = PIECE_POINTS[m.captured] || 1;
      const attackerPts = PIECE_POINTS[m.piece] || 1;
      const targetDefended = hasIsAttacked ? chess.isAttacked(m.to, oppColor) : true;
      isWinningCapture = victimPts >= attackerPts || !targetDefended || isPromotion;
    }

    let balScore;
    let ignoreClaimBalScore;
    let aggDelta = 0;
    let defDelta = 0;

    if (isCheckmateMove) {
      balScore = SCORE_MATE - 1;
      ignoreClaimBalScore = SCORE_MATE - 1;
    } else {
      chess.move(toMoveInput(m));
      const childMeta = getKeyAndHalfmove(chess);
      const prevCount = pathCounts.get(childMeta.key) || 0;
      pathCounts.set(childMeta.key, prevCount + 1);

      const qCtx = {
        nodes: 0,
        nodeBudget: 64,
        quiescenceDepth: 2,
        weights: balWeights,
        tt: new Map(),
        pathCounts,
        canAbort: true,
        aborted: false,
        ignoreDrawClaims: false,
      };
      let rawChildScore = negamax(chess, 0, -SCORE_INF, SCORE_INF, 1, qCtx);
      if (qCtx.aborted && rawChildScore <= -MATE_THRESHOLD) {
        rawChildScore = evaluateStatic(chess, balWeights);
      }
      balScore = -rawChildScore;

      const childStaticBal = -evaluateStatic(chess, balWeights);
      const childStaticAgg = -evaluateStatic(chess, aggWeights);
      const childStaticDef = -evaluateStatic(chess, defWeights);
      aggDelta =
        childStaticAgg - childStaticBal + (isCheckMove ? 14 : 0) + (isCapture ? 8 : 0);
      defDelta =
        childStaticDef -
        childStaticBal +
        (isCastle ? 18 : 0) +
        (!isCapture && !isCheckMove ? 4 : 0);

      if (preferredDrawClaimId !== null || (balScore === 0 && rootStaticBal > 150)) {
        const ignoreCtx = {
          nodes: 0,
          nodeBudget: 64,
          quiescenceDepth: 2,
          weights: balWeights,
          tt: new Map(),
          pathCounts,
          canAbort: true,
          aborted: false,
          ignoreDrawClaims: true,
        };
        let rawIgnoreScore = negamax(chess, 0, -SCORE_INF, SCORE_INF, 1, ignoreCtx);
        if (ignoreCtx.aborted && rawIgnoreScore <= -MATE_THRESHOLD) {
          rawIgnoreScore = evaluateStatic(chess, balWeights);
        }
        ignoreClaimBalScore = -rawIgnoreScore;
      } else {
        ignoreClaimBalScore = balScore;
      }

      if (prevCount === 0) pathCounts.delete(childMeta.key);
      else pathCounts.set(childMeta.key, prevCount);
      chess.undo();
    }

    const aggScore = Math.abs(balScore) > MATE_THRESHOLD ? balScore : balScore + aggDelta;
    const defScore = Math.abs(balScore) > MATE_THRESHOLD ? balScore : balScore + defDelta;

    scored.push({
      move: m,
      uci,
      isCheckmateMove,
      isCheckMove,
      isCapture,
      isWinningCapture,
      isCastle,
      isPromotion,
      balScore,
      aggScore,
      defScore,
      ignoreClaimBalScore,
      balDelta: 0,
      aggDelta,
      defDelta,
    });
  }

  const pickBest = (list, scoreFn) => {
    let best = null;
    let bestVal = -SCORE_INF - 1;
    for (let i = 0; i < list.length; i += 1) {
      const item = list[i];
      const val = scoreFn(item);
      if (best === null || val > bestVal || (val === bestVal && item.uci < best.uci)) {
        best = item;
        bestVal = val;
      }
    }
    return best;
  };

  const checkmateMoves = scored.filter((s) => s.isCheckmateMove);
  if (checkmateMoves.length > 0) {
    addTag(pickBest(checkmateMoves, (s) => s.balScore).uci, 'checkmate');
  }

  if (inCheck) {
    addTag(pickBest(scored, (s) => s.defScore).uci, 'evade_check');
  }

  const promotionMoves = scored.filter((s) => s.isPromotion);
  if (promotionMoves.length > 0) {
    addTag(pickBest(promotionMoves, (s) => s.aggScore).uci, 'promote');
  }

  const winningCaptures = scored.filter((s) => s.isWinningCapture);
  if (winningCaptures.length > 0) {
    addTag(pickBest(winningCaptures, (s) => s.balScore).uci, 'winning_capture');
  }

  const captures = scored.filter((s) => s.isCapture);
  if (captures.length > 0) {
    addTag(pickBest(captures, (s) => s.aggScore).uci, 'capture');
  }

  const checks = scored.filter((s) => s.isCheckMove);
  if (checks.length > 0) {
    addTag(pickBest(checks, (s) => s.aggScore).uci, 'check');
  }

  const castles = scored.filter((s) => s.isCastle);
  if (castles.length > 0) {
    addTag(pickBest(castles, (s) => s.defScore).uci, 'castle');
  }

  let centerMoves = scored.filter((s) => CENTER_SQUARES.has(s.move.to));
  if (centerMoves.length === 0) {
    centerMoves = scored.filter((s) => EXTENDED_CENTER.has(s.move.to));
  }
  if (centerMoves.length > 0) {
    addTag(pickBest(centerMoves, (s) => s.balScore).uci, 'center');
  }

  let developMoves = scored.filter(
    (s) => (s.move.piece === 'n' || s.move.piece === 'b') && s.move.from[1] === startRank
  );
  if (developMoves.length === 0) {
    developMoves = castles;
  }
  if (developMoves.length === 0) {
    developMoves = scored.filter(
      (s) =>
        s.move.piece === 'r' &&
        'cdef'.includes(s.move.to[0]) &&
        !'cdef'.includes(s.move.from[0])
    );
  }
  if (developMoves.length > 0) {
    addTag(pickBest(developMoves, (s) => s.balScore).uci, 'develop');
  }

  let pawnMoves = scored.filter((s) => s.move.piece === 'p' && !s.isCapture);
  if (pawnMoves.length === 0) {
    pawnMoves = scored.filter((s) => s.move.piece === 'p');
  }
  if (pawnMoves.length > 0) {
    addTag(pickBest(pawnMoves, (s) => s.balScore).uci, 'pawn_push');
  }

  const quietMoves = scored.filter((s) => !s.isCapture);
  if (quietMoves.length > 0) {
    addTag(pickBest(quietMoves, (s) => s.defScore).uci, 'quiet');
  }

  const pickOverallForStyle = (scoreKey, deltaKey, claimThreshold) => {
    const best = pickBest(scored, (s) => s[scoreKey]);
    if (!best) return preferredDrawClaimId;
    if (best.isCheckmateMove) return best.uci;
    if (preferredDrawClaimId) {
      if (best.balScore <= claimThreshold) {
        return preferredDrawClaimId;
      }
      if (best.balScore <= 0) {
        const nonLosing = scored.filter((s) => s.balScore > claimThreshold);
        const pool = nonLosing.length > 0 ? nonLosing : scored;
        const bestIgnore = pickBest(pool, (s) =>
          Math.abs(s.ignoreClaimBalScore) > MATE_THRESHOLD
            ? s.ignoreClaimBalScore
            : s.ignoreClaimBalScore + s[deltaKey]
        );
        if (bestIgnore.ignoreClaimBalScore <= claimThreshold) {
          return preferredDrawClaimId;
        }
        return bestIgnore.uci;
      }
      return best.uci;
    }
    if (best.balScore === 0 && rootStaticBal > 150) {
      const nonLosing = scored.filter((s) => s.balScore >= 0);
      const pool = nonLosing.length > 0 ? nonLosing : scored;
      const bestIgnore = pickBest(pool, (s) =>
        Math.abs(s.ignoreClaimBalScore) > MATE_THRESHOLD
          ? s.ignoreClaimBalScore
          : s.ignoreClaimBalScore + s[deltaKey]
      );
      return bestIgnore.uci;
    }
    return best.uci;
  };

  addTag(pickOverallForStyle('balScore', 'balDelta', balWeights.claimDrawThreshold), 'tactical');
  addTag(pickOverallForStyle('aggScore', 'aggDelta', aggWeights.claimDrawThreshold), 'aggressive');
  addTag(pickOverallForStyle('defScore', 'defDelta', defWeights.claimDrawThreshold), 'defensive');

  return tagMap;
}

function selectBestSubsetMove(chess, stateView, subsetMoves, level = 3, style = 'balanced') {
  if (!Array.isArray(subsetMoves) || subsetMoves.length === 0) {
    return null;
  }
  if (subsetMoves.length === 1) {
    return moveToUci(subsetMoves[0]);
  }
  const mates = subsetMoves.filter((m) => m.san.endsWith('#'));
  if (mates.length > 0) {
    mates.sort((a, b) => (moveToUci(a) < moveToUci(b) ? -1 : 1));
    return moveToUci(mates[0]);
  }
  const rawLevel =
    typeof level === 'number' || typeof level === 'string'
      ? level
      : level && typeof level === 'object'
        ? (level.intelligence ?? level.level ?? 3)
        : 3;
  const config = resolveLevelConfig({ level: rawLevel, style });
  const res = runRootSearch(chess, stateView, subsetMoves, config, {
    ignoreDrawClaims: false,
    maxDepthOverride: Math.min(config.maxDepth, 2),
    quiescenceDepthOverride: Math.min(config.quiescenceDepth, 4),
    nodeBudgetOverride: Math.min(config.nodeBudget, 1200),
  });
  return res.bestMoveUci;
}

function selectSemanticAction(canonicalAction, stateView, legalActions, level = 3) {
  if (!Array.isArray(legalActions) || legalActions.length === 0) {
    return null;
  }
  const legalIds = legalActions.map(extractActionId).filter(Boolean);
  if (legalIds.length === 0) {
    return null;
  }
  const legalSet = new Set(legalIds);

  if (canonicalAction === 'claim_draw') {
    if (legalSet.has(CLAIM_DRAW_ACTION_ID)) return CLAIM_DRAW_ACTION_ID;
    const intendedClaim = legalIds.find((id) => id.startsWith(CLAIM_DRAW_MOVE_PREFIX));
    return intendedClaim ?? null;
  }

  if (!stateView || typeof stateView.fen !== 'string') {
    return canonicalAction === 'tactical' ||
      canonicalAction === 'aggressive' ||
      canonicalAction === 'defensive'
      ? legalIds[0]
      : null;
  }

  let chess;
  try {
    chess = new Chess(stateView.fen);
  } catch {
    return null;
  }

  const rootMoves = chess.moves({ verbose: true }).filter((m) => legalSet.has(moveToUci(m)));
  if (rootMoves.length === 0) {
    return canonicalAction === 'tactical' ||
      canonicalAction === 'aggressive' ||
      canonicalAction === 'defensive'
      ? legalIds[0]
      : null;
  }

  const turnColor = chess.turn();
  const oppColor = turnColor === 'w' ? 'b' : 'w';
  const startRank = turnColor === 'w' ? '1' : '8';
  const hasIsAttacked = typeof chess.isAttacked === 'function';
  const baseLevel =
    typeof level === 'number' || typeof level === 'string'
      ? level
      : level && typeof level === 'object'
        ? (level.intelligence ?? level.level ?? 3)
        : 3;

  switch (canonicalAction) {
    case 'checkmate': {
      const subset = rootMoves.filter((m) => m.san.endsWith('#'));
      return selectBestSubsetMove(chess, stateView, subset, baseLevel, 'aggressive');
    }
    case 'evade_check': {
      if (!isInCheck(chess)) return null;
      const moveOnlyLegal = legalActions.filter((a) => !isDrawClaimActionId(extractActionId(a)));
      return chooseTacticalMove(
        stateView,
        moveOnlyLegal.length > 0 ? moveOnlyLegal : legalActions,
        {
          level: baseLevel,
          style: 'defensive',
        }
      );
    }
    case 'promote': {
      const subset = rootMoves.filter((m) => Boolean(m.promotion));
      return selectBestSubsetMove(chess, stateView, subset, baseLevel, 'aggressive');
    }
    case 'winning_capture': {
      const subset = rootMoves.filter((m) => {
        if (!m.captured) return false;
        const victimPts = PIECE_POINTS[m.captured] || 1;
        const attackerPts = PIECE_POINTS[m.piece] || 1;
        const defended = hasIsAttacked ? chess.isAttacked(m.to, oppColor) : true;
        return victimPts >= attackerPts || !defended || Boolean(m.promotion);
      });
      return selectBestSubsetMove(chess, stateView, subset, baseLevel, 'balanced');
    }
    case 'capture': {
      const subset = rootMoves.filter((m) => Boolean(m.captured));
      return selectBestSubsetMove(chess, stateView, subset, baseLevel, 'aggressive');
    }
    case 'check': {
      const subset = rootMoves.filter((m) => m.san.endsWith('+') || m.san.endsWith('#'));
      return selectBestSubsetMove(chess, stateView, subset, baseLevel, 'aggressive');
    }
    case 'castle': {
      const subset = rootMoves.filter((m) => m.flags.includes('k') || m.flags.includes('q'));
      return selectBestSubsetMove(chess, stateView, subset, baseLevel, 'defensive');
    }
    case 'center': {
      let subset = rootMoves.filter((m) => CENTER_SQUARES.has(m.to));
      if (subset.length === 0) {
        subset = rootMoves.filter((m) => EXTENDED_CENTER.has(m.to));
      }
      return selectBestSubsetMove(chess, stateView, subset, baseLevel, 'balanced');
    }
    case 'develop': {
      let subset = rootMoves.filter(
        (m) => (m.piece === 'n' || m.piece === 'b') && m.from[1] === startRank
      );
      if (subset.length === 0) {
        subset = rootMoves.filter((m) => m.flags.includes('k') || m.flags.includes('q'));
      }
      if (subset.length === 0) {
        subset = rootMoves.filter(
          (m) => m.piece === 'r' && 'cdef'.includes(m.to[0]) && !'cdef'.includes(m.from[0])
        );
      }
      return selectBestSubsetMove(chess, stateView, subset, baseLevel, 'balanced');
    }
    case 'pawn_push': {
      let subset = rootMoves.filter((m) => m.piece === 'p' && !m.captured);
      if (subset.length === 0) {
        subset = rootMoves.filter((m) => m.piece === 'p');
      }
      return selectBestSubsetMove(chess, stateView, subset, baseLevel, 'balanced');
    }
    case 'quiet': {
      const subset = rootMoves.filter((m) => !m.captured);
      return selectBestSubsetMove(chess, stateView, subset, baseLevel, 'defensive');
    }
    case 'aggressive':
      return chooseTacticalMove(stateView, legalActions, {
        level: baseLevel,
        style: 'aggressive',
      });
    case 'defensive':
      return chooseTacticalMove(stateView, legalActions, {
        level: baseLevel,
        style: 'defensive',
      });
    case 'tactical':
      return chooseTacticalMove(stateView, legalActions, {
        level: baseLevel,
        style: 'balanced',
      });
    default:
      return null;
  }
}

const ACTION_SPECS = [
  {
    id: 'checkmate',
    name: 'checkmate',
    label: '一步将死',
    kind: 'semantic',
    fallbackAllowed: false,
    aliases: ['一步将死', '将死', '杀棋', '一步杀', '绝杀', 'mate', 'mate_in_one'],
    description: '若存在一步将死着法，立即执行将死',
    match: (action) => Boolean(action && (action.isCheckmate || action.tags?.includes('checkmate'))),
    select: (view, legal, level) => selectSemanticAction('checkmate', view, legal, level),
  },
  {
    id: 'evade_check',
    name: 'evade_check',
    label: '安全解将',
    kind: 'semantic',
    fallbackAllowed: false,
    aliases: ['安全解将', '解将', '应将', '避将', '躲将', 'escape_check', 'evade'],
    description: '处于被将军状态时，以防守战术选出最优解将着法',
    match: (action, view) => Boolean(view?.inCheck && action && action.kind === 'move'),
    select: (view, legal, level) => selectSemanticAction('evade_check', view, legal, level),
  },
  {
    id: 'promote',
    name: 'promote',
    label: '兵升变',
    kind: 'semantic',
    fallbackAllowed: false,
    aliases: ['兵升变', '升变', '变后', 'promotion'],
    description: '优先执行战术最优的兵升变着法',
    match: (action) => Boolean(action && (action.isPromotion || action.tags?.includes('promote'))),
    select: (view, legal, level) => selectSemanticAction('promote', view, legal, level),
  },
  {
    id: 'winning_capture',
    name: 'winning_capture',
    label: '有利吃子',
    kind: 'semantic',
    fallbackAllowed: false,
    aliases: ['有利吃子', '白吃', '赚子', '优势兑子', 'good_capture'],
    description: '选择赚子、等值兑子或吃无保护子的最优吃子着法',
    match: (action) => Boolean(action && (action.isCapture || action.tags?.includes('capture'))),
    select: (view, legal, level) => selectSemanticAction('winning_capture', view, legal, level),
  },
  {
    id: 'capture',
    name: 'capture',
    label: '吃子',
    kind: 'semantic',
    fallbackAllowed: true,
    aliases: ['吃子', '兑子', '提子', '吃掉', 'take', 'eat'],
    description: '在所有合法吃子中选择战术最优的一步',
    match: (action) => Boolean(action && (action.isCapture || action.tags?.includes('capture'))),
    select: (view, legal, level) => selectSemanticAction('capture', view, legal, level),
  },
  {
    id: 'check',
    name: 'check',
    label: '将军',
    kind: 'semantic',
    fallbackAllowed: true,
    aliases: ['将军', '叫将', '照将', '抽将', 'give_check'],
    description: '在合法将军着法中选择最安全有力的一步',
    match: (action) =>
      Boolean(action && (action.isCheck || action.isCheckmate || action.tags?.includes('check'))),
    select: (view, legal, level) => selectSemanticAction('check', view, legal, level),
  },
  {
    id: 'castle',
    name: 'castle',
    label: '王车易位',
    kind: 'semantic',
    fallbackAllowed: false,
    aliases: ['王车易位', '易位', '短易位', '长易位', 'castling'],
    description: '执行合法的王翼或后翼王车易位保护己王',
    match: (action) => Boolean(action && (action.isCastle || action.tags?.includes('castle'))),
    select: (view, legal, level) => selectSemanticAction('castle', view, legal, level),
  },
  {
    id: 'center',
    name: 'center',
    label: '争夺中心',
    kind: 'semantic',
    fallbackAllowed: true,
    aliases: ['争夺中心', '占中心', '控中心', '中心着法', '中心控制', 'control_center'],
    description: '优先走子占据或控制中心四格（d4/d5/e4/e5）及扩展中心',
    match: (action) =>
      Boolean(
        action &&
          (CENTER_SQUARES.has(action.to) ||
            EXTENDED_CENTER.has(action.to) ||
            action.tags?.includes('center'))
      ),
    select: (view, legal, level) => selectSemanticAction('center', view, legal, level),
  },
  {
    id: 'develop',
    name: 'develop',
    label: '出子展开',
    kind: 'semantic',
    fallbackAllowed: true,
    aliases: ['出子展开', '出子', '子力展开', '快速出子', '开发子力', 'development'],
    description: '优先出动底线马象、完成易位或将车调至中心开放线',
    match: (action) =>
      Boolean(
        action &&
          (action.tags?.includes('develop') ||
            action.isCastle ||
            ((action.piece === 'n' || action.piece === 'b') &&
              (action.from?.[1] === '1' || action.from?.[1] === '8')))
      ),
    select: (view, legal, level) => selectSemanticAction('develop', view, legal, level),
  },
  {
    id: 'pawn_push',
    name: 'pawn_push',
    label: '推兵推进',
    kind: 'semantic',
    fallbackAllowed: true,
    aliases: ['推兵推进', '推兵', '挺兵', '进兵', '冲兵', 'push_pawn'],
    description: '推进己方兵（含重置五十步时钟与推进通路兵）',
    match: (action) => Boolean(action && (action.piece === 'p' || action.tags?.includes('pawn_push'))),
    select: (view, legal, level) => selectSemanticAction('pawn_push', view, legal, level),
  },
  {
    id: 'quiet',
    name: 'quiet',
    label: '稳健调子',
    kind: 'semantic',
    fallbackAllowed: true,
    aliases: ['稳健调子', '调子', '非吃子', '静着', 'positional'],
    description: '优先选择非吃子的局面改善与子力调整着法',
    match: (action) => Boolean(action && action.kind === 'move' && !action.isCapture),
    select: (view, legal, level) => selectSemanticAction('quiet', view, legal, level),
  },
  {
    id: 'claim_draw',
    name: 'claim_draw',
    label: '申诉和棋',
    kind: 'exact',
    fallbackAllowed: false,
    aliases: ['申诉和棋', '和棋', '提和', '申请和棋', 'draw', 'claimDraw'],
    description: '在满足三次重复或五十步规则（当前局面或声明下一着）时主动申诉和棋',
    match: (action) => isDrawClaimActionId(extractActionId(action)),
    select: (view, legal, level) => selectSemanticAction('claim_draw', view, legal, level),
  },
  {
    id: 'aggressive',
    name: 'aggressive',
    label: '积极进攻',
    kind: 'semantic',
    fallbackAllowed: true,
    aliases: ['积极进攻', '进攻', '强攻', '激进', 'attack', 'attacking'],
    description: '采用激进战术权重搜索，偏重进攻、通路兵与积极兑子，不轻易提和',
    match: (action) => Boolean(action && action.kind === 'move'),
    select: (view, legal, level) => selectSemanticAction('aggressive', view, legal, level),
  },
  {
    id: 'defensive',
    name: 'defensive',
    label: '稳健防守',
    kind: 'semantic',
    fallbackAllowed: true,
    aliases: ['稳健防守', '防守', '稳健', '保守', '安全着法', '避险', '避让', '退子', 'safe', 'solid', 'defend', 'retreat'],
    description: '采用稳健防守权重搜索，注重王安全、避让受攻大子与局面扎实',
    match: (action) => Boolean(action && action.kind === 'move'),
    select: (view, legal, level) => selectSemanticAction('defensive', view, legal, level),
  },
  {
    id: 'tactical',
    name: 'tactical',
    label: '战术最优',
    kind: 'semantic',
    fallbackAllowed: true,
    aliases: ['战术最优', '最佳着法', '最优着法', '均衡', '默认', '默认兜底', '自动', 'best', 'balanced', 'default', 'bot', 'auto'],
    description: '使用内置均衡战术搜索引擎选择当前局面最优合法着法（不依赖具体棋格槽位）',
    match: () => true,
    select: (view, legal, level) => selectSemanticAction('tactical', view, legal, level),
  },
];

const ACTION_ALIAS_MAP = {};
const ACTION_NORMALIZED_LOOKUP = new Map();
for (const spec of ACTION_SPECS) {
  ACTION_NORMALIZED_LOOKUP.set(spec.id, spec.id);
  ACTION_NORMALIZED_LOOKUP.set(normalizeLookupKey(spec.id), spec.id);
  for (const alias of spec.aliases) {
    ACTION_ALIAS_MAP[alias] = spec.id;
    ACTION_NORMALIZED_LOOKUP.set(alias, spec.id);
    ACTION_NORMALIZED_LOOKUP.set(normalizeLookupKey(alias), spec.id);
  }
}

export function resolveActionName(raw) {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (ACTION_NORMALIZED_LOOKUP.has(trimmed)) {
    return ACTION_NORMALIZED_LOOKUP.get(trimmed);
  }
  const norm = normalizeLookupKey(trimmed);
  return ACTION_NORMALIZED_LOOKUP.get(norm) ?? null;
}

function parseResolverArgs(arg1, arg2, arg3, arg4) {
  let view = null;
  let legalActions = null;
  let actionName = null;
  let options = {};

  const assign = (val) => {
    if (val === undefined || val === null) return;
    if (typeof val === 'string') {
      if (actionName === null) actionName = val;
      else if (options.level === undefined) options.level = val;
    } else if (typeof val === 'number') {
      if (options.level === undefined) options.level = val;
    } else if (Array.isArray(val)) {
      if (legalActions === null) legalActions = val;
    } else if (typeof val === 'object') {
      if (
        view === null &&
        ('fen' in val || 'board' in val || 'kind' in val || 'perspectiveColor' in val)
      ) {
        view = val;
      } else {
        options = { ...options, ...val };
        if (actionName === null && typeof val.action === 'string') actionName = val.action;
        if (actionName === null && typeof val.actionId === 'string') actionName = val.actionId;
        if (actionName === null && typeof val.id === 'string') actionName = val.id;
        if (actionName === null && typeof val.fallback === 'string') actionName = val.fallback;
        if (legalActions === null && Array.isArray(val.legal)) legalActions = val.legal;
        if (legalActions === null && Array.isArray(val.legalActions)) legalActions = val.legalActions;
        if (view === null && val.view && typeof val.view === 'object') view = val.view;
      }
    }
  };

  assign(arg1);
  assign(arg2);
  assign(arg3);
  assign(arg4);

  return { view, legalActions, actionName, options };
}

export function resolveBotAction(arg1, arg2, arg3, arg4) {
  const { view, legalActions, actionName, options } = parseResolverArgs(arg1, arg2, arg3, arg4);
  if (!Array.isArray(legalActions) || legalActions.length === 0) {
    return null;
  }
  const legalIds = legalActions.map(extractActionId).filter(Boolean);
  if (legalIds.length === 0) {
    return null;
  }
  const legalSet = new Set(legalIds);
  const rawName = typeof actionName === 'string' ? actionName.trim() : '';

  if (rawName && legalSet.has(rawName)) {
    return rawName;
  }

  const canonical = resolveActionName(rawName);
  if (canonical) {
    const picked = selectSemanticAction(canonical, view, legalActions, options.level ?? 3);
    if (picked && legalSet.has(picked)) {
      return picked;
    }
  }

  if (options.allowFallback === true) {
    return resolveBotFallback(view, legalActions, options.fallback ?? 'tactical', options);
  }

  return null;
}

export function resolveBotFallback(arg1, arg2, arg3, arg4) {
  const { view, legalActions, actionName, options } = parseResolverArgs(arg1, arg2, arg3, arg4);
  if (!Array.isArray(legalActions) || legalActions.length === 0) {
    return null;
  }
  const legalIds = legalActions.map(extractActionId).filter(Boolean);
  if (legalIds.length === 0) {
    return null;
  }
  const legalSet = new Set(legalIds);
  const level = options.level ?? 3;

  if (actionName) {
    const resolved = resolveBotAction(view, legalActions, actionName, {
      ...options,
      allowFallback: false,
    });
    if (resolved && legalSet.has(resolved)) {
      return resolved;
    }
  }

  // Slot-independent meaningful tactical fallback (never blindly stuck on legal[0])
  try {
    const tactical = chooseTacticalMove(view, legalActions, level);
    if (tactical && legalSet.has(tactical)) {
      return tactical;
    }
  } catch {
    // Fall through to deterministic safe fallback
  }

  return legalIds[0];
}

function compareConditionValue(actual, op, expected) {
  if (typeof actual !== 'number' || !Number.isFinite(actual)) return false;
  if (typeof expected !== 'number' || !Number.isFinite(expected)) return false;
  switch (String(op || '==').trim().toLowerCase()) {
    case '==':
    case '===':
    case '=':
    case 'eq':
      return actual === expected;
    case '!=':
    case '!==':
    case 'ne':
    case 'neq':
      return actual !== expected;
    case '>':
    case 'gt':
      return actual > expected;
    case '>=':
    case 'gte':
      return actual >= expected;
    case '<':
    case 'lt':
      return actual < expected;
    case '<=':
    case 'lte':
      return actual <= expected;
    default:
      return false;
  }
}

function evaluateRuleCondition(cond, signalDict) {
  if (!cond || typeof cond !== 'object') return false;
  const rawSignal = cond.signal ?? cond.metric ?? cond.key ?? cond.field;
  const canonical = resolveSignalName(rawSignal);
  if (!canonical || !(canonical in signalDict)) return false;
  const actual = signalDict[canonical];
  const expected = Number(cond.value);
  return compareConditionValue(actual, cond.op ?? cond.operator ?? '>=', expected);
}

function ruleMatches(rule, signalDict) {
  const clause = rule.when ?? rule.if ?? rule.conditions ?? rule.condition;
  if (clause === undefined || clause === null) return true;

  if (Array.isArray(clause)) {
    const limit = Math.min(clause.length, 16);
    for (let i = 0; i < limit; i += 1) {
      if (!evaluateRuleCondition(clause[i], signalDict)) return false;
    }
    return true;
  }

  if (typeof clause === 'object') {
    if (Object.hasOwn(clause, 'all') && Array.isArray(clause.all)) {
      const limit = Math.min(clause.all.length, 16);
      if (limit === 0) return false;
      for (let i = 0; i < limit; i += 1) {
        if (!evaluateRuleCondition(clause.all[i], signalDict)) return false;
      }
      return true;
    }
    if ('signal' in clause || 'metric' in clause || 'key' in clause || 'field' in clause) {
      return evaluateRuleCondition(clause, signalDict);
    }
    const entries = Object.entries(clause).slice(0, 16);
    for (let i = 0; i < entries.length; i += 1) {
      const [rawKey, spec] = entries[i];
      const canonical = resolveSignalName(rawKey);
      if (!canonical || !(canonical in signalDict)) return false;
      const actual = signalDict[canonical];
      if (typeof spec === 'number') {
        if (actual !== spec) return false;
      } else if (spec && typeof spec === 'object') {
        const ops = Object.entries(spec);
        for (let j = 0; j < ops.length; j += 1) {
          if (!compareConditionValue(actual, ops[j][0], Number(ops[j][1]))) {
            return false;
          }
        }
      } else {
        return false;
      }
    }
    return true;
  }

  return false;
}

function chooseStrategyProfileMove(stateView, legalActions, profile) {
  const level = profile.intelligence ?? profile.level ?? 3;
  const signalDict = computeSignals(stateView, legalActions);
  const maxRuleCount = Number.isInteger(profile.intelligence)
    ? Math.min(64, Math.ceil((Math.max(1, Math.min(10, profile.intelligence)) * 64) / 10))
    : 64;

  if (Array.isArray(profile.rules) && profile.rules.length > 0) {
    const indexed = profile.rules
      .slice(0, maxRuleCount)
      .map((rule, index) => ({
        rule,
        index,
        priority: typeof rule?.priority === 'number' && Number.isFinite(rule.priority)
          ? rule.priority
          : 0,
      }))
      .sort((a, b) => (b.priority !== a.priority ? b.priority - a.priority : a.index - b.index));

    for (let i = 0; i < indexed.length; i += 1) {
      const rule = indexed[i].rule;
      if (!rule || typeof rule !== 'object') continue;
      if (!ruleMatches(rule, signalDict)) continue;
      const ruleAction = rule.action ?? rule.do ?? rule.then;
      if (typeof ruleAction !== 'string' || !ruleAction.trim()) continue;
      const resolved = resolveBotAction(stateView, legalActions, ruleAction, {
        level,
        allowFallback: false,
      });
      if (resolved) {
        return resolved;
      }
    }
  }

  if (typeof profile.action === 'string' && profile.action.trim()) {
    const direct = resolveBotAction(stateView, legalActions, profile.action, {
      level,
      allowFallback: false,
    });
    if (direct) {
      return direct;
    }
  }

  const fallbackName =
    typeof profile.fallback === 'string' && profile.fallback.trim()
      ? profile.fallback
      : typeof profile.style === 'string' && profile.style.trim()
        ? profile.style
        : 'tactical';

  return resolveBotFallback(stateView, legalActions, fallbackName, { level });
}

export function chooseBotMove(stateView, legalActions, level = 3) {
  if (!Array.isArray(legalActions) || legalActions.length === 0) {
    throw new Error('没有可执行的合法动作');
  }
  if (
    level &&
    typeof level === 'object' &&
    (Array.isArray(level.rules) ||
      typeof level.fallback === 'string' ||
      typeof level.action === 'string')
  ) {
    return chooseStrategyProfileMove(stateView, legalActions, level);
  }
  return chooseTacticalMove(stateView, legalActions, level);
}

const FALLBACK_ACTION_IDS = ACTION_SPECS.filter((a) => a.fallbackAllowed).map((a) => a.id);
const SIGNAL_IDS = SIGNAL_SPECS.map((s) => s.id);
const ACTION_IDS = ACTION_SPECS.map((a) => a.id);
const SIGNAL_LABELS = Object.fromEntries(SIGNAL_SPECS.map((s) => [s.id, s.label]));
const ACTION_LABELS = Object.fromEntries(ACTION_SPECS.map((a) => [a.id, a.label]));
const SIGNAL_DESCRIPTIONS = Object.fromEntries(SIGNAL_SPECS.map((s) => [s.id, s.description]));
const ACTION_DESCRIPTIONS = Object.fromEntries(ACTION_SPECS.map((a) => [a.id, a.description]));

export const CHESS_BOT_TEMPLATE = Object.freeze({
  version: 1,
  game: 'chess',
  name: '国际象棋战术策略模板',
  intelligence: 5,
  fallback: 'tactical',
  rules: Object.freeze([
    Object.freeze({
      when: Object.freeze({ signal: 'canCheckmate', op: 'eq', value: 1 }),
      action: 'checkmate',
    }),
    Object.freeze({
      when: Object.freeze({ signal: 'inCheck', op: 'eq', value: 1 }),
      action: 'evade_check',
    }),
    Object.freeze({
      when: Object.freeze({
        all: Object.freeze([
          Object.freeze({ signal: 'canClaimDraw', op: 'eq', value: 1 }),
          Object.freeze({ signal: 'materialAdvantage', op: 'lte', value: -3 }),
        ]),
      }),
      action: 'claim_draw',
    }),
    Object.freeze({
      when: Object.freeze({ signal: 'canPromote', op: 'eq', value: 1 }),
      action: 'promote',
    }),
    Object.freeze({
      when: Object.freeze({ signal: 'attackedValue', op: 'gte', value: 5 }),
      action: 'defensive',
    }),
    Object.freeze({
      when: Object.freeze({ signal: 'canWinningCapture', op: 'eq', value: 1 }),
      action: 'winning_capture',
    }),
    Object.freeze({
      when: Object.freeze({
        all: Object.freeze([
          Object.freeze({ signal: 'canCastle', op: 'eq', value: 1 }),
          Object.freeze({ signal: 'isOpening', op: 'eq', value: 1 }),
        ]),
      }),
      action: 'castle',
    }),
    Object.freeze({
      when: Object.freeze({
        all: Object.freeze([
          Object.freeze({ signal: 'isOpening', op: 'eq', value: 1 }),
          Object.freeze({ signal: 'developmentMoveCount', op: 'gte', value: 1 }),
        ]),
      }),
      action: 'develop',
    }),
  ]),
});

export const CHESS_BOT_CONTRACT = {
  version: '1.0.0',
  game: 'chess',
  signals: SIGNAL_IDS,
  actions: ACTION_IDS,
  signalLabels: SIGNAL_LABELS,
  actionLabels: ACTION_LABELS,
  signalDescriptions: SIGNAL_DESCRIPTIONS,
  actionDescriptions: ACTION_DESCRIPTIONS,
  signalAliases: SIGNAL_ALIAS_MAP,
  actionAliases: ACTION_ALIAS_MAP,
  aliases: {
    signals: SIGNAL_ALIAS_MAP,
    actions: ACTION_ALIAS_MAP,
  },
  signalSpecs: SIGNAL_SPECS,
  actionSpecs: ACTION_SPECS,
  defaultFallback: 'tactical',
  fallbacks: FALLBACK_ACTION_IDS,
  fallbackActions: FALLBACK_ACTION_IDS,
  allowAnyLegalSlot: true,
  template: CHESS_BOT_TEMPLATE,
  extractSignals: computeSignals,
  computeSignals,
  resolveSignalName,
  resolveActionName,
  resolveAction: resolveBotAction,
  selectAction: resolveBotAction,
  resolveFallback: resolveBotFallback,
};

export const botContract = CHESS_BOT_CONTRACT;

function resolveEvalBudget(budget) {
  let maxDepth = 2;
  let quiescenceDepth = 4;
  let nodeBudget = 2400;

  if (typeof budget === 'number' && Number.isFinite(budget) && budget > 0) {
    if (budget <= 5) {
      maxDepth = Math.max(1, Math.min(4, Math.floor(budget)));
      quiescenceDepth = maxDepth === 1 ? 2 : 4;
      nodeBudget = maxDepth === 1 ? 600 : maxDepth === 2 ? 2200 : maxDepth === 3 ? 5000 : 10000;
    } else {
      nodeBudget = Math.max(200, Math.min(15000, Math.floor(budget)));
      maxDepth = nodeBudget >= 5500 ? 3 : nodeBudget >= 1000 ? 2 : 1;
      quiescenceDepth = nodeBudget >= 1000 ? 4 : 2;
    }
  } else if (budget && typeof budget === 'object') {
    if (budget.level !== undefined) {
      const cfg = resolveLevelConfig(budget.level);
      maxDepth = Math.min(3, cfg.maxDepth);
      quiescenceDepth = cfg.quiescenceDepth;
      nodeBudget = cfg.nodeBudget;
    }
    if (Number.isInteger(budget.depth) && budget.depth >= 1 && budget.depth <= 4) {
      maxDepth = budget.depth;
    }
    const rawNodes = budget.nodes ?? budget.nodeBudget ?? budget.samples;
    if (Number.isInteger(rawNodes) && rawNodes >= 100) {
      nodeBudget = Math.min(15000, rawNodes);
    }
  }

  return { maxDepth, quiescenceDepth, nodeBudget };
}

function buildFallbackEvaluation() {
  return {
    metric: 'expectedScore',
    calibrated: false,
    evaluatorVersion: EVALUATOR_VERSION,
    version: EVALUATOR_VERSION,
    evaluator: EVALUATOR_VERSION,
    samples: 0,
    depth: 0,
    values: {},
    centipawns: {},
    bestAction: null,
    bestValue: null,
  };
}

export function evaluateActions(view, actionList, budget = undefined) {
  const values = {};
  const centipawns = {};

  if (!view || typeof view.fen !== 'string' || !Array.isArray(actionList) || actionList.length === 0) {
    return buildFallbackEvaluation();
  }

  let chess;
  try {
    chess = new Chess(view.fen);
  } catch {
    return buildFallbackEvaluation();
  }

  const { maxDepth, quiescenceDepth, nodeBudget } = resolveEvalBudget(budget);
  const weights = resolveStyleWeights('balanced');
  const verboseByUci = new Map(chess.moves({ verbose: true }).map((m) => [moveToUci(m), m]));

  const ctx = {
    nodes: 0,
    nodeBudget,
    quiescenceDepth,
    weights,
    tt: new Map(),
    pathCounts: buildInitialPathCounts(view, chess),
    canAbort: false,
    aborted: false,
    ignoreDrawClaims: false,
  };

  const perActionBudget = Math.max(80, Math.floor(nodeBudget / Math.max(1, actionList.length)));
  const actionIds = actionList.map(extractActionId).filter(Boolean);

  // Depth 1 baseline for every action, then deepen up to maxDepth within budget
  const bestScores = new Map();
  let completedDepth = 0;

  for (let depth = 1; depth <= maxDepth; depth += 1) {
    const iterScores = new Map();
    let iterAborted = false;

    for (let i = 0; i < actionIds.length; i += 1) {
      const id = actionIds[i];
      if (isDrawClaimActionId(id)) {
        ctx.nodes += 1;
        iterScores.set(id, 0);
        continue;
      }
      const m = verboseByUci.get(id);
      if (!m) continue;

      if (m.san.endsWith('#')) {
        ctx.nodes += 1;
        iterScores.set(id, SCORE_MATE - 1);
        continue;
      }

      ctx.canAbort = depth > 1;
      ctx.aborted = false;
      const savedBudget = ctx.nodeBudget;
      if (depth > 1) {
        ctx.nodeBudget = Math.min(nodeBudget, ctx.nodes + perActionBudget * 2);
      }

      chess.move(toMoveInput(m));
      const childMeta = getKeyAndHalfmove(chess);
      const prevCount = ctx.pathCounts.get(childMeta.key) || 0;
      ctx.pathCounts.set(childMeta.key, prevCount + 1);

      const score = -negamax(chess, depth - 1, -SCORE_INF, SCORE_INF, 1, ctx);

      if (prevCount === 0) ctx.pathCounts.delete(childMeta.key);
      else ctx.pathCounts.set(childMeta.key, prevCount);
      chess.undo();
      ctx.nodeBudget = savedBudget;

      if (ctx.aborted) {
        iterAborted = true;
        break;
      }
      iterScores.set(id, score);
    }

    if (!iterAborted) {
      completedDepth = depth;
      for (const [k, v] of iterScores.entries()) {
        bestScores.set(k, v);
      }
      if (ctx.nodes >= nodeBudget) {
        break;
      }
    } else {
      break;
    }
  }

  let bestAction = null;
  let bestScore = -SCORE_INF;

  for (let i = 0; i < actionIds.length; i += 1) {
    const id = actionIds[i];
    if (!bestScores.has(id)) continue;
    const cp = bestScores.get(id);
    const val = isDrawClaimActionId(id) ? 0.5 : scoreToExpected(cp);
    values[id] = val;
    centipawns[id] = Math.round(cp);
    if (bestAction === null || cp > bestScore || (cp === bestScore && id < bestAction)) {
      bestScore = cp;
      bestAction = id;
    }
  }

  return {
    metric: 'expectedScore',
    calibrated: false,
    evaluatorVersion: EVALUATOR_VERSION,
    version: EVALUATOR_VERSION,
    evaluator: EVALUATOR_VERSION,
    samples: ctx.nodes,
    depth: completedDepth,
    values,
    centipawns,
    bestAction,
    bestValue: bestAction !== null ? values[bestAction] : null,
  };
}
