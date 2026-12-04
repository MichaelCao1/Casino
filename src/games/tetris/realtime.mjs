// 即时俄罗斯方块 V2 权威引擎（60Hz 真实重力下落、锁地延迟、Hold 暂存、7-bag 队列、SRS 踢墙、T-Spin 判定、B2B/Combo 与双人实时垃圾行对战）。
import { createHash } from 'node:crypto';
import {
  BOARD_WIDTH,
  BOARD_HEIGHT,
  TETROMINO_TYPES,
  SHAPES,
  collidesMasks,
  computeMaskMetrics,
  getDropDistanceMasks,
  lockPieceOnMasks,
} from './engine.mjs';

const SRS_KICKS_JLSTZ = {
  '0>1': [[0, 0], [-1, 0], [-1, -1], [0, 2], [-1, 2]],
  '1>0': [[0, 0], [1, 0], [1, 1], [0, -2], [1, -2]],
  '1>2': [[0, 0], [1, 0], [1, 1], [0, -2], [1, -2]],
  '2>1': [[0, 0], [-1, 0], [-1, -1], [0, 2], [-1, 2]],
  '2>3': [[0, 0], [1, 0], [1, -1], [0, 2], [1, 2]],
  '3>2': [[0, 0], [-1, 0], [-1, 1], [0, -2], [-1, -2]],
  '3>0': [[0, 0], [-1, 0], [-1, 1], [0, -2], [-1, -2]],
  '0>3': [[0, 0], [1, 0], [1, -1], [0, 2], [1, 2]],
};

const SRS_KICKS_I = {
  '0>1': [[0, 0], [-2, 0], [1, 0], [-2, 1], [1, -2]],
  '1>0': [[0, 0], [2, 0], [-1, 0], [2, -1], [-1, 2]],
  '1>2': [[0, 0], [-1, 0], [2, 0], [-1, -2], [2, 1]],
  '2>1': [[0, 0], [1, 0], [-2, 0], [1, 2], [-2, -1]],
  '2>3': [[0, 0], [2, 0], [-1, 0], [2, -1], [-1, 2]],
  '3>2': [[0, 0], [-2, 0], [1, 0], [-2, 1], [1, -2]],
  '3>0': [[0, 0], [1, 0], [-2, 0], [1, 2], [-2, -1]],
  '0>3': [[0, 0], [-1, 0], [2, 0], [-1, -2], [2, 1]],
};

const LOCK_DELAY_TICKS = 30; // 0.5 秒
const MAX_LOCK_RESETS = 15;
const COMBO_GARBAGE = [0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5];

function makeRng(seed) {
  let s = (seed >>> 0) || 0x2468ace1;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function emptyBoard() {
  return Array.from({ length: BOARD_HEIGHT }, () => Array(BOARD_WIDTH).fill(0));
}

function refillBag(rng, queue) {
  while (queue.length < 14) {
    const bag = [...TETROMINO_TYPES];
    for (let i = bag.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      const tmp = bag[i]; bag[i] = bag[j]; bag[j] = tmp;
    }
    queue.push(...bag);
  }
}

function gravityTicksForLevel(level) {
  // 等级 1..15 从 48 帧/格 加速到 2 帧/格
  const table = [48, 42, 36, 30, 25, 20, 16, 13, 10, 8, 6, 5, 4, 3, 2];
  return table[Math.max(0, Math.min(table.length - 1, level - 1))];
}

function collides(board, type, x, y, rot) {
  const cells = SHAPES[type][rot];
  for (const [dx, dy] of cells) {
    const cx = x + dx;
    const cy = y + dy;
    if (cx < 0 || cx >= BOARD_WIDTH || cy >= BOARD_HEIGHT) return true;
    if (cy >= 0 && board[cy][cx] !== 0) return true;
  }
  return false;
}

function dropDistance(board, piece) {
  let d = 0;
  while (!collides(board, piece.type, piece.x, piece.y + d + 1, piece.rot)) d += 1;
  return d;
}

function isTSpin(board, piece) {
  if (piece.type !== 'T' || !piece.lastWasRotate) return false;
  // T 块中心在 (x+1, y+1)，四角为 (0,0),(2,0),(0,2),(2,2)
  const cx = piece.x + 1;
  const cy = piece.y + 1;
  let corners = 0;
  for (const [dx, dy] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
    const x = cx + dx;
    const y = cy + dy;
    if (x < 0 || x >= BOARD_WIDTH || y >= BOARD_HEIGHT || (y >= 0 && board[y][x] !== 0)) corners += 1;
  }
  return corners >= 3;
}

function spawnNextPiece(p, forcedType = null) {
  refillBag(p.rng, p.queue);
  const type = forcedType || p.queue.shift();
  const piece = { type, x: 3, y: 0, rot: 0, lastWasRotate: false };
  if (collides(p.board, piece.type, piece.x, piece.y, piece.rot)) {
    piece.y = -1;
    if (collides(p.board, piece.type, piece.x, piece.y, piece.rot)) {
      p.alive = false;
      p.active = null;
      return false;
    }
  }
  p.active = piece;
  p.gravityCounter = 0;
  p.lockTimer = 0;
  p.lockResets = 0;
  p.holdUsed = forcedType != null;
  return true;
}

function addGarbageLines(p, count) {
  if (count <= 0 || !p.alive) return;
  const hole = Math.floor(p.rng() * BOARD_WIDTH);
  for (let i = 0; i < count; i++) {
    if (p.board[0].some((c) => c !== 0)) {
      p.alive = false;
    }
    p.board.shift();
    const row = Array(BOARD_WIDTH).fill('G');
    row[hole] = 0;
    p.board.push(row);
  }
  // 垃圾行顶起当前方块
  if (p.active && collides(p.board, p.active.type, p.active.x, p.active.y, p.active.rot)) {
    let lifted = false;
    for (let dy = 1; dy <= count + 1; dy++) {
      if (!collides(p.board, p.active.type, p.active.x, p.active.y - dy, p.active.rot)) {
        p.active.y -= dy;
        lifted = true;
        break;
      }
    }
    if (!lifted) p.alive = false;
  }
}

function lockActivePiece(state, p) {
  const piece = p.active;
  if (!piece) return;
  const tSpin = isTSpin(p.board, piece);
  let lockedAboveTop = true;
  for (const [dx, dy] of SHAPES[piece.type][piece.rot]) {
    const cx = piece.x + dx;
    const cy = piece.y + dy;
    if (cy >= 0 && cy < BOARD_HEIGHT && cx >= 0 && cx < BOARD_WIDTH) {
      p.board[cy][cx] = piece.type;
      lockedAboveTop = false;
    }
  }
  p.piecesLocked += 1;
  if (lockedAboveTop) {
    p.alive = false;
    p.active = null;
    return;
  }

  // 消行统计
  const kept = [];
  let cleared = 0;
  for (let r = 0; r < BOARD_HEIGHT; r++) {
    if (p.board[r].every((c) => c !== 0)) cleared += 1;
    else kept.push(p.board[r]);
  }
  while (kept.length < BOARD_HEIGHT) kept.unshift(Array(BOARD_WIDTH).fill(0));
  p.board = kept;

  const perfectClear = cleared > 0 && p.board.every((row) => row.every((c) => c === 0));
  let banner = '';
  let attack = 0;

  if (cleared > 0) {
    p.lines += cleared;
    p.combo += 1;
    const difficult = cleared === 4 || tSpin;
    const b2bBonus = difficult && p.backToBack ? 1 : 0;
    p.backToBack = difficult;

    const baseScores = tSpin ? [0, 800, 1200, 1600, 2000] : [0, 100, 300, 500, 800];
    let gain = (baseScores[cleared] || 800) * p.level;
    if (b2bBonus) gain = Math.round(gain * 1.5);
    if (p.combo > 1) gain += 50 * (p.combo - 1) * p.level;
    if (perfectClear) gain += 2000 * p.level;
    p.score += gain;

    // 垃圾行攻击值（双人 VS）
    if (tSpin) attack = cleared * 2;
    else attack = [0, 0, 1, 2, 4][cleared] || 4;
    attack += b2bBonus + (COMBO_GARBAGE[Math.min(p.combo, COMBO_GARBAGE.length - 1)] || 0);
    if (perfectClear) attack += 6;

    const clearName = tSpin
      ? `T-Spin ${['', '单消', '双消', '三消'][cleared] || ''}`
      : ['', '单消', '双消', '三消', '四消 TETRIS'][cleared];
    banner = [b2bBonus ? 'B2B' : '', clearName, p.combo > 1 ? `${p.combo - 1}连击` : '', perfectClear ? '全清!' : ''].filter(Boolean).join(' · ');
    p.level = Math.min(15, 1 + Math.floor(p.lines / 10));

    // 先抵消自身待进入垃圾行，再发给对手
    if (attack > 0 && p.pendingGarbage > 0) {
      const cancel = Math.min(attack, p.pendingGarbage);
      attack -= cancel;
      p.pendingGarbage -= cancel;
    }
    if (attack > 0 && state.players.length > 1) {
      const target = state.players.find((o) => o.seat !== p.seat && o.alive);
      if (target) {
        target.pendingGarbage += attack;
        p.garbageSent += attack;
      }
    }
    state.events.push({ type: 'clear', seat: p.seat, lines: cleared, tSpin, b2b: Boolean(b2bBonus), combo: p.combo - 1, attack, banner });
  } else {
    p.combo = 0;
    // 未消行时触发待接收垃圾行上浮
    if (p.pendingGarbage > 0) {
      const apply = Math.min(8, p.pendingGarbage);
      p.pendingGarbage -= apply;
      addGarbageLines(p, apply);
      state.events.push({ type: 'garbage', seat: p.seat, lines: apply });
    }
  }

  p.lastBanner = banner || p.lastBanner;
  p.bannerTimer = banner ? 90 : p.bannerTimer;

  if (state.gameMode === 'sprint' && p.lines >= state.targetLines) {
    state.outcome = {
      winners: [p.seat],
      scores: state.players.map((pl) => pl.score),
      reason: `完成 ${state.targetLines} 行竞速（用时 ${state.time.toFixed(2)}s，得分 ${p.score}）`,
      durationSec: state.time,
    };
    return;
  }

  if (p.alive) spawnNextPiece(p);
}

function tryRotate(p, dir) {
  const piece = p.active;
  if (!piece) return false;
  if (piece.type === 'O') return true;
  const from = piece.rot;
  const to = (from + dir + 4) % 4;
  const table = piece.type === 'I' ? SRS_KICKS_I : SRS_KICKS_JLSTZ;
  const kicks = table[`${from}>${to}`] || [[0, 0]];
  for (const [kx, ky] of kicks) {
    if (!collides(p.board, piece.type, piece.x + kx, piece.y + ky, to)) {
      piece.x += kx;
      piece.y += ky;
      piece.rot = to;
      piece.lastWasRotate = true;
      if (p.lockTimer > 0 && p.lockResets < MAX_LOCK_RESETS) {
        p.lockTimer = 0;
        p.lockResets += 1;
      }
      return true;
    }
  }
  return false;
}

function applyPlayerCommand(state, p, action) {
  if (!p.alive || !p.active) return;
  const piece = p.active;
  if (action === 'left' || action === 'right') {
    const dx = action === 'left' ? -1 : 1;
    if (!collides(p.board, piece.type, piece.x + dx, piece.y, piece.rot)) {
      piece.x += dx;
      piece.lastWasRotate = false;
      if (p.lockTimer > 0 && p.lockResets < MAX_LOCK_RESETS) {
        p.lockTimer = 0;
        p.lockResets += 1;
      }
    }
  } else if (action === 'rotate_cw') {
    tryRotate(p, 1);
  } else if (action === 'rotate_ccw') {
    tryRotate(p, -1);
  } else if (action === 'soft_drop') {
    if (!collides(p.board, piece.type, piece.x, piece.y + 1, piece.rot)) {
      piece.y += 1;
      piece.lastWasRotate = false;
      p.score += 1;
      p.gravityCounter = 0;
    }
  } else if (action === 'hard_drop') {
    const dist = dropDistance(p.board, piece);
    piece.y += dist;
    if (dist > 0) piece.lastWasRotate = false;
    p.score += dist * 2;
    lockActivePiece(state, p);
  } else if (action === 'hold') {
    if (p.holdUsed) return;
    const curType = piece.type;
    const prevHold = p.hold;
    p.hold = curType;
    spawnNextPiece(p, prevHold);
    p.holdUsed = true;
    state.events.push({ type: 'hold', seat: p.seat, piece: curType });
  }
}

export function defaultInput() {
  return {};
}

export function sanitizeInput(raw) {
  if (!raw || typeof raw !== 'object') return {};
  const valid = new Set(['left', 'right', 'rotate_cw', 'rotate_ccw', 'soft_drop', 'hard_drop', 'hold']);
  if (typeof raw.action === 'string' && valid.has(raw.action)) {
    return { action: raw.action };
  }
  return {};
}

export function create({ seats = 2, seed = 101, options = {}, mode = 'pve' } = {}) {
  const requestedGameMode = typeof options.tetrisMode === 'string' ? options.tetrisMode : (mode === 'solo' || seats === 1 ? 'marathon' : 'vs');
  const seatCount = requestedGameMode === 'vs' ? Math.max(2, Math.min(2, seats)) : Math.max(1, Math.min(2, seats));
  const targetLines = Number.isInteger(options.targetLines) ? options.targetLines : 40;
  const startLevel = Number.isInteger(options.startLevel) ? Math.max(1, Math.min(15, options.startLevel)) : 1;

  const players = Array.from({ length: seatCount }, (_, s) => {
    // 双人对战使用同源种子保证公平发块顺序
    const rng = makeRng(seed);
    const p = {
      seat: s,
      board: emptyBoard(),
      queue: [],
      rng,
      active: null,
      hold: null,
      holdUsed: false,
      score: 0,
      lines: 0,
      level: startLevel,
      combo: 0,
      backToBack: false,
      piecesLocked: 0,
      pendingGarbage: 0,
      garbageSent: 0,
      gravityCounter: 0,
      lockTimer: 0,
      lockResets: 0,
      alive: true,
      lastBanner: '',
      bannerTimer: 0,
    };
    refillBag(p.rng, p.queue);
    spawnNextPiece(p);
    return p;
  });

  return {
    tick: 0,
    time: 0,
    seed,
    seats: seatCount,
    mode,
    gameMode: requestedGameMode,
    targetLines,
    players,
    events: [],
    outcome: null,
  };
}

export function step(state, frameInputs, dt = 1 / 60) {
  if (state.outcome) return state;
  state.tick += 1;
  state.time = Math.round((state.tick * dt) * 1000) / 1000;
  state.events = [];

  for (const p of state.players) {
    if (!p.alive) continue;
    if (p.bannerTimer > 0) {
      p.bannerTimer -= 1;
      if (p.bannerTimer === 0) p.lastBanner = '';
    }
    const fi = frameInputs[p.seat];
    if (fi && Array.isArray(fi.commands)) {
      for (const cmd of fi.commands) {
        if (cmd && cmd.action) applyPlayerCommand(state, p, cmd.action);
        if (!p.alive || state.outcome) break;
      }
    }
    if (!p.alive || !p.active || state.outcome) continue;

    // 真实重力与锁地延迟
    const gTicks = gravityTicksForLevel(p.level);
    const onGround = collides(p.board, p.active.type, p.active.x, p.active.y + 1, p.active.rot);
    if (onGround) {
      p.lockTimer += 1;
      if (p.lockTimer >= LOCK_DELAY_TICKS) {
        lockActivePiece(state, p);
      }
    } else {
      p.lockTimer = 0;
      p.gravityCounter += 1;
      if (p.gravityCounter >= gTicks) {
        p.gravityCounter = 0;
        p.active.y += 1;
        p.active.lastWasRotate = false;
      }
    }
  }

  if (!state.outcome) {
    const alive = state.players.filter((p) => p.alive);
    if (state.players.length === 1 && alive.length === 0) {
      const p = state.players[0];
      state.outcome = {
        winners: [],
        scores: [p.score],
        reason: `游戏结束 · 最终得分 ${p.score}，消行 ${p.lines}`,
        durationSec: state.time,
      };
    } else if (state.players.length > 1 && alive.length <= 1) {
      const winners = alive.length === 1
        ? [alive[0].seat]
        : [state.players.slice().sort((a, b) => b.score - a.score)[0].seat];
      state.outcome = {
        winners,
        scores: state.players.map((p) => p.score),
        reason: alive.length === 1
          ? `${alive[0].seat + 1} 号位胜出（得分 ${alive[0].score}，送出垃圾行 ${alive[0].garbageSent}）`
          : '双双触顶，按得分判定胜负',
        durationSec: state.time,
      };
    }
  }

  return state;
}

export function observe(state, viewerSeat = null) {
  return {
    tick: state.tick,
    time: state.time,
    gameMode: state.gameMode,
    targetLines: state.targetLines,
    viewerSeat,
    boards: state.players.map((p) => {
      const ghostY = p.active ? p.active.y + dropDistance(p.board, p.active) : null;
      return {
        seat: p.seat,
        board: p.board.map((r) => [...r]),
        active: p.active ? { type: p.active.type, x: p.active.x, y: p.active.y, rot: p.active.rot } : null,
        ghostY,
        hold: p.hold,
        holdUsed: p.holdUsed,
        next: p.queue.slice(0, 5),
        score: p.score,
        lines: p.lines,
        level: p.level,
        combo: Math.max(0, p.combo - 1),
        backToBack: p.backToBack,
        pendingGarbage: p.pendingGarbage,
        garbageSent: p.garbageSent,
        lockProgress: p.active && p.lockTimer > 0 ? Math.round((p.lockTimer / LOCK_DELAY_TICKS) * 100) / 100 : 0,
        alive: p.alive,
        banner: p.lastBanner,
        pps: state.time > 0.5 ? Math.round((p.piecesLocked / state.time) * 100) / 100 : 0,
      };
    }),
    events: state.events,
    outcome: state.outcome,
  };
}

export function replayHash(state) {
  const payload = {
    tick: state.tick,
    players: state.players.map((p) => [p.seat, p.score, p.lines, p.piecesLocked, p.alive ? 1 : 0, p.board.map((r) => r.join('')).join('|')]),
    outcome: state.outcome?.winners ?? null,
  };
  return createHash('sha256').update(JSON.stringify(payload)).digest('hex').slice(0, 16);
}

/* ------------------------------------------------------------------ 实时俄罗斯方块 AI（按 PPS 节奏出步） */

function findBestPlacement(board, pieceType) {
  const masks = board.map((row) => {
    let m = 0;
    for (let c = 0; c < BOARD_WIDTH; c++) if (row[c] !== 0 && row[c] !== null) m |= (1 << c);
    return m;
  });
  let best = null;
  for (let rot = 0; rot < 4; rot++) {
    for (let x = -2; x < BOARD_WIDTH + 2; x++) {
      if (collidesMasks(masks, pieceType, rot, x, 0)) continue;
      const d = getDropDistanceMasks(masks, pieceType, rot, x, 0);
      const locked = lockPieceOnMasks(masks, pieceType, rot, x, d);
      if (locked.lockedAboveTop) continue;
      const m = computeMaskMetrics(locked.rows);
      const score =
        -4.4 * locked.landingHeight +
        [0, 3.6, 9.5, 16.5, 34.0][locked.linesCleared] -
        3.2 * m.rowTransitions -
        9.1 * m.colTransitions -
        8.2 * m.holes -
        0.8 * m.bumpiness -
        3.0 * m.wellSums;
      if (!best || score > best.score) best = { x, rot, score };
    }
  }
  return best;
}

export function createAiController({ seat, level = 3 } = {}) {
  const lv = Math.max(1, Math.min(10, Number(level) || 3));
  // 决策间隔：L1 较慢 (~0.6 PPS)，L5+ 更快 (~2.0 PPS)
  const stepIntervalTicks = Math.max(3, Math.round(14 - lv * 1.1));
  let plan = null;
  let lastActionTick = -100;

  return {
    decide(obs) {
      const me = obs.boards.find((b) => b.seat === seat);
      if (!me || !me.alive || !me.active || obs.outcome) return null;
      if (obs.tick - lastActionTick < stepIntervalTicks) return null;
      lastActionTick = obs.tick;

      if (!plan || plan.type !== me.active.type || plan.piecesKey !== `${me.score}:${me.lines}`) {
        const best = findBestPlacement(me.board, me.active.type);
        plan = best ? { ...best, type: me.active.type, piecesKey: `${me.score}:${me.lines}` } : null;
      }
      if (!plan) return { action: 'hard_drop' };

      if (me.active.rot !== plan.rot) {
        const diff = (plan.rot - me.active.rot + 4) % 4;
        return { action: diff === 3 ? 'rotate_ccw' : 'rotate_cw' };
      }
      if (me.active.x < plan.x) return { action: 'right' };
      if (me.active.x > plan.x) return { action: 'left' };
      plan = null;
      return { action: 'hard_drop' };
    },
  };
}

export const realtimeTetrisEngine = {
  id: 'tetris',
  title: '俄罗斯方块 V2（即时下落对战）',
  minSeats: 1,
  maxSeats: 2,
  defaultInput,
  sanitizeInput,
  create,
  step,
  observe,
  replayHash,
  createAiController,
};
