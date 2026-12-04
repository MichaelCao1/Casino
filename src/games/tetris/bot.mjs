import {
  ACTION_TIME_MS,
  BOARD_HEIGHT,
  BOARD_WIDTH,
  MAX_ACTIONS_PER_PIECE,
  boardToRowMasks,
  collidesMasks,
  computeLineClearScore,
  computeMaskMetrics,
  getDropDistance,
  getDropDistanceMasks,
  lockPieceOnMasks,
  stepActivePiece,
} from './engine.mjs';

export const BOT_EVAL_VERSION = 'tetris-eval-v1';
export const EVALUATOR_VERSION = BOT_EVAL_VERSION;
export const EVAL_METRIC = 'expectedScore';

export const botContract = Object.freeze({
  signals: Object.freeze([
    'isPaused',
    'maxHeight',
    'aggregateHeight',
    'holes',
    'bumpiness',
    'wellDepth',
    'dangerRatio',
    'canClearNow',
    'dropAddsHoles',
    'dropLandingHeight',
    'atBestTarget',
    'bestTargetDx',
    'bestTargetRotDelta',
    'bestPlacementLines',
    'bestPlacementHolesDelta',
    'hardDropQuality',
    'canScoreTetris',
    'scoreDiff',
    'linesDiff',
    'piecesRemaining',
    'linesToGoal',
  ]),
  actions: Object.freeze([
    'left',
    'right',
    'rotate_cw',
    'rotate_ccw',
    'soft_drop',
    'hard_drop',
    'lock',
    'resume',
  ]),
  signalLabels: Object.freeze({
    isPaused: '当前是否处于暂停状态（0/1）',
    maxHeight: '当前堆叠最大高度（0–20）',
    aggregateHeight: '十列高度总和（0–200）',
    holes: '当前空洞数量',
    bumpiness: '相邻列高低起伏度',
    wellDepth: '最深单格井深度',
    dangerRatio: '堆顶风险比例（0–1）',
    canClearNow: '立刻硬降可消除行数（0–4）',
    dropAddsHoles: '立刻硬降带来的空洞变化量',
    dropLandingHeight: '立刻硬降后的落点高度（0–20）',
    atBestTarget: '当前是否已对准推荐最佳落点（0/1）',
    bestTargetDx: '距推荐最佳落点的水平列差（负左正右）',
    bestTargetRotDelta: '距推荐最佳朝向的旋转差（1顺时针/-1逆时针/2翻转）',
    bestPlacementLines: '推荐最佳落点可消除行数（0–4）',
    bestPlacementHolesDelta: '推荐最佳落点的空洞变化量',
    hardDropQuality: '立刻硬降相对最佳落点的启发式分差（<=0）',
    canScoreTetris: '当前是否存在可触发四消（Tetris）的落点（0/1）',
    scoreDiff: '我方得分减去幽灵对手得分',
    linesDiff: '我方消行减去幽灵对手消行',
    piecesRemaining: '本局剩余可落方块数',
    linesToGoal: '竞速模式距目标行数差值（非竞速为 0）',
  }),
  actionLabels: Object.freeze({
    left: '左移一格',
    right: '右移一格',
    rotate_cw: '顺时针旋转（含 SRS 踢墙）',
    rotate_ccw: '逆时针旋转（含 SRS 踢墙）',
    soft_drop: '软降一格（+1 分）',
    hard_drop: '硬降并锁定（+2 分/格）',
    lock: '贴地立即锁定',
    resume: '恢复对局',
  }),
});

const UNIQUE_ROTS = Object.freeze({
  O: Object.freeze([0]),
  I: Object.freeze([0, 1]),
  S: Object.freeze([0, 1]),
  Z: Object.freeze([0, 1]),
  T: Object.freeze([0, 1, 2, 3]),
  J: Object.freeze([0, 1, 2, 3]),
  L: Object.freeze([0, 1, 2, 3]),
});

const LEVEL_WEIGHTS = Object.freeze({
  1: Object.freeze({
    landingHeight: -2.2,
    rowTransitions: -0.15,
    colTransitions: -0.25,
    holes: -1.1,
    holeDepth: -0.05,
    wellSums: -0.1,
    bumpiness: -0.15,
    lineBonus: Object.freeze([0, 6.0, 10.0, 14.0, 18.0]),
    scoreWeight: 0.001,
    centerBias: -0.35,
    dangerWeight: -1.0,
    includeTucks: false,
    lookaheadDepth: 0,
    beam1: 1,
    beam2: 0,
  }),
  2: Object.freeze({
    landingHeight: -4.2,
    rowTransitions: -3.0,
    colTransitions: -8.6,
    holes: -7.6,
    holeDepth: -0.6,
    wellSums: -3.0,
    bumpiness: -0.75,
    lineBonus: Object.freeze([0, 3.4, 8.2, 14.2, 26.0]),
    scoreWeight: 0.008,
    centerBias: 0,
    dangerWeight: -3.2,
    includeTucks: false,
    lookaheadDepth: 0,
    beam1: 1,
    beam2: 0,
  }),
  3: Object.freeze({
    landingHeight: -4.5,
    rowTransitions: -3.22,
    colTransitions: -9.35,
    holes: -8.1,
    holeDepth: -0.75,
    wellSums: -3.39,
    bumpiness: -0.82,
    lineBonus: Object.freeze([0, 3.5, 9.0, 16.5, 31.0]),
    scoreWeight: 0.015,
    centerBias: 0,
    dangerWeight: -3.8,
    includeTucks: true,
    lookaheadDepth: 1,
    beam1: 8,
    beam2: 0,
  }),
  4: Object.freeze({
    landingHeight: -4.55,
    rowTransitions: -3.25,
    colTransitions: -9.5,
    holes: -8.4,
    holeDepth: -0.82,
    wellSums: -3.45,
    bumpiness: -0.85,
    lineBonus: Object.freeze([0, 3.6, 9.6, 18.0, 36.0]),
    scoreWeight: 0.022,
    centerBias: 0,
    dangerWeight: -4.4,
    includeTucks: true,
    lookaheadDepth: 2,
    beam1: 10,
    beam2: 4,
  }),
});

export function normalizeLevel(level) {
  if (typeof level === 'string') {
    const k = level.trim().toLowerCase();
    if (k === 'easy' || k === 'novice' || k === 'beginner' || k === 'l1' || k === '1') return 1;
    if (k === 'normal' || k === 'medium' || k === 'standard' || k === 'l2' || k === '2') return 2;
    if (k === 'hard' || k === 'advanced' || k === 'l3' || k === '3') return 3;
    if (k === 'expert' || k === 'master' || k === 'pro' || k === 'l4' || k === '4') return 4;
    return 2;
  }
  const n = Number(level);
  if (!Number.isFinite(n)) return 2;
  if (n <= 1) return 1;
  if (n <= 2) return 2;
  if (n <= 3) return 3;
  return 4;
}

function scoreBoardPlacement(lockResult, metrics, scoreDelta, finalX, weights, mode, targetLines, currentLines) {
  if (lockResult.lockedAboveTop) {
    return -100000;
  }
  const lines = lockResult.linesCleared;
  let lineReward = weights.lineBonus[lines] ?? weights.lineBonus[4];
  if (mode === 'pve-race' && targetLines > 0) {
    if (currentLines + lines >= targetLines) {
      lineReward += 5000;
    } else {
      lineReward += lines * 4.5;
    }
  }
  const dangerExcess = Math.max(0, metrics.maxHeight - 12);
  const dangerPenalty = weights.dangerWeight * dangerExcess * dangerExcess;
  const perfectBonus = lockResult.perfectClear ? 80 : 0;
  const centerPenalty = weights.centerBias !== 0 ? weights.centerBias * Math.abs(finalX - 3) : 0;

  return (
    weights.landingHeight * lockResult.landingHeight +
    lineReward +
    weights.rowTransitions * metrics.rowTransitions +
    weights.colTransitions * metrics.colTransitions +
    weights.holes * metrics.holes +
    weights.holeDepth * metrics.holeDepth +
    weights.wellSums * metrics.wellSums +
    weights.bumpiness * metrics.bumpiness +
    weights.scoreWeight * scoreDelta +
    dangerPenalty +
    perfectBonus +
    centerPenalty
  );
}

// Enumerate all reachable legal placements from the current active piece using exact stepActivePiece physics.
export function enumerateReachablePlacements(board, active, gameLevel, includeTucks = false) {
  const rowMasks = boardToRowMasks(board);
  const placementsByKey = new Map();
  const visited = new Set();

  const startKey = `${active.x},${active.y},${active.rot}`;
  visited.add(startKey);

  const initialSoftDrop = active.softDropCells || 0;
  const queue = [
    {
      active,
      path: [],
      softDropBonus: initialSoftDrop,
    },
  ];

  const recordPlacement = (lockedActive, path, totalDropBonus, lockResult) => {
    const key = `${lockedActive.x},${lockedActive.y},${lockedActive.rot}`;
    const candidate = {
      key,
      finalX: lockedActive.x,
      finalY: lockedActive.y,
      finalRot: lockedActive.rot,
      path,
      pathLength: path.length,
      totalDropBonus,
      remainingDropBonus: totalDropBonus - initialSoftDrop,
      wallKickUsed: Boolean(lockedActive.wallKickUsed),
      lockResult,
      metrics: computeMaskMetrics(lockResult.rows),
    };
    const existing = placementsByKey.get(key);
    if (!existing) {
      placementsByKey.set(key, candidate);
      return;
    }
    if (
      candidate.pathLength < existing.pathLength ||
      (candidate.pathLength === existing.pathLength && candidate.totalDropBonus > existing.totalDropBonus)
    ) {
      placementsByKey.set(key, candidate);
    }
  };

  const maxDepth = 14;
  const maxNodes = 220;
  const moveActions = ['left', 'right', 'rotate_cw', 'rotate_ccw'];

  let head = 0;
  while (head < queue.length && head < maxNodes) {
    const node = queue[head];
    head += 1;

    // 1. Direct hard_drop from current pose (always legal)
    const hd = stepActivePiece(board, node.active, 'hard_drop', gameLevel);
    if (hd.ok) {
      const lockRes = lockPieceOnMasks(
        rowMasks,
        hd.active.type,
        hd.active.rot,
        hd.active.x,
        hd.active.y,
      );
      recordPlacement(
        hd.active,
        node.path.concat('hard_drop'),
        node.softDropBonus + hd.dropBonus,
        lockRes,
      );
    }

    // 2. Tuck exploration: soft_drop to resting row, then 1 slide/rotate + hard_drop
    if (includeTucks) {
      const dropDist = getDropDistance(board, node.active);
      if (
        dropDist > 0 &&
        node.active.actionsOnPiece + dropDist + 2 < MAX_ACTIONS_PER_PIECE
      ) {
        let cur = node.active;
        let ok = true;
        const softPath = node.path.slice();
        let softBonus = node.softDropBonus;
        for (let stepIdx = 0; stepIdx < dropDist; stepIdx += 1) {
          const sd = stepActivePiece(board, cur, 'soft_drop', gameLevel);
          if (!sd.ok || sd.locked) {
            ok = false;
            break;
          }
          cur = sd.active;
          softPath.push('soft_drop');
          softBonus += sd.dropBonus;
        }
        if (ok) {
          for (let m = 0; m < moveActions.length; m += 1) {
            const act = moveActions[m];
            const tucked = stepActivePiece(board, cur, act, gameLevel);
            if (!tucked.ok) continue;
            if (tucked.locked) {
              const lockRes = lockPieceOnMasks(
                rowMasks,
                tucked.active.type,
                tucked.active.rot,
                tucked.active.x,
                tucked.active.y,
              );
              recordPlacement(
                tucked.active,
                softPath.concat(act),
                softBonus + tucked.dropBonus,
                lockRes,
              );
            } else {
              const hd2 = stepActivePiece(board, tucked.active, 'hard_drop', gameLevel);
              if (hd2.ok) {
                const lockRes = lockPieceOnMasks(
                  rowMasks,
                  hd2.active.type,
                  hd2.active.rot,
                  hd2.active.x,
                  hd2.active.y,
                );
                recordPlacement(
                  hd2.active,
                  softPath.concat(act, 'hard_drop'),
                  softBonus + hd2.dropBonus,
                  lockRes,
                );
              }
            }
          }
        }
      }
    }

    // 3. Expand lateral and rotational BFS neighbors
    if (node.path.length >= maxDepth) continue;
    for (let m = 0; m < moveActions.length; m += 1) {
      const act = moveActions[m];
      const nextStep = stepActivePiece(board, node.active, act, gameLevel);
      if (!nextStep.ok) continue;
      if (nextStep.locked) {
        const lockRes = lockPieceOnMasks(
          rowMasks,
          nextStep.active.type,
          nextStep.active.rot,
          nextStep.active.x,
          nextStep.active.y,
        );
        recordPlacement(
          nextStep.active,
          node.path.concat(act),
          node.softDropBonus + nextStep.dropBonus,
          lockRes,
        );
        continue;
      }
      const nextKey = `${nextStep.active.x},${nextStep.active.y},${nextStep.active.rot}`;
      if (!visited.has(nextKey)) {
        visited.add(nextKey);
        queue.push({
          active: nextStep.active,
          path: node.path.concat(act),
          softDropBonus: node.softDropBonus,
        });
      }
    }
  }

  return Array.from(placementsByKey.values());
}

// Fast drop-only placement enumerator for visible preview lookahead.
export function enumerateDropPlacements(rowMasks, pieceType) {
  const spawnY = pieceType === 'I' ? -1 : 0;
  if (collidesMasks(rowMasks, pieceType, 0, 3, spawnY)) {
    return { blockedAtSpawn: true, placements: [] };
  }
  const rots = UNIQUE_ROTS[pieceType];
  const placements = [];
  for (let ri = 0; ri < rots.length; ri += 1) {
    const rot = rots[ri];
    for (let x = -2; x <= BOARD_WIDTH - 1; x += 1) {
      if (collidesMasks(rowMasks, pieceType, rot, x, spawnY)) continue;
      const dist = getDropDistanceMasks(rowMasks, pieceType, rot, x, spawnY);
      const finalY = spawnY + dist;
      const lockResult = lockPieceOnMasks(rowMasks, pieceType, rot, x, finalY);
      placements.push({
        x,
        y: finalY,
        rot,
        dropBonus: dist * 2,
        lockResult,
        metrics: computeMaskMetrics(lockResult.rows),
      });
    }
  }
  return { blockedAtSpawn: false, placements };
}

function compareCandidates(a, b) {
  if (a.totalValue !== b.totalValue) return b.totalValue - a.totalValue;
  if (a.pathLength !== b.pathLength) return a.pathLength - b.pathLength;
  if (a.finalY !== b.finalY) return b.finalY - a.finalY;
  if (a.finalX !== b.finalX) return a.finalX - b.finalX;
  return a.finalRot - b.finalRot;
}

export function chooseBestPlacement(params) {
  const {
    board,
    active,
    preview = [],
    level = 2,
    gameLevel = 1,
    combo = -1,
    backToBack = false,
    mode = 'pve-score',
    targetLines = 0,
    currentLines = 0,
    remainingPieces = 60,
  } = params;

  const normLevel = normalizeLevel(level);
  const weights = LEVEL_WEIGHTS[normLevel];
  const candidates = enumerateReachablePlacements(board, active, gameLevel, weights.includeTucks);

  const scored = candidates.map((cand) => {
    const clearInfo = computeLineClearScore({
      linesCleared: cand.lockResult.linesCleared,
      gameLevel,
      prevCombo: combo,
      prevBackToBack: backToBack,
      perfectClear: cand.lockResult.perfectClear,
    });
    const immediateScore = cand.totalDropBonus + clearInfo.scoreDelta;
    const baseValue = scoreBoardPlacement(
      cand.lockResult,
      cand.metrics,
      immediateScore,
      cand.finalX,
      weights,
      mode,
      targetLines,
      currentLines,
    );
    return {
      ...cand,
      immediateScore,
      nextCombo: clearInfo.nextCombo,
      nextBackToBack: clearInfo.nextBackToBack,
      nextLines: currentLines + cand.lockResult.linesCleared,
      baseValue,
      totalValue: baseValue - 0.001 * cand.pathLength,
    };
  });

  scored.sort(compareCandidates);

  const maxLookahead = Math.min(
    weights.lookaheadDepth,
    Array.isArray(preview) ? preview.length : 0,
    Math.max(0, remainingPieces - 1),
  );

  if (maxLookahead >= 1 && scored.length > 0) {
    const beam1 = scored.slice(0, Math.min(weights.beam1, scored.length));
    const nextType1 = preview[0];

    const ply1Results = [];
    for (let i = 0; i < beam1.length; i += 1) {
      const c1 = beam1[i];
      if (c1.lockResult.lockedAboveTop) {
        c1.totalValue = -100000 - 0.001 * c1.pathLength;
        continue;
      }
      if (mode === 'pve-race' && targetLines > 0 && c1.nextLines >= targetLines) {
        c1.totalValue = c1.baseValue + 5000 - 0.001 * c1.pathLength;
        continue;
      }
      const nextLevel1 = 1 + Math.floor(c1.nextLines / 10);
      const p1 = enumerateDropPlacements(c1.lockResult.rows, nextType1);
      if (p1.blockedAtSpawn || p1.placements.length === 0) {
        c1.totalValue = c1.baseValue - 15000 - 0.001 * c1.pathLength;
        continue;
      }

      let bestChild = null;
      for (let j = 0; j < p1.placements.length; j += 1) {
        const pl = p1.placements[j];
        const ci = computeLineClearScore({
          linesCleared: pl.lockResult.linesCleared,
          gameLevel: nextLevel1,
          prevCombo: c1.nextCombo,
          prevBackToBack: c1.nextBackToBack,
          perfectClear: pl.lockResult.perfectClear,
        });
        const sc = pl.dropBonus + ci.scoreDelta;
        const val = scoreBoardPlacement(
          pl.lockResult,
          pl.metrics,
          sc,
          pl.x,
          weights,
          mode,
          targetLines,
          c1.nextLines,
        );
        const combined = 0.25 * c1.baseValue + 0.75 * val + weights.scoreWeight * c1.immediateScore;
        if (!bestChild || combined > bestChild.combined) {
          bestChild = {
            parentIdx: i,
            combined,
            placement: pl,
            nextCombo: ci.nextCombo,
            nextBackToBack: ci.nextBackToBack,
            nextLines: c1.nextLines + pl.lockResult.linesCleared,
            accumScore: c1.immediateScore + sc,
          };
        }
      }

      if (bestChild) {
        c1.totalValue = bestChild.combined - 0.001 * c1.pathLength;
        ply1Results.push(bestChild);
      }
    }

    if (maxLookahead >= 2 && weights.beam2 > 0 && ply1Results.length > 0) {
      ply1Results.sort((a, b) => b.combined - a.combined);
      const topPly1 = ply1Results.slice(0, Math.min(weights.beam2, ply1Results.length));
      const nextType2 = preview[1];

      for (let k = 0; k < topPly1.length; k += 1) {
        const node1 = topPly1[k];
        const parent = beam1[node1.parentIdx];
        if (node1.placement.lockResult.lockedAboveTop) continue;
        if (mode === 'pve-race' && targetLines > 0 && node1.nextLines >= targetLines) continue;
        const nextLevel2 = 1 + Math.floor(node1.nextLines / 10);
        const p2 = enumerateDropPlacements(node1.placement.lockResult.rows, nextType2);
        if (p2.blockedAtSpawn || p2.placements.length === 0) {
          parent.totalValue = Math.min(parent.totalValue, parent.baseValue - 10000) - 0.001 * parent.pathLength;
          continue;
        }
        let best2 = -Infinity;
        for (let j = 0; j < p2.placements.length; j += 1) {
          const pl2 = p2.placements[j];
          const ci2 = computeLineClearScore({
            linesCleared: pl2.lockResult.linesCleared,
            gameLevel: nextLevel2,
            prevCombo: node1.nextCombo,
            prevBackToBack: node1.nextBackToBack,
            perfectClear: pl2.lockResult.perfectClear,
          });
          const sc2 = pl2.dropBonus + ci2.scoreDelta;
          const val2 = scoreBoardPlacement(
            pl2.lockResult,
            pl2.metrics,
            sc2,
            pl2.x,
            weights,
            mode,
            targetLines,
            node1.nextLines,
          );
          if (val2 > best2) best2 = val2;
        }
        const combined2 =
          0.18 * parent.baseValue +
          0.32 * node1.combined +
          0.5 * best2 +
          weights.scoreWeight * node1.accumScore;
        parent.totalValue = combined2 - 0.001 * parent.pathLength;
      }
    }

    scored.sort(compareCandidates);
  }

  return {
    best: scored[0] || null,
    candidates: scored,
  };
}

function getActionId(action) {
  return typeof action === 'string' ? action : action.id;
}

export function bot(stateView, legalActions, level = 2) {
  if (!Array.isArray(legalActions) || legalActions.length === 0) {
    return null;
  }
  const legalIds = legalActions.map(getActionId);
  if (legalIds.length === 1) {
    return legalIds[0];
  }
  if (stateView?.paused && legalIds.includes('resume')) {
    return 'resume';
  }
  const active = stateView?.active || stateView?.player?.active;
  const board = stateView?.board || stateView?.player?.board;
  if (!active || !board) {
    return legalIds.find((id) => id !== 'pause') || legalIds[0];
  }

  const player = stateView.player || {};
  const config = stateView.config || {};
  const result = chooseBestPlacement({
    board,
    active,
    preview: stateView.preview || player.preview || [],
    level,
    gameLevel: player.level || 1,
    combo: player.combo ?? -1,
    backToBack: Boolean(player.backToBack),
    mode: stateView.mode || config.mode || 'pve-score',
    targetLines: config.targetLines || 0,
    currentLines: player.lines || 0,
    remainingPieces: player.remainingPieces ?? 60,
  });

  if (result.best && result.best.path.length > 0) {
    const firstAction = result.best.path[0];
    if (legalIds.includes(firstAction)) {
      return firstAction;
    }
  }
  if (legalIds.includes('hard_drop')) return 'hard_drop';
  if (legalIds.includes('lock')) return 'lock';
  return legalIds.find((id) => id !== 'pause') || legalIds[0];
}

function shortestRotDelta(fromRot, toRot) {
  const diff = (toRot - fromRot + 4) & 3;
  if (diff === 3) return -1;
  return diff; // 0, 1, 2
}

export function signals(view, legalActions = []) {
  const paused = Boolean(view?.paused);
  const player = view?.player || {};
  const ghost = view?.ghost || null;
  const config = view?.config || {};
  const board = view?.board || player.board;
  const active = view?.active || player.active;

  const baseMetrics = board
    ? computeMaskMetrics(boardToRowMasks(board))
    : {
      maxHeight: 0,
      aggregateHeight: 0,
      holes: 0,
      bumpiness: 0,
      wellDepth: 0,
    };

  const scoreDiff = ghost ? (player.score || 0) - (ghost.score || 0) : 0;
  const linesDiff = ghost ? (player.lines || 0) - (ghost.lines || 0) : 0;
  const piecesRemaining = player.remainingPieces ?? 0;
  const linesToGoal =
    config.mode === 'pve-race' && config.targetLines
      ? Math.max(0, config.targetLines - (player.lines || 0))
      : 0;

  if (!board || !active) {
    return {
      isPaused: paused ? 1 : 0,
      maxHeight: baseMetrics.maxHeight,
      aggregateHeight: baseMetrics.aggregateHeight,
      holes: baseMetrics.holes,
      bumpiness: baseMetrics.bumpiness,
      wellDepth: baseMetrics.wellDepth,
      dangerRatio: Number((baseMetrics.maxHeight / BOARD_HEIGHT).toFixed(4)),
      canClearNow: 0,
      dropAddsHoles: 0,
      dropLandingHeight: 0,
      atBestTarget: 0,
      bestTargetDx: 0,
      bestTargetRotDelta: 0,
      bestPlacementLines: 0,
      bestPlacementHolesDelta: 0,
      hardDropQuality: 0,
      canScoreTetris: 0,
      scoreDiff,
      linesDiff,
      piecesRemaining,
      linesToGoal,
    };
  }

  const rowMasks = boardToRowMasks(board);
  const dropDist = getDropDistance(board, active);
  const nowLock = lockPieceOnMasks(rowMasks, active.type, active.rot, active.x, active.y + dropDist);
  const nowMetrics = computeMaskMetrics(nowLock.rows);

  const search = chooseBestPlacement({
    board,
    active,
    preview: view?.preview || player.preview || [],
    level: 2,
    gameLevel: player.level || 1,
    combo: player.combo ?? -1,
    backToBack: Boolean(player.backToBack),
    mode: view?.mode || config.mode || 'pve-score',
    targetLines: config.targetLines || 0,
    currentLines: player.lines || 0,
    remainingPieces: piecesRemaining || 60,
  });

  const best = search.best;
  const nowKey = `${active.x},${active.y + dropDist},${active.rot}`;
  const nowCand = search.candidates.find((c) => c.key === nowKey) || null;
  const canScoreTetris = search.candidates.some((c) => c.lockResult.linesCleared === 4) ? 1 : 0;

  const atBestTarget =
    best && best.path.length === 1 && (best.path[0] === 'hard_drop' || best.path[0] === 'lock')
      ? 1
      : 0;
  const bestTargetDx = best ? best.finalX - active.x : 0;
  const bestTargetRotDelta = best ? shortestRotDelta(active.rot, best.finalRot) : 0;
  const bestPlacementLines = best ? best.lockResult.linesCleared : 0;
  const bestPlacementHolesDelta = best ? best.metrics.holes - baseMetrics.holes : 0;
  const hardDropQuality =
    best && nowCand ? Number(Math.min(0, nowCand.baseValue - best.baseValue).toFixed(3)) : 0;

  // Keep reference to legalActions so signature matches contract cleanly
  const _hasLegal = Array.isArray(legalActions) && legalActions.length > 0;

  return {
    isPaused: paused ? 1 : 0,
    maxHeight: baseMetrics.maxHeight,
    aggregateHeight: baseMetrics.aggregateHeight,
    holes: baseMetrics.holes,
    bumpiness: baseMetrics.bumpiness,
    wellDepth: baseMetrics.wellDepth,
    dangerRatio: Number((baseMetrics.maxHeight / BOARD_HEIGHT).toFixed(4)),
    canClearNow: nowLock.linesCleared,
    dropAddsHoles: nowMetrics.holes - baseMetrics.holes,
    dropLandingHeight: Number(nowLock.landingHeight.toFixed(2)),
    atBestTarget: _hasLegal ? atBestTarget : 0,
    bestTargetDx,
    bestTargetRotDelta,
    bestPlacementLines,
    bestPlacementHolesDelta,
    hardDropQuality,
    canScoreTetris,
    scoreDiff,
    linesDiff,
    piecesRemaining,
    linesToGoal,
  };
}

function estimateContinuationScore(metrics, gameLevel, remPieces, mode) {
  if (remPieces <= 0) return 0;
  const horizon = Math.min(remPieces, 20);
  const maxPotentialPerPiece = (mode === 'pve-race' ? 75 : 95) * gameLevel;
  const maxFuture = horizon * maxPotentialPerPiece;

  const dangerExcess = Math.max(0, metrics.maxHeight - 10);
  const quality =
    -7.5 * metrics.holes -
    0.65 * metrics.holeDepth -
    1.35 * metrics.bumpiness -
    1.6 * metrics.maxHeight -
    0.35 * (metrics.rowTransitions - 40) -
    1.1 * (metrics.colTransitions - 10) -
    0.9 * metrics.wellSums -
    2.8 * dangerExcess * dangerExcess;

  const efficiency = 1 / (1 + Math.exp(-(quality + 28) / 22));
  return maxFuture * efficiency;
}

function parseEvalBudget(budget) {
  if (typeof budget === 'number' && Number.isFinite(budget)) {
    return Math.max(12, Math.floor(budget));
  }
  if (budget && typeof budget === 'object') {
    const raw = budget.maxSamples ?? budget.samples ?? budget.nodes ?? 240;
    if (Number.isFinite(Number(raw))) {
      return Math.max(12, Math.floor(Number(raw)));
    }
  }
  return 240;
}

export function evaluate(view, legalActions, budget) {
  const legalList = Array.isArray(legalActions) ? legalActions : [];
  const legalIds = legalList.map(getActionId);
  const maxSamples = parseEvalBudget(budget);

  if (legalIds.length === 0) {
    return {
      metric: EVAL_METRIC,
      evaluatorVersion: EVALUATOR_VERSION,
      calibrated: false,
      samples: 0,
      version: BOT_EVAL_VERSION,
      values: {},
      bestAction: null,
      uncertainty: {
        kind: 'terminal-or-empty',
        previewHorizon: 0,
        reason: '当前无合法动作。',
      },
    };
  }

  const player = view?.player || {};
  const config = view?.config || {};
  const board = view?.board || player.board;
  const active = view?.active || player.active;
  const mode = view?.mode || config.mode || 'pve-score';
  const baseScore = Number(player.score || 0);
  const baseLines = Number(player.lines || 0);
  const baseLevel = Number(player.level || 1);
  const baseCombo = player.combo ?? -1;
  const baseB2B = Boolean(player.backToBack);
  const remainingPieces = Math.max(1, Number(player.remainingPieces ?? 40));
  const visiblePreview = Array.isArray(view?.preview)
    ? view.preview
    : (Array.isArray(player.preview) ? player.preview : []);

  const gameplayActionCount = legalIds.filter((id) => id !== 'pause').length || 1;
  const perActionBudget = Math.max(12, Math.floor(maxSamples / gameplayActionCount));

  const previewDepth =
    perActionBudget >= 140 && visiblePreview.length >= 2 && remainingPieces >= 3
      ? 2
      : (perActionBudget >= 45 && visiblePreview.length >= 1 && remainingPieces >= 2 ? 1 : 0);

  let totalSamples = 0;

  const projectLocked = (lockResult, metrics, dropBonus, allowLookahead, counter) => {
    counter.used += 1;
    if (lockResult.lockedAboveTop) {
      return baseScore + dropBonus;
    }
    const clearInfo = computeLineClearScore({
      linesCleared: lockResult.linesCleared,
      gameLevel: baseLevel,
      prevCombo: baseCombo,
      prevBackToBack: baseB2B,
      perfectClear: lockResult.perfectClear,
    });
    const immediateGain = dropBonus + clearInfo.scoreDelta;
    const remAfter1 = Math.max(0, remainingPieces - 1);
    const nextLines1 = baseLines + lockResult.linesCleared;
    const nextLevel1 = 1 + Math.floor(nextLines1 / 10);

    if (remAfter1 === 0) {
      return baseScore + immediateGain;
    }

    if (allowLookahead && previewDepth >= 1) {
      const p1 = enumerateDropPlacements(lockResult.rows, visiblePreview[0]);
      if (p1.blockedAtSpawn || p1.placements.length === 0) {
        return baseScore + immediateGain;
      }
      let bestP1Total = -Infinity;
      const scoredP1 = [];
      for (let i = 0; i < p1.placements.length; i += 1) {
        counter.used += 1;
        const pl = p1.placements[i];
        if (pl.lockResult.lockedAboveTop) {
          const v = baseScore + immediateGain + pl.dropBonus;
          if (v > bestP1Total) bestP1Total = v;
          continue;
        }
        const ci1 = computeLineClearScore({
          linesCleared: pl.lockResult.linesCleared,
          gameLevel: nextLevel1,
          prevCombo: clearInfo.nextCombo,
          prevBackToBack: clearInfo.nextBackToBack,
          perfectClear: pl.lockResult.perfectClear,
        });
        const gain1 = pl.dropBonus + ci1.scoreDelta;
        const nextLines2 = nextLines1 + pl.lockResult.linesCleared;
        const nextLevel2 = 1 + Math.floor(nextLines2 / 10);
        const cont1 = estimateContinuationScore(pl.metrics, nextLevel2, remAfter1 - 1, mode);
        const total1 = baseScore + immediateGain + gain1 + cont1;
        if (total1 > bestP1Total) bestP1Total = total1;
        if (previewDepth >= 2 && remAfter1 >= 2) {
          scoredP1.push({
            pl,
            gain1,
            ci1,
            nextLines2,
            nextLevel2,
            total1,
          });
        }
      }

      if (previewDepth >= 2 && scoredP1.length > 0) {
        scoredP1.sort((a, b) => b.total1 - a.total1);
        const top2 = scoredP1.slice(0, Math.min(2, scoredP1.length));
        let bestP2Total = -Infinity;
        for (let k = 0; k < top2.length; k += 1) {
          const item = top2[k];
          const p2 = enumerateDropPlacements(item.pl.lockResult.rows, visiblePreview[1]);
          if (p2.blockedAtSpawn || p2.placements.length === 0) {
            const v = baseScore + immediateGain + item.gain1;
            if (v > bestP2Total) bestP2Total = v;
            continue;
          }
          for (let j = 0; j < p2.placements.length; j += 1) {
            counter.used += 1;
            const pl2 = p2.placements[j];
            if (pl2.lockResult.lockedAboveTop) {
              const v = baseScore + immediateGain + item.gain1 + pl2.dropBonus;
              if (v > bestP2Total) bestP2Total = v;
              continue;
            }
            const ci2 = computeLineClearScore({
              linesCleared: pl2.lockResult.linesCleared,
              gameLevel: item.nextLevel2,
              prevCombo: item.ci1.nextCombo,
              prevBackToBack: item.ci1.nextBackToBack,
              perfectClear: pl2.lockResult.perfectClear,
            });
            const gain2 = pl2.dropBonus + ci2.scoreDelta;
            const nextLevel3 = 1 + Math.floor((item.nextLines2 + pl2.lockResult.linesCleared) / 10);
            const cont2 = estimateContinuationScore(pl2.metrics, nextLevel3, remAfter1 - 2, mode);
            const total2 = baseScore + immediateGain + item.gain1 + gain2 + cont2;
            if (total2 > bestP2Total) bestP2Total = total2;
          }
        }
        if (bestP2Total > -Infinity) {
          return bestP2Total;
        }
      }

      if (bestP1Total > -Infinity) {
        return bestP1Total;
      }
    }

    const cont = estimateContinuationScore(metrics, nextLevel1, remAfter1, mode);
    return baseScore + immediateGain + cont;
  };

  const bestFromActive = (startActive, prefixBonus, tempoPenalty, counter) => {
    const placements = enumerateReachablePlacements(board, startActive, baseLevel, false);
    if (placements.length === 0) {
      return baseScore + prefixBonus;
    }
    const quick = placements.map((p) => {
      const q = projectLocked(p.lockResult, p.metrics, prefixBonus + p.remainingDropBonus, false, counter);
      return { p, q };
    });
    quick.sort((a, b) => b.q - a.q);

    let bestScore = -Infinity;
    const refineCount = previewDepth > 0 ? Math.min(previewDepth >= 2 ? 2 : 1, quick.length) : 0;
    for (let i = 0; i < refineCount; i += 1) {
      const cand = quick[i].p;
      const refined = projectLocked(cand.lockResult, cand.metrics, prefixBonus + cand.remainingDropBonus, true, counter);
      const adj = refined - 0.25 * cand.pathLength - tempoPenalty;
      if (adj > bestScore) bestScore = adj;
    }
    if (bestScore === -Infinity) {
      bestScore = quick[0].q - 0.25 * quick[0].p.pathLength - tempoPenalty;
    }
    return bestScore;
  };

  const values = {};
  const rowMasks = board ? boardToRowMasks(board) : null;
  let hasPauseAction = false;

  for (let i = 0; i < legalIds.length; i += 1) {
    const actionId = legalIds[i];

    if (actionId === 'pause') {
      hasPauseAction = true;
      continue;
    }

    if (!board || !active) {
      values[actionId] = Number(baseScore.toFixed(2));
      continue;
    }

    const counter = { used: 0 };

    if (actionId === 'resume') {
      const val = bestFromActive(active, 0, 0, counter);
      values[actionId] = Number(Math.max(baseScore, val).toFixed(2));
      totalSamples += counter.used;
      continue;
    }

    const step = stepActivePiece(board, active, actionId, baseLevel);
    if (!step.ok) {
      values[actionId] = Number(baseScore.toFixed(2));
      continue;
    }

    const timerPenalty = mode === 'pve-timer' ? (ACTION_TIME_MS[actionId] || 0) * 0.012 : 0;

    if (step.locked) {
      const lockRes = lockPieceOnMasks(
        rowMasks,
        step.active.type,
        step.active.rot,
        step.active.x,
        step.active.y,
      );
      const metrics = computeMaskMetrics(lockRes.rows);
      const val = projectLocked(lockRes, metrics, step.dropBonus, previewDepth > 0, counter) - timerPenalty;
      values[actionId] = Number(Math.max(baseScore + step.dropBonus, val).toFixed(2));
    } else {
      const val = bestFromActive(step.active, step.dropBonus, 0.25 + timerPenalty, counter);
      values[actionId] = Number(Math.max(baseScore + step.dropBonus, val).toFixed(2));
    }
    totalSamples += counter.used;
  }

  let bestAction = legalIds.find((id) => id !== 'pause') || legalIds[0];
  let bestVal = -Infinity;
  let worstVal = Infinity;
  for (let i = 0; i < legalIds.length; i += 1) {
    const id = legalIds[i];
    if (id === 'pause') continue;
    if (values[id] > bestVal) {
      bestVal = values[id];
      bestAction = id;
    }
    if (values[id] < worstVal) {
      worstVal = values[id];
    }
  }

  // `pause` 属于对局控制指令而非竞技走法：保留键以兼容测试契约，但分数严格低于任意竞技动作，绝不被评为最佳动作
  if (hasPauseAction) {
    const floor = worstVal < Infinity ? worstVal - 1 : baseScore - 1;
    values.pause = Number(floor.toFixed(2));
  }

  return {
    metric: EVAL_METRIC,
    evaluatorVersion: EVALUATOR_VERSION,
    calibrated: false,
    samples: totalSamples,
    version: BOT_EVAL_VERSION,
    values,
    bestAction,
    uncertainty: {
      kind: 'heuristic-preview-horizon',
      previewHorizon: previewDepth,
      reason: '估值仅基于当前棋盘与公开可见预览队列的确定性推演及结构启发式，未模拟未公开的后续 7-bag 序列，且未经大规模实盘胜率校准。',
    },
  };
}
