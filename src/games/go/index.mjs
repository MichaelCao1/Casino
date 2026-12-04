// 19x19 Two-Player Chinese Area-Scoring Go Game Plugin (Node 24 native ESM / browser-compatible).
// Rules: Chinese area scoring, komi 7.5 (configurable via publicOptions), captures,
// suicide prohibition, positional superko, double pass -> dead-stone marking ->
// mutual agreement or resume play.

import {
  DEFAULT_BOARD_SIZE,
  DEFAULT_KOMI,
  MAX_BOARD_SIZE,
  MIN_BOARD_SIZE,
  analyzeGroups,
  cellsToFlat,
  cellsToMatrix,
  computeBoardHash,
  computeGroupHashes,
  encodeBoard,
  evaluatePlayAt,
  findSimpleKoPoint,
  fromCoord,
  getCoordsMeta,
  getStarPoints,
  idxToCoord,
  scoreChineseArea,
  toCoord,
} from './board.mjs';
import {
  EVALUATOR_VERSION,
  bot,
  botContract,
  evaluate,
  signals,
} from './bot.mjs';

export const id = 'go';
export const title = '围棋';
export const category = 'board';
export const minSeats = 2;
export const maxSeats = 2;
export const rulesVersion = 'chinese-area-19x19-v1';
export const publicOptions = ['boardSize', 'komi', 'randomFirst'];

function buildRuleSummary({
  boardSize = DEFAULT_BOARD_SIZE,
  komi = DEFAULT_KOMI,
  randomFirst = false,
} = {}) {
  let komiText;
  if (komi === 7.5) komiText = '黑贴 7.5 目（3¾ 子）';
  else if (komi === 0) komiText = '不贴目（0 目）';
  else if (komi > 0) komiText = `黑贴 ${komi} 目`;
  else komiText = `白贴 ${Math.abs(komi)} 目`;

  let drawText;
  if (Number.isInteger(komi)) {
    drawText = '整数贴目同分判和';
  } else if (
    Math.abs(komi * 2 - Math.round(komi * 2)) < 1e-9 &&
    Math.abs(Math.round(komi * 2)) % 2 === 1
  ) {
    drawText = '半目贴目无和棋（自定义整数贴目同分判和）';
  } else {
    drawText = '非整数贴目无和棋（自定义整数贴目同分判和）';
  }

  return {
    rulesVersion,
    seats: 2,
    boardSize,
    scoring: '中国数子规则（活子 + 围空）',
    komi,
    komiText,
    suicide: '禁自杀（提子优先于自杀判定）',
    repetition: '全同再现禁止（Positional Superko）',
    endgame: '双方连续停着进入死子点目，整块标死子；双方确认计分，有争议可恢复行棋',
    draw: drawText,
    seating: randomFirst
      ? '开局由独立 seats 随机流抽签决定执黑先手'
      : '默认 0 号位执黑先行，1 号位执白（可选 randomFirst 抽签）',
    summary: `${boardSize}路双人中国数子规则，${komiText}；提子优先、禁自杀、全同再现禁止（超级劫）；双停进入死子点目，双方确认计分，有争议可恢复行棋。`,
  };
}

export const ruleSummary = Object.freeze(buildRuleSummary());

const PUBLIC_OPTIONS_SET = new Set(publicOptions);
const RECENT_MOVES_LIMIT = 24;

function assertValidState(state) {
  if (!state || typeof state !== 'object' || !Array.isArray(state.cells)) {
    throw new TypeError('无效的围棋状态对象');
  }
  const size = state.boardSize;
  if (!Number.isInteger(size) || size < MIN_BOARD_SIZE || size > MAX_BOARD_SIZE) {
    throw new RangeError('无效的棋盘路数');
  }
  if (state.cells.length !== size * size) {
    throw new RangeError('棋盘状态数组长度与路数不匹配');
  }
}

function seatColorLabel(state, seat) {
  return seat === state.blackSeat ? '黑方' : '白方';
}

function formatScoreSummary(sc) {
  return {
    komi: sc.komi,
    blackSeat: sc.blackSeat,
    whiteSeat: sc.whiteSeat,
    blackStones: sc.blackStones,
    blackTerritory: sc.blackTerritory,
    blackArea: sc.blackArea,
    whiteStones: sc.whiteStones,
    whiteTerritory: sc.whiteTerritory,
    whiteArea: sc.whiteArea,
    neutralPoints: sc.neutralPoints,
    deadCounts: [...sc.deadCounts],
    scores: [...sc.scores],
    blackScore: sc.blackScore,
    whiteScore: sc.whiteScore,
    diff: sc.diff,
    margin: sc.margin,
    blackZi: sc.blackZi,
  };
}

function cloneOutcome(out) {
  if (!out) return null;
  const copy = {
    winners: [...out.winners],
    scores: [...out.scores],
    reason: out.reason,
  };
  if (out.detail) {
    copy.detail = {
      ...out.detail,
      ...(Array.isArray(out.detail.deadCounts) ? { deadCounts: [...out.detail.deadCounts] } : {}),
      ...(Array.isArray(out.detail.scores) ? { scores: [...out.detail.scores] } : {}),
    };
  }
  return copy;
}

function appendRecent(recentMoves, entry) {
  const next = recentMoves.length >= RECENT_MOVES_LIMIT
    ? recentMoves.slice(recentMoves.length - RECENT_MOVES_LIMIT + 1)
    : recentMoves.slice();
  next.push(entry);
  return next;
}

function deadCoordsToIndices(deadStones, size) {
  const indices = [];
  if (!Array.isArray(deadStones)) return indices;
  for (let i = 0; i < deadStones.length; i++) {
    const parsed = fromCoord(deadStones[i], size);
    if (parsed) indices.push(parsed.idx);
  }
  return indices;
}

function buildStatusMessage(state) {
  if (state.phase === 'finished' && state.outcome) {
    return state.outcome.reason;
  }
  const actorLabel = `${seatColorLabel(state, state.turn)}（座位 ${state.turn}）`;
  if (state.phase === 'scoring') {
    const opp = 1 - state.turn;
    if (state.agreements[opp]) {
      return `死子点目阶段：对方已确认当前死子，请${actorLabel}确认计分、修改死子或恢复行棋`;
    }
    return `死子点目阶段：请${actorLabel}标记死子、确认结算或恢复行棋`;
  }
  if (state.consecutivePasses === 1) {
    return `对手已停着，轮到${actorLabel}落子或停着进入死子点目`;
  }
  return `轮到${actorLabel}落子`;
}

export function create({ seats, rng, options } = {}) {
  if (seats !== 2) {
    throw new RangeError(`围棋仅支持 2 个座位，收到: ${String(seats)}`);
  }

  let opts = {};
  if (options !== undefined && options !== null) {
    if (typeof options !== 'object' || Array.isArray(options)) {
      throw new TypeError('options 必须为普通对象');
    }
    for (const key of Object.keys(options)) {
      if (!PUBLIC_OPTIONS_SET.has(key)) {
        throw new RangeError(`不支持的公开配置项: ${key}`);
      }
    }
    opts = options;
  }

  const boardSize = opts.boardSize === undefined ? DEFAULT_BOARD_SIZE : opts.boardSize;
  if (!Number.isInteger(boardSize) || boardSize < MIN_BOARD_SIZE || boardSize > MAX_BOARD_SIZE) {
    throw new RangeError(`boardSize 必须为 ${MIN_BOARD_SIZE} 至 ${MAX_BOARD_SIZE} 的整数`);
  }

  const komi = opts.komi === undefined ? DEFAULT_KOMI : opts.komi;
  if (typeof komi !== 'number' || !Number.isFinite(komi) || komi < -50 || komi > 50) {
    throw new RangeError('komi 必须为 -50 至 50 之间的有限数值');
  }

  const randomFirst = opts.randomFirst === undefined ? false : opts.randomFirst;
  if (typeof randomFirst !== 'boolean') {
    throw new TypeError('randomFirst 必须为布尔值');
  }

  let blackSeat = 0;
  let whiteSeat = 1;
  if (randomFirst) {
    const seatRng = rng && typeof rng.forDomain === 'function'
      ? rng.forDomain('seats')
      : rng;
    if (seatRng && typeof seatRng.int === 'function') {
      blackSeat = seatRng.int(2);
    } else if (seatRng && typeof seatRng.shuffle === 'function') {
      const order = seatRng.shuffle([0, 1]);
      blackSeat = Array.isArray(order) ? order[0] : undefined;
    } else {
      throw new TypeError('启用 randomFirst 时必须提供包含 int 或 shuffle 方法的 rng');
    }
    if (blackSeat !== 0 && blackSeat !== 1) {
      throw new RangeError('rng 返回了无效的先手座位号');
    }
    whiteSeat = 1 - blackSeat;
  }

  const cells = new Array(boardSize * boardSize).fill(null);
  const { hi, lo, key } = computeBoardHash(cells);
  const initialEncoded = encodeBoard(cells);

  return {
    game: id,
    rulesVersion,
    seats: 2,
    boardSize,
    komi,
    randomFirst,
    blackSeat,
    whiteSeat,
    cells,
    boardHashHi: hi,
    boardHashLo: lo,
    positionMap: { [key]: [initialEncoded] },
    phase: 'play',
    turn: blackSeat,
    ply: 0,
    moveCount: 0,
    consecutivePasses: 0,
    captures: [0, 0],
    lastMove: null,
    koPoint: null,
    deadStones: [],
    agreements: [false, false],
    scoringRevision: 0,
    resumeCount: 0,
    recentMoves: [],
    outcome: null,
  };
}

export function observe(state, seat) {
  assertValidState(state);
  if (seat !== null && seat !== 0 && seat !== 1) {
    throw new RangeError(`无效观察座位号: ${String(seat)}`);
  }

  const size = state.boardSize;
  const board = cellsToMatrix(state.cells, size);
  const deadBoard = Array.from({ length: size }, () => new Array(size).fill(false));
  const deadIndices = deadCoordsToIndices(state.deadStones, size);
  for (let i = 0; i < deadIndices.length; i++) {
    const idx = deadIndices[i];
    const r = (idx / size) | 0;
    const c = idx - r * size;
    deadBoard[r][c] = true;
  }

  const flat = cellsToFlat(state.cells);
  const sc = scoreChineseArea(flat, size, {
    blackSeat: state.blackSeat,
    whiteSeat: state.whiteSeat,
    komi: state.komi,
    deadIndices,
  });

  return {
    kind: 'go',
    rulesVersion: state.rulesVersion,
    ruleSummary: buildRuleSummary({
      boardSize: size,
      komi: state.komi,
      randomFirst: Boolean(state.randomFirst),
    }),
    boardSize: size,
    komi: state.komi,
    viewer: seat,
    seat,
    blackSeat: state.blackSeat,
    whiteSeat: state.whiteSeat,
    seatColors: {
      [state.blackSeat]: 'black',
      [state.whiteSeat]: 'white',
    },
    board,
    phase: state.phase,
    turn: state.phase === 'finished' ? null : state.turn,
    ply: state.ply,
    moveCount: state.moveCount,
    consecutivePasses: state.consecutivePasses,
    captures: [...state.captures],
    lastMove: state.lastMove ? { ...state.lastMove } : null,
    koPoint: state.koPoint ? { ...state.koPoint } : null,
    deadStones: [...state.deadStones],
    deadBoard,
    agreements: [...state.agreements],
    scoringRevision: state.scoringRevision,
    resumeCount: state.resumeCount,
    scoreEstimate: formatScoreSummary(sc),
    starPoints: getStarPoints(size),
    coords: getCoordsMeta(size),
    recentMoves: state.recentMoves.map((m) => ({ ...m })),
    outcome: cloneOutcome(state.outcome),
    message: buildStatusMessage(state),
  };
}

export function actors(state) {
  assertValidState(state);
  if (state.phase === 'finished' || state.outcome !== null) {
    return [];
  }
  return [state.turn];
}

export function legal(state, seat) {
  assertValidState(state);
  if (state.phase === 'finished' || state.outcome !== null) {
    return [];
  }
  if (seat !== state.turn) {
    return [];
  }

  const size = state.boardSize;
  const flat = cellsToFlat(state.cells);
  const groupData = analyzeGroups(flat, size);
  const actions = [];

  if (state.phase === 'play') {
    const groupHashes = computeGroupHashes(groupData.groups);
    for (let r = 0; r < size; r++) {
      const base = r * size;
      for (let c = 0; c < size; c++) {
        const idx = base + c;
        if (flat[idx] >= 0) continue;
        const evalRes = evaluatePlayAt(
          flat,
          size,
          seat,
          idx,
          groupData,
          groupHashes,
          state.boardHashHi,
          state.boardHashLo,
          state.positionMap
        );
        if (evalRes.legal) {
          const coord = toCoord(r, c, size);
          actions.push({
            id: `play:${coord}`,
            type: 'play',
            action: 'play',
            row: r,
            col: c,
            coord,
            label: `落子 ${coord}`,
          });
        }
      }
    }

    actions.push({
      id: 'pass',
      type: 'pass',
      action: 'pass',
      row: null,
      col: null,
      coord: null,
      label: '停着（虚手）',
    });

    actions.push({
      id: 'resign',
      type: 'resign',
      action: 'resign',
      row: null,
      col: null,
      coord: null,
      label: '认输',
    });

    return actions;
  }

  if (state.phase === 'scoring') {
    const opp = 1 - seat;
    actions.push({
      id: 'agree_score',
      type: 'agree_score',
      action: 'agree_score',
      row: null,
      col: null,
      coord: null,
      label: state.agreements[opp] ? '同意死子并终局计分' : '确认当前死子标记',
    });

    actions.push({
      id: 'resume_play',
      type: 'resume_play',
      action: 'resume_play',
      row: null,
      col: null,
      coord: null,
      label: '死活有争议，恢复行棋',
    });

    const deadSet = new Set(state.deadStones);
    const { groupId, groups } = groupData;

    for (let r = 0; r < size; r++) {
      const base = r * size;
      for (let c = 0; c < size; c++) {
        const idx = base + c;
        if (flat[idx] < 0) continue;
        const coord = toCoord(r, c, size);
        const grp = groups[groupId[idx]];
        const groupAnchor = idxToCoord(grp.anchor, size);
        const isDead = deadSet.has(coord);
        if (!isDead) {
          actions.push({
            id: `mark_dead:${coord}`,
            type: 'mark_dead',
            action: 'mark_dead',
            row: r,
            col: c,
            coord,
            groupAnchor,
            groupSize: grp.stones.length,
            stoneSeat: grp.seat,
            label: `标记死子 ${coord}`,
          });
        } else {
          actions.push({
            id: `unmark_dead:${coord}`,
            type: 'unmark_dead',
            action: 'unmark_dead',
            row: r,
            col: c,
            coord,
            groupAnchor,
            groupSize: grp.stones.length,
            stoneSeat: grp.seat,
            label: `取消死子 ${coord}`,
          });
        }
      }
    }

    return actions;
  }

  return [];
}

export function apply(state, seat, actionId) {
  assertValidState(state);
  if (state.phase === 'finished' || state.outcome !== null) {
    throw new Error('对局已结束，不能再执行动作');
  }
  if (seat !== 0 && seat !== 1) {
    throw new RangeError(`无效座位号: ${String(seat)}`);
  }
  if (seat !== state.turn) {
    throw new Error(`当前轮到座位 ${state.turn} 行动，座位 ${seat} 不能提交动作`);
  }
  if (typeof actionId !== 'string' || actionId.length === 0) {
    throw new TypeError('actionId 必须为非空字符串');
  }

  const size = state.boardSize;
  const opp = 1 - seat;
  const nextPly = state.ply + 1;

  // --- Play Phase ---
  if (state.phase === 'play') {
    if (actionId === 'resign') {
      const loserLabel = seatColorLabel(state, seat);
      const winnerLabel = seatColorLabel(state, opp);
      const scores = [opp === 0 ? 1 : 0, opp === 1 ? 1 : 0];
      const reason = `${loserLabel}认输，${winnerLabel}中盘胜`;
      const record = {
        ply: nextPly,
        moveNumber: state.moveCount + 1,
        seat,
        type: 'resign',
        actionId: 'resign',
        coord: null,
        row: null,
        col: null,
        captured: 0,
      };
      return {
        ...state,
        phase: 'finished',
        ply: nextPly,
        koPoint: null,
        lastMove: record,
        recentMoves: appendRecent(state.recentMoves, record),
        outcome: {
          winners: [opp],
          scores,
          reason,
          detail: {
            method: 'resign',
            resignedSeat: seat,
            komi: state.komi,
          },
        },
      };
    }

    if (actionId === 'pass') {
      const nextPasses = state.consecutivePasses + 1;
      const nextMoveCount = state.moveCount + 1;
      const record = {
        ply: nextPly,
        moveNumber: nextMoveCount,
        seat,
        type: 'pass',
        actionId: 'pass',
        coord: null,
        row: null,
        col: null,
        captured: 0,
      };

      if (nextPasses >= 2) {
        return {
          ...state,
          phase: 'scoring',
          turn: opp,
          ply: nextPly,
          moveCount: nextMoveCount,
          consecutivePasses: 2,
          koPoint: null,
          deadStones: [],
          agreements: [false, false],
          scoringRevision: 0,
          lastMove: record,
          recentMoves: appendRecent(state.recentMoves, record),
        };
      }

      return {
        ...state,
        turn: opp,
        ply: nextPly,
        moveCount: nextMoveCount,
        consecutivePasses: nextPasses,
        koPoint: null,
        lastMove: record,
        recentMoves: appendRecent(state.recentMoves, record),
      };
    }

    if (actionId.startsWith('play:')) {
      const coord = actionId.slice(5);
      const parsed = fromCoord(coord, size);
      if (!parsed || toCoord(parsed.row, parsed.col, size) !== coord) {
        throw new Error(`非法落子坐标: ${actionId}`);
      }

      const flat = cellsToFlat(state.cells);
      const groupData = analyzeGroups(flat, size);
      const groupHashes = computeGroupHashes(groupData.groups);
      const evalRes = evaluatePlayAt(
        flat,
        size,
        seat,
        parsed.idx,
        groupData,
        groupHashes,
        state.boardHashHi,
        state.boardHashLo,
        state.positionMap
      );

      if (!evalRes.legal) {
        if (evalRes.reason === 'occupied') {
          throw new Error(`非法着法（${coord}）：该交叉点已有棋子`);
        }
        if (evalRes.reason === 'suicide') {
          throw new Error(`非法着法（${coord}）：禁着点，不允许自杀着`);
        }
        if (evalRes.reason === 'superko') {
          throw new Error(`非法着法（${coord}）：违反全同再现禁止（劫/超级劫）`);
        }
        throw new Error(`非法着法: ${actionId}`);
      }

      const nextCells = state.cells.slice();
      nextCells[parsed.idx] = seat;
      for (let i = 0; i < evalRes.capturedStones.length; i++) {
        nextCells[evalRes.capturedStones[i]] = null;
      }

      const nextCaptures = [...state.captures];
      nextCaptures[seat] += evalRes.capturedStones.length;

      const nextEncoded = encodeBoard(nextCells);
      const nextPositionMap = { ...state.positionMap };
      const prevBucket = nextPositionMap[evalRes.nextKey];
      nextPositionMap[evalRes.nextKey] = prevBucket ? [...prevBucket, nextEncoded] : [nextEncoded];

      const nextFlat = cellsToFlat(nextCells);
      const koPoint = findSimpleKoPoint(size, seat, parsed.idx, evalRes.capturedStones, nextFlat);
      const nextMoveCount = state.moveCount + 1;

      const record = {
        ply: nextPly,
        moveNumber: nextMoveCount,
        seat,
        type: 'play',
        actionId,
        coord,
        row: parsed.row,
        col: parsed.col,
        captured: evalRes.capturedStones.length,
      };

      return {
        ...state,
        cells: nextCells,
        boardHashHi: evalRes.nextHi,
        boardHashLo: evalRes.nextLo,
        positionMap: nextPositionMap,
        turn: opp,
        ply: nextPly,
        moveCount: nextMoveCount,
        consecutivePasses: 0,
        captures: nextCaptures,
        lastMove: record,
        koPoint,
        recentMoves: appendRecent(state.recentMoves, record),
      };
    }

    throw new Error(`行棋阶段不支持的动作: ${actionId}`);
  }

  // --- Scoring Phase (Dead-Stone Marking & Agreement / Resume) ---
  if (state.phase === 'scoring') {
    if (actionId === 'resume_play') {
      const record = {
        ply: nextPly,
        moveNumber: state.moveCount,
        seat,
        type: 'resume_play',
        actionId: 'resume_play',
        coord: null,
        row: null,
        col: null,
        captured: 0,
      };
      return {
        ...state,
        phase: 'play',
        turn: seat,
        ply: nextPly,
        consecutivePasses: 0,
        koPoint: null,
        deadStones: [],
        agreements: [false, false],
        scoringRevision: 0,
        resumeCount: state.resumeCount + 1,
        lastMove: record,
        recentMoves: appendRecent(state.recentMoves, record),
      };
    }

    if (actionId === 'agree_score') {
      const nextAgreements = [...state.agreements];
      nextAgreements[seat] = true;
      const record = {
        ply: nextPly,
        moveNumber: state.moveCount,
        seat,
        type: 'agree_score',
        actionId: 'agree_score',
        coord: null,
        row: null,
        col: null,
        captured: 0,
      };

      if (nextAgreements[0] && nextAgreements[1]) {
        const deadIndices = deadCoordsToIndices(state.deadStones, size);
        const sc = scoreChineseArea(cellsToFlat(state.cells), size, {
          blackSeat: state.blackSeat,
          whiteSeat: state.whiteSeat,
          komi: state.komi,
          deadIndices,
        });

        let reason;
        if (sc.diff === 0) {
          reason = `中国规则数子结算：黑 ${sc.blackArea} 子，白 ${sc.whiteArea} 子（贴 ${sc.komi} 目），双方和棋`;
        } else if (sc.diff > 0) {
          reason = `中国规则数子结算：黑 ${sc.blackArea} 子，白 ${sc.whiteArea} 子（贴 ${sc.komi} 目），黑胜 ${sc.margin} 目（${sc.blackZi} 子）`;
        } else {
          reason = `中国规则数子结算：黑 ${sc.blackArea} 子，白 ${sc.whiteArea} 子（贴 ${sc.komi} 目），白胜 ${sc.margin} 目（${Math.abs(sc.blackZi)} 子）`;
        }

        return {
          ...state,
          phase: 'finished',
          ply: nextPly,
          agreements: nextAgreements,
          lastMove: record,
          recentMoves: appendRecent(state.recentMoves, record),
          outcome: {
            winners: sc.winners,
            scores: sc.scores,
            reason,
            detail: formatScoreSummary(sc),
          },
        };
      }

      return {
        ...state,
        turn: opp,
        ply: nextPly,
        agreements: nextAgreements,
        lastMove: record,
        recentMoves: appendRecent(state.recentMoves, record),
      };
    }

    if (actionId.startsWith('mark_dead:') || actionId.startsWith('unmark_dead:')) {
      const isMark = actionId.startsWith('mark_dead:');
      const coord = actionId.slice(isMark ? 10 : 12);
      const parsed = fromCoord(coord, size);
      if (!parsed || toCoord(parsed.row, parsed.col, size) !== coord) {
        throw new Error(`非法死子标记坐标: ${actionId}`);
      }
      if (state.cells[parsed.idx] === null) {
        throw new Error(`空交叉点（${coord}）不能标记死子`);
      }

      const deadSet = new Set(state.deadStones);
      if (isMark && deadSet.has(coord)) {
        throw new Error(`棋块（${coord}）已被标记为死子`);
      }
      if (!isMark && !deadSet.has(coord)) {
        throw new Error(`棋块（${coord}）当前未被标记为死子`);
      }

      const flat = cellsToFlat(state.cells);
      const groupData = analyzeGroups(flat, size);
      const grp = groupData.groups[groupData.groupId[parsed.idx]];
      for (let i = 0; i < grp.stones.length; i++) {
        const sCoord = idxToCoord(grp.stones[i], size);
        if (isMark) deadSet.add(sCoord);
        else deadSet.delete(sCoord);
      }

      const nextDeadStones = Array.from(deadSet).sort((a, b) => {
        const pa = fromCoord(a, size);
        const pb = fromCoord(b, size);
        return pa.idx - pb.idx;
      });

      const record = {
        ply: nextPly,
        moveNumber: state.moveCount,
        seat,
        type: isMark ? 'mark_dead' : 'unmark_dead',
        actionId,
        coord,
        row: parsed.row,
        col: parsed.col,
        groupSize: grp.stones.length,
        captured: 0,
      };

      return {
        ...state,
        turn: seat,
        ply: nextPly,
        deadStones: nextDeadStones,
        agreements: [false, false],
        scoringRevision: state.scoringRevision + 1,
        lastMove: record,
        recentMoves: appendRecent(state.recentMoves, record),
      };
    }

    throw new Error(`点目阶段不支持的动作: ${actionId}`);
  }

  throw new Error(`未知阶段: ${String(state.phase)}`);
}

export function outcome(state) {
  assertValidState(state);
  if (state.phase !== 'finished' || !state.outcome) {
    return null;
  }
  return cloneOutcome(state.outcome);
}

export function resolveAction(state, seat, input) {
  const legalList = legal(state, seat);
  if (legalList.length === 0) {
    throw new Error('当前无合法动作可解析');
  }

  const byId = new Map(legalList.map((a) => [a.id, a]));
  const size = state.boardSize;

  if (typeof input === 'string') {
    const trimmed = input.trim();
    if (byId.has(trimmed)) return byId.get(trimmed);
    const upper = trimmed.toUpperCase();
    if (byId.has(`play:${upper}`)) return byId.get(`play:${upper}`);
    if (trimmed === '停着' || trimmed === '虚手') {
      if (byId.has('pass')) return byId.get('pass');
    }
    if (trimmed === '认输') {
      if (byId.has('resign')) return byId.get('resign');
    }
    if (trimmed === '确认' || trimmed === 'agree') {
      if (byId.has('agree_score')) return byId.get('agree_score');
    }
    if (trimmed === '恢复' || trimmed === 'resume') {
      if (byId.has('resume_play')) return byId.get('resume_play');
    }
    throw new Error(`无法解析合法动作: ${input}`);
  }

  if (input && typeof input === 'object') {
    if (typeof input.id === 'string' && byId.has(input.id)) {
      return byId.get(input.id);
    }
    if (typeof input.actionId === 'string' && byId.has(input.actionId)) {
      return byId.get(input.actionId);
    }
    if (typeof input.type === 'string' && byId.has(input.type)) {
      return byId.get(input.type);
    }

    let coord = null;
    if (typeof input.coord === 'string') {
      const parsed = fromCoord(input.coord.trim().toUpperCase(), size);
      if (parsed) coord = toCoord(parsed.row, parsed.col, size);
    } else if (Number.isInteger(input.row) && Number.isInteger(input.col)) {
      if (input.row >= 0 && input.row < size && input.col >= 0 && input.col < size) {
        coord = toCoord(input.row, input.col, size);
      }
    }

    if (coord) {
      if (input.type === 'play' && byId.has(`play:${coord}`)) return byId.get(`play:${coord}`);
      if (input.type === 'mark_dead' && byId.has(`mark_dead:${coord}`)) return byId.get(`mark_dead:${coord}`);
      if (input.type === 'unmark_dead' && byId.has(`unmark_dead:${coord}`)) return byId.get(`unmark_dead:${coord}`);
      if (byId.has(`play:${coord}`)) return byId.get(`play:${coord}`);
      if (byId.has(`mark_dead:${coord}`)) return byId.get(`mark_dead:${coord}`);
      if (byId.has(`unmark_dead:${coord}`)) return byId.get(`unmark_dead:${coord}`);
    }
  }

  throw new Error('无法将输入解析为当前合法围棋动作');
}

export { bot, botContract, signals, evaluate, EVALUATOR_VERSION };

export default {
  id,
  title,
  category,
  minSeats,
  maxSeats,
  rulesVersion,
  publicOptions,
  ruleSummary,
  botContract,
  create,
  observe,
  actors,
  legal,
  apply,
  outcome,
  bot,
  signals,
  evaluate,
  resolveAction,
};
