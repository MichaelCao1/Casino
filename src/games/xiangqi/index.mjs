import {
  BLACK,
  BOARD_COORDS,
  COLS,
  DEFAULT_NO_CAPTURE_LIMIT,
  GAME_CATEGORY,
  GAME_ID,
  GAME_TITLE,
  INITIAL_FEN,
  MAX_NO_CAPTURE_LIMIT,
  MIN_NO_CAPTURE_LIMIT,
  PUBLIC_OPTIONS,
  RED,
  ROWS,
  RULE_SUMMARY,
  RULES_NAME,
  RULES_VERSION,
  sideLabel,
} from './constants.mjs';
import {
  applyMoveToState,
  board90ToFen,
  board90ToViewBoard,
  buildLegalActions,
  createPositionFromFen,
  gridToBoard90,
  parseFen,
} from './rules.mjs';
import {
  EVALUATOR_VERSION,
  LEVEL_CONFIGS,
  botContract,
  chooseBotMove,
  choosePolicyAction,
  computeSignals,
  evaluateActions,
  searchBestMove,
} from './bot.mjs';

function validateState(state) {
  if (!state || typeof state !== 'object' || !Array.isArray(state.grid)) {
    throw new Error('无效的中国象棋对局状态');
  }
}

function buildStatusMessage(state) {
  if (state.outcome) {
    return state.outcome.reason;
  }
  const activeSide = state.turnSide;
  const activeSeat = state.turnSeat;
  const parts = [`轮到${sideLabel(activeSide)}（${activeSeat}号位）行棋`];
  if (state.inCheck && state.inCheck[activeSide]) {
    parts.push(`${sideLabel(activeSide)}被将军`);
  }
  if (state.longCheckWarning && state.longCheckWarning.offender === activeSide) {
    parts.push('长将警告：必须变着，否则判负');
  }
  return parts.join('；');
}

function cloneCoords() {
  return {
    rows: BOARD_COORDS.rows,
    cols: BOARD_COORDS.cols,
    files: [...BOARD_COORDS.files],
    ranks: [...BOARD_COORDS.ranks],
    redFiles: [...BOARD_COORDS.redFiles],
    blackFiles: [...BOARD_COORDS.blackFiles],
    riverAfterRow: BOARD_COORDS.riverAfterRow,
    palaces: {
      black: { ...BOARD_COORDS.palaces.black },
      red: { ...BOARD_COORDS.palaces.red },
    },
  };
}

function resolveSeatSides(randomFirst, rng) {
  if (!randomFirst) {
    return [RED, BLACK];
  }
  const hasDomains = Boolean(rng && typeof rng.forDomain === 'function');
  const seatRng = hasDomains ? rng.forDomain('seats') : rng;
  if (!seatRng || (typeof seatRng.shuffle !== 'function' && typeof seatRng.int !== 'function')) {
    throw new Error(
      hasDomains
        ? '启用 randomFirst 时 rng.forDomain("seats") 必须提供 shuffle 或 int 方法'
        : '启用 randomFirst 时必须提供合法的 rng',
    );
  }
  let order;
  if (typeof seatRng.shuffle === 'function') {
    const base = [0, 1];
    order = seatRng.shuffle(base);
    if (!Array.isArray(order) || order.length !== 2 || !order.includes(0) || !order.includes(1)) {
      throw new Error('rng.shuffle([0, 1]) 必须返回包含 0 和 1 的新数组');
    }
  } else {
    const first = seatRng.int(2);
    if (first !== 0 && first !== 1) {
      throw new Error('rng.int(2) 必须返回 0 或 1');
    }
    order = first === 0 ? [0, 1] : [1, 0];
  }

  const seatSides = [BLACK, BLACK];
  seatSides[order[0]] = RED;
  seatSides[order[1]] = BLACK;
  return seatSides;
}

const xiangqi = {
  id: GAME_ID,
  title: GAME_TITLE,
  category: GAME_CATEGORY,
  rulesVersion: RULES_VERSION,
  rulesName: RULES_NAME,
  ruleSummary: RULE_SUMMARY,
  minSeats: 2,
  maxSeats: 2,
  publicOptions: [...PUBLIC_OPTIONS],
  botContract,

  create({ seats = 2, rng, options = {} } = {}) {
    if (!Number.isInteger(seats) || seats !== 2) {
      throw new RangeError(`中国象棋仅支持 2 个席位，收到 seats=${String(seats)}`);
    }
    if (options !== undefined && options !== null && (typeof options !== 'object' || Array.isArray(options))) {
      throw new TypeError('options 必须是普通对象');
    }

    const opts = options || {};
    const randomFirst = opts.randomFirst === undefined ? false : opts.randomFirst;
    if (typeof randomFirst !== 'boolean') {
      throw new TypeError('options.randomFirst 必须是布尔值');
    }

    const noCaptureLimit =
      opts.noCaptureLimit === undefined ? DEFAULT_NO_CAPTURE_LIMIT : opts.noCaptureLimit;
    if (
      !Number.isInteger(noCaptureLimit) ||
      noCaptureLimit < MIN_NO_CAPTURE_LIMIT ||
      noCaptureLimit > MAX_NO_CAPTURE_LIMIT
    ) {
      throw new RangeError(
        `options.noCaptureLimit 必须为 ${MIN_NO_CAPTURE_LIMIT}..${MAX_NO_CAPTURE_LIMIT} 之间的整数`,
      );
    }

    const seatSides = resolveSeatSides(randomFirst, rng);
    return createPositionFromFen(INITIAL_FEN, {
      seatSides,
      noCaptureLimit,
      randomFirst,
    });
  },

  observe(state, seat = null) {
    validateState(state);
    const normalizedSeat = seat === undefined ? null : seat;
    if (normalizedSeat !== null && normalizedSeat !== 0 && normalizedSeat !== 1) {
      throw new RangeError(`无效观察席位：${String(seat)}`);
    }

    const board90 = gridToBoard90(state.grid);
    const fullMove = Math.floor(state.ply / 2) + 1;
    const fenTurn = state.turnSide || RED;

    return {
      kind: GAME_ID,
      game: GAME_ID,
      rulesVersion: state.version,
      rows: ROWS,
      cols: COLS,
      coords: cloneCoords(),
      board: board90ToViewBoard(board90),
      grid: state.grid.map((row) => [...row]),
      fen: board90ToFen(board90, fenTurn, state.noCapturePlies, fullMove),
      seat: normalizedSeat,
      perspective: normalizedSeat === null ? RED : state.seatSides[normalizedSeat],
      seatSides: [...state.seatSides],
      sideSeats: { ...state.sideSeats },
      turnSide: state.turnSide,
      turnSeat: state.turnSeat,
      ply: state.ply,
      fullMove,
      noCapturePlies: state.noCapturePlies,
      noCaptureLimit: state.options.noCaptureLimit,
      inCheck: { ...state.inCheck },
      lastMove: state.lastMove
        ? {
            ...state.lastMove,
            from: { ...state.lastMove.from },
            to: { ...state.lastMove.to },
            piece: state.lastMove.piece ? { ...state.lastMove.piece } : null,
            capture: state.lastMove.capture ? { ...state.lastMove.capture } : null,
          }
        : null,
      capturedBy: {
        red: [...state.capturedBy.red],
        black: [...state.capturedBy.black],
      },
      reversibleHistory: state.reversibleHistory.map((e) => ({ ...e })),
      positionCounts: { ...state.positionCounts },
      longCheckWarning: state.longCheckWarning ? { ...state.longCheckWarning } : null,
      terminationKind: state.terminationKind,
      outcome: state.outcome
        ? {
            winners: [...state.outcome.winners],
            scores: [...state.outcome.scores],
            reason: state.outcome.reason,
          }
        : null,
      message: buildStatusMessage(state),
    };
  },

  actors(state) {
    validateState(state);
    if (state.outcome !== null) {
      return [];
    }
    return [state.turnSeat];
  },

  legal(state, seat) {
    validateState(state);
    if (state.outcome !== null) return [];
    if (!Number.isInteger(seat) || seat !== state.turnSeat) return [];
    const board90 = gridToBoard90(state.grid);
    return buildLegalActions(board90, state.turnSide);
  },

  apply(state, seat, actionId) {
    return applyMoveToState(state, seat, actionId);
  },

  outcome(state) {
    validateState(state);
    if (state.outcome === null) return null;
    return {
      winners: [...state.outcome.winners],
      scores: [...state.outcome.scores],
      reason: state.outcome.reason,
    };
  },

  bot(stateView, legalActions, level = 2) {
    return chooseBotMove(stateView, legalActions, level);
  },

  signals(view, legalActions = []) {
    return computeSignals(view, legalActions);
  },

  evaluate(view, legalActions = [], budget) {
    return evaluateActions(view, legalActions, budget);
  },
};

export {
  BOARD_COORDS,
  EVALUATOR_VERSION,
  INITIAL_FEN,
  LEVEL_CONFIGS,
  PUBLIC_OPTIONS,
  RULE_SUMMARY,
  RULES_NAME,
  RULES_VERSION,
  botContract,
  choosePolicyAction,
  createPositionFromFen,
  parseFen,
  searchBestMove,
};

export default xiangqi;
