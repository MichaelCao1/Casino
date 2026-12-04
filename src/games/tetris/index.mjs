import {
  ACTION_TIME_MS,
  BOARD_HEIGHT,
  BOARD_WIDTH,
  GHOST_LEVEL_TIMING,
  RULES_VERSION,
  TETROMINO_TYPES,
  canMoveDown,
  cloneBoard,
  collides,
  computeBoardMetrics,
  computeLineClearScore,
  computeSequenceFingerprint,
  createEmptyBoard,
  createPrngState,
  ensureSequenceLength,
  getDropDistance,
  getGhostPiece,
  getPieceCells,
  lockPieceOnBoard,
  spawnPiece,
  stepActivePiece,
  tryRotate,
} from './engine.mjs';
import {
  BOT_EVAL_VERSION,
  EVALUATOR_VERSION,
  EVAL_METRIC,
  bot,
  botContract,
  chooseBestPlacement,
  evaluate,
  signals,
} from './bot.mjs';

export { BOT_EVAL_VERSION, EVALUATOR_VERSION, EVAL_METRIC, RULES_VERSION, botContract };

const VALID_MODES = Object.freeze(['pve-score', 'pve-race', 'pve-timer', 'classic']);

export const publicOptionDetails = Object.freeze([
  Object.freeze({
    key: 'mode',
    id: 'mode',
    label: '对局模式',
    type: 'select',
    default: 'pve-score',
    options: Object.freeze([
      Object.freeze({ value: 'pve-score', label: 'PVE 同序比成绩（幽灵 Bot 对照）' }),
      Object.freeze({ value: 'pve-race', label: 'PVE 同序消行竞速（先达标胜）' }),
      Object.freeze({ value: 'pve-timer', label: 'PVE 同序限时赛（确定性计时）' }),
      Object.freeze({ value: 'classic', label: '经典单人（标准 7-bag）' }),
    ]),
    description: '单人经典或同序列双独立棋盘幽灵 Bot 对战模式。',
  }),
  Object.freeze({
    key: 'ghostLevel',
    id: 'ghostLevel',
    label: '幽灵 Bot 难度',
    type: 'select',
    default: 2,
    min: 1,
    max: 4,
    options: Object.freeze([
      Object.freeze({ value: 1, label: 'L1 入门' }),
      Object.freeze({ value: 2, label: 'L2 标准' }),
      Object.freeze({ value: 3, label: 'L3 进阶' }),
      Object.freeze({ value: 4, label: 'L4 大师' }),
    ]),
    description: 'PVE 同序模式中幽灵对手的智能等级（1–4）。',
  }),
  Object.freeze({
    key: 'targetLines',
    id: 'targetLines',
    label: '竞速目标行数',
    type: 'number',
    default: 20,
    min: 4,
    max: 100,
    step: 2,
    description: 'PVE 竞速模式下率先消除的目标行数。',
  }),
  Object.freeze({
    key: 'maxPieces',
    id: 'maxPieces',
    label: '对局块数上限',
    type: 'number',
    default: 60,
    min: 14,
    max: 300,
    step: 7,
    description: '单人或比成绩模式下的最大落块数，保证确定性有限结束。',
  }),
  Object.freeze({
    key: 'timeLimitSec',
    id: 'timeLimitSec',
    label: '限时赛时长（秒）',
    type: 'number',
    default: 120,
    min: 30,
    max: 300,
    step: 15,
    description: 'PVE 限时赛的确定性虚拟时钟上限（不依赖真实系统时钟）。',
  }),
  Object.freeze({
    key: 'previewCount',
    id: 'previewCount',
    label: '预览方块数',
    type: 'number',
    default: 5,
    min: 1,
    max: 5,
    step: 1,
    description: '公开可见的后续方块预览数量（1–5）。',
  }),
]);

export const publicOptions = Object.freeze(
  publicOptionDetails.map((option) => option.key),
);

const PUBLIC_OPTION_KEY_SET = new Set(publicOptions);

function cloneJson(value) {
  return JSON.parse(JSON.stringify(value));
}

function createEmptyStats() {
  return {
    singles: 0,
    doubles: 0,
    triples: 0,
    tetrises: 0,
    perfectClears: 0,
    wallKicksUsed: 0,
    softDropCells: 0,
    hardDropCells: 0,
  };
}

function recordLineStats(stats, linesCleared, perfectClear) {
  if (linesCleared === 1) stats.singles += 1;
  else if (linesCleared === 2) stats.doubles += 1;
  else if (linesCleared === 3) stats.triples += 1;
  else if (linesCleared >= 4) stats.tetrises += 1;
  if (perfectClear) stats.perfectClears += 1;
}

function createParticipantState() {
  return {
    board: createEmptyBoard(),
    active: null,
    score: 0,
    lines: 0,
    level: 1,
    combo: -1,
    backToBack: false,
    piecesLocked: 0,
    pieceIndex: 0,
    elapsedMs: 0,
    toppedOut: false,
    topOutReason: null,
    stats: createEmptyStats(),
    pieceLog: [],
  };
}

function validateIntegerOption(name, rawValue, defaultValue, min, max) {
  const val = rawValue === undefined || rawValue === null ? defaultValue : rawValue;
  if (typeof val !== 'number' || !Number.isInteger(val) || val < min || val > max) {
    throw new Error(`非法配置参数 ${name}：期望 [${min}, ${max}] 范围内的整数，收到 ${String(val)}`);
  }
  return val;
}

function normalizeOptions(rawOptions) {
  if (rawOptions !== undefined && rawOptions !== null && (typeof rawOptions !== 'object' || Array.isArray(rawOptions))) {
    throw new Error('options 必须为对象');
  }
  const opts = rawOptions || {};
  for (const key of Object.keys(opts)) {
    if (!PUBLIC_OPTION_KEY_SET.has(key)) {
      throw new Error(`非法配置参数 ${key}：仅允许 ${publicOptions.join(', ')}`);
    }
  }
  const mode = opts.mode === undefined || opts.mode === null ? 'pve-score' : opts.mode;
  if (typeof mode !== 'string' || !VALID_MODES.includes(mode)) {
    throw new Error(`非法对局模式 mode：${String(mode)}，可选值为 ${VALID_MODES.join(', ')}`);
  }

  const ghostLevel = validateIntegerOption('ghostLevel', opts.ghostLevel, 2, 1, 4);
  const targetLines = validateIntegerOption('targetLines', opts.targetLines, 20, 4, 100);
  const maxPieces = validateIntegerOption('maxPieces', opts.maxPieces, 60, 14, 300);
  const timeLimitSec = validateIntegerOption('timeLimitSec', opts.timeLimitSec, 120, 30, 300);
  const previewCount = validateIntegerOption('previewCount', opts.previewCount, 5, 1, 5);

  return {
    mode,
    ghostLevel,
    targetLines,
    maxPieces,
    timeLimitSec,
    previewCount,
  };
}

function computeEffectiveMaxPieces(options) {
  if (options.mode === 'pve-race') {
    return Math.min(500, Math.max(options.maxPieces, options.targetLines * 5));
  }
  if (options.mode === 'pve-timer') {
    return Math.max(options.maxPieces, Math.ceil(options.timeLimitSec * 3) + 7);
  }
  return options.maxPieces;
}

function validateBag(bag) {
  if (!Array.isArray(bag) || bag.length !== 7) {
    throw new Error('rng.shuffle 必须返回长度为 7 的新数组');
  }
  const seen = new Set(bag);
  if (seen.size !== 7) {
    throw new Error('rng.shuffle 返回的 7-bag 包含重复方块');
  }
  for (let i = 0; i < TETROMINO_TYPES.length; i += 1) {
    if (!seen.has(TETROMINO_TYPES[i])) {
      throw new Error(`rng.shuffle 返回的 7-bag 缺少方块 ${TETROMINO_TYPES[i]}`);
    }
  }
}

function advanceGhostOnePiece(state) {
  const ghost = state.ghost;
  if (!ghost || ghost.toppedOut) return false;
  if (ghost.piecesLocked >= state.effectiveMaxPieces) return false;

  const idx = ghost.pieceIndex;
  ensureSequenceLength(state._private, idx + state.options.previewCount + 2);
  const pieceType = state._private.sequence[idx];
  const previewEnd = Math.min(idx + 1 + state.options.previewCount, state.effectiveMaxPieces);
  const ghostPreview = state._private.sequence.slice(idx + 1, previewEnd);

  const { piece: spawned, blocked } = spawnPiece(ghost.board, pieceType);
  if (blocked) {
    ghost.toppedOut = true;
    ghost.topOutReason = 'block-out';
    return true;
  }

  const remainingPieces = Math.max(1, state.effectiveMaxPieces - ghost.piecesLocked);
  const choice = chooseBestPlacement({
    board: ghost.board,
    active: spawned,
    preview: ghostPreview,
    level: state.options.ghostLevel,
    gameLevel: ghost.level,
    combo: ghost.combo,
    backToBack: ghost.backToBack,
    mode: state.options.mode,
    targetLines: state.options.mode === 'pve-race' ? state.options.targetLines : 0,
    currentLines: ghost.lines,
    remainingPieces,
  });

  const actionPath =
    choice.best && choice.best.path.length > 0 ? choice.best.path : ['hard_drop'];

  let curActive = spawned;
  let dropScore = 0;
  let softDropAdded = 0;
  let hardDropAdded = 0;
  let actionsUsed = 0;
  let locked = false;

  for (let i = 0; i < actionPath.length; i += 1) {
    const act = actionPath[i];
    const res = stepActivePiece(ghost.board, curActive, act, ghost.level);
    if (!res.ok) break;
    curActive = res.active;
    dropScore += res.dropBonus;
    softDropAdded += res.softDropAdded;
    hardDropAdded += res.hardDropAdded;
    actionsUsed += 1;
    if (res.locked) {
      locked = true;
      break;
    }
  }

  if (!locked) {
    const hd = stepActivePiece(ghost.board, curActive, 'hard_drop', ghost.level);
    curActive = hd.active;
    dropScore += hd.dropBonus;
    hardDropAdded += hd.hardDropAdded;
    actionsUsed += 1;
  }

  const timing = GHOST_LEVEL_TIMING[state.options.ghostLevel] || GHOST_LEVEL_TIMING[2];
  ghost.elapsedMs += actionsUsed * timing.perActionMs + timing.lockOverheadMs;

  const prevScore = ghost.score;
  ghost.score += dropScore;
  ghost.stats.softDropCells += softDropAdded;
  ghost.stats.hardDropCells += hardDropAdded;
  if (curActive.wallKickUsed) {
    ghost.stats.wallKicksUsed += 1;
  }

  const lockRes = lockPieceOnBoard(ghost.board, curActive);
  if (lockRes.lockedAboveTop) {
    ghost.board = lockRes.board;
    ghost.toppedOut = true;
    ghost.topOutReason = 'lock-out';
    const metrics = computeBoardMetrics(ghost.board);
    ghost.pieceLog.push({
      pieceIndex: idx,
      piece: pieceType,
      rot: curActive.rot,
      x: curActive.x,
      y: curActive.y,
      linesCleared: 0,
      scoreDelta: ghost.score - prevScore,
      totalScore: ghost.score,
      totalLines: ghost.lines,
      holes: metrics.holes,
      maxHeight: metrics.maxHeight,
      bumpiness: metrics.bumpiness,
      actionsUsed,
      wallKickUsed: Boolean(curActive.wallKickUsed),
      elapsedMs: ghost.elapsedMs,
      toppedOut: true,
    });
    return true;
  }

  const clearInfo = computeLineClearScore({
    linesCleared: lockRes.linesCleared,
    gameLevel: ghost.level,
    prevCombo: ghost.combo,
    prevBackToBack: ghost.backToBack,
    perfectClear: lockRes.perfectClear,
  });

  ghost.board = lockRes.board;
  ghost.score += clearInfo.scoreDelta;
  ghost.lines += lockRes.linesCleared;
  ghost.level = 1 + Math.floor(ghost.lines / 10);
  ghost.combo = clearInfo.nextCombo;
  ghost.backToBack = clearInfo.nextBackToBack;
  ghost.piecesLocked += 1;
  ghost.pieceIndex += 1;

  recordLineStats(ghost.stats, lockRes.linesCleared, lockRes.perfectClear);
  const metrics = computeBoardMetrics(ghost.board);

  ghost.pieceLog.push({
    pieceIndex: idx,
    piece: pieceType,
    rot: curActive.rot,
    x: curActive.x,
    y: curActive.y,
    linesCleared: lockRes.linesCleared,
    scoreDelta: ghost.score - prevScore,
    totalScore: ghost.score,
    totalLines: ghost.lines,
    holes: metrics.holes,
    maxHeight: metrics.maxHeight,
    bumpiness: metrics.bumpiness,
    actionsUsed,
    wallKickUsed: Boolean(curActive.wallKickUsed),
    elapsedMs: ghost.elapsedMs,
    toppedOut: false,
  });

  return true;
}

function summarizeParticipant(p) {
  const m = computeBoardMetrics(p.board);
  return {
    score: p.score,
    lines: p.lines,
    level: p.level,
    piecesLocked: p.piecesLocked,
    elapsedMs: p.elapsedMs,
    toppedOut: p.toppedOut,
    topOutReason: p.topOutReason,
    holes: m.holes,
    maxHeight: m.maxHeight,
    bumpiness: m.bumpiness,
    wallKicksUsed: p.stats.wallKicksUsed,
  };
}

function buildSameSequenceEvidence(state, { finalized = state.outcome !== null } = {}) {
  const playerLog = state.player.pieceLog;
  const ghostLog = state.ghost ? state.ghost.pieceLog : [];
  const sharedPiecesCompared = state.ghost
    ? Math.min(playerLog.length, ghostLog.length)
    : 0;

  // Never reveal unseen future pieces while the match is still running.
  const consumedCount = finalized
    ? Math.max(playerLog.length, ghostLog.length)
    : state.player.pieceIndex;
  const sharedSequencePrefix = state._private.sequence.slice(0, consumedCount);

  if (!state.ghost) {
    let sequenceAligned = true;
    for (let i = 0; i < playerLog.length && i < sharedSequencePrefix.length; i += 1) {
      if (playerLog[i].piece !== sharedSequencePrefix[i]) {
        sequenceAligned = false;
        break;
      }
    }
    return {
      bagRule: RULES_VERSION,
      sequenceFingerprint: state.sequenceFingerprint,
      sharedPiecesCompared: 0,
      sharedSequencePrefix,
      sequenceAligned,
      playerAtCommon: null,
      ghostAtCommon: null,
      delta: null,
      divergenceHighlights: [],
    };
  }

  let sequenceAligned = true;
  const diffs = [];
  for (let i = 0; i < sharedPiecesCompared; i += 1) {
    const pl = playerLog[i];
    const gl = ghostLog[i];
    if (pl.piece !== gl.piece || pl.piece !== sharedSequencePrefix[i]) {
      sequenceAligned = false;
    }
    const impact =
      Math.abs(pl.scoreDelta - gl.scoreDelta) +
      200 * Math.abs(pl.linesCleared - gl.linesCleared) +
      60 * Math.abs(pl.holes - gl.holes);
    if (impact > 0) {
      diffs.push({
        pieceIndex: i,
        piece: pl.piece,
        playerScoreDelta: pl.scoreDelta,
        ghostScoreDelta: gl.scoreDelta,
        playerLinesCleared: pl.linesCleared,
        ghostLinesCleared: gl.linesCleared,
        playerHoles: pl.holes,
        ghostHoles: gl.holes,
        impact,
      });
    }
  }
  if (finalized) {
    for (let i = sharedPiecesCompared; i < playerLog.length; i += 1) {
      if (playerLog[i].piece !== sharedSequencePrefix[i]) {
        sequenceAligned = false;
      }
    }
    for (let i = sharedPiecesCompared; i < ghostLog.length; i += 1) {
      if (ghostLog[i].piece !== sharedSequencePrefix[i]) {
        sequenceAligned = false;
      }
    }
  }

  diffs.sort((a, b) => b.impact - a.impact || a.pieceIndex - b.pieceIndex);
  const divergenceHighlights = diffs.slice(0, 5).map(({ impact: _unused, ...rest }) => rest);

  const playerCommon =
    sharedPiecesCompared > 0
      ? {
        score: playerLog[sharedPiecesCompared - 1].totalScore,
        lines: playerLog[sharedPiecesCompared - 1].totalLines,
        holes: playerLog[sharedPiecesCompared - 1].holes,
        maxHeight: playerLog[sharedPiecesCompared - 1].maxHeight,
        bumpiness: playerLog[sharedPiecesCompared - 1].bumpiness,
      }
      : { score: 0, lines: 0, holes: 0, maxHeight: 0, bumpiness: 0 };

  const ghostCommon =
    sharedPiecesCompared > 0
      ? {
        score: ghostLog[sharedPiecesCompared - 1].totalScore,
        lines: ghostLog[sharedPiecesCompared - 1].totalLines,
        holes: ghostLog[sharedPiecesCompared - 1].holes,
        maxHeight: ghostLog[sharedPiecesCompared - 1].maxHeight,
        bumpiness: ghostLog[sharedPiecesCompared - 1].bumpiness,
      }
      : { score: 0, lines: 0, holes: 0, maxHeight: 0, bumpiness: 0 };

  return {
    bagRule: RULES_VERSION,
    sequenceFingerprint: state.sequenceFingerprint,
    sharedPiecesCompared,
    sharedSequencePrefix,
    sequenceAligned,
    playerAtCommon: playerCommon,
    ghostAtCommon: ghostCommon,
    delta: {
      score: playerCommon.score - ghostCommon.score,
      lines: playerCommon.lines - ghostCommon.lines,
      holes: playerCommon.holes - ghostCommon.holes,
      maxHeight: playerCommon.maxHeight - ghostCommon.maxHeight,
    },
    divergenceHighlights,
  };
}

function compareScoreOutcome(player, ghost) {
  if (player.score !== ghost.score) {
    return player.score > ghost.score ? 'win' : 'loss';
  }
  if (player.lines !== ghost.lines) {
    return player.lines > ghost.lines ? 'win' : 'loss';
  }
  if (player.toppedOut !== ghost.toppedOut) {
    return !player.toppedOut ? 'win' : 'loss';
  }
  return 'draw';
}

function finalizeOutcome(state, result, reason) {
  const normalizedResult =
    result === 'win' || result === 'draw' || result === 'loss' ? result : 'loss';
  state.paused = false;
  state.player.active = null;
  const winners = normalizedResult === 'win' ? [0] : [];
  state.outcome = {
    winners,
    seatResults: [normalizedResult],
    scores: [state.player.score],
    reason,
    mode: state.options.mode,
    result: normalizedResult,
    player: summarizeParticipant(state.player),
    ghost: state.ghost ? summarizeParticipant(state.ghost) : null,
    sameSequenceEvidence: null,
  };
  state.outcome.sameSequenceEvidence = buildSameSequenceEvidence(state, { finalized: true });
}

function formatTopOutLabel(reason) {
  return reason === 'lock-out' ? '越顶锁定' : '出生格受阻';
}

function checkAndResolveTerminal(state) {
  const { mode, targetLines, ghostLevel } = state.options;
  const player = state.player;
  const ghost = state.ghost;

  if (mode === 'classic') {
    if (player.toppedOut) {
      finalizeOutcome(
        state,
        'loss',
        `经典单人堆顶结束（${formatTopOutLabel(player.topOutReason)}）：消除 ${player.lines} 行，最终得分 ${player.score}`,
      );
      return true;
    }
    if (player.piecesLocked >= state.effectiveMaxPieces) {
      finalizeOutcome(
        state,
        'win',
        `经典单人完赛：完成全部 ${state.effectiveMaxPieces} 块未堆顶，消除 ${player.lines} 行，最终得分 ${player.score}`,
      );
      return true;
    }
    return false;
  }

  if (mode === 'pve-score') {
    if (player.toppedOut || player.piecesLocked >= state.effectiveMaxPieces) {
      while (!ghost.toppedOut && ghost.piecesLocked < state.effectiveMaxPieces) {
        if (!advanceGhostOnePiece(state)) break;
      }
      const res = compareScoreOutcome(player, ghost);
      const verdict = res === 'win' ? '玩家获胜' : (res === 'loss' ? `幽灵 Bot (L${ghostLevel}) 获胜` : '双方平局');
      finalizeOutcome(
        state,
        res,
        `同序比成绩结算：${verdict}（玩家 ${player.score} 分 / ${player.lines} 行 vs 幽灵 ${ghost.score} 分 / ${ghost.lines} 行）`,
      );
      return true;
    }
    return false;
  }

  if (mode === 'pve-race') {
    const pReached = player.lines >= targetLines;
    const gReached = ghost.lines >= targetLines;
    const pTop = player.toppedOut;
    const gTop = ghost.toppedOut;
    const capReached = player.piecesLocked >= state.effectiveMaxPieces;

    if (!pReached && !gReached && !pTop && !gTop && !capReached) {
      return false;
    }

    let res = 'draw';
    let detail = '';
    if (pReached && !gReached) {
      res = 'win';
      detail = `玩家率先达成 ${targetLines} 行目标`;
    } else if (gReached && !pReached) {
      res = 'loss';
      detail = `幽灵 Bot (L${ghostLevel}) 率先达成 ${targetLines} 行目标`;
    } else if (pReached && gReached) {
      if (player.lines !== ghost.lines) {
        res = player.lines > ghost.lines ? 'win' : 'loss';
      } else if (player.score !== ghost.score) {
        res = player.score > ghost.score ? 'win' : 'loss';
      } else if (player.elapsedMs !== ghost.elapsedMs) {
        res = player.elapsedMs < ghost.elapsedMs ? 'win' : 'loss';
      } else {
        res = 'draw';
      }
      detail = `双方于第 ${player.piecesLocked} 块同达 ${targetLines} 行目标`;
    } else if (pTop && !gTop) {
      res = 'loss';
      detail = `玩家提前堆顶（${formatTopOutLabel(player.topOutReason)}）`;
    } else if (gTop && !pTop) {
      res = 'win';
      detail = `幽灵 Bot (L${ghostLevel}) 提前堆顶`;
    } else {
      if (player.lines !== ghost.lines) {
        res = player.lines > ghost.lines ? 'win' : 'loss';
      } else if (player.score !== ghost.score) {
        res = player.score > ghost.score ? 'win' : 'loss';
      } else {
        res = 'draw';
      }
      detail = capReached
        ? `达到 ${state.effectiveMaxPieces} 块上限，按消行与得分结算`
        : '双方同时堆顶，按消行与得分结算';
    }

    const verdict = res === 'win' ? '玩家获胜' : (res === 'loss' ? `幽灵 Bot (L${ghostLevel}) 获胜` : '双方平局');
    finalizeOutcome(
      state,
      res,
      `同序消行竞速结算：${verdict}（${detail}；玩家 ${player.lines} 行 / ${player.score} 分 vs 幽灵 ${ghost.lines} 行 / ${ghost.score} 分）`,
    );
    return true;
  }

  // pve-timer
  const timeUp = player.elapsedMs >= state.timeLimitMs;
  const capReached = player.piecesLocked >= state.effectiveMaxPieces;
  if (player.toppedOut || timeUp || capReached) {
    const timing = GHOST_LEVEL_TIMING[ghostLevel] || GHOST_LEVEL_TIMING[2];
    const minPieceMs = timing.perActionMs + timing.lockOverheadMs;
    while (
      !ghost.toppedOut &&
      ghost.piecesLocked < state.effectiveMaxPieces &&
      ghost.elapsedMs + minPieceMs <= state.timeLimitMs
    ) {
      if (!advanceGhostOnePiece(state)) break;
    }
    const res = compareScoreOutcome(player, ghost);
    const verdict = res === 'win' ? '玩家获胜' : (res === 'loss' ? `幽灵 Bot (L${ghostLevel}) 获胜` : '双方平局');
    const cause = player.toppedOut
      ? `玩家堆顶（${formatTopOutLabel(player.topOutReason)}）`
      : `到达 ${state.options.timeLimitSec} 秒虚拟时钟上限`;
    finalizeOutcome(
      state,
      res,
      `同序限时赛结算：${verdict}（${cause}；玩家 ${player.score} 分 / ${player.lines} 行 vs 幽灵 ${ghost.score} 分 / ${ghost.lines} 行）`,
    );
    return true;
  }

  return false;
}

function syncGhostInTimerMode(state) {
  const ghost = state.ghost;
  if (!ghost || ghost.toppedOut) return;
  const timing = GHOST_LEVEL_TIMING[state.options.ghostLevel] || GHOST_LEVEL_TIMING[2];
  const minPieceMs = timing.perActionMs + timing.lockOverheadMs;
  const ceilingMs = Math.min(state.player.elapsedMs, state.timeLimitMs);
  // Strictly never advance ghost past player.pieceIndex while match is active (zero future-piece leakage).
  while (
    !ghost.toppedOut &&
    ghost.pieceIndex < state.player.pieceIndex &&
    ghost.piecesLocked < state.effectiveMaxPieces &&
    ghost.elapsedMs + minPieceMs <= ceilingMs
  ) {
    if (!advanceGhostOnePiece(state)) break;
  }
}

function formatActiveView(active) {
  if (!active) return null;
  return {
    type: active.type,
    rot: active.rot,
    x: active.x,
    y: active.y,
    cells: getPieceCells(active.type, active.rot, active.x, active.y),
    actionsOnPiece: active.actionsOnPiece,
    movesSinceGravity: active.movesSinceGravity,
    groundMoves: active.groundMoves,
    softDropCells: active.softDropCells,
    wallKickUsed: active.wallKickUsed,
  };
}

function buildStatusMessage(state) {
  if (state.outcome) {
    return state.outcome.reason;
  }
  if (state.paused) {
    return '对局已暂停，请提交继续动作恢复。';
  }
  const p = state.player;
  const g = state.ghost;
  if (!g) {
    return `经典单人进行中：第 ${p.piecesLocked + 1}/${state.effectiveMaxPieces} 块，得分 ${p.score}，消行 ${p.lines}`;
  }
  if (state.options.mode === 'pve-race') {
    return `同序消行竞速（目标 ${state.options.targetLines} 行）：玩家 ${p.lines} 行 vs 幽灵 Bot ${g.lines} 行`;
  }
  if (state.options.mode === 'pve-timer') {
    const remSec = Math.max(0, (state.timeLimitMs - p.elapsedMs) / 1000).toFixed(1);
    return `同序限时赛（剩余 ${remSec}s）：玩家 ${p.score} 分 vs 幽灵 Bot ${g.score} 分`;
  }
  return `同序比成绩（第 ${p.piecesLocked + 1}/${state.effectiveMaxPieces} 块）：玩家 ${p.score} 分 vs 幽灵 Bot ${g.score} 分`;
}

function create({ seats, rng, options } = {}) {
  if (!Number.isInteger(seats) || seats !== 1) {
    throw new Error(`俄罗斯方块仅支持 1 个玩家席位（0 号位），收到 seats=${String(seats)}`);
  }
  if (!rng || typeof rng.int !== 'function' || typeof rng.shuffle !== 'function') {
    throw new Error('创建俄罗斯方块对局必须提供包含 int(n) 与 shuffle(array) 的 rng 对象');
  }

  const normalized = normalizeOptions(options);
  const effectiveMaxPieces = computeEffectiveMaxPieces(normalized);
  const timeLimitMs = normalized.timeLimitSec * 1000;

  const seedMaterial = [
    rng.int(0x7fffffff) >>> 0,
    rng.int(0x7fffffff) >>> 0,
    rng.int(0x7fffffff) >>> 0,
    rng.int(0x7fffffff) >>> 0,
  ];
  const prngState = createPrngState(seedMaterial);

  const initialPieceTarget = Math.min(effectiveMaxPieces, 140) + normalized.previewCount + 7;
  const initialBagsCount = Math.ceil(initialPieceTarget / 7);
  const sequence = [];

  for (let b = 0; b < initialBagsCount; b += 1) {
    const bag = rng.shuffle([...TETROMINO_TYPES]);
    validateBag(bag);
    for (let i = 0; i < bag.length; i += 1) {
      sequence.push(bag[i]);
    }
  }

  const sequenceFingerprint = computeSequenceFingerprint(
    seedMaterial,
    initialBagsCount,
    sequence.slice(0, 7),
  );

  const player = createParticipantState();
  const { piece: firstPiece } = spawnPiece(player.board, sequence[0]);
  player.active = firstPiece;

  const ghost = normalized.mode === 'classic' ? null : createParticipantState();

  return {
    id: 'tetris',
    rulesVersion: RULES_VERSION,
    seats: 1,
    options: normalized,
    effectiveMaxPieces,
    timeLimitMs,
    sequenceFingerprint,
    step: 0,
    paused: false,
    pauseCount: 0,
    player,
    ghost,
    outcome: null,
    _private: {
      seedMaterial,
      initialBagsCount,
      bagsGenerated: initialBagsCount,
      prngState,
      sequence,
    },
  };
}

function observe(state, seat) {
  if (!state || typeof state !== 'object') {
    throw new Error('无效的游戏状态');
  }
  if (seat !== 0 && seat !== null) {
    throw new Error(`非法观察席位：${String(seat)}（仅允许 0 或 null 旁观）`);
  }

  const p = state.player;
  const g = state.ghost;
  const previewEnd = Math.min(
    p.pieceIndex + 1 + state.options.previewCount,
    state.effectiveMaxPieces,
  );
  const visiblePreview =
    state.outcome !== null
      ? []
      : state._private.sequence.slice(p.pieceIndex + 1, previewEnd);

  const activeView = formatActiveView(p.active);
  const dropShadow = p.active ? getGhostPiece(p.board, p.active) : null;
  const playerMetrics = computeBoardMetrics(p.board);
  const ghostMetrics = g ? computeBoardMetrics(g.board) : null;

  return {
    kind: 'tetris',
    rulesVersion: state.rulesVersion,
    seat,
    mode: state.options.mode,
    paused: state.paused,
    pauseCount: state.pauseCount,
    finished: state.outcome !== null,
    turn: state.outcome !== null ? null : 0,
    step: state.step,
    config: {
      width: BOARD_WIDTH,
      height: BOARD_HEIGHT,
      mode: state.options.mode,
      ghostLevel: state.options.mode === 'classic' ? null : state.options.ghostLevel,
      targetLines: state.options.mode === 'pve-race' ? state.options.targetLines : null,
      maxPieces: state.effectiveMaxPieces,
      timeLimitSec: state.options.mode === 'pve-timer' ? state.options.timeLimitSec : null,
      previewCount: state.options.previewCount,
    },
    board: cloneBoard(p.board),
    active: activeView,
    ghostPiece: dropShadow,
    preview: visiblePreview,
    player: {
      seat: 0,
      board: cloneBoard(p.board),
      active: activeView,
      ghostPiece: dropShadow,
      preview: visiblePreview,
      score: p.score,
      lines: p.lines,
      level: p.level,
      combo: p.combo,
      backToBack: p.backToBack,
      piecesLocked: p.piecesLocked,
      pieceIndex: p.pieceIndex,
      elapsedMs: p.elapsedMs,
      remainingMs: state.options.mode === 'pve-timer' ? Math.max(0, state.timeLimitMs - p.elapsedMs) : null,
      remainingPieces: Math.max(0, state.effectiveMaxPieces - p.piecesLocked),
      toppedOut: p.toppedOut,
      topOutReason: p.topOutReason,
      metrics: playerMetrics,
      stats: { ...p.stats },
      lastPlacement: p.pieceLog.length > 0 ? { ...p.pieceLog[p.pieceLog.length - 1] } : null,
    },
    ghost: g
      ? {
        name: `幽灵 Bot (L${state.options.ghostLevel})`,
        level: state.options.ghostLevel,
        board: cloneBoard(g.board),
        score: g.score,
        lines: g.lines,
        levelSpeed: g.level,
        combo: g.combo,
        backToBack: g.backToBack,
        piecesLocked: g.piecesLocked,
        pieceIndex: g.pieceIndex,
        elapsedMs: g.elapsedMs,
        remainingMs: state.options.mode === 'pve-timer' ? Math.max(0, state.timeLimitMs - g.elapsedMs) : null,
        toppedOut: g.toppedOut,
        topOutReason: g.topOutReason,
        metrics: ghostMetrics,
        stats: { ...g.stats },
        lastPlacement: g.pieceLog.length > 0 ? { ...g.pieceLog[g.pieceLog.length - 1] } : null,
      }
      : null,
    sameSequenceEvidence: buildSameSequenceEvidence(state),
    table: {
      mode: state.options.mode,
      paused: state.paused,
      score: p.score,
      lines: p.lines,
      ghostScore: g ? g.score : null,
      ghostLines: g ? g.lines : null,
      piecesLocked: p.piecesLocked,
      maxPieces: state.effectiveMaxPieces,
      elapsedMs: p.elapsedMs,
      timeLimitMs: state.options.mode === 'pve-timer' ? state.timeLimitMs : null,
      targetLines: state.options.mode === 'pve-race' ? state.options.targetLines : null,
    },
    message: buildStatusMessage(state),
    outcome: state.outcome ? cloneJson(state.outcome) : null,
  };
}

function actors(state) {
  if (!state || state.outcome !== null) return [];
  return [0];
}

function legal(state, seat) {
  if (!state || state.outcome !== null || seat !== 0) {
    return [];
  }
  if (state.paused) {
    return [
      {
        id: 'resume',
        label: '继续对局',
        kind: 'control',
        hotkey: 'P',
        description: '恢复暂停的对局',
      },
    ];
  }

  const active = state.player.active;
  const board = state.player.board;
  if (!active) return [];

  const actions = [];

  if (!collides(board, active.type, active.rot, active.x - 1, active.y)) {
    actions.push({
      id: 'left',
      label: '左移',
      kind: 'move',
      hotkey: 'ArrowLeft',
      dx: -1,
      dy: 0,
    });
  }

  if (!collides(board, active.type, active.rot, active.x + 1, active.y)) {
    actions.push({
      id: 'right',
      label: '右移',
      kind: 'move',
      hotkey: 'ArrowRight',
      dx: 1,
      dy: 0,
    });
  }

  const cw = tryRotate(board, active, 1);
  if (cw.ok) {
    actions.push({
      id: 'rotate_cw',
      label: '顺时针旋转',
      kind: 'rotate',
      hotkey: 'ArrowUp',
      deltaRot: 1,
      kickIndex: cw.kickIndex,
      kickOffset: cw.kickOffset,
      wallKick: cw.kickIndex > 0,
    });
  }

  const ccw = tryRotate(board, active, -1);
  if (ccw.ok) {
    actions.push({
      id: 'rotate_ccw',
      label: '逆时针旋转',
      kind: 'rotate',
      hotkey: 'Z',
      deltaRot: -1,
      kickIndex: ccw.kickIndex,
      kickOffset: ccw.kickOffset,
      wallKick: ccw.kickIndex > 0,
    });
  }

  if (canMoveDown(board, active)) {
    actions.push({
      id: 'soft_drop',
      label: '软降一格',
      kind: 'drop',
      hotkey: 'ArrowDown',
      dy: 1,
      scoreBonus: 1,
    });
  } else {
    actions.push({
      id: 'lock',
      label: '锁定方块',
      kind: 'lock',
      hotkey: 'Enter',
      dropDistance: 0,
      scoreBonus: 0,
    });
  }

  const dropDistance = getDropDistance(board, active);
  actions.push({
    id: 'hard_drop',
    label: '硬降锁定',
    kind: 'drop',
    hotkey: 'Space',
    dropDistance,
    landingY: active.y + dropDistance,
    scoreBonus: dropDistance * 2,
  });

  actions.push({
    id: 'pause',
    label: '暂停对局',
    kind: 'control',
    hotkey: 'P',
    description: '冻结虚拟时钟与盘面状态',
  });

  return actions;
}

function apply(state, seat, actionId) {
  if (!state || typeof state !== 'object') {
    throw new Error('无效的游戏状态');
  }
  if (state.outcome !== null) {
    throw new Error('对局已结束，无法继续提交动作');
  }
  if (seat !== 0) {
    throw new Error(`非法行动席位：${String(seat)}（仅允许 0 号位）`);
  }
  if (typeof actionId !== 'string' || actionId.length === 0) {
    throw new Error(`非法动作 ID：${String(actionId)}`);
  }

  const legalList = legal(state, seat);
  if (!legalList.some((a) => a.id === actionId)) {
    throw new Error(`当前状态下动作 "${actionId}" 不合法`);
  }

  const next = cloneJson(state);
  next.step += 1;

  if (actionId === 'pause') {
    next.paused = true;
    next.pauseCount += 1;
    return next;
  }

  if (actionId === 'resume') {
    next.paused = false;
    return next;
  }

  const player = next.player;
  const activeBefore = player.active;
  const prevScore = player.score;

  const stepRes = stepActivePiece(player.board, activeBefore, actionId, player.level);
  if (!stepRes.ok) {
    throw new Error(`动作 "${actionId}" 执行失败`);
  }

  player.active = stepRes.active;
  player.score += stepRes.dropBonus;
  player.stats.softDropCells += stepRes.softDropAdded;
  player.stats.hardDropCells += stepRes.hardDropAdded;
  player.elapsedMs += (ACTION_TIME_MS[actionId] || 0) + (stepRes.autoLocked ? 150 : 0);

  if (!stepRes.locked) {
    if (next.options.mode === 'pve-timer') {
      syncGhostInTimerMode(next);
      checkAndResolveTerminal(next);
    }
    return next;
  }

  // Piece locked!
  const pieceIdx = player.pieceIndex;
  const pieceType = activeBefore.type;
  if (stepRes.active.wallKickUsed) {
    player.stats.wallKicksUsed += 1;
  }

  const lockRes = lockPieceOnBoard(player.board, stepRes.active);
  if (lockRes.lockedAboveTop) {
    player.board = lockRes.board;
    player.toppedOut = true;
    player.topOutReason = 'lock-out';
    player.active = null;
    const metrics = computeBoardMetrics(player.board);
    player.pieceLog.push({
      pieceIndex: pieceIdx,
      piece: pieceType,
      rot: stepRes.active.rot,
      x: stepRes.active.x,
      y: stepRes.active.y,
      linesCleared: 0,
      scoreDelta: (player.score - prevScore) + activeBefore.softDropCells,
      totalScore: player.score,
      totalLines: player.lines,
      holes: metrics.holes,
      maxHeight: metrics.maxHeight,
      bumpiness: metrics.bumpiness,
      actionsUsed: stepRes.active.actionsOnPiece,
      wallKickUsed: Boolean(stepRes.active.wallKickUsed),
      elapsedMs: player.elapsedMs,
      toppedOut: true,
    });

    if (next.ghost && (next.options.mode === 'pve-score' || next.options.mode === 'pve-race')) {
      if (!next.ghost.toppedOut && next.ghost.pieceIndex <= pieceIdx) {
        advanceGhostOnePiece(next);
      }
    }
    checkAndResolveTerminal(next);
    return next;
  }

  const clearInfo = computeLineClearScore({
    linesCleared: lockRes.linesCleared,
    gameLevel: player.level,
    prevCombo: player.combo,
    prevBackToBack: player.backToBack,
    perfectClear: lockRes.perfectClear,
  });

  player.board = lockRes.board;
  player.score += clearInfo.scoreDelta;
  player.lines += lockRes.linesCleared;
  player.level = 1 + Math.floor(player.lines / 10);
  player.combo = clearInfo.nextCombo;
  player.backToBack = clearInfo.nextBackToBack;
  player.piecesLocked += 1;
  player.pieceIndex += 1;

  recordLineStats(player.stats, lockRes.linesCleared, lockRes.perfectClear);
  const metrics = computeBoardMetrics(player.board);

  player.pieceLog.push({
    pieceIndex: pieceIdx,
    piece: pieceType,
    rot: stepRes.active.rot,
    x: stepRes.active.x,
    y: stepRes.active.y,
    linesCleared: lockRes.linesCleared,
    scoreDelta: (player.score - prevScore) + activeBefore.softDropCells,
    totalScore: player.score,
    totalLines: player.lines,
    holes: metrics.holes,
    maxHeight: metrics.maxHeight,
    bumpiness: metrics.bumpiness,
    actionsUsed: stepRes.active.actionsOnPiece,
    wallKickUsed: Boolean(stepRes.active.wallKickUsed),
    elapsedMs: player.elapsedMs,
    toppedOut: false,
  });

  // Synchronize independent Ghost Bot on the same piece sequence
  if (next.ghost) {
    if (next.options.mode === 'pve-score' || next.options.mode === 'pve-race') {
      if (!next.ghost.toppedOut && next.ghost.pieceIndex < player.pieceIndex) {
        advanceGhostOnePiece(next);
      }
    } else if (next.options.mode === 'pve-timer') {
      syncGhostInTimerMode(next);
    }
  }

  if (checkAndResolveTerminal(next)) {
    return next;
  }

  // Spawn next piece for player
  ensureSequenceLength(next._private, player.pieceIndex + next.options.previewCount + 2);
  const nextType = next._private.sequence[player.pieceIndex];
  const { piece: nextPiece, blocked } = spawnPiece(player.board, nextType);
  if (blocked) {
    player.toppedOut = true;
    player.topOutReason = 'block-out';
    player.active = null;
    if (
      next.ghost &&
      next.options.mode === 'pve-race' &&
      !next.ghost.toppedOut &&
      next.ghost.pieceIndex === player.pieceIndex &&
      spawnPiece(next.ghost.board, nextType).blocked
    ) {
      next.ghost.toppedOut = true;
      next.ghost.topOutReason = 'block-out';
    }
    checkAndResolveTerminal(next);
    return next;
  }

  player.active = nextPiece;
  return next;
}

function outcome(state) {
  if (!state || state.outcome === null) return null;
  return cloneJson(state.outcome);
}

export default {
  id: 'tetris',
  title: '俄罗斯方块',
  minSeats: 1,
  maxSeats: 1,
  rulesVersion: RULES_VERSION,
  evaluatorVersion: EVALUATOR_VERSION,
  publicOptions,
  publicOptionDetails,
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
};
