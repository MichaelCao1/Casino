import {
  BLACK,
  BOARD_SIZE,
  COLS,
  DEFAULT_NO_CAPTURE_LIMIT,
  PIECE_KIND,
  PIECE_VALUES,
  PST_RED,
  RED,
  idToMove,
  mirrorIdx,
  moveToId,
  opponentSide,
  sideSign,
} from './constants.mjs';
import {
  evaluateRepetitionAndLongCheck,
  findGeneral,
  generateLegalMoves,
  gridToBoard90,
  hasAttackingMaterial,
  hasCrossedRiver,
  hasAnyLegalMove,
  isInCheck,
  isSquareAttacked,
  positionKey,
} from './rules.mjs';

export const EVALUATOR_VERSION = 'xiangqi-ab-v1';

const MATE_SCORE = 30000;
const MATE_THRESHOLD = 20000;
const INF = 100000;

export const botContract = Object.freeze({
  signals: Object.freeze([
    'materialDiff',
    'myMaterial',
    'enemyMaterial',
    'inCheck',
    'canWinNow',
    'canCheck',
    'canCapture',
    'bestCaptureValue',
    'hangingValue',
    'centerControl',
    'mobility',
    'crossedSoldiers',
    'chariotCount',
    'cannonCount',
    'horseCount',
    'noCapturePlies',
    'ply',
    'longCheckRisk',
  ]),
  actions: Object.freeze([
    'best',
    'winNow',
    'captureBest',
    'deliverCheck',
    'escapeThreat',
    'controlCenter',
    'advanceSoldier',
    'developPiece',
    'quietSafe',
  ]),
  signalLabels: Object.freeze({
    materialDiff: '子力差（我方减敌方，以未过河兵为100计）',
    myMaterial: '我方总子力分（不含将/帅）',
    enemyMaterial: '敌方总子力分（不含将/帅）',
    inCheck: '我方当前是否被将军（1为是，0为否）',
    canWinNow: '是否存在一步将死或困毙着法（1为是，0为否）',
    canCheck: '是否存在可将军着法（1为是，0为否）',
    canCapture: '是否存在吃子着法（1为是，0为否）',
    bestCaptureValue: '当前合法吃子中最高目标子力价值',
    hangingValue: '我方当前受攻且高危子力总估值',
    centerControl: '中路与河口控制分差（我方减敌方）',
    mobility: '当前己方合法着法数量',
    crossedSoldiers: '我方已过河兵/卒数量',
    chariotCount: '我方剩余车数量',
    cannonCount: '我方剩余炮数量',
    horseCount: '我方剩余马数量',
    noCapturePlies: '连续无吃子半回合数',
    ply: '当前总半回合数',
    longCheckRisk: '当前是否存在长将违例风险（1为是，0为否）',
  }),
  actionLabels: Object.freeze({
    best: '战术搜索最优着法',
    winNow: '优先一步将死或困毙',
    captureBest: '优先吃高价值目标子力',
    deliverCheck: '优先将军施压（避开长将违例）',
    escapeThreat: '优先解将或护子脱险',
    controlCenter: '优先抢占中路与河口要道',
    advanceSoldier: '优先推进兵/卒过河',
    developPiece: '优先出动车马炮子力',
    quietSafe: '优先稳健不送子着法',
  }),
});

export const LEVEL_CONFIGS = Object.freeze({
  1: Object.freeze({ maxDepth: 1, qDepth: 0, maxNodes: 120, simpleEval: true }),
  2: Object.freeze({ maxDepth: 2, qDepth: 2, maxNodes: 1800, simpleEval: false }),
  3: Object.freeze({ maxDepth: 3, qDepth: 3, maxNodes: 5000, simpleEval: false }),
  4: Object.freeze({ maxDepth: 3, qDepth: 4, maxNodes: 11000, simpleEval: false }),
  5: Object.freeze({ maxDepth: 4, qDepth: 4, maxNodes: 22000, simpleEval: false }),
  6: Object.freeze({ maxDepth: 4, qDepth: 4, maxNodes: 28000, simpleEval: false }),
  7: Object.freeze({ maxDepth: 4, qDepth: 5, maxNodes: 36000, simpleEval: false }),
  8: Object.freeze({ maxDepth: 5, qDepth: 5, maxNodes: 46000, simpleEval: false }),
  9: Object.freeze({ maxDepth: 5, qDepth: 5, maxNodes: 58000, simpleEval: false }),
  10: Object.freeze({ maxDepth: 5, qDepth: 6, maxNodes: 72000, simpleEval: false }),
});

function getLevelConfig(level) {
  const num = Number.isFinite(Number(level)) ? Math.round(Number(level)) : 2;
  const clamped = Math.max(1, Math.min(10, num));
  return LEVEL_CONFIGS[clamped];
}

function pieceEffectiveValue(piece, idx) {
  const kind = Math.abs(piece);
  if (kind === PIECE_KIND.SOLDIER) {
    const row = Math.floor(idx / COLS);
    const side = piece > 0 ? RED : BLACK;
    return hasCrossedRiver(row, side) ? 200 : 100;
  }
  return PIECE_VALUES[kind] || 0;
}

function piecePst(piece, idx) {
  const kind = Math.abs(piece);
  const table = PST_RED[kind];
  if (!table) return 0;
  return piece > 0 ? table[idx] : table[mirrorIdx(idx)];
}

export function evaluateBoard(board90, perspectiveSide, simpleEval = false) {
  let redScore = 0;
  let blackScore = 0;
  let redAdvisors = 0;
  let redElephants = 0;
  let blackAdvisors = 0;
  let blackElephants = 0;
  let redHeavy = 0;
  let blackHeavy = 0;
  let totalPieces = 0;

  for (let idx = 0; idx < BOARD_SIZE; idx += 1) {
    const p = board90[idx];
    if (p === 0) continue;
    totalPieces += 1;
    const kind = Math.abs(p);
    const base = PIECE_VALUES[kind];
    const pst = simpleEval ? Math.trunc(piecePst(p, idx) * 0.5) : piecePst(p, idx);

    if (p > 0) {
      redScore += base + pst;
      if (kind === PIECE_KIND.ADVISOR) redAdvisors += 1;
      else if (kind === PIECE_KIND.ELEPHANT) redElephants += 1;
      else if (kind === PIECE_KIND.CHARIOT || kind === PIECE_KIND.CANNON) redHeavy += 1;
    } else {
      blackScore += base + pst;
      if (kind === PIECE_KIND.ADVISOR) blackAdvisors += 1;
      else if (kind === PIECE_KIND.ELEPHANT) blackElephants += 1;
      else if (kind === PIECE_KIND.CHARIOT || kind === PIECE_KIND.CANNON) blackHeavy += 1;
    }
  }

  if (!simpleEval) {
    // Cannons gain value with screens on the board; horses gain value as the board clears.
    const pieceDensity = (totalPieces - 16) / 16; // approx [-0.8, +1.0]
    for (let idx = 0; idx < BOARD_SIZE; idx += 1) {
      const p = board90[idx];
      if (p === 0) continue;
      const kind = Math.abs(p);
      if (kind === PIECE_KIND.CANNON) {
        const adj = Math.round(18 * pieceDensity);
        if (p > 0) redScore += adj;
        else blackScore += adj;
      } else if (kind === PIECE_KIND.HORSE) {
        const adj = Math.round(-16 * pieceDensity);
        if (p > 0) redScore += adj;
        else blackScore += adj;
      }
    }

    // Defensive harmony bonus when enemy retains heavy attacking pieces.
    if (blackHeavy > 0 && redAdvisors === 2 && redElephants === 2) redScore += 24;
    if (redHeavy > 0 && blackAdvisors === 2 && blackElephants === 2) blackScore += 24;

    // Central cannon pressure on opposing general file.
    const redKingIdx = findGeneral(board90, RED);
    const blackKingIdx = findGeneral(board90, BLACK);
    if (blackKingIdx !== -1) {
      const bCol = blackKingIdx % COLS;
      let blockers = 0;
      for (let r = Math.floor(blackKingIdx / COLS) + 1; r < 10; r += 1) {
        const p = board90[r * COLS + bCol];
        if (p !== 0) {
          if (p === PIECE_KIND.CANNON && blockers >= 1 && blockers <= 2) {
            redScore += blockers === 1 ? 30 : 14;
            break;
          }
          blockers += 1;
          if (blockers > 2) break;
        }
      }
    }
    if (redKingIdx !== -1) {
      const rCol = redKingIdx % COLS;
      let blockers = 0;
      for (let r = Math.floor(redKingIdx / COLS) - 1; r >= 0; r -= 1) {
        const p = board90[r * COLS + rCol];
        if (p !== 0) {
          if (p === -PIECE_KIND.CANNON && blockers >= 1 && blockers <= 2) {
            blackScore += blockers === 1 ? 30 : 14;
            break;
          }
          blockers += 1;
          if (blockers > 2) break;
        }
      }
    }

    if (isInCheck(board90, BLACK)) redScore += 24;
    if (isInCheck(board90, RED)) blackScore += 24;
  }

  return perspectiveSide === RED ? redScore - blackScore : blackScore - redScore;
}

function extractViewContext(view, legalActions = []) {
  if (!view || typeof view !== 'object') {
    throw new Error('无效状态视图');
  }
  const gridSource = Array.isArray(view.grid) ? view.grid : view.board;
  const board90 = gridToBoard90(gridSource);

  let turnSide = view.turnSide;
  if (turnSide !== RED && turnSide !== BLACK) {
    if (view.seat !== null && view.seat !== undefined && Array.isArray(view.seatSides)) {
      turnSide = view.seatSides[view.seat];
    } else if (view.perspective === RED || view.perspective === BLACK) {
      turnSide = view.perspective;
    } else if (legalActions.length > 0 && legalActions[0].piece?.side) {
      turnSide = legalActions[0].piece.side;
    } else {
      turnSide = RED;
    }
  }

  const reversibleHistory = Array.isArray(view.reversibleHistory) && view.reversibleHistory.length > 0
    ? view.reversibleHistory.map((e) => ({
        ply: e.ply ?? 0,
        key: e.key,
        moverSide: e.moverSide ?? null,
        gaveCheck: Boolean(e.gaveCheck),
      }))
    : [{ ply: view.ply ?? 0, key: positionKey(board90, turnSide), moverSide: null, gaveCheck: false }];

  const noCapturePlies = Number.isInteger(view.noCapturePlies) ? view.noCapturePlies : 0;
  const noCaptureLimit = Number.isInteger(view.noCaptureLimit)
    ? view.noCaptureLimit
    : DEFAULT_NO_CAPTURE_LIMIT;

  return {
    board90,
    turnSide,
    reversibleHistory,
    noCapturePlies,
    noCaptureLimit,
  };
}

function movePriority(move, pvMoveId) {
  let score = 0;
  if (pvMoveId && moveToId(move.from, move.to) === pvMoveId) {
    score += 50000;
  }
  if (move.captured !== 0) {
    const victimVal = PIECE_VALUES[Math.abs(move.captured)] || 0;
    const attackerVal = PIECE_VALUES[Math.abs(move.piece)] || 0;
    score += 10000 + victimVal * 10 - attackerVal;
  }
  score += piecePst(move.piece, move.to) - piecePst(move.piece, move.from);
  return score;
}

function orderMoves(moves, pvMoveId = null) {
  moves.sort((a, b) => movePriority(b, pvMoveId) - movePriority(a, pvMoveId));
  return moves;
}

const MAX_RECAPTURE_EXT = 2;

function quiesce(
  board90,
  side,
  alpha,
  beta,
  qDepth,
  ctx,
  recaptureSq = -1,
  recaptureExt = MAX_RECAPTURE_EXT,
) {
  if (ctx.nodes >= ctx.maxNodes) {
    return { score: 0, aborted: true };
  }
  ctx.nodes += 1;

  const inCheck = isInCheck(board90, side);
  const standPat = evaluateBoard(board90, side, ctx.simpleEval);

  if (!inCheck) {
    if (standPat >= beta) return { score: beta, aborted: false };
    if (standPat > alpha) alpha = standPat;
  }

  if (qDepth <= 0) {
    if (inCheck) {
      const evasions = generateLegalMoves(board90, side, { capturesOnly: false });
      if (evasions.length === 0) {
        return { score: -(MATE_SCORE - 50), aborted: false };
      }
      if (recaptureExt <= 0 || recaptureSq < 0) {
        return { score: standPat - 20, aborted: false };
      }
      const recaptures = evasions.filter((m) => m.to === recaptureSq);
      if (recaptures.length === 0) {
        return { score: standPat - 20, aborted: false };
      }
      const hasNonRecaptureEvasion = evasions.length > recaptures.length;
      let best = -INF;
      if (hasNonRecaptureEvasion) {
        best = standPat - 20;
        if (best >= beta) return { score: beta, aborted: false };
        if (best > alpha) alpha = best;
      }
      orderMoves(recaptures);
      const opp = opponentSide(side);
      const limit = Math.min(recaptures.length, 6);
      for (let i = 0; i < limit; i += 1) {
        const move = recaptures[i];
        board90[move.to] = move.piece;
        board90[move.from] = 0;
        const res = quiesce(board90, opp, -beta, -alpha, 0, ctx, move.to, recaptureExt - 1);
        board90[move.from] = move.piece;
        board90[move.to] = move.captured;

        if (res.aborted) return { score: 0, aborted: true };
        const score = -res.score;
        if (score > best) best = score;
        if (score > alpha) alpha = score;
        if (alpha >= beta) return { score: beta, aborted: false };
      }
      return { score: best, aborted: false };
    }

    if (recaptureExt <= 0 || recaptureSq < 0 || !isSquareAttacked(board90, recaptureSq, side)) {
      return { score: alpha, aborted: false };
    }
    const recaptures = generateLegalMoves(board90, side, { capturesOnly: true }).filter(
      (m) => m.to === recaptureSq,
    );
    if (recaptures.length === 0) {
      return { score: alpha, aborted: false };
    }
    orderMoves(recaptures);
    const opp = opponentSide(side);
    const limit = Math.min(recaptures.length, 6);
    let best = alpha;
    for (let i = 0; i < limit; i += 1) {
      const move = recaptures[i];
      const gain = PIECE_VALUES[Math.abs(move.captured)] + 150;
      if (standPat + gain < alpha) continue;

      board90[move.to] = move.piece;
      board90[move.from] = 0;
      const res = quiesce(board90, opp, -beta, -alpha, 0, ctx, move.to, recaptureExt - 1);
      board90[move.from] = move.piece;
      board90[move.to] = move.captured;

      if (res.aborted) return { score: 0, aborted: true };
      const score = -res.score;
      if (score > best) best = score;
      if (score > alpha) alpha = score;
      if (alpha >= beta) return { score: beta, aborted: false };
    }
    return { score: best, aborted: false };
  }

  const moves = generateLegalMoves(board90, side, { capturesOnly: !inCheck });
  if (moves.length === 0) {
    if (inCheck) {
      return { score: -(MATE_SCORE - 50), aborted: false };
    }
    return { score: alpha, aborted: false };
  }

  orderMoves(moves);
  const limit = inCheck ? Math.min(moves.length, 10) : Math.min(moves.length, 10);
  const opp = opponentSide(side);
  let best = inCheck ? -INF : alpha;

  for (let i = 0; i < limit; i += 1) {
    const move = moves[i];
    // Delta pruning for clearly hopeless captures when not in check
    if (!inCheck && move.captured !== 0) {
      const gain = PIECE_VALUES[Math.abs(move.captured)] + 150;
      if (standPat + gain < alpha) continue;
    }

    board90[move.to] = move.piece;
    board90[move.from] = 0;
    const nextRecaptureSq = move.captured !== 0 ? move.to : -1;
    const res = quiesce(
      board90,
      opp,
      -beta,
      -alpha,
      qDepth - 1,
      ctx,
      nextRecaptureSq,
      recaptureExt,
    );
    board90[move.from] = move.piece;
    board90[move.to] = move.captured;

    if (res.aborted) return { score: 0, aborted: true };
    const score = -res.score;
    if (score > best) best = score;
    if (score > alpha) alpha = score;
    if (alpha >= beta) return { score: beta, aborted: false };
  }

  return { score: best, aborted: false };
}

function negamax(
  board90,
  side,
  depth,
  alpha,
  beta,
  plyFromRoot,
  history,
  noCapturePlies,
  noCaptureLimit,
  ctx,
  lastCaptureSq = -1,
) {
  if (ctx.nodes >= ctx.maxNodes) {
    return { score: 0, aborted: true };
  }
  ctx.nodes += 1;

  if (depth <= 0) {
    if (ctx.qDepth > 0) {
      return quiesce(board90, side, alpha, beta, ctx.qDepth, ctx, lastCaptureSq, MAX_RECAPTURE_EXT);
    }
    return { score: evaluateBoard(board90, side, ctx.simpleEval), aborted: false };
  }

  const moves = generateLegalMoves(board90, side);
  if (moves.length === 0) {
    return { score: -(MATE_SCORE - plyFromRoot), aborted: false };
  }

  orderMoves(moves);
  const opp = opponentSide(side);
  let best = -INF;

  for (let i = 0; i < moves.length; i += 1) {
    const move = moves[i];
    const isCapture = move.captured !== 0;
    const nextNoCapture = isCapture ? 0 : noCapturePlies + 1;

    board90[move.to] = move.piece;
    board90[move.from] = 0;

    const oppInCheck = isInCheck(board90, opp);
    let score;
    let aborted = false;

    if ((oppInCheck || depth === 1) && !hasAnyLegalMove(board90, opp)) {
      score = MATE_SCORE - (plyFromRoot + 1);
    } else {
      const nextKey = positionKey(board90, opp);
      const entry = { ply: plyFromRoot + 1, key: nextKey, moverSide: side, gaveCheck: oppInCheck };

      let nextHistory;
      let pushed = false;
      if (isCapture) {
        nextHistory = [entry];
      } else {
        history.push(entry);
        pushed = true;
        nextHistory = history;
      }

      const rep = evaluateRepetitionAndLongCheck(nextHistory, nextKey, side);
      if (rep.terminal) {
        if (rep.terminal.winnerSide === null) {
          score = 0;
        } else if (rep.terminal.winnerSide === side) {
          score = MATE_SCORE - (plyFromRoot + 1);
        } else {
          score = -(MATE_SCORE - (plyFromRoot + 1));
        }
      } else if (nextNoCapture >= noCaptureLimit || !hasAttackingMaterial(board90)) {
        score = 0;
      } else {
        const res = negamax(
          board90,
          opp,
          depth - 1,
          -beta,
          -alpha,
          plyFromRoot + 1,
          nextHistory,
          nextNoCapture,
          noCaptureLimit,
          ctx,
          isCapture ? move.to : -1,
        );
        aborted = res.aborted;
        score = -res.score;
      }

      if (pushed) history.pop();
    }

    board90[move.from] = move.piece;
    board90[move.to] = move.captured;

    if (aborted) return { score: 0, aborted: true };
    if (score > best) best = score;
    if (score > alpha) alpha = score;
    if (alpha >= beta) break;
  }

  return { score: best, aborted: false };
}

function parseRootMoves(board90, legalActions) {
  const rootMoves = [];
  for (let i = 0; i < legalActions.length; i += 1) {
    const action = legalActions[i];
    const parsed = idToMove(action.id);
    if (!parsed) continue;
    rootMoves.push({
      id: action.id,
      action,
      from: parsed.fromIdx,
      to: parsed.toIdx,
      piece: board90[parsed.fromIdx],
      captured: board90[parsed.toIdx],
    });
  }
  return rootMoves;
}

function evaluateSingleRootMove(board90, side, move, depth, alpha, beta, history, noCapturePlies, noCaptureLimit, ctx) {
  const opp = opponentSide(side);
  const isCapture = move.captured !== 0;
  const nextNoCapture = isCapture ? 0 : noCapturePlies + 1;

  board90[move.to] = move.piece;
  board90[move.from] = 0;

  const oppInCheck = isInCheck(board90, opp);
  let score = 0;
  let exactOutcome = null; // 'win' | 'loss' | 'draw' | null
  let aborted = false;

  if (!hasAnyLegalMove(board90, opp)) {
    if (ctx.nodes >= ctx.maxNodes) {
      board90[move.from] = move.piece;
      board90[move.to] = move.captured;
      return { score: 0, exactOutcome: null, aborted: true };
    }
    ctx.nodes += 1;
    score = MATE_SCORE - 1;
    exactOutcome = 'win';
  } else {
    const nextKey = positionKey(board90, opp);
    const entry = { ply: 1, key: nextKey, moverSide: side, gaveCheck: oppInCheck };
    let nextHistory;
    let pushed = false;
    if (isCapture) {
      nextHistory = [entry];
    } else {
      history.push(entry);
      pushed = true;
      nextHistory = history;
    }

    const rep = evaluateRepetitionAndLongCheck(nextHistory, nextKey, side);
    if (rep.terminal) {
      if (ctx.nodes >= ctx.maxNodes) {
        aborted = true;
      } else {
        ctx.nodes += 1;
        if (rep.terminal.winnerSide === null) {
          score = 0;
          exactOutcome = 'draw';
        } else if (rep.terminal.winnerSide === side) {
          score = MATE_SCORE - 1;
          exactOutcome = 'win';
        } else {
          score = -(MATE_SCORE - 1);
          exactOutcome = 'loss';
        }
      }
    } else if (nextNoCapture >= noCaptureLimit || !hasAttackingMaterial(board90)) {
      if (ctx.nodes >= ctx.maxNodes) {
        aborted = true;
      } else {
        ctx.nodes += 1;
        score = 0;
        exactOutcome = 'draw';
      }
    } else if (depth <= 1) {
      if (ctx.nodes >= ctx.maxNodes) {
        aborted = true;
      } else {
        ctx.nodes += 1;
        if (ctx.qDepth > 0 && ctx.nodes < ctx.maxNodes) {
          const res = quiesce(
            board90,
            opp,
            -beta,
            -alpha,
            ctx.qDepth,
            ctx,
            isCapture ? move.to : -1,
            MAX_RECAPTURE_EXT,
          );
          if (res.aborted) {
            aborted = true;
          } else {
            score = -res.score;
          }
        } else {
          score = evaluateBoard(board90, side, ctx.simpleEval);
        }
      }
    } else {
      const res = negamax(
        board90,
        opp,
        depth - 1,
        -beta,
        -alpha,
        1,
        nextHistory,
        nextNoCapture,
        noCaptureLimit,
        ctx,
        isCapture ? move.to : -1,
      );
      aborted = res.aborted;
      score = -res.score;
      if (!aborted) {
        if (score >= MATE_THRESHOLD) exactOutcome = 'win';
        else if (score <= -MATE_THRESHOLD) exactOutcome = 'loss';
      }
    }

    if (pushed) history.pop();
  }

  board90[move.from] = move.piece;
  board90[move.to] = move.captured;

  return { score, exactOutcome, aborted };
}

export function searchBestMove(view, legalActions, level = 2) {
  if (!Array.isArray(legalActions) || legalActions.length === 0) {
    throw new Error('没有可供 Bot 选择的合法着法');
  }
  if (legalActions.length === 1) {
    return {
      actionId: legalActions[0].id,
      score: 0,
      depth: 1,
      nodes: 1,
    };
  }

  const config = getLevelConfig(level);
  const { board90, turnSide, reversibleHistory, noCapturePlies, noCaptureLimit } = extractViewContext(
    view,
    legalActions,
  );
  const rootMoves = parseRootMoves(board90, legalActions);
  if (rootMoves.length === 0) {
    return { actionId: legalActions[0].id, score: 0, depth: 0, nodes: 0 };
  }

  const ctx = {
    nodes: 0,
    maxNodes: Math.max(config.maxNodes, rootMoves.length + 1),
    qDepth: config.qDepth,
    simpleEval: config.simpleEval,
  };

  let bestId = rootMoves[0].id;
  let bestScore = -INF;
  let completedDepth = 0;

  for (let depth = 1; depth <= config.maxDepth; depth += 1) {
    orderMoves(rootMoves, bestId);
    let iterBestId = rootMoves[0].id;
    let iterBestScore = -INF;
    let alpha = -INF;
    const beta = INF;
    let iterAborted = false;
    let completedMovesInIter = 0;

    // Depth 1 is always a fast full-width baseline (no quiescence) for clean ordering.
    ctx.qDepth = depth === 1 ? 0 : config.qDepth;

    for (let i = 0; i < rootMoves.length; i += 1) {
      const move = rootMoves[i];
      const prevMaxNodes = ctx.maxNodes;
      if (depth === 1) {
        ctx.maxNodes = Math.max(prevMaxNodes, ctx.nodes + 1);
      }
      const res = evaluateSingleRootMove(
        board90,
        turnSide,
        move,
        depth,
        alpha,
        beta,
        reversibleHistory,
        noCapturePlies,
        noCaptureLimit,
        ctx,
      );
      ctx.maxNodes = prevMaxNodes;

      if (res.aborted) {
        iterAborted = true;
        break;
      }

      completedMovesInIter += 1;
      if (res.score > iterBestScore) {
        iterBestScore = res.score;
        iterBestId = move.id;
      }
      if (res.score > alpha) {
        alpha = res.score;
      }
      if (res.score >= MATE_SCORE - 2) {
        // Immediate forced win found; no need to search deeper or other moves.
        bestId = iterBestId;
        bestScore = iterBestScore;
        completedDepth = depth;
        return { actionId: bestId, score: bestScore, depth: completedDepth, nodes: ctx.nodes };
      }
    }

    if (!iterAborted) {
      bestId = iterBestId;
      bestScore = iterBestScore;
      completedDepth = depth;
    } else if (completedMovesInIter >= 1) {
      // Index 0 was the previous PV move; because it completed at this depth, iterBestId
      // is proven at least as good as the previous PV at this deeper horizon.
      bestId = iterBestId;
      bestScore = iterBestScore;
      completedDepth = depth;
      break;
    } else {
      break;
    }

    if (ctx.nodes >= ctx.maxNodes) break;
  }

  return {
    actionId: bestId,
    score: bestScore,
    depth: completedDepth,
    nodes: ctx.nodes,
  };
}

export function computeSignals(view, legalActions = []) {
  const { board90, turnSide } = extractViewContext(view, legalActions);
  const mySign = sideSign(turnSide);
  const oppSide = opponentSide(turnSide);

  let myMaterial = 0;
  let enemyMaterial = 0;
  let crossedSoldiers = 0;
  let chariotCount = 0;
  let cannonCount = 0;
  let horseCount = 0;
  let centerControl = 0;
  let hangingValue = 0;

  for (let idx = 0; idx < BOARD_SIZE; idx += 1) {
    const p = board90[idx];
    if (p === 0) continue;
    const kind = Math.abs(p);
    const row = Math.floor(idx / COLS);
    const col = idx % COLS;
    const val = pieceEffectiveValue(p, idx);

    if (p * mySign > 0) {
      if (kind !== PIECE_KIND.GENERAL) {
        myMaterial += val;
        if (kind === PIECE_KIND.CHARIOT) chariotCount += 1;
        else if (kind === PIECE_KIND.CANNON) cannonCount += 1;
        else if (kind === PIECE_KIND.HORSE) horseCount += 1;
        else if (kind === PIECE_KIND.SOLDIER && hasCrossedRiver(row, turnSide)) {
          crossedSoldiers += 1;
        }

        if (isSquareAttacked(board90, idx, oppSide)) {
          const defended = isSquareAttacked(board90, idx, turnSide);
          hangingValue += defended ? Math.round(val * 0.35) : val;
        }
      }
      if (row >= 3 && row <= 6 && col >= 2 && col <= 6) {
        centerControl += 1;
      }
    } else {
      if (kind !== PIECE_KIND.GENERAL) {
        enemyMaterial += val;
      }
      if (row >= 3 && row <= 6 && col >= 2 && col <= 6) {
        centerControl -= 1;
      }
    }
  }

  let canWinNow = 0;
  let canCheck = 0;
  let canCapture = 0;
  let bestCaptureValue = 0;

  for (let i = 0; i < legalActions.length; i += 1) {
    const a = legalActions[i];
    if (Array.isArray(a.tags) && a.tags.includes('winNow')) {
      canWinNow = 1;
    }
    if (a.givesCheck) {
      canCheck = 1;
    }
    if (a.capture) {
      canCapture = 1;
      const parsed = idToMove(a.id);
      const targetPiece = parsed ? board90[parsed.toIdx] : 0;
      const v = targetPiece !== 0 ? pieceEffectiveValue(targetPiece, parsed.toIdx) : 100;
      if (v > bestCaptureValue) bestCaptureValue = v;
    }
  }

  // Fallback check for canWinNow if legalActions lacked precomputed tags.
  if (canWinNow === 0 && legalActions.length > 0 && !Array.isArray(legalActions[0].tags)) {
    for (let i = 0; i < legalActions.length; i += 1) {
      const parsed = idToMove(legalActions[i].id);
      if (!parsed) continue;
      const piece = board90[parsed.fromIdx];
      const captured = board90[parsed.toIdx];
      board90[parsed.toIdx] = piece;
      board90[parsed.fromIdx] = 0;
      const wins = !hasAnyLegalMove(board90, oppSide);
      board90[parsed.fromIdx] = piece;
      board90[parsed.toIdx] = captured;
      if (wins) {
        canWinNow = 1;
        break;
      }
    }
  }

  return {
    materialDiff: myMaterial - enemyMaterial,
    myMaterial,
    enemyMaterial,
    inCheck: isInCheck(board90, turnSide) ? 1 : 0,
    canWinNow,
    canCheck,
    canCapture,
    bestCaptureValue,
    hangingValue,
    centerControl,
    mobility: legalActions.length,
    crossedSoldiers,
    chariotCount,
    cannonCount,
    horseCount,
    noCapturePlies: Number.isInteger(view.noCapturePlies) ? view.noCapturePlies : 0,
    ply: Number.isInteger(view.ply) ? view.ply : 0,
    longCheckRisk: view.longCheckWarning?.offender === turnSide ? 1 : 0,
  };
}

export function choosePolicyAction(view, legalActions, actionName = 'best', level = 2) {
  if (!Array.isArray(legalActions) || legalActions.length === 0) {
    throw new Error('没有可供选择的合法着法');
  }
  if (actionName === 'best' || !botContract.actions.includes(actionName)) {
    return searchBestMove(view, legalActions, level).actionId;
  }

  const tagged = legalActions.filter((a) => Array.isArray(a.tags) && a.tags.includes(actionName));
  if (tagged.length === 0) {
    return searchBestMove(view, legalActions, level).actionId;
  }
  if (tagged.length === 1) {
    return tagged[0].id;
  }
  return searchBestMove(view, tagged, level).actionId;
}

export function chooseBotMove(stateView, legalActions, level = 2) {
  if (typeof level === 'string' && botContract.actions.includes(level)) {
    return choosePolicyAction(stateView, legalActions, level, 2);
  }
  if (level && typeof level === 'object') {
    const resolvedLevel = level.level ?? 2;
    const actionName = level.action ?? 'best';
    return choosePolicyAction(stateView, legalActions, actionName, resolvedLevel);
  }
  return searchBestMove(stateView, legalActions, level).actionId;
}

function scoreToExpectedScore(score, exactOutcome) {
  if (exactOutcome === 'win' || score >= MATE_THRESHOLD) return 1;
  if (exactOutcome === 'loss' || score <= -MATE_THRESHOLD) return 0;
  if (exactOutcome === 'draw') return 0.5;
  const prob = 1 / (1 + Math.exp(-score / 400));
  return Number(Math.max(0.001, Math.min(0.999, prob)).toFixed(6));
}

function parseBudget(budget, actionCount) {
  if (typeof budget === 'number' && Number.isFinite(budget)) {
    const maxNodes = Math.max(actionCount, Math.min(30000, Math.floor(budget)));
    const maxDepth = maxNodes >= actionCount * 200 ? 3 : maxNodes >= actionCount * 45 ? 2 : 1;
    return { maxNodes, maxDepth, qDepth: maxDepth >= 3 ? 1 : 0 };
  }
  if (budget && typeof budget === 'object') {
    const rawNodes = budget.maxNodes ?? budget.nodes ?? budget.samples ?? Math.max(actionCount * 60, 2800);
    const maxNodes = Number.isFinite(Number(rawNodes))
      ? Math.max(actionCount, Math.min(30000, Math.floor(Number(rawNodes))))
      : Math.max(actionCount * 60, 2800);
    const rawDepth =
      budget.depth ??
      budget.maxDepth ??
      (maxNodes >= actionCount * 200 ? 3 : maxNodes >= actionCount * 45 ? 2 : 1);
    const maxDepth = Math.max(1, Math.min(4, Math.floor(Number(rawDepth) || 2)));
    const qDepth = Number.isInteger(budget.qDepth)
      ? Math.max(0, Math.min(3, budget.qDepth))
      : maxDepth >= 3 ? 1 : 0;
    return { maxNodes, maxDepth, qDepth };
  }
  const defaultNodes = Math.max(actionCount * 60, 2800);
  return { maxNodes: Math.min(30000, defaultNodes), maxDepth: 2, qDepth: 0 };
}

export function evaluateActions(view, legalActions, budget) {
  if (!Array.isArray(legalActions) || legalActions.length === 0) {
    return {
      metric: 'expectedScore',
      calibrated: false,
      samples: 0,
      version: EVALUATOR_VERSION,
      values: {},
      depth: 0,
      uncertainty: 0,
    };
  }

  const { board90, turnSide, reversibleHistory, noCapturePlies, noCaptureLimit } = extractViewContext(
    view,
    legalActions,
  );
  const rootMoves = parseRootMoves(board90, legalActions);
  const { maxNodes, maxDepth, qDepth } = parseBudget(budget, rootMoves.length);

  const scoresById = Object.create(null);
  const exactById = Object.create(null);
  let totalSamples = 0;
  let achievedDepth = 1;

  // Pass 1: exact terminal checks + 1-ply evaluation for every legal move (guarantees full coverage).
  for (let i = 0; i < rootMoves.length; i += 1) {
    const move = rootMoves[i];
    const ctx = { nodes: 0, maxNodes: 1, qDepth: 0, simpleEval: false };
    const res = evaluateSingleRootMove(
      board90,
      turnSide,
      move,
      1,
      -INF,
      INF,
      reversibleHistory,
      noCapturePlies,
      noCaptureLimit,
      ctx,
    );
    totalSamples += Math.max(1, ctx.nodes);
    scoresById[move.id] = res.score;
    exactById[move.id] = res.exactOutcome;
  }

  // Pass 2+: deeper open-window tactical search distributed fairly across non-terminal moves.
  for (let depth = 2; depth <= maxDepth; depth += 1) {
    const remainingBudget = maxNodes - totalSamples;
    const pending = rootMoves.filter((m) => exactById[m.id] === null);
    if (pending.length === 0 || remainingBudget < pending.length * 4) break;

    // Order by current estimate so the strongest moves are refined first.
    pending.sort((a, b) => scoresById[b.id] - scoresById[a.id]);
    let completedAll = true;

    for (let i = 0; i < pending.length; i += 1) {
      const move = pending[i];
      const movesLeft = pending.length - i;
      const budgetLeft = maxNodes - totalSamples;
      if (budgetLeft <= 0) {
        completedAll = false;
        break;
      }
      const perMoveBudget = Math.max(2, Math.floor(budgetLeft / movesLeft));
      const passQDepth = perMoveBudget >= 160 ? qDepth : 0;
      const ctx = { nodes: 0, maxNodes: perMoveBudget, qDepth: passQDepth, simpleEval: false };
      const res = evaluateSingleRootMove(
        board90,
        turnSide,
        move,
        depth,
        -INF,
        INF,
        reversibleHistory,
        noCapturePlies,
        noCaptureLimit,
        ctx,
      );
      totalSamples += ctx.nodes;
      if (!res.aborted) {
        scoresById[move.id] = res.score;
        if (res.exactOutcome !== null) exactById[move.id] = res.exactOutcome;
      } else {
        completedAll = false;
      }
    }

    if (completedAll) {
      achievedDepth = depth;
    } else {
      break;
    }
  }

  const values = {};
  let allExact = true;
  for (let i = 0; i < legalActions.length; i += 1) {
    const id = legalActions[i].id;
    const exact = exactById[id] ?? null;
    if (exact === null) allExact = false;
    const rawScore = scoresById[id] ?? 0;
    values[id] = scoreToExpectedScore(rawScore, exact);
  }

  const uncertainty = allExact
    ? 0
    : Number(Math.max(0.08, Math.min(0.32, 0.28 / Math.sqrt(achievedDepth))).toFixed(3));

  return {
    metric: 'expectedScore',
    calibrated: false,
    samples: totalSamples,
    version: EVALUATOR_VERSION,
    values,
    depth: achievedDepth,
    uncertainty,
  };
}
