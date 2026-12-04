// Deterministic level 1-10 Go Bot, declarative tactical signals,
// botContract metadata, and honest bounded evaluator.
// Only reads public observation `view` and `legalActions` (no hidden state).

import {
  DEFAULT_KOMI,
  analyzeTacticalBoard,
  assessDeadGroups,
  fromCoord,
  idxToCoord,
  matrixToFlat,
  scoreChineseArea,
  simulatePlayFlat,
} from './board.mjs';

export const EVALUATOR_VERSION = 'go-area-tactical-v1';

export const botContract = {
  signals: [
    'phase_scoring',
    'move_count',
    'board_fill_ratio',
    'score_diff',
    'my_stones',
    'opp_stones',
    'my_captures',
    'opp_captures',
    'my_atari_groups',
    'my_atari_stones',
    'opp_atari_groups',
    'opp_atari_stones',
    'my_low_lib_groups',
    'opp_low_lib_groups',
    'opp_just_passed',
    'opponent_agreed',
    'dead_stone_count',
    'legal_play_count',
    'can_capture',
    'max_capture_gain',
    'can_save_atari',
    'unsettled_points',
    'dead_discrepancy',
  ],
  actions: [
    'play',
    'pass',
    'agree_score',
    'resume_play',
    'mark_dead',
    'unmark_dead',
    'resign',
  ],
  signalLabels: {
    phase_scoring: '是否处于死子点目阶段（0/1）',
    move_count: '已行棋手数',
    board_fill_ratio: '棋盘落子占比（0~1）',
    score_diff: '当前中国规则形势估计分差（正值领先）',
    my_stones: '己方盘面子数',
    opp_stones: '对方盘面子数',
    my_captures: '己方累计提子数',
    opp_captures: '对方累计提子数',
    my_atari_groups: '己方被打吃（1气）棋块数',
    my_atari_stones: '己方被打吃棋子总数',
    opp_atari_groups: '对方被打吃（1气）棋块数',
    opp_atari_stones: '对方被打吃棋子总数',
    my_low_lib_groups: '己方弱棋（2气）棋块数',
    opp_low_lib_groups: '对方弱棋（2气）棋块数',
    opp_just_passed: '对手上一手是否停着（0/1）',
    opponent_agreed: '点目阶段对手是否已同意（0/1）',
    dead_stone_count: '当前已标记死子数',
    legal_play_count: '当前合法落子点数',
    can_capture: '是否存在立即提子手（0/1）',
    max_capture_gain: '单手最大可提子数',
    can_save_atari: '是否存在可救出己方打吃块的手（0/1）',
    unsettled_points: '未定型公共/争夺交叉点数',
    dead_discrepancy: '当前死子标记与死活评估不一致的子数',
  },
  actionLabels: {
    play: '落子',
    pass: '停着（虚手）',
    agree_score: '确认点目结算',
    resume_play: '死活有争议，恢复行棋',
    mark_dead: '标记死子',
    unmark_dead: '取消死子标记',
    resign: '认输',
  },
};

function round2(x) {
  return Math.round(x * 100) / 100;
}

function deterministicNoise(a, b, c, amplitude) {
  if (amplitude <= 0) return 0;
  let h = (
    Math.imul((a + 1) | 0, 0x9e3779b1) ^
    Math.imul((b + 7) | 0, 0x85ebca77) ^
    Math.imul((c + 13) | 0, 0xc2b2ae3d)
  ) >>> 0;
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d) >>> 0;
  h = (h ^ (h >>> 12)) >>> 0;
  return ((h / 0xffffffff) * 2 - 1) * amplitude;
}

function resolveActorSeat(view) {
  if (view.turn === 0 || view.turn === 1) return view.turn;
  if (view.viewer === 0 || view.viewer === 1) return view.viewer;
  if (view.seat === 0 || view.seat === 1) return view.seat;
  return 0;
}

function getDeadIndexSet(view, size) {
  const set = new Set();
  if (Array.isArray(view.deadStones)) {
    for (const coord of view.deadStones) {
      const parsed = fromCoord(coord, size);
      if (parsed) set.add(parsed.idx);
    }
  }
  return set;
}

function estimateAreaScoreDiff(flat, size, seat, blackSeat, whiteSeat, komi, analysis) {
  const opp = 1 - seat;
  const total = size * size;
  const { groupId, groups } = analysis.groupData;
  const { regions, cellRegion, potential } = analysis;
  const maxCertainRegion = Math.floor(total * 0.65);

  let diff = 0;
  for (let i = 0; i < total; i++) {
    const v = flat[i];
    if (v >= 0) {
      const libs = groups[groupId[i]].libCount;
      const weight = libs === 1 ? 0.35 : (libs === 2 ? 0.85 : 1.0);
      diff += v === seat ? weight : -weight;
    } else {
      const rid = cellRegion[i];
      const reg = rid >= 0 ? regions[rid] : null;
      if (reg && reg.owner === seat && reg.minBorderLibs >= 2 && reg.size <= maxCertainRegion) {
        diff += 0.96;
      } else if (reg && reg.owner === opp && reg.minBorderLibs >= 2 && reg.size <= maxCertainRegion) {
        diff -= 0.96;
      } else {
        const p = seat === 0 ? potential[i] : -potential[i];
        const x = p * 2.2;
        diff += (x / (1 + Math.abs(x))) * 0.9;
      }
    }
  }

  if (seat === whiteSeat) diff += komi;
  else if (seat === blackSeat) diff -= komi;

  return round2(diff);
}

function createEvalContext(flat, size, seat, view, analysis) {
  const total = size * size;
  let myStones = 0;
  let oppStones = 0;
  for (let i = 0; i < total; i++) {
    if (flat[i] === seat) myStones++;
    else if (flat[i] === 1 - seat) oppStones++;
  }
  const totalStones = myStones + oppStones;
  const fillRatio = totalStones / total;
  const moveCount = Number.isFinite(view.moveCount) ? view.moveCount : totalStones;

  let lastMoveIdx = -1;
  if (view.lastMove && Number.isInteger(view.lastMove.row) && Number.isInteger(view.lastMove.col)) {
    lastMoveIdx = view.lastMove.row * size + view.lastMove.col;
  }

  return {
    size,
    total,
    seat,
    opp: 1 - seat,
    myStones,
    oppStones,
    totalStones,
    fillRatio,
    moveCount,
    lastMoveIdx,
    settledOppMaxSize: Math.min(10, Math.max(4, Math.floor(total * 0.22))),
    lateGame: moveCount >= Math.floor(total * 0.85),
    veryLateGame: moveCount >= Math.floor(total * 1.15),
    forceSettle: moveCount >= Math.floor(total * 1.35),
    libMark: new Int32Array(total),
    stamp: 1,
    analysis,
  };
}

/**
 * Compute local tactical features & resulting liberties for placing `seat` at `idx`.
 */
function inspectPlayMove(flat, idx, ctx) {
  const { size, seat, opp, analysis, libMark } = ctx;
  const { groupId, groups } = analysis.groupData;
  const r = (idx / size) | 0;
  const c = idx - r * size;

  const stamp = ++ctx.stamp;
  let emptyNbs = 0;
  let friendlyNbCount = 0;
  let enemyNbCount = 0;
  const fGids = [-1, -1, -1, -1];
  const eGids = [-1, -1, -1, -1];

  const checkNb = (nb) => {
    const v = flat[nb];
    if (v < 0) {
      emptyNbs++;
      libMark[nb] = stamp;
      return;
    }
    const gid = groupId[nb];
    if (v === seat) {
      for (let k = 0; k < friendlyNbCount; k++) if (fGids[k] === gid) return;
      fGids[friendlyNbCount++] = gid;
    } else if (v === opp) {
      for (let k = 0; k < enemyNbCount; k++) if (eGids[k] === gid) return;
      eGids[enemyNbCount++] = gid;
    }
  };

  if (r > 0) checkNb(idx - size);
  if (r + 1 < size) checkNb(idx + size);
  if (c > 0) checkNb(idx - 1);
  if (c + 1 < size) checkNb(idx + 1);

  let capturedStones = 0;
  let oppAtariTargetStones = 0;
  let weakEnemyPressure = 0;
  let capturedAdjLibs = 0;
  for (let k = 0; k < enemyNbCount; k++) {
    const eg = groups[eGids[k]];
    if (eg.libCount === 1) {
      capturedStones += eg.stones.length;
      for (let s = 0; s < eg.stones.length; s++) {
        const sIdx = eg.stones[s];
        const sr = (sIdx / size) | 0;
        const sc = sIdx - sr * size;
        if (Math.abs(sr - r) + Math.abs(sc - c) === 1 && libMark[sIdx] !== stamp) {
          libMark[sIdx] = stamp;
          capturedAdjLibs++;
        }
      }
    } else if (eg.libCount === 2) {
      oppAtariTargetStones += eg.stones.length;
    } else if (eg.libCount === 3) {
      weakEnemyPressure += eg.stones.length;
    }
  }

  let savedAtariStones = 0;
  let weakFriendlyBoost = 0;
  let newSize = 1;
  let newLibs = emptyNbs + capturedAdjLibs;
  libMark[idx] = stamp; // exclude placed intersection itself

  for (let k = 0; k < friendlyNbCount; k++) {
    const fg = groups[fGids[k]];
    newSize += fg.stones.length;
    if (fg.libCount === 1) savedAtariStones += fg.stones.length;
    else if (fg.libCount === 2) weakFriendlyBoost += fg.stones.length;

    const lim = Math.min(fg.libs.length, 6);
    for (let l = 0; l < lim; l++) {
      const lIdx = fg.libs[l];
      if (libMark[lIdx] !== stamp) {
        libMark[lIdx] = stamp;
        newLibs++;
      }
    }
    if (fg.libs.length > 6) {
      newLibs += fg.libs.length - 6;
    }
  }

  // Also check if captured enemy stones free liberties on adjacent friendly groups
  if (capturedStones > 0 && friendlyNbCount > 0 && newLibs < 2) {
    for (let k = 0; k < enemyNbCount; k++) {
      const eg = groups[eGids[k]];
      if (eg.libCount !== 1) continue;
      for (let s = 0; s < eg.stones.length; s++) {
        const sIdx = eg.stones[s];
        if (libMark[sIdx] === stamp) continue;
        const sr = (sIdx / size) | 0;
        const sc = sIdx - sr * size;
        const touchesFriendly = (
          (sr > 0 && flat[sIdx - size] === seat && fGids.includes(groupId[sIdx - size])) ||
          (sr + 1 < size && flat[sIdx + size] === seat && fGids.includes(groupId[sIdx + size])) ||
          (sc > 0 && flat[sIdx - 1] === seat && fGids.includes(groupId[sIdx - 1])) ||
          (sc + 1 < size && flat[sIdx + 1] === seat && fGids.includes(groupId[sIdx + 1]))
        );
        if (touchesFriendly) {
          libMark[sIdx] = stamp;
          newLibs++;
        }
      }
    }
  }

  return {
    r,
    c,
    emptyNbs,
    friendlyNbCount,
    enemyNbCount,
    capturedStones,
    savedAtariStones,
    oppAtariTargetStones,
    weakFriendlyBoost,
    weakEnemyPressure,
    newSize,
    newLibs,
  };
}

/**
 * Heuristic utility of a legal play move. Values <= PASS_THRESHOLD (~0.5) indicate
 * settled / unprofitable moves where passing is preferable.
 */
function scorePlayMove(flat, idx, ctx, shapeScale = 1.0) {
  const { size, seat, opp, analysis } = ctx;
  const feat = inspectPlayMove(flat, idx, ctx);
  const {
    r,
    c,
    emptyNbs,
    friendlyNbCount,
    enemyNbCount,
    capturedStones,
    savedAtariStones,
    oppAtariTargetStones,
    weakFriendlyBoost,
    weakEnemyPressure,
    newSize,
    newLibs,
  } = feat;

  // 1. Protect own true eyes
  if (analysis.trueEyeOwner[idx] === seat && capturedStones === 0 && savedAtariStones === 0) {
    return { score: -65, feat };
  }

  const rid = analysis.cellRegion[idx];
  const reg = rid >= 0 ? analysis.regions[rid] : null;

  // 2. Do not waste moves inside completely enclosed safe own territory
  if (reg && reg.owner === seat && reg.minBorderLibs >= 2 && capturedStones === 0 && savedAtariStones === 0) {
    return { score: -36, feat };
  }

  // 3. Do not throw pointless stones into settled opponent territory
  if (reg && reg.owner === opp && capturedStones === 0 && savedAtariStones === 0) {
    const oppSettled = (
      ctx.oppStones >= 3 && (
        reg.size <= ctx.settledOppMaxSize ||
        ctx.lateGame ||
        (ctx.fillRatio >= 0.38 && reg.size <= 18 && emptyNbs <= 2)
      )
    );
    if (oppSettled) {
      if (reg.minBorderLibs >= 3) {
        return { score: -32, feat };
      }
      if (!(oppAtariTargetStones > 0 && newLibs >= 2)) {
        return { score: -26, feat };
      }
    }
  }

  // 4. Late-game convergence safeguards
  if (ctx.forceSettle) {
    return { score: -20, feat };
  }
  if (ctx.veryLateGame && capturedStones < 2 && savedAtariStones === 0) {
    return { score: -20, feat };
  }
  if (ctx.lateGame && reg && reg.owner !== -1 && capturedStones === 0 && savedAtariStones === 0) {
    return { score: -22, feat };
  }

  let score = 0;

  // 5. Immediate captures
  if (capturedStones > 0) {
    if (capturedStones === 1 && newLibs === 1 && savedAtariStones === 0) {
      // Potential ko or snapback capture
      score += 14;
    } else {
      score += 24 * capturedStones + 10;
    }
  }

  // 6. Atari saves
  if (savedAtariStones > 0) {
    if (newLibs >= 3) {
      score += 20 * savedAtariStones + 14;
    } else if (newLibs === 2) {
      score += 12 * savedAtariStones + 6;
    } else if (capturedStones === 0) {
      // Hopeless self-atari extension
      score -= 22 * savedAtariStones + 16;
    }
  }

  // 7. Self-atari avoidance
  if (newLibs === 1 && capturedStones === 0) {
    if (oppAtariTargetStones >= 3) {
      score -= 10 + 4 * newSize; // Could be throw-in; verified by 2-ply if top candidate
    } else {
      score -= 30 + 9 * newSize;
    }
  }

  // 8. Atari & liberty pressure
  if (oppAtariTargetStones > 0 && newLibs >= 2) {
    score += 10 * Math.min(oppAtariTargetStones, 6) + 6;
  }
  if (friendlyNbCount >= 2 && newLibs >= 2) {
    score += (weakFriendlyBoost > 0 ? 11 : 5) * shapeScale;
  }
  if (weakFriendlyBoost > 0 && newLibs >= 3) {
    score += (5 * Math.min(weakFriendlyBoost, 5) + 4) * shapeScale;
  }
  if (weakEnemyPressure > 0 && newLibs >= 2) {
    score += (2.8 * Math.min(weakEnemyPressure, 5) + 2) * shapeScale;
  }

  // 9. Opening fuseki & board geometry
  const dr = Math.min(r, size - 1 - r);
  const dc = Math.min(c, size - 1 - c);
  const edgeDist = Math.min(dr, dc);

  if (ctx.fillRatio < 0.18 && capturedStones === 0 && savedAtariStones === 0) {
    if (size >= 13) {
      if (edgeDist === 2 || edgeDist === 3) score += 8 * shapeScale;
      else if (edgeDist === 0) score -= 10;
      else if (edgeDist === 1) score -= 4;

      if ((dr === 2 || dr === 3) && (dc === 2 || dc === 3)) {
        // Check whether this corner quadrant is still unoccupied
        let cornerEmpty = true;
        for (let rr = Math.max(0, r - 2); rr <= Math.min(size - 1, r + 2) && cornerEmpty; rr++) {
          for (let cc = Math.max(0, c - 2); cc <= Math.min(size - 1, c + 2); cc++) {
            if (flat[rr * size + cc] >= 0) {
              cornerEmpty = false;
              break;
            }
          }
        }
        if (cornerEmpty) {
          score += (dr === 3 && dc === 3 ? 8.5 : 7.0) * shapeScale;
        }
      }
    } else if (size >= 9) {
      if (edgeDist === 2 || edgeDist === 3) score += 7 * shapeScale;
      else if (edgeDist === 0) score -= 9;
      if (dr === 2 && dc === 2) score += 4 * shapeScale;
    } else {
      if (edgeDist === 1 || edgeDist === 2) score += 6 * shapeScale;
      else if (edgeDist === 0) score -= 7;
    }

    // Encourage good spacing in opening
    if (friendlyNbCount === 0 && enemyNbCount === 0 && emptyNbs === 4 && ctx.totalStones > 0) {
      let minStoneDist = 99;
      const rMin = Math.max(0, r - 4);
      const rMax = Math.min(size - 1, r + 4);
      const cMin = Math.max(0, c - 4);
      const cMax = Math.min(size - 1, c + 4);
      for (let rr = rMin; rr <= rMax; rr++) {
        for (let cc = cMin; cc <= cMax; cc++) {
          if (flat[rr * size + cc] >= 0) {
            const d = Math.abs(rr - r) + Math.abs(cc - c);
            if (d < minStoneDist) minStoneDist = d;
          }
        }
      }
      if (minStoneDist >= 2 && minStoneDist <= 4) {
        score += 4.2 * shapeScale;
      }
    }
  } else if (edgeDist === 0 && capturedStones === 0 && savedAtariStones === 0) {
    if (enemyNbCount > 0 && friendlyNbCount > 0 && newLibs >= 2) {
      score += 4.5 * shapeScale; // 1st-line endgame boundary seal
    } else if (enemyNbCount === 0) {
      score -= 6;
    }
  }

  // 10. Frontier influence, endgame boundary & Chinese-rules dame
  const myPot = seat === 0 ? analysis.potential[idx] : -analysis.potential[idx];
  if (newLibs >= 2) {
    if (Math.abs(myPot) < 0.6) {
      score += (1 - Math.abs(myPot)) * 8.5 * shapeScale;
    }
    if (myPot < -0.22 && myPot > -0.78 && emptyNbs >= 2) {
      score += 4.0 * shapeScale; // Reduce opponent's open moyo
    }
    if (reg && reg.owner === -1) {
      score += 3.0; // Chinese area scoring: safe neutral point is worth +1 area
      if (friendlyNbCount > 0 && enemyNbCount > 0) {
        score += 2.2 * shapeScale;
      }
    }
  }

  // 11. Local 3x3 shapes (cut, tiger's mouth, empty triangle penalty)
  let diagFriend = 0;
  let diagOpp = 0;
  const checkDiag = (dr2, dc2) => {
    const nr = r + dr2;
    const nc = c + dc2;
    if (nr < 0 || nr >= size || nc < 0 || nc >= size) return;
    const v = flat[nr * size + nc];
    if (v === seat) diagFriend++;
    else if (v === opp) diagOpp++;
  };
  checkDiag(-1, -1);
  checkDiag(-1, 1);
  checkDiag(1, -1);
  checkDiag(1, 1);

  if (enemyNbCount >= 2 && newLibs >= 2) {
    score += 5.5 * shapeScale; // Cut / wedge between opponent groups
  }
  if (friendlyNbCount === 0 && diagFriend >= 1 && diagFriend <= 2 && emptyNbs >= 2 && enemyNbCount <= 1) {
    score += 2.4 * shapeScale; // Clean diagonal shape / tiger's mouth
  }
  if (diagOpp >= 1 && friendlyNbCount >= 1 && newLibs >= 2) {
    score += 1.4 * shapeScale; // Hane / crosscut tension
  }

  // Empty triangle check
  if (capturedStones === 0 && savedAtariStones === 0 && enemyNbCount === 0 && friendlyNbCount >= 1) {
    let emptyTriangles = 0;
    const checkSquare = (dr2, dc2) => {
      const nr = r + dr2;
      const nc = c + dc2;
      if (nr < 0 || nr >= size || nc < 0 || nc >= size) return;
      const v1 = flat[nr * size + c];
      const v2 = flat[r * size + nc];
      const vd = flat[nr * size + nc];
      if (v1 === seat && v2 === seat && vd < 0) emptyTriangles++;
      if (v1 === seat && vd === seat && v2 < 0) emptyTriangles++;
      if (v2 === seat && vd === seat && v1 < 0) emptyTriangles++;
    };
    checkSquare(-1, -1);
    checkSquare(-1, 1);
    checkSquare(1, -1);
    checkSquare(1, 1);
    if (emptyTriangles > 0) {
      score -= 4.2 * emptyTriangles * shapeScale;
    }
  }

  // Overconcentration penalty
  if (
    friendlyNbCount >= 1 &&
    enemyNbCount === 0 &&
    emptyNbs <= 1 &&
    capturedStones === 0 &&
    savedAtariStones === 0 &&
    reg && reg.owner === -1
  ) {
    score -= 3.2;
  }

  // 12. Local continuity near lastMove
  if (ctx.lastMoveIdx >= 0 && ctx.fillRatio >= 0.04 && newLibs >= 2) {
    const lr = (ctx.lastMoveIdx / size) | 0;
    const lc = ctx.lastMoveIdx - lr * size;
    const cheb = Math.max(Math.abs(r - lr), Math.abs(c - lc));
    if (cheb === 1) score += 3.8 * shapeScale;
    else if (cheb === 2) score += 2.0 * shapeScale;
    else if (cheb === 3) score += 0.7 * shapeScale;
  }

  return { score, feat };
}

/**
 * 2-ply tactical verification for top candidate plays.
 * Simulates the move, measures area/influence delta, and checks opponent's
 * immediate counter-capture / atari threats.
 */
function verifyMove2Ply(flat, size, seat, blackSeat, whiteSeat, komi, idx, baseAnalysis, baseAreaDiff) {
  const sim = simulatePlayFlat(flat, size, seat, idx, baseAnalysis.groupData);
  if (!sim) return null;

  const afterAnalysis = analyzeTacticalBoard(sim.nextFlat, size);
  const afterAreaDiff = estimateAreaScoreDiff(
    sim.nextFlat,
    size,
    seat,
    blackSeat,
    whiteSeat,
    komi,
    afterAnalysis
  );

  let tacticalAdj = 0;
  const opp = 1 - seat;

  // Check if our newly formed group is left in atari and immediately capturable (not ko)
  if (sim.ownLibs === 1) {
    const ownGid = afterAnalysis.groupData.groupId[idx];
    const ownG = afterAnalysis.groupData.groups[ownGid];
    const libIdx = ownG.libs[0];
    const oppReply = simulatePlayFlat(sim.nextFlat, size, opp, libIdx, afterAnalysis.groupData, flat);
    if (oppReply) {
      // Opponent can immediately capture our group!
      tacticalAdj -= (2.2 * sim.ownSize + 1.5);
    }
  }

  // Check worst opponent capture threat remaining on the board
  let bestOppCapture = 0;
  const groups = afterAnalysis.groupData.groups;
  for (let g = 0; g < groups.length; g++) {
    const grp = groups[g];
    if (grp.seat === seat && grp.libCount === 1) {
      const libIdx = grp.libs[0];
      const oppReply = simulatePlayFlat(sim.nextFlat, size, opp, libIdx, afterAnalysis.groupData, flat);
      if (oppReply && oppReply.capturedCount > bestOppCapture) {
        bestOppCapture = oppReply.capturedCount;
      }
    }
  }
  if (bestOppCapture > 0) {
    tacticalAdj -= 1.35 * bestOppCapture;
  }

  // Reward putting an opponent group into inescapable atari (2-ply check)
  let trappedOppStones = 0;
  for (let g = 0; g < groups.length; g++) {
    const grp = groups[g];
    if (grp.seat === opp && grp.libCount === 1) {
      const libIdx = grp.libs[0];
      const oppEscape = simulatePlayFlat(sim.nextFlat, size, opp, libIdx, afterAnalysis.groupData, flat);
      if (!oppEscape || (oppEscape.ownLibs <= 1 && oppEscape.capturedCount === 0)) {
        trappedOppStones += grp.stones.length;
      }
    }
  }
  if (trappedOppStones > 0) {
    tacticalAdj += 1.4 * trappedOppStones;
  }

  const expectedScore = round2(afterAreaDiff + tacticalAdj);
  const delta = round2(expectedScore - baseAreaDiff);
  return { expectedScore, delta, sim, afterAnalysis };
}

/**
 * Declarative Bot signals dictionary (all finite numbers matching `botContract.signals`).
 */
export function signals(view, actionList = []) {
  const size = view.boardSize || view.board.length;
  const flat = matrixToFlat(view.board);
  const seat = resolveActorSeat(view);
  const opp = 1 - seat;
  const blackSeat = view.blackSeat ?? 0;
  const whiteSeat = view.whiteSeat ?? 1;
  const komi = view.komi ?? DEFAULT_KOMI;

  const analysis = analyzeTacticalBoard(flat, size);
  const { groups } = analysis.groupData;
  const ctx = createEvalContext(flat, size, seat, view, analysis);

  let myAtariGroups = 0;
  let myAtariStones = 0;
  let oppAtariGroups = 0;
  let oppAtariStones = 0;
  let myLowLibGroups = 0;
  let oppLowLibGroups = 0;

  for (let g = 0; g < groups.length; g++) {
    const grp = groups[g];
    if (grp.seat === seat) {
      if (grp.libCount === 1) {
        myAtariGroups++;
        myAtariStones += grp.stones.length;
      } else if (grp.libCount === 2) {
        myLowLibGroups++;
      }
    } else {
      if (grp.libCount === 1) {
        oppAtariGroups++;
        oppAtariStones += grp.stones.length;
      } else if (grp.libCount === 2) {
        oppLowLibGroups++;
      }
    }
  }

  let legalPlayCount = 0;
  let maxCaptureGain = 0;
  let canSaveAtari = 0;

  if (Array.isArray(actionList)) {
    for (let i = 0; i < actionList.length; i++) {
      const a = actionList[i];
      if (!a || a.type !== 'play' || !Number.isInteger(a.row) || !Number.isInteger(a.col)) continue;
      legalPlayCount++;
      const idx = a.row * size + a.col;
      const feat = inspectPlayMove(flat, idx, ctx);
      if (feat.capturedStones > maxCaptureGain) maxCaptureGain = feat.capturedStones;
      if (feat.savedAtariStones > 0 && feat.newLibs >= 2) canSaveAtari = 1;
    }
  }

  let unsettledPoints = 0;
  for (let r = 0; r < analysis.regions.length; r++) {
    const reg = analysis.regions[r];
    if (reg.owner === -1) unsettledPoints += reg.size;
  }

  const deadSet = getDeadIndexSet(view, size);
  let deadDiscrepancy = 0;
  if (view.phase === 'scoring') {
    const desiredDeadGids = assessDeadGroups(flat, size, analysis);
    for (let g = 0; g < groups.length; g++) {
      const grp = groups[g];
      const wantDead = desiredDeadGids.has(g);
      const isMarked = deadSet.has(grp.anchor);
      if (wantDead !== isMarked) {
        deadDiscrepancy += grp.stones.length;
      }
    }
  }

  const scoreDiff = view.phase === 'scoring'
    ? (() => {
        const sc = scoreChineseArea(flat, size, {
          blackSeat,
          whiteSeat,
          komi,
          deadIndices: deadSet,
        });
        return round2(sc.scores[seat] - sc.scores[opp]);
      })()
    : estimateAreaScoreDiff(flat, size, seat, blackSeat, whiteSeat, komi, analysis);

  const captures = Array.isArray(view.captures) ? view.captures : [0, 0];
  const agreements = Array.isArray(view.agreements) ? view.agreements : [false, false];

  return {
    phase_scoring: view.phase === 'scoring' ? 1 : 0,
    move_count: ctx.moveCount,
    board_fill_ratio: Math.round(ctx.fillRatio * 10000) / 10000,
    score_diff: scoreDiff,
    my_stones: ctx.myStones,
    opp_stones: ctx.oppStones,
    my_captures: captures[seat] ?? 0,
    opp_captures: captures[opp] ?? 0,
    my_atari_groups: myAtariGroups,
    my_atari_stones: myAtariStones,
    opp_atari_groups: oppAtariGroups,
    opp_atari_stones: oppAtariStones,
    my_low_lib_groups: myLowLibGroups,
    opp_low_lib_groups: oppLowLibGroups,
    opp_just_passed: view.phase === 'play' && (view.consecutivePasses || 0) >= 1 ? 1 : 0,
    opponent_agreed: view.phase === 'scoring' && agreements[opp] ? 1 : 0,
    dead_stone_count: deadSet.size,
    legal_play_count: legalPlayCount,
    can_capture: maxCaptureGain > 0 ? 1 : 0,
    max_capture_gain: maxCaptureGain,
    can_save_atari: canSaveAtari,
    unsettled_points: unsettledPoints,
    dead_discrepancy: deadDiscrepancy,
  };
}

function normalizeEvalBudget(budget) {
  let raw = 12;
  if (typeof budget === 'number' && Number.isFinite(budget)) {
    raw = budget;
  } else if (budget && typeof budget === 'object') {
    const candidate = budget.maxCandidates ?? budget.samples ?? budget.maxSamples ?? budget.nodes ?? budget.depth;
    if (Number.isFinite(candidate)) raw = candidate;
  }
  return Math.max(4, Math.min(24, Math.round(raw)));
}

/**
 * Honest bounded action evaluator:
 * Returns `{ metric: 'expectedScore', calibrated: false, samples, version, values }`.
 * Values are estimated Chinese area score margins (in points) for the acting seat.
 */
export function evaluate(view, legalActions = [], budget = 12) {
  const values = {};
  if (!Array.isArray(legalActions) || legalActions.length === 0) {
    return {
      metric: 'expectedScore',
      calibrated: false,
      samples: 1,
      version: EVALUATOR_VERSION,
      uncertainty: 0,
      values,
    };
  }

  const size = view.boardSize || view.board.length;
  const total = size * size;
  const flat = matrixToFlat(view.board);
  const seat = resolveActorSeat(view);
  const opp = 1 - seat;
  const blackSeat = view.blackSeat ?? 0;
  const whiteSeat = view.whiteSeat ?? 1;
  const komi = view.komi ?? DEFAULT_KOMI;
  const analysis = analyzeTacticalBoard(flat, size);
  const ctx = createEvalContext(flat, size, seat, view, analysis);

  // Scoring phase evaluation: exact area-score consequences
  if (view.phase === 'scoring') {
    const deadSet = getDeadIndexSet(view, size);
    const desiredDeadGids = assessDeadGroups(flat, size, analysis);
    const desiredIndices = new Set();
    const { groups } = analysis.groupData;
    for (const gid of desiredDeadGids) {
      for (const idx of groups[gid].stones) desiredIndices.add(idx);
    }

    const curScore = scoreChineseArea(flat, size, { blackSeat, whiteSeat, komi, deadIndices: deadSet });
    const trueScore = scoreChineseArea(flat, size, { blackSeat, whiteSeat, komi, deadIndices: desiredIndices });
    const curMargin = round2(curScore.scores[seat] - curScore.scores[opp]);
    const trueMargin = round2(trueScore.scores[seat] - trueScore.scores[opp]);

    let myAliveMarkedDead = 0;
    let oppDeadUnmarked = 0;
    let totalDiscrepancy = 0;
    for (let g = 0; g < groups.length; g++) {
      const grp = groups[g];
      const wantDead = desiredDeadGids.has(g);
      const isMarked = deadSet.has(grp.anchor);
      if (wantDead !== isMarked) {
        totalDiscrepancy += grp.stones.length;
        if (grp.seat === seat && isMarked && !wantDead) myAliveMarkedDead += grp.stones.length;
        if (grp.seat === opp && wantDead && !isMarked) oppDeadUnmarked += grp.stones.length;
      }
    }

    const groupCache = new Map();
    let evaluatedGroups = 0;

    for (let i = 0; i < legalActions.length; i++) {
      const a = legalActions[i];
      if (a.id === 'agree_score') {
        values[a.id] = curMargin;
      } else if (a.id === 'resume_play') {
        if (myAliveMarkedDead > 0) {
          values[a.id] = round2(trueMargin - 0.5);
        } else if (oppDeadUnmarked > 0 && (view.scoringRevision || 0) >= 4) {
          values[a.id] = round2(trueMargin - 0.8);
        } else {
          values[a.id] = round2(curMargin - 2.0);
        }
      } else if (a.type === 'mark_dead' || a.type === 'unmark_dead') {
        const anchorKey = a.groupAnchor || a.coord;
        if (!groupCache.has(anchorKey)) {
          evaluatedGroups++;
          const idx = a.row * size + a.col;
          const gid = analysis.groupData.groupId[idx];
          const grp = groups[gid];
          const wantDead = desiredDeadGids.has(gid);
          const nextDead = new Set(deadSet);
          if (a.type === 'mark_dead') {
            for (const sIdx of grp.stones) nextDead.add(sIdx);
          } else {
            for (const sIdx of grp.stones) nextDead.delete(sIdx);
          }
          const toggled = scoreChineseArea(flat, size, { blackSeat, whiteSeat, komi, deadIndices: nextDead });
          const toggledMargin = round2(toggled.scores[seat] - toggled.scores[opp]);

          // Honest evaluation: moving toward accurate dead-stone status approaches trueMargin;
          // mis-marking opponent's alive group as dead will be rejected/disputed, so penalize it.
          const movesTowardTruth = (a.type === 'mark_dead' && wantDead) || (a.type === 'unmark_dead' && !wantDead);
          let val;
          if (movesTowardTruth) {
            val = round2(Math.max(toggledMargin, curMargin) + 0.4);
          } else if (a.type === 'mark_dead' && grp.seat === opp && !wantDead) {
            val = round2(curMargin - 1.5 - grp.stones.length * 0.25);
          } else {
            val = round2(Math.min(toggledMargin, curMargin) - 0.5);
          }
          groupCache.set(anchorKey, val);
        }
        values[a.id] = groupCache.get(anchorKey);
      } else {
        values[a.id] = curMargin;
      }
    }

    const oppAgreed = Array.isArray(view.agreements) && Boolean(view.agreements[opp]);
    const uncertainty = oppAgreed && totalDiscrepancy === 0 ? 0 : round2(totalDiscrepancy * 1.5);

    return {
      metric: 'expectedScore',
      calibrated: false,
      samples: Math.max(1, evaluatedGroups + 1),
      version: EVALUATOR_VERSION,
      uncertainty,
      values,
    };
  }

  // Play phase evaluation
  const baseAreaDiff = estimateAreaScoreDiff(flat, size, seat, blackSeat, whiteSeat, komi, analysis);
  const topK = normalizeEvalBudget(budget);

  const scoredPlays = [];
  for (let i = 0; i < legalActions.length; i++) {
    const a = legalActions[i];
    if (a.type !== 'play') continue;
    const idx = a.row * size + a.col;
    const res = scorePlayMove(flat, idx, ctx, 1.0);
    scoredPlays.push({ action: a, idx, heuristic: res.score, feat: res.feat });
  }

  scoredPlays.sort((a, b) => {
    if (b.heuristic !== a.heuristic) return b.heuristic - a.heuristic;
    return a.idx - b.idx;
  });

  const verifyCount = Math.min(scoredPlays.length, topK);
  let bestVerifiedScore = -Infinity;
  let minVerifiedScore = Infinity;
  let verifiedChecks = 0;

  for (let i = 0; i < verifyCount; i++) {
    const item = scoredPlays[i];
    const v2 = verifyMove2Ply(
      flat,
      size,
      seat,
      blackSeat,
      whiteSeat,
      komi,
      item.idx,
      analysis,
      baseAreaDiff
    );
    verifiedChecks++;
    // Blend exact 2-ply Chinese area delta with tactical heuristic (in point scale)
    const heuristicPointHint = Math.max(-18, Math.min(22, item.heuristic * 0.22));
    const val = v2
      ? round2(v2.expectedScore * 0.72 + (baseAreaDiff + heuristicPointHint) * 0.28)
      : round2(baseAreaDiff + heuristicPointHint);

    values[item.action.id] = val;
    if (val > bestVerifiedScore) bestVerifiedScore = val;
    if (val < minVerifiedScore) minVerifiedScore = val;
  }

  const ceilingForUnverified = Number.isFinite(minVerifiedScore) ? minVerifiedScore - 0.05 : baseAreaDiff;
  for (let i = verifyCount; i < scoredPlays.length; i++) {
    const item = scoredPlays[i];
    const pointHint = Math.max(-35, Math.min(18, item.heuristic * 0.28));
    const est = round2(Math.min(ceilingForUnverified, baseAreaDiff + pointHint));
    values[item.action.id] = est;
  }

  const bestHeuristic = scoredPlays.length > 0 ? scoredPlays[0].heuristic : -99;
  const passThreshold = (view.consecutivePasses || 0) >= 1 ? 1.5 : 0.5;

  for (let i = 0; i < legalActions.length; i++) {
    const a = legalActions[i];
    if (a.type === 'play') continue;
    if (a.id === 'pass') {
      if (bestHeuristic <= passThreshold) {
        // Board is settled: passing preserves the current score without wasting points
        values[a.id] = round2(Math.max(baseAreaDiff, (Number.isFinite(bestVerifiedScore) ? bestVerifiedScore : baseAreaDiff) + 0.1));
      } else {
        // Passing early hands the opponent a free move (opportunity cost)
        const opportunityLoss = Math.min(16, Math.max(1.5, bestHeuristic * 0.25));
        const ref = Number.isFinite(bestVerifiedScore) ? bestVerifiedScore : baseAreaDiff;
        values[a.id] = round2(ref - opportunityLoss);
      }
    } else if (a.id === 'resign') {
      values[a.id] = round2(-total - Math.abs(komi));
    } else {
      values[a.id] = baseAreaDiff;
    }
  }

  const uncertainty = round2(Math.max(2.0, (1 - ctx.fillRatio) * (size >= 13 ? 28 : 12)));

  return {
    metric: 'expectedScore',
    calibrated: false,
    samples: Math.max(1, verifiedChecks),
    version: EVALUATOR_VERSION,
    uncertainty,
    values,
  };
}

/**
 * Deterministic competitive Go Bot supporting levels 1-10.
 * Settles territories, fills safe dame, passes when settled,
 * marks dead stones and agrees/resumes cleanly in scoring phase.
 */
export function bot(view, legalActions, level = 5) {
  if (!Array.isArray(legalActions) || legalActions.length === 0) {
    return null;
  }
  if (legalActions.length === 1) {
    return legalActions[0].id;
  }

  const lvl = Number.isFinite(Number(level))
    ? Math.max(1, Math.min(10, Math.round(Number(level))))
    : 5;

  const legalIds = new Set(legalActions.map((a) => a.id));
  const ensureLegal = (id) => (legalIds.has(id) ? id : legalActions[0].id);

  const size = view.boardSize || view.board.length;
  const flat = matrixToFlat(view.board);
  const seat = resolveActorSeat(view);
  const opp = 1 - seat;
  const blackSeat = view.blackSeat ?? 0;
  const whiteSeat = view.whiteSeat ?? 1;
  const komi = view.komi ?? DEFAULT_KOMI;
  const analysis = analyzeTacticalBoard(flat, size);

  // --- Scoring Phase (Dead-Stone Marking & Mutual Agreement / Resume) ---
  if (view.phase === 'scoring') {
    const deadSet = getDeadIndexSet(view, size);
    const desiredDeadGids = assessDeadGroups(flat, size, analysis);
    const { groups } = analysis.groupData;
    const rev = view.scoringRevision || 0;
    const resumes = view.resumeCount || 0;

    // 1. Check if any of OUR alive groups were wrongly marked dead
    for (let g = 0; g < groups.length; g++) {
      const grp = groups[g];
      if (grp.seat === seat && !desiredDeadGids.has(g) && deadSet.has(grp.anchor)) {
        if (rev >= 12 && resumes < 2 && legalIds.has('resume_play')) {
          return 'resume_play';
        }
        if (rev < 24) {
          const id = `unmark_dead:${idxToCoord(grp.anchor, size)}`;
          if (legalIds.has(id)) return id;
        }
      }
    }

    // 2. Mark dead groups (both own dead groups and opponent dead groups)
    if (rev < 24) {
      for (let g = 0; g < groups.length; g++) {
        const grp = groups[g];
        const wantDead = desiredDeadGids.has(g);
        const isMarked = deadSet.has(grp.anchor);
        if (wantDead && !isMarked) {
          const id = `mark_dead:${idxToCoord(grp.anchor, size)}`;
          if (legalIds.has(id)) return id;
        }
      }

      // 3. Unmark opponent alive stones ONLY if we are not being looped (respect if opponent voluntarily conceded own stones!)
      // If opponent already agreed to conceding their own stones, accept it!
      const oppAgreed = Array.isArray(view.agreements) && Boolean(view.agreements[opp]);
      if (!oppAgreed) {
        for (let g = 0; g < groups.length; g++) {
          const grp = groups[g];
          if (grp.seat === opp && !desiredDeadGids.has(g) && deadSet.has(grp.anchor)) {
            const id = `unmark_dead:${idxToCoord(grp.anchor, size)}`;
            if (legalIds.has(id)) return id;
          }
        }
      }
    } else if (resumes < 2 && legalIds.has('resume_play')) {
      // Check if an alive own group is still marked dead after high revision
      for (let g = 0; g < groups.length; g++) {
        const grp = groups[g];
        if (grp.seat === seat && !desiredDeadGids.has(g) && deadSet.has(grp.anchor)) {
          return 'resume_play';
        }
      }
    }

    return ensureLegal('agree_score');
  }

  // --- Play Phase ---
  const ctx = createEvalContext(flat, size, seat, view, analysis);
  const shapeScale = lvl <= 3 ? 0.45 + 0.15 * lvl : 1.0;
  const noiseAmp = [9.0, 6.0, 3.5, 1.5, 0.5, 0, 0, 0, 0, 0][lvl - 1];
  const verifyK = [0, 0, 0, 0, 0, 6, 9, 12, 16, 20][lvl - 1];

  const passThreshold = (view.consecutivePasses || 0) >= 1 ? 1.5 : 0.5;

  const candidates = [];
  for (let i = 0; i < legalActions.length; i++) {
    const a = legalActions[i];
    if (a.type !== 'play') continue;
    const idx = a.row * size + a.col;
    const { score, feat } = scorePlayMove(flat, idx, ctx, shapeScale);
    const tie = deterministicNoise(ctx.moveCount, idx, seat * 31 + lvl, 0.002);
    // Do not let low-level noise make a settled/eye-fill/self-atari blunder beat pass!
    const safeNoise = score > passThreshold
      ? deterministicNoise(ctx.moveCount, idx, seat * 17 + lvl * 3, noiseAmp)
      : 0;
    candidates.push({
      action: a,
      idx,
      rawScore: score,
      noisyScore: score + safeNoise + tie,
      feat,
    });
  }

  if (candidates.length === 0) {
    return ensureLegal('pass');
  }

  // Sort by rawScore first to identify genuinely playable moves
  candidates.sort((a, b) => {
    if (b.rawScore !== a.rawScore) return b.rawScore - a.rawScore;
    return a.idx - b.idx;
  });

  // If no genuinely profitable move remains, pass to settle!
  if (candidates[0].rawScore <= passThreshold) {
    return ensureLegal('pass');
  }

  // Levels 1-5: pick best among playable moves using level-appropriate perturbation
  if (verifyK === 0) {
    const playable = candidates.filter((c) => c.rawScore > passThreshold);
    playable.sort((a, b) => {
      if (b.noisyScore !== a.noisyScore) return b.noisyScore - a.noisyScore;
      return a.idx - b.idx;
    });
    return ensureLegal(playable[0].action.id);
  }

  // Levels 6-10: 2-ply tactical verification on top-K playable candidates
  const baseAreaDiff = estimateAreaScoreDiff(flat, size, seat, blackSeat, whiteSeat, komi, analysis);
  const topN = Math.min(candidates.length, verifyK);
  let bestActionId = null;
  let bestCombined = -Infinity;
  let bestIsPositive = false;

  for (let i = 0; i < topN; i++) {
    const cand = candidates[i];
    if (cand.rawScore <= passThreshold) break;

    const v2 = verifyMove2Ply(
      flat,
      size,
      seat,
      blackSeat,
      whiteSeat,
      komi,
      cand.idx,
      analysis,
      baseAreaDiff
    );
    if (!v2) continue;

    // Combine 2-ply Chinese area gain with tactical heuristic (weighted stronger at lvl 8-10)
    const lookaheadWeight = 1.4 + (lvl - 6) * 0.45; // 1.4 at lvl 6 -> 3.2 at lvl 10
    const combined = cand.rawScore + v2.delta * lookaheadWeight +
      deterministicNoise(ctx.moveCount, cand.idx, seat * 37 + lvl, 0.002);

    // Reject moves that 2-ply reveals as outright self-destruction unless capturing/saving
    const clearlyBad2Ply = v2.delta < -3.5 && cand.feat.capturedStones === 0 && cand.feat.savedAtariStones === 0;
    if (!clearlyBad2Ply && combined > bestCombined) {
      bestCombined = combined;
      bestActionId = cand.action.id;
      bestIsPositive = true;
    }
  }

  if (bestIsPositive && bestActionId && bestCombined > passThreshold) {
    return ensureLegal(bestActionId);
  }

  // Fallback: if all top-K moves were revealed as losing self-traps, pass!
  if ((view.consecutivePasses || 0) >= 1 || candidates[0].rawScore < 4.0) {
    return ensureLegal('pass');
  }
  return ensureLegal(candidates[0].action.id);
}
