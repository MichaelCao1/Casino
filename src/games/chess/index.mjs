import * as chessModule from './vendor/chess.mjs';
import {
  CHESS_BOT_TEMPLATE,
  EVALUATOR_VERSION,
  LEGACY_NAMED_LEVELS,
  NUMERIC_LEVEL_BUDGETS,
  botContract,
  chooseBotMove,
  computeLegalSemanticTagMap,
  computeSignals,
  evaluateActions,
  resolveLevelConfig,
} from './bot.mjs';

export {
  botContract,
  CHESS_BOT_TEMPLATE,
  EVALUATOR_VERSION,
  LEGACY_NAMED_LEVELS,
  NUMERIC_LEVEL_BUDGETS,
  resolveLevelConfig,
};

const Chess = chessModule.Chess ?? chessModule.default?.Chess ?? chessModule.default;
if (typeof Chess !== 'function') {
  throw new Error('无法从 ./vendor/chess.mjs 加载 Chess 构造函数');
}

export const RULES_VERSION = '1.0.0';
export const RULE_ID = 'chess-fide-standard';
export const INITIAL_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
export const CLAIM_DRAW_ACTION_ID = 'claim_draw';
export const CLAIM_DRAW_MOVE_PREFIX = 'claim_draw:';
export const PUBLIC_OPTIONS = Object.freeze(['randomFirst', 'randomColors', 'whiteSeat']);

const UCI_MOVE_RE = /^[a-h][1-8][a-h][1-8][qrbn]?$/;

export const ruleSummary = Object.freeze({
  ruleId: RULE_ID,
  rulesVersion: RULES_VERSION,
  standard: 'FIDE Laws of Chess (2023)',
  seats: 2,
  seating: '默认 0 号席执白先行、1 号席执黑；支持 whiteSeat 换先与 randomFirst（seats 随机流）抽签先手',
  specialMoves: '完整校验王车易位（含禁止穿越/落入/脱离受攻格）、吃过路兵（含横向牵制与次手过期）与四子种兵升变',
  drawClaims: '支持 FIDE 第 9.2 条三次重复与第 9.3 条五十步规则，涵盖当前局面申诉（claim_draw）与声明下一着申诉（claim_draw:<uci>）',
  automaticDraws: '支持逼和、子力不足、五次重复（9.6.1）与七十五回合（9.6.2），将死优先于和棋判定',
  scoring: '胜 1 / 和 0.5 / 负 0',
  summary: '标准双人国际象棋（FIDE 2023）：含易位、吃过路兵、升变、将死优先，以及当前局面/声明下一着三次重复与五十步和棋申诉、五次重复与七十五回合自动和棋。',
});

export function makeClaimDrawMoveActionId(uci) {
  if (typeof uci !== 'string' || !UCI_MOVE_RE.test(uci)) {
    throw new Error(`无效的 UCI 着法编号: ${String(uci)}`);
  }
  return `${CLAIM_DRAW_MOVE_PREFIX}${uci}`;
}

export function parseClaimDrawActionId(actionId) {
  if (actionId === CLAIM_DRAW_ACTION_ID) {
    return { mode: 'current', moveId: null };
  }
  if (typeof actionId === 'string' && actionId.startsWith(CLAIM_DRAW_MOVE_PREFIX)) {
    const moveId = actionId.slice(CLAIM_DRAW_MOVE_PREFIX.length);
    if (!UCI_MOVE_RE.test(moveId)) {
      return { mode: 'invalid', moveId };
    }
    return { mode: 'intended_move', moveId };
  }
  return null;
}

const FILES = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'];
const RANKS = ['8', '7', '6', '5', '4', '3', '2', '1'];

const PIECE_NAMES_ZH = {
  p: '兵',
  n: '马',
  b: '象',
  r: '车',
  q: '后',
  k: '王',
};

const PIECE_MATERIAL = {
  p: 1,
  n: 3,
  b: 3,
  r: 5,
  q: 9,
  k: 0,
};

const PIECE_SYMBOLS = {
  wp: '♙',
  wn: '♘',
  wb: '♗',
  wr: '♖',
  wq: '♕',
  wk: '♔',
  bp: '♟',
  bn: '♞',
  bb: '♝',
  br: '♜',
  bq: '♛',
  bk: '♚',
};

function isInCheck(chess) {
  return typeof chess.inCheck === 'function' ? chess.inCheck() : chess.in_check();
}

function isCheckmate(chess) {
  return typeof chess.isCheckmate === 'function' ? chess.isCheckmate() : chess.in_checkmate();
}

function isStalemate(chess) {
  return typeof chess.isStalemate === 'function' ? chess.isStalemate() : chess.in_stalemate();
}

function isInsufficientMaterial(chess) {
  return typeof chess.isInsufficientMaterial === 'function'
    ? chess.isInsufficientMaterial()
    : chess.insufficient_material();
}

export function toUci(move) {
  return `${move.from}${move.to}${move.promotion || ''}`;
}

export function parseFenMeta(fen) {
  const parts = String(fen).trim().split(/\s+/);
  const castlingStr = parts[2] || '-';
  const epSquare = parts[3] && parts[3] !== '-' ? parts[3] : null;
  const halfmoveClock = Number.parseInt(parts[4] ?? '0', 10) || 0;
  const fullmoveNumber = Number.parseInt(parts[5] ?? '1', 10) || 1;
  return {
    placement: parts[0] || '',
    turnColor: parts[1] === 'b' ? 'b' : 'w',
    castling: {
      w: {
        kingSide: castlingStr.includes('K'),
        queenSide: castlingStr.includes('Q'),
      },
      b: {
        kingSide: castlingStr.includes('k'),
        queenSide: castlingStr.includes('q'),
      },
    },
    castlingStr,
    epSquare,
    halfmoveClock,
    fullmoveNumber,
  };
}

/**
 * FIDE Art. 9.2.3 canonical position key for threefold / fivefold repetition:
 * piece placement, side to move, castling rights, and legal en passant target square.
 */
export function getPositionKey(chess, cachedVerboseMoves = null) {
  const parts = chess.fen().split(' ');
  let ep = '-';
  if (parts[3] && parts[3] !== '-') {
    const moves = cachedVerboseMoves ?? chess.moves({ verbose: true });
    if (moves.some((m) => typeof m.flags === 'string' && m.flags.includes('e'))) {
      ep = parts[3];
    }
  }
  return `${parts[0]} ${parts[1]} ${parts[2]} ${ep}`;
}

function loadChessFromFen(fen) {
  if (fen === undefined || fen === null) {
    return new Chess();
  }
  if (typeof fen !== 'string' || fen.trim() === '') {
    throw new Error('FEN 必须为非空字符串');
  }
  let chess;
  try {
    chess = new Chess(fen.trim());
  } catch (err) {
    throw new Error(`非法 FEN 局面: ${err?.message || fen}`);
  }

  // Reject illegal FEN positions where the side NOT to move is already in check.
  const turnColor = chess.turn();
  const oppColor = turnColor === 'w' ? 'b' : 'w';
  const board = chess.board();
  let oppKingSquare = null;
  for (let r = 0; r < 8 && !oppKingSquare; r += 1) {
    for (let c = 0; c < 8; c += 1) {
      const cell = board[r][c];
      if (cell && cell.color === oppColor && cell.type === 'k') {
        oppKingSquare = cell.square;
        break;
      }
    }
  }
  if (
    oppKingSquare &&
    typeof chess.isAttacked === 'function' &&
    chess.isAttacked(oppKingSquare, turnColor)
  ) {
    throw new Error('非法 FEN 局面：非行棋方的王处于被将军状态');
  }

  // Reject FENs asserting castling rights when the corresponding king or rook is missing.
  const meta = parseFenMeta(chess.fen());
  if (meta.castling.w.kingSide || meta.castling.w.queenSide) {
    const wk = chess.get('e1');
    if (!wk || wk.color !== 'w' || wk.type !== 'k') {
      throw new Error('非法 FEN 局面：白方易位权与白王位置不符');
    }
    if (meta.castling.w.kingSide) {
      const wr = chess.get('h1');
      if (!wr || wr.color !== 'w' || wr.type !== 'r') {
        throw new Error('非法 FEN 局面：白方王翼易位权缺少 h1 白车');
      }
    }
    if (meta.castling.w.queenSide) {
      const wr = chess.get('a1');
      if (!wr || wr.color !== 'w' || wr.type !== 'r') {
        throw new Error('非法 FEN 局面：白方后翼易位权缺少 a1 白车');
      }
    }
  }
  if (meta.castling.b.kingSide || meta.castling.b.queenSide) {
    const bk = chess.get('e8');
    if (!bk || bk.color !== 'b' || bk.type !== 'k') {
      throw new Error('非法 FEN 局面：黑方易位权与黑王位置不符');
    }
    if (meta.castling.b.kingSide) {
      const br = chess.get('h8');
      if (!br || br.color !== 'b' || br.type !== 'r') {
        throw new Error('非法 FEN 局面：黑方王翼易位权缺少 h8 黑车');
      }
    }
    if (meta.castling.b.queenSide) {
      const br = chess.get('a8');
      if (!br || br.color !== 'b' || br.type !== 'r') {
        throw new Error('非法 FEN 局面：黑方后翼易位权缺少 a8 黑车');
      }
    }
  }

  return chess;
}

function buildMoveLabel(move) {
  let base;
  if (move.flags.includes('k')) {
    base = '王翼易位 O-O';
  } else if (move.flags.includes('q')) {
    base = '后翼易位 O-O-O';
  } else {
    const pieceName = PIECE_NAMES_ZH[move.piece] || move.piece;
    const connector = move.captured ? '×' : '→';
    if (move.flags.includes('e')) {
      base = `吃过路兵 ${move.from}×${move.to}`;
    } else if (move.promotion) {
      const promoName = PIECE_NAMES_ZH[move.promotion] || move.promotion;
      base = `${pieceName} ${move.from}${connector}${move.to} 升变${promoName}`;
    } else {
      base = `${pieceName} ${move.from}${connector}${move.to}`;
    }
    base = `${base} (${move.san})`;
  }
  if (move.san.endsWith('#')) {
    return `${base} 将死`;
  }
  if (move.san.endsWith('+')) {
    return `${base} 将军`;
  }
  return base;
}

function buildCurrentDrawClaimLabel(threefold, fiftyMove) {
  if (threefold && fiftyMove) {
    return '申诉和棋（三次重复/五十步规则）';
  }
  if (threefold) {
    return '申诉三次重复局面和棋';
  }
  return '申诉五十步规则和棋';
}

function buildIntendedDrawClaimLabel(move, claimEntry) {
  const reasonText =
    claimEntry.threefold && claimEntry.fiftyMove
      ? '三次重复/五十步规则'
      : claimEntry.threefold
        ? '三次重复局面'
        : '五十步规则';
  return `声明 ${move.san}（${move.from}→${move.to}）并申诉${reasonText}和棋`;
}

function colorNameZh(color) {
  return color === 'w' ? '白方' : '黑方';
}

function evaluateBoardSnapshot(chess) {
  const rawBoard = chess.board();
  const board = [];
  let whiteMaterial = 0;
  let blackMaterial = 0;
  let whiteKingSquare = null;
  let blackKingSquare = null;

  for (let r = 0; r < 8; r += 1) {
    const row = [];
    for (let c = 0; c < 8; c += 1) {
      const cell = rawBoard[r][c];
      if (!cell) {
        row.push(null);
      } else {
        const code = `${cell.color}${cell.type.toUpperCase()}`;
        const symbol = PIECE_SYMBOLS[`${cell.color}${cell.type}`] || code;
        if (cell.color === 'w') {
          whiteMaterial += PIECE_MATERIAL[cell.type] || 0;
          if (cell.type === 'k') whiteKingSquare = cell.square;
        } else {
          blackMaterial += PIECE_MATERIAL[cell.type] || 0;
          if (cell.type === 'k') blackKingSquare = cell.square;
        }
        row.push({
          square: cell.square,
          type: cell.type,
          color: cell.color,
          code,
          symbol,
        });
      }
    }
    board.push(row);
  }

  return {
    board,
    material: {
      w: whiteMaterial,
      b: blackMaterial,
      diff: whiteMaterial - blackMaterial,
    },
    kingSquares: {
      w: whiteKingSquare,
      b: blackKingSquare,
    },
  };
}

function createEmptyDrawClaim() {
  return {
    available: false,
    current: false,
    intended: false,
    threefold: false,
    fiftyMove: false,
    currentThreefold: false,
    currentFiftyMove: false,
    intendedThreefold: false,
    intendedFiftyMove: false,
    reasons: [],
    currentReasons: [],
    intendedMoves: [],
  };
}

function cloneDrawClaim(dc) {
  if (!dc || typeof dc !== 'object') {
    return createEmptyDrawClaim();
  }
  return {
    available: Boolean(dc.available),
    current: Boolean(dc.current),
    intended: Boolean(dc.intended),
    threefold: Boolean(dc.threefold),
    fiftyMove: Boolean(dc.fiftyMove),
    currentThreefold: Boolean(dc.currentThreefold),
    currentFiftyMove: Boolean(dc.currentFiftyMove),
    intendedThreefold: Boolean(dc.intendedThreefold),
    intendedFiftyMove: Boolean(dc.intendedFiftyMove),
    reasons: Array.isArray(dc.reasons) ? [...dc.reasons] : [],
    currentReasons: Array.isArray(dc.currentReasons) ? [...dc.currentReasons] : [],
    intendedMoves: Array.isArray(dc.intendedMoves)
      ? dc.intendedMoves.map((m) => ({
          actionId: m.actionId,
          move: m.move,
          san: m.san,
          threefold: Boolean(m.threefold),
          fiftyMove: Boolean(m.fiftyMove),
          reasons: Array.isArray(m.reasons) ? [...m.reasons] : [],
          resultingRepetitionCount: m.resultingRepetitionCount,
          resultingHalfmoveClock: m.resultingHalfmoveClock,
        }))
      : [],
  };
}

/**
 * FIDE Laws of Chess Art. 9.2 (threefold repetition) & Art. 9.3 (fifty-move rule):
 * - Current position claims: Art. 9.2.1.2 (repetitionCount >= 3) & Art. 9.3.2 (halfmoveClock >= 100)
 * - Intended next-move claims: Art. 9.2.1.1 (declaring move producing >= 3rd occurrence)
 *   & Art. 9.3.1 (declaring move reaching >= 100 halfmoves without pawn move or capture)
 * - Precedence (Art. 5.1.1 / 9.6.2): checkmating moves immediately win and are never valid draw claims.
 */
function computeDrawClaim(
  chess,
  positionCounts,
  repetitionCount,
  halfmoveClock,
  finished,
  cachedVerboseMoves = null
) {
  if (finished) {
    return createEmptyDrawClaim();
  }

  const currentThreefold = repetitionCount >= 3;
  const currentFiftyMove = halfmoveClock >= 100;
  const currentReasons = [];
  if (currentThreefold) currentReasons.push('threefold_repetition');
  if (currentFiftyMove) currentReasons.push('fifty_move_rule');
  const current = currentThreefold || currentFiftyMove;

  const intendedMoves = [];
  const canReachFifty = halfmoveClock >= 99;
  let canReachThreefold = false;
  if (positionCounts && typeof positionCounts === 'object') {
    for (const count of Object.values(positionCounts)) {
      if (count >= 2) {
        canReachThreefold = true;
        break;
      }
    }
  }

  if (canReachFifty || canReachThreefold) {
    const moves = cachedVerboseMoves ?? chess.moves({ verbose: true });
    for (let i = 0; i < moves.length; i += 1) {
      const m = moves[i];
      // FIDE Art. 5.1.1 precedence: checkmating moves immediately win the game.
      if (m.san.endsWith('#')) {
        continue;
      }
      // Pawn moves and captures reset halfmoveClock to 0 and can never repeat a prior position.
      if (m.piece === 'p' || Boolean(m.captured)) {
        continue;
      }
      // Castling removes castling rights so it can never repeat a prior position;
      // only evaluate it when fifty-move claim is in range (castling increments halfmoveClock).
      const isCastle = m.flags.includes('k') || m.flags.includes('q');
      if (!canReachFifty && isCastle) {
        continue;
      }

      const moveInput = m.promotion
        ? { from: m.from, to: m.to, promotion: m.promotion }
        : { from: m.from, to: m.to };
      chess.move(moveInput);
      const childCheckmate = isCheckmate(chess);
      const childFen = chess.fen();
      const childMeta = parseFenMeta(childFen);
      const childKey = getPositionKey(chess);
      chess.undo();

      if (childCheckmate) {
        continue;
      }

      const resultingRepetitionCount = (positionCounts?.[childKey] || 0) + 1;
      const resultingHalfmoveClock = childMeta.halfmoveClock;
      const moveThreefold = resultingRepetitionCount >= 3;
      const moveFiftyMove = resultingHalfmoveClock >= 100;

      if (moveThreefold || moveFiftyMove) {
        const uci = toUci(m);
        const moveReasons = [];
        if (moveThreefold) moveReasons.push('threefold_repetition');
        if (moveFiftyMove) moveReasons.push('fifty_move_rule');
        intendedMoves.push({
          actionId: `${CLAIM_DRAW_MOVE_PREFIX}${uci}`,
          move: uci,
          san: m.san,
          threefold: moveThreefold,
          fiftyMove: moveFiftyMove,
          reasons: moveReasons,
          resultingRepetitionCount,
          resultingHalfmoveClock,
        });
      }
    }

    intendedMoves.sort((a, b) => (a.move < b.move ? -1 : a.move > b.move ? 1 : 0));
  }

  const intendedThreefold = intendedMoves.some((m) => m.threefold);
  const intendedFiftyMove = intendedMoves.some((m) => m.fiftyMove);
  const intended = intendedMoves.length > 0;
  const threefold = currentThreefold || intendedThreefold;
  const fiftyMove = currentFiftyMove || intendedFiftyMove;
  const reasons = [];
  if (threefold) reasons.push('threefold_repetition');
  if (fiftyMove) reasons.push('fifty_move_rule');

  return {
    available: current || intended,
    current,
    intended,
    threefold,
    fiftyMove,
    currentThreefold,
    currentFiftyMove,
    intendedThreefold,
    intendedFiftyMove,
    reasons,
    currentReasons,
    intendedMoves,
  };
}

function resolveDrawClaimForState(state, chess, verboseMoves = null) {
  if (state.outcome !== null) {
    return createEmptyDrawClaim();
  }
  if (
    state.drawClaim &&
    typeof state.drawClaim.current === 'boolean' &&
    Array.isArray(state.drawClaim.intendedMoves)
  ) {
    return state.drawClaim;
  }
  return computeDrawClaim(
    chess,
    state.positionCounts,
    state.repetitionCount,
    state.halfmoveClock,
    false,
    verboseMoves
  );
}

function computeAutomaticOutcome(chess, colorSeats, repetitionCount, halfmoveClock) {
  // FIDE Art. 9.6.2: checkmate takes precedence over 75-move rule and repetition.
  if (isCheckmate(chess)) {
    const loserColor = chess.turn();
    const winnerColor = loserColor === 'w' ? 'b' : 'w';
    const winnerSeat = colorSeats[winnerColor];
    const scores = winnerSeat === 0 ? [1, 0] : [0, 1];
    return {
      winners: [winnerSeat],
      scores,
      reason: `${colorNameZh(winnerColor)}将死获胜`,
      code: 'checkmate',
      winnerColor,
      claimedBy: null,
    };
  }
  if (isStalemate(chess)) {
    return {
      winners: [],
      scores: [0.5, 0.5],
      reason: '逼和（无合法着法）',
      code: 'stalemate',
      winnerColor: null,
      claimedBy: null,
    };
  }
  if (isInsufficientMaterial(chess)) {
    return {
      winners: [],
      scores: [0.5, 0.5],
      reason: '子力不足自动和棋',
      code: 'insufficient_material',
      winnerColor: null,
      claimedBy: null,
    };
  }
  if (repetitionCount >= 5) {
    return {
      winners: [],
      scores: [0.5, 0.5],
      reason: '五次重复局面自动和棋',
      code: 'fivefold_repetition',
      winnerColor: null,
      claimedBy: null,
    };
  }
  if (halfmoveClock >= 150) {
    return {
      winners: [],
      scores: [0.5, 0.5],
      reason: '七十五回合无吃子无兵进自动和棋',
      code: 'seventy_five_move',
      winnerColor: null,
      claimedBy: null,
    };
  }
  return null;
}

function formatLegalAction(move, { semanticTags = [] } = {}) {
  const id = toUci(move);
  const isKingCastle = move.flags.includes('k');
  const isQueenCastle = move.flags.includes('q');
  const isCheckmateMove = move.san.endsWith('#');
  const isCheckMove = move.san.endsWith('+');
  const isCastle = isKingCastle || isQueenCastle;
  const tags = ['move'];
  if (Array.isArray(semanticTags)) {
    for (let i = 0; i < semanticTags.length; i += 1) {
      const t = semanticTags[i];
      if (typeof t === 'string' && t && !tags.includes(t)) {
        tags.push(t);
      }
    }
  }
  return {
    id,
    kind: 'move',
    label: buildMoveLabel(move),
    uci: id,
    san: move.san,
    from: move.from,
    to: move.to,
    piece: move.piece,
    color: move.color,
    flags: move.flags,
    captured: move.captured || null,
    promotion: move.promotion || null,
    isCapture: Boolean(move.captured),
    isEnPassant: move.flags.includes('e'),
    isCastle,
    castleSide: isKingCastle ? 'kingside' : isQueenCastle ? 'queenside' : null,
    isPromotion: Boolean(move.promotion),
    isCheck: isCheckMove,
    isCheckmate: isCheckmateMove,
    tags,
  };
}

function validateState(state) {
  if (!state || typeof state !== 'object' || typeof state.fen !== 'string') {
    throw new Error('无效的国际象棋状态对象');
  }
}

function buildStatusMessage(state) {
  if (state.outcome) {
    return state.outcome.reason;
  }
  const actorLabel = colorNameZh(state.turnColor);
  const tags = [];
  if (state.inCheck) tags.push('被将军');
  if (state.drawClaim?.current) {
    tags.push('可申诉和棋');
  } else if (state.drawClaim?.intended) {
    tags.push('可声明着法申诉和棋');
  } else if (state.drawClaim?.available) {
    tags.push('可申诉和棋');
  }
  if (tags.length > 0) {
    return `轮到${actorLabel}行棋（${tags.join('，')}）`;
  }
  return `轮到${actorLabel}行棋`;
}

function drawWhiteSeatFromRng(rng) {
  const seatRng =
    rng && typeof rng.fork === 'function'
      ? rng.fork('seats')
      : rng && typeof rng.forDomain === 'function'
        ? rng.forDomain('seats')
        : rng;

  let whiteSeat;
  if (seatRng && typeof seatRng.int === 'function') {
    whiteSeat = seatRng.int(2);
  } else if (seatRng && typeof seatRng.shuffle === 'function') {
    const order = seatRng.shuffle([0, 1]);
    whiteSeat = Array.isArray(order) ? order[0] : undefined;
  } else {
    throw new TypeError('启用 randomFirst / randomColors 时必须提供包含 int 或 shuffle 方法的 rng');
  }

  if (whiteSeat !== 0 && whiteSeat !== 1) {
    throw new RangeError(`rng 返回了无效的先手席位: ${String(whiteSeat)}`);
  }
  return whiteSeat;
}

function create({ seats = 2, rng = null, options = {} } = {}) {
  const seatCount = Array.isArray(seats) ? seats.length : seats;
  if (!Number.isInteger(seatCount) || seatCount !== 2) {
    throw new Error(`国际象棋仅支持 2 个席位，收到: ${seats}`);
  }
  if (
    options !== null &&
    options !== undefined &&
    (typeof options !== 'object' || Array.isArray(options))
  ) {
    throw new TypeError('options 必须为对象');
  }
  const opts = options || {};

  if (opts.randomFirst !== undefined && typeof opts.randomFirst !== 'boolean') {
    throw new TypeError('options.randomFirst 必须为布尔值');
  }
  if (opts.randomColors !== undefined && typeof opts.randomColors !== 'boolean') {
    throw new TypeError('options.randomColors 必须为布尔值');
  }
  if (opts.moves !== undefined && !Array.isArray(opts.moves)) {
    throw new TypeError('options.moves 必须为数组');
  }

  let whiteSeat = 0;
  if (opts.whiteSeat !== undefined) {
    if (opts.whiteSeat !== 0 && opts.whiteSeat !== 1) {
      throw new RangeError('options.whiteSeat 必须为 0 或 1');
    }
    whiteSeat = opts.whiteSeat;
  } else if (opts.randomFirst === true || opts.randomColors === true) {
    whiteSeat = drawWhiteSeatFromRng(rng);
  }
  const blackSeat = 1 - whiteSeat;
  const seatColors = whiteSeat === 0 ? ['w', 'b'] : ['b', 'w'];
  const colorSeats = { w: whiteSeat, b: blackSeat };

  const chess = opts.fen !== undefined ? loadChessFromFen(opts.fen) : new Chess();
  const initialFen = chess.fen();
  const initialVerboseMoves = chess.moves({ verbose: true });
  const initialKey = getPositionKey(chess, initialVerboseMoves);
  const meta = parseFenMeta(initialFen);
  const initialInCheck = isInCheck(chess);
  const initialPositionCounts = { [initialKey]: 1 };
  const initialOutcome = computeAutomaticOutcome(chess, colorSeats, 1, meta.halfmoveClock);
  const drawClaim = computeDrawClaim(
    chess,
    initialPositionCounts,
    1,
    meta.halfmoveClock,
    Boolean(initialOutcome),
    initialVerboseMoves
  );

  let state = {
    version: RULES_VERSION,
    ruleId: RULE_ID,
    seats: 2,
    initialFen,
    fen: initialFen,
    seatColors,
    colorSeats,
    turnColor: meta.turnColor,
    turnSeat: initialOutcome ? null : colorSeats[meta.turnColor],
    ply: 0,
    fullmoveNumber: meta.fullmoveNumber,
    halfmoveClock: meta.halfmoveClock,
    inCheck: initialInCheck,
    moves: [],
    captured: { w: [], b: [] },
    positionCounts: initialPositionCounts,
    currentPositionKey: initialKey,
    repetitionCount: 1,
    drawClaim,
    lastAction: null,
    outcome: initialOutcome,
  };

  if (Array.isArray(opts.moves) && opts.moves.length > 0) {
    for (const moveId of opts.moves) {
      if (state.outcome) {
        throw new Error(`初始化着法序列在对局结束后仍包含多余动作: ${moveId}`);
      }
      state = apply(state, state.turnSeat, moveId);
    }
  }

  return state;
}

function observe(state, seat = null) {
  validateState(state);
  if (seat !== null && seat !== undefined && seat !== 0 && seat !== 1) {
    throw new Error(`无效的观察席位: ${seat}`);
  }
  const normalizedSeat = seat === undefined ? null : seat;
  const chess = loadChessFromFen(state.fen);
  const meta = parseFenMeta(state.fen);
  const snap = evaluateBoardSnapshot(chess);
  const checkSquare = state.inCheck ? snap.kingSquares[state.turnColor] : null;
  const verboseMoves = meta.epSquare !== null || !state.drawClaim || typeof state.drawClaim.current !== 'boolean'
    ? chess.moves({ verbose: true })
    : null;
  const hasLegalEp =
    meta.epSquare !== null &&
    verboseMoves.some((m) => typeof m.flags === 'string' && m.flags.includes('e'));
  const resolvedDrawClaim = resolveDrawClaimForState(state, chess, verboseMoves);

  return {
    kind: 'chess',
    game: 'chess',
    version: state.version,
    ruleId: state.ruleId,
    seat: normalizedSeat,
    perspectiveColor: normalizedSeat === null ? 'w' : state.seatColors[normalizedSeat],
    fen: state.fen,
    initialFen: state.initialFen,
    turn: state.outcome ? null : state.turnSeat,
    turnColor: state.turnColor,
    seatColors: [...state.seatColors],
    colorSeats: { ...state.colorSeats },
    board: snap.board,
    files: [...FILES],
    ranks: [...RANKS],
    ply: state.ply,
    fullmoveNumber: state.fullmoveNumber,
    halfmoveClock: state.halfmoveClock,
    inCheck: state.inCheck,
    checkSquare,
    castling: {
      w: { ...meta.castling.w },
      b: { ...meta.castling.b },
    },
    enPassantSquare: hasLegalEp ? meta.epSquare : null,
    captured: {
      w: [...state.captured.w],
      b: [...state.captured.b],
    },
    material: { ...snap.material },
    repetitionCount: state.repetitionCount,
    positionCounts: { ...state.positionCounts },
    drawClaim: cloneDrawClaim(resolvedDrawClaim),
    lastMove: state.lastAction ? { ...state.lastAction } : null,
    moveHistory: state.moves.map((m) => ({
      ply: m.ply,
      seat: m.seat,
      color: m.color,
      id: m.id,
      san: m.san,
      from: m.from,
      to: m.to,
      piece: m.piece,
      captured: m.captured,
      promotion: m.promotion,
      flags: m.flags,
      ...(m.claimedDraw ? { claimedDraw: true, actionId: m.actionId } : {}),
    })),
    outcome: state.outcome
      ? {
          ...state.outcome,
          winners: [...state.outcome.winners],
          scores: [...state.outcome.scores],
          ...(Array.isArray(state.outcome.claimReasons)
            ? { claimReasons: [...state.outcome.claimReasons] }
            : {}),
        }
      : null,
    message: buildStatusMessage(state),
  };
}

function actors(state) {
  validateState(state);
  if (state.outcome !== null || state.turnSeat === null) {
    return [];
  }
  return [state.turnSeat];
}

function legal(state, seat) {
  validateState(state);
  if (state.outcome !== null || seat !== state.turnSeat) {
    return [];
  }
  const chess = loadChessFromFen(state.fen);
  const verboseMoves = chess.moves({ verbose: true });
  const drawClaim = resolveDrawClaimForState(state, chess, verboseMoves);
  const semanticTagMap = computeLegalSemanticTagMap(chess, state, verboseMoves, drawClaim);
  const actions = verboseMoves.map((m) =>
    formatLegalAction(m, { semanticTags: semanticTagMap.get(toUci(m)) ?? [] })
  );
  actions.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));

  if (drawClaim.current) {
    const claimTags = ['claim_draw'];
    for (const t of semanticTagMap.get(CLAIM_DRAW_ACTION_ID) ?? []) {
      if (!claimTags.includes(t)) claimTags.push(t);
    }
    actions.push({
      id: CLAIM_DRAW_ACTION_ID,
      kind: 'claim_draw',
      claimMode: 'current',
      intendedMove: null,
      intendedSan: null,
      label: buildCurrentDrawClaimLabel(drawClaim.currentThreefold, drawClaim.currentFiftyMove),
      claimReasons: [...drawClaim.currentReasons],
      threefold: drawClaim.currentThreefold,
      fiftyMove: drawClaim.currentFiftyMove,
      tags: claimTags,
    });
  }

  if (drawClaim.intended && drawClaim.intendedMoves.length > 0) {
    const verboseByUci = new Map(verboseMoves.map((m) => [toUci(m), m]));
    for (let i = 0; i < drawClaim.intendedMoves.length; i += 1) {
      const entry = drawClaim.intendedMoves[i];
      const move = verboseByUci.get(entry.move);
      if (!move) continue;
      const intendedTags = ['claim_draw_intended'];
      for (const t of semanticTagMap.get(entry.actionId) ?? []) {
        if (!intendedTags.includes(t)) intendedTags.push(t);
      }
      actions.push({
        id: entry.actionId,
        kind: 'claim_draw',
        claimMode: 'intended_move',
        intendedMove: entry.move,
        intendedSan: entry.san,
        from: move.from,
        to: move.to,
        piece: move.piece,
        color: move.color,
        flags: move.flags,
        captured: move.captured || null,
        promotion: move.promotion || null,
        label: buildIntendedDrawClaimLabel(move, entry),
        claimReasons: [...entry.reasons],
        threefold: entry.threefold,
        fiftyMove: entry.fiftyMove,
        resultingRepetitionCount: entry.resultingRepetitionCount,
        resultingHalfmoveClock: entry.resultingHalfmoveClock,
        tags: intendedTags,
      });
    }
  }

  return actions;
}

function apply(state, seat, actionId) {
  validateState(state);
  if (state.outcome !== null) {
    throw new Error('对局已结束，无法继续提交动作');
  }
  if (seat !== state.turnSeat) {
    throw new Error(`当前未轮到席位 ${seat} 行棋（当前行动席位为 ${state.turnSeat}）`);
  }
  if (typeof actionId !== 'string' || actionId.trim() === '') {
    throw new Error('动作编号必须为非空字符串');
  }

  const moverColor = state.seatColors[seat];
  const claimSpec = parseClaimDrawActionId(actionId);

  if (claimSpec) {
    if (claimSpec.mode === 'invalid') {
      throw new Error(`无效的和棋申诉动作编号: ${actionId}`);
    }

    if (claimSpec.mode === 'current') {
      const drawClaim =
        state.drawClaim && typeof state.drawClaim.current === 'boolean'
          ? state.drawClaim
          : resolveDrawClaimForState(state, loadChessFromFen(state.fen));
      if (!drawClaim.current) {
        throw new Error('当前局面不满足三次重复或五十步规则和棋申诉条件');
      }
      const isThreefold = drawClaim.currentThreefold;
      const isFifty = drawClaim.currentFiftyMove;
      const claimReasons = [];
      if (isThreefold) claimReasons.push('threefold_repetition');
      if (isFifty) claimReasons.push('fifty_move_rule');
      const code = isThreefold ? 'threefold_repetition_claim' : 'fifty_move_claim';
      const detail =
        isThreefold && isFifty
          ? '三次重复局面与五十步规则'
          : isThreefold
            ? '三次重复局面'
            : '五十步规则';
      const reason = `${colorNameZh(moverColor)}申诉${detail}和棋`;

      return {
        ...state,
        seatColors: [...state.seatColors],
        colorSeats: { ...state.colorSeats },
        turnSeat: null,
        moves: state.moves.map((m) => ({ ...m })),
        captured: {
          w: [...state.captured.w],
          b: [...state.captured.b],
        },
        positionCounts: { ...state.positionCounts },
        drawClaim: createEmptyDrawClaim(),
        lastAction: {
          seat,
          color: moverColor,
          id: CLAIM_DRAW_ACTION_ID,
          kind: 'claim_draw',
          claimMode: 'current',
          intendedMove: null,
          intendedSan: null,
          san: null,
          from: null,
          to: null,
          piece: null,
          captured: null,
          promotion: null,
          flags: null,
          label: buildCurrentDrawClaimLabel(isThreefold, isFifty),
        },
        outcome: {
          winners: [],
          scores: [0.5, 0.5],
          reason,
          code,
          winnerColor: null,
          claimedBy: seat,
          claimMode: 'current',
          intendedMove: null,
          intendedSan: null,
          claimReasons,
        },
      };
    }

    // FIDE Art. 9.2.1.1 / 9.3.1: claim draw by declaring specific intended next move
    const intendedUci = claimSpec.moveId;
    const chess = loadChessFromFen(state.fen);
    const legalMoves = chess.moves({ verbose: true });
    const matched = legalMoves.find((m) => toUci(m) === intendedUci);
    if (!matched) {
      throw new Error(`和棋申诉声明的着法非法: ${intendedUci}`);
    }

    const moveInput = matched.promotion
      ? { from: matched.from, to: matched.to, promotion: matched.promotion }
      : { from: matched.from, to: matched.to };
    const applied = chess.move(moveInput);
    if (!applied) {
      throw new Error(`执行声明着法失败: ${intendedUci}`);
    }

    // FIDE Art. 5.1.1 / 9.6.2 precedence: checkmate immediately wins and overrides draw claims.
    if (isCheckmate(chess)) {
      throw new Error(`声明着法 ${intendedUci} 将死对手，将死优先于和棋申诉`);
    }

    const nextFen = chess.fen();
    const nextMeta = parseFenMeta(nextFen);
    const nextVerboseMoves = chess.moves({ verbose: true });
    const nextKey = getPositionKey(chess, nextVerboseMoves);
    const nextRepCount = (state.positionCounts[nextKey] || 0) + 1;
    const isThreefold = nextRepCount >= 3;
    const isFifty = nextMeta.halfmoveClock >= 100;

    if (!isThreefold && !isFifty) {
      throw new Error(`声明着法 ${intendedUci} 未达到三次重复局面或五十步规则和棋申诉条件`);
    }

    const claimReasons = [];
    if (isThreefold) claimReasons.push('threefold_repetition');
    if (isFifty) claimReasons.push('fifty_move_rule');
    const code = isThreefold ? 'threefold_repetition_claim' : 'fifty_move_claim';
    const detail =
      isThreefold && isFifty
        ? '三次重复局面与五十步规则'
        : isThreefold
          ? '三次重复局面'
          : '五十步规则';
    const reason = `${colorNameZh(moverColor)}声明着法 ${applied.san}（${intendedUci}）并申诉${detail}和棋`;

    const nextPositionCounts = {
      ...state.positionCounts,
      [nextKey]: nextRepCount,
    };
    const nextCaptured = {
      w: [...state.captured.w],
      b: [...state.captured.b],
    };
    if (applied.captured) {
      nextCaptured[moverColor].push(applied.captured);
    }

    const nextPly = state.ply + 1;
    const moveEntry = {
      ply: nextPly,
      seat,
      color: moverColor,
      id: intendedUci,
      actionId,
      from: applied.from,
      to: applied.to,
      piece: applied.piece,
      captured: applied.captured || null,
      promotion: applied.promotion || null,
      san: applied.san,
      flags: applied.flags,
      fenAfter: nextFen,
      claimedDraw: true,
    };

    return {
      version: state.version,
      ruleId: state.ruleId,
      seats: state.seats,
      initialFen: state.initialFen,
      fen: nextFen,
      seatColors: [...state.seatColors],
      colorSeats: { ...state.colorSeats },
      turnColor: nextMeta.turnColor,
      turnSeat: null,
      ply: nextPly,
      fullmoveNumber: nextMeta.fullmoveNumber,
      halfmoveClock: nextMeta.halfmoveClock,
      inCheck: isInCheck(chess),
      moves: [...state.moves.map((m) => ({ ...m })), moveEntry],
      captured: nextCaptured,
      positionCounts: nextPositionCounts,
      currentPositionKey: nextKey,
      repetitionCount: nextRepCount,
      drawClaim: createEmptyDrawClaim(),
      lastAction: {
        seat,
        color: moverColor,
        id: actionId,
        kind: 'claim_draw',
        claimMode: 'intended_move',
        intendedMove: intendedUci,
        intendedSan: applied.san,
        san: applied.san,
        from: applied.from,
        to: applied.to,
        piece: applied.piece,
        captured: applied.captured || null,
        promotion: applied.promotion || null,
        flags: applied.flags,
        label: buildIntendedDrawClaimLabel(applied, {
          threefold: isThreefold,
          fiftyMove: isFifty,
        }),
      },
      outcome: {
        winners: [],
        scores: [0.5, 0.5],
        reason,
        code,
        winnerColor: null,
        claimedBy: seat,
        claimMode: 'intended_move',
        intendedMove: intendedUci,
        intendedSan: applied.san,
        claimReasons,
      },
    };
  }

  const chess = loadChessFromFen(state.fen);
  const legalMoves = chess.moves({ verbose: true });
  const matched = legalMoves.find((m) => toUci(m) === actionId);
  if (!matched) {
    throw new Error(`非法国际象棋动作: ${actionId}`);
  }

  const moveInput = matched.promotion
    ? { from: matched.from, to: matched.to, promotion: matched.promotion }
    : { from: matched.from, to: matched.to };
  const applied = chess.move(moveInput);
  if (!applied) {
    throw new Error(`执行着法失败: ${actionId}`);
  }

  const nextFen = chess.fen();
  const nextMeta = parseFenMeta(nextFen);
  const nextVerboseMoves = chess.moves({ verbose: true });
  const nextKey = getPositionKey(chess, nextVerboseMoves);
  const nextRepCount = (state.positionCounts[nextKey] || 0) + 1;
  const nextPositionCounts = {
    ...state.positionCounts,
    [nextKey]: nextRepCount,
  };

  const nextCaptured = {
    w: [...state.captured.w],
    b: [...state.captured.b],
  };
  if (applied.captured) {
    nextCaptured[moverColor].push(applied.captured);
  }

  const nextPly = state.ply + 1;
  const moveEntry = {
    ply: nextPly,
    seat,
    color: moverColor,
    id: actionId,
    from: applied.from,
    to: applied.to,
    piece: applied.piece,
    captured: applied.captured || null,
    promotion: applied.promotion || null,
    san: applied.san,
    flags: applied.flags,
    fenAfter: nextFen,
  };

  const nextOutcome = computeAutomaticOutcome(
    chess,
    state.colorSeats,
    nextRepCount,
    nextMeta.halfmoveClock
  );
  const nextInCheck = isInCheck(chess);
  const nextDrawClaim = computeDrawClaim(
    chess,
    nextPositionCounts,
    nextRepCount,
    nextMeta.halfmoveClock,
    Boolean(nextOutcome),
    nextVerboseMoves
  );

  return {
    version: state.version,
    ruleId: state.ruleId,
    seats: state.seats,
    initialFen: state.initialFen,
    fen: nextFen,
    seatColors: [...state.seatColors],
    colorSeats: { ...state.colorSeats },
    turnColor: nextMeta.turnColor,
    turnSeat: nextOutcome ? null : state.colorSeats[nextMeta.turnColor],
    ply: nextPly,
    fullmoveNumber: nextMeta.fullmoveNumber,
    halfmoveClock: nextMeta.halfmoveClock,
    inCheck: nextInCheck,
    moves: [...state.moves.map((m) => ({ ...m })), moveEntry],
    captured: nextCaptured,
    positionCounts: nextPositionCounts,
    currentPositionKey: nextKey,
    repetitionCount: nextRepCount,
    drawClaim: nextDrawClaim,
    lastAction: {
      seat,
      color: moverColor,
      id: actionId,
      kind: 'move',
      san: applied.san,
      from: applied.from,
      to: applied.to,
      piece: applied.piece,
      captured: applied.captured || null,
      promotion: applied.promotion || null,
      flags: applied.flags,
      label: buildMoveLabel(applied),
    },
    outcome: nextOutcome,
  };
}

function outcome(state) {
  validateState(state);
  if (!state.outcome) {
    return null;
  }
  return {
    ...state.outcome,
    winners: [...state.outcome.winners],
    scores: [...state.outcome.scores],
    ...(Array.isArray(state.outcome.claimReasons)
      ? { claimReasons: [...state.outcome.claimReasons] }
      : {}),
  };
}

function bot(stateView, legalActions, level = 3) {
  return chooseBotMove(stateView, legalActions, level);
}

function signals(view, actionList) {
  return computeSignals(view, actionList);
}

function evaluate(view, actionList, budget) {
  return evaluateActions(view, actionList, budget);
}

const chessPlugin = {
  id: 'chess',
  title: '国际象棋',
  minSeats: 2,
  maxSeats: 2,
  version: RULES_VERSION,
  rulesVersion: RULES_VERSION,
  evaluatorVersion: EVALUATOR_VERSION,
  publicOptions: [...PUBLIC_OPTIONS],
  ruleSummary,
  create,
  observe,
  actors,
  legal,
  apply,
  outcome,
  bot,
  signals,
  evaluate,
  botContract,
};

export default chessPlugin;
