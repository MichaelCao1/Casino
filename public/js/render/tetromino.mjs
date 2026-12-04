// 俄罗斯方块专用棋盘渲染器（可选渲染器模块，同时服务旧步进对局回放/分析与即时 V2 棋盘绘制）。
import { h, setChildren, fmtNum } from '../dom.mjs';
import { genericDock } from './dock.mjs';

export const PIECE_COLORS = {
  I: '#2fd6e8',
  O: '#f2c94c',
  T: '#b46cff',
  S: '#47d16c',
  Z: '#f25757',
  J: '#4d82f7',
  L: '#f79838',
  G: '#6f7c87',
};

export const TETRO_SHAPES = {
  I: [[[0, 1], [1, 1], [2, 1], [3, 1]], [[2, 0], [2, 1], [2, 2], [2, 3]], [[0, 2], [1, 2], [2, 2], [3, 2]], [[1, 0], [1, 1], [1, 2], [1, 3]]],
  O: [[[1, 0], [2, 0], [1, 1], [2, 1]], [[1, 0], [2, 0], [1, 1], [2, 1]], [[1, 0], [2, 0], [1, 1], [2, 1]], [[1, 0], [2, 0], [1, 1], [2, 1]]],
  T: [[[1, 0], [0, 1], [1, 1], [2, 1]], [[1, 0], [1, 1], [2, 1], [1, 2]], [[0, 1], [1, 1], [2, 1], [1, 2]], [[1, 0], [0, 1], [1, 1], [1, 2]]],
  S: [[[1, 0], [2, 0], [0, 1], [1, 1]], [[1, 0], [1, 1], [2, 1], [2, 2]], [[1, 1], [2, 1], [0, 2], [1, 2]], [[0, 0], [0, 1], [1, 1], [1, 2]]],
  Z: [[[0, 0], [1, 0], [1, 1], [2, 1]], [[2, 0], [1, 1], [2, 1], [1, 2]], [[0, 1], [1, 1], [1, 2], [2, 2]], [[1, 0], [0, 1], [1, 1], [0, 2]]],
  J: [[[0, 0], [0, 1], [1, 1], [2, 1]], [[1, 0], [2, 0], [1, 1], [1, 2]], [[0, 1], [1, 1], [2, 1], [2, 2]], [[1, 0], [1, 1], [0, 2], [1, 2]]],
  L: [[[2, 0], [0, 1], [1, 1], [2, 1]], [[1, 0], [1, 1], [1, 2], [2, 2]], [[0, 1], [1, 1], [2, 1], [0, 2]], [[0, 0], [1, 0], [1, 1], [1, 2]]],
};

function drawBlock(g, x, y, size, color, alpha = 1) {
  g.save();
  g.globalAlpha = alpha;
  g.fillStyle = color;
  g.fillRect(x + 1, y + 1, size - 2, size - 2);
  g.fillStyle = 'rgba(255,255,255,0.28)';
  g.fillRect(x + 1, y + 1, size - 2, Math.max(2, size * 0.16));
  g.fillRect(x + 1, y + 1, Math.max(2, size * 0.14), size - 2);
  g.fillStyle = 'rgba(0,0,0,0.24)';
  g.fillRect(x + 1, y + size - Math.max(2, size * 0.16) - 1, size - 2, Math.max(2, size * 0.16));
  g.restore();
}

export function drawMiniPiece(canvas, type, dimmed = false) {
  if (!canvas) return;
  const g = canvas.getContext?.('2d');
  if (!g) return;
  const w = canvas.width;
  const hgt = canvas.height;
  g.clearRect(0, 0, w, hgt);
  if (!type || !TETRO_SHAPES[type]) return;
  const cells = TETRO_SHAPES[type][0];
  let minX = 4; let maxX = 0; let minY = 4; let maxY = 0;
  for (const [cx, cy] of cells) {
    if (cx < minX) minX = cx;
    if (cx > maxX) maxX = cx;
    if (cy < minY) minY = cy;
    if (cy > maxY) maxY = cy;
  }
  const cols = maxX - minX + 1;
  const rows = maxY - minY + 1;
  const sz = Math.floor(Math.min((w - 8) / 4, (hgt - 8) / 3));
  const ox = Math.floor((w - cols * sz) / 2) - minX * sz;
  const oy = Math.floor((hgt - rows * sz) / 2) - minY * sz;
  const col = PIECE_COLORS[type] || '#ccc';
  for (const [cx, cy] of cells) drawBlock(g, ox + cx * sz, oy + cy * sz, sz, col, dimmed ? 0.4 : 1);
}

export function drawTetrisBoard(canvas, data, opts = {}) {
  if (!canvas || !data || !Array.isArray(data.board)) return;
  const rows = data.board.length || 20;
  const cols = (data.board[0] && data.board[0].length) || 10;
  const cell = opts.cell || 26;
  const garW = opts.showGarbage ? 8 : 0;
  const w = cols * cell + garW;
  const hgt = rows * cell;
  const dpr = typeof window !== 'undefined' ? Math.min(2, window.devicePixelRatio || 1) : 1;
  if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(hgt * dpr)) {
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(hgt * dpr);
    canvas.style.width = `${w}px`;
    canvas.style.height = `${hgt}px`;
  }
  const g = canvas.getContext?.('2d');
  if (!g) return;
  g.setTransform(dpr, 0, 0, dpr, 0, 0);

  // 背景与垃圾条槽
  g.fillStyle = '#0e141b';
  g.fillRect(0, 0, w, hgt);
  if (garW > 0) {
    g.fillStyle = '#1b222c';
    g.fillRect(0, 0, garW - 1, hgt);
    const pending = Math.min(rows, data.pendingGarbage || 0);
    if (pending > 0) {
      const gh = pending * cell;
      g.fillStyle = '#f25757';
      g.fillRect(1, hgt - gh, garW - 3, gh);
    }
  }

  // 网格线
  g.strokeStyle = 'rgba(255,255,255,0.05)';
  g.lineWidth = 1;
  g.beginPath();
  for (let c = 0; c <= cols; c++) { g.moveTo(garW + c * cell + 0.5, 0); g.lineTo(garW + c * cell + 0.5, hgt); }
  for (let r = 0; r <= rows; r++) { g.moveTo(garW, r * cell + 0.5); g.lineTo(w, r * cell + 0.5); }
  g.stroke();

  // 已锁定方块
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const v = data.board[r][c];
      if (v && v !== 0) {
        const col = PIECE_COLORS[String(v)] || '#8fa3b0';
        drawBlock(g, garW + c * cell, r * cell, cell, col, data.alive === false ? 0.45 : 1);
      }
    }
  }

  // 落点虚影 (Ghost Piece)
  const act = data.active;
  if (act && act.type && TETRO_SHAPES[act.type]) {
    const shape = TETRO_SHAPES[act.type][act.rot % 4];
    const ghostY = Number.isInteger(data.ghostY) ? data.ghostY : (data.ghost && Number.isInteger(data.ghost.y) ? data.ghost.y : null);
    if (ghostY != null && ghostY >= act.y) {
      const col = PIECE_COLORS[act.type] || '#fff';
      g.save();
      g.strokeStyle = col;
      g.fillStyle = col;
      g.lineWidth = 1.5;
      for (const [dx, dy] of shape) {
        const gx = act.x + dx;
        const gy = ghostY + dy;
        if (gy >= 0 && gy < rows) {
          g.globalAlpha = 0.16;
          g.fillRect(garW + gx * cell + 2, gy * cell + 2, cell - 4, cell - 4);
          g.globalAlpha = 0.55;
          g.strokeRect(garW + gx * cell + 2, gy * cell + 2, cell - 4, cell - 4);
        }
      }
      g.restore();
    }
    // 活动方块
    const col = PIECE_COLORS[act.type] || '#fff';
    for (const [dx, dy] of shape) {
      const px = act.x + dx;
      const py = act.y + dy;
      if (py >= 0 && py < rows) drawBlock(g, garW + px * cell, py * cell, cell, col, 1);
    }
  }

  // 锁地进度条
  if (data.lockProgress > 0) {
    g.fillStyle = '#f2c94c';
    g.fillRect(garW, hgt - 3, (cols * cell) * Math.min(1, data.lockProgress), 3);
  }

  // 消行/T-Spin 浮标
  if (data.banner) {
    g.save();
    g.fillStyle = 'rgba(14,20,27,0.82)';
    g.fillRect(garW + 8, hgt * 0.42 - 16, cols * cell - 16, 30);
    g.fillStyle = '#f3c24f';
    g.font = '700 13px system-ui, sans-serif';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText(data.banner, garW + (cols * cell) / 2, hgt * 0.42 - 1);
    g.restore();
  }
}

function normalizeLegacyView(view) {
  const v = view && typeof view === 'object' ? view : {};
  const board = Array.isArray(v.board) ? v.board : (v.player && Array.isArray(v.player.board) ? v.player.board : null);
  const active = v.active || (v.player && v.player.active) || null;
  const ghost = v.ghost || (v.player && v.player.ghost) || null;
  const next = Array.isArray(v.preview) ? v.preview : (Array.isArray(v.next) ? v.next : (v.player && Array.isArray(v.player.preview) ? v.player.preview : []));
  const score = v.score ?? v.player?.score ?? 0;
  const lines = v.lines ?? v.player?.lines ?? 0;
  const level = v.level ?? v.player?.level ?? 1;
  const ghostBot = v.ghostOpponent || v.opponent || null;
  return { board, active, ghost, ghostY: ghost?.y ?? null, next, score, lines, level, ghostBot, paused: Boolean(v.paused), mode: v.mode || '' };
}

function render(el, ctx) {
  const m = normalizeLegacyView(ctx.view);
  if (!m.board) {
    el.replaceChildren(h('p', { class: 'muted' }, '等待俄罗斯方块棋盘数据…'));
    return;
  }
  const st = ctx.state || {};
  if (!st.tetCanvas || !el.contains(st.tetCanvas)) {
    st.tetCanvas = h('canvas', { class: 'tet-canvas', role: 'img', 'aria-label': '俄罗斯方块棋盘' });
    st.nextBox = h('div', { class: 'tet-next-list' });
    st.statsBox = h('div', { class: 'tet-stats' });
    const v2Banner = h('div', { class: 'tet-v2-tip' },
      h('span', null, '当前为经典步进模式（用于逐帧 AI 复盘）。'),
      h('a', { class: 'btn btn-sm btn-primary', href: '#/play/tetris' }, '切换 60Hz 即时下落 V2'));
    const layout = h('div', { class: 'tet-wrap' },
      v2Banner,
      h('div', { class: 'tet-stage-row' },
        h('div', { class: 'tet-board-frame' }, st.tetCanvas),
        h('div', { class: 'tet-side-col' },
          h('div', { class: 'tet-panel' }, h('div', { class: 'tet-panel-h' }, '下一个'), st.nextBox),
          st.statsBox)));
    el.replaceChildren(layout);
  }
  drawTetrisBoard(st.tetCanvas, m, { cell: 24 });
  setChildren(st.nextBox, ...m.next.slice(0, 5).map((type) => {
    const c = h('canvas', { width: 76, height: 42, class: 'tet-mini-canvas' });
    drawMiniPiece(c, type);
    return c;
  }));
  const ghostText = m.ghostBot && typeof m.ghostBot.score === 'number'
    ? `幽灵对手：${fmtNum(m.ghostBot.score)} 分 · ${m.ghostBot.lines ?? 0} 行`
    : null;
  setChildren(st.statsBox,
    h('div', { class: 'tet-stat' }, h('span', null, '得分'), h('strong', null, fmtNum(m.score))),
    h('div', { class: 'tet-stat' }, h('span', null, '消行'), h('strong', null, String(m.lines))),
    h('div', { class: 'tet-stat' }, h('span', null, '等级'), h('strong', null, String(m.level))),
    ghostText ? h('div', { class: 'tet-stat is-sub' }, ghostText) : null,
    m.paused ? h('div', { class: 'tet-stat is-warn' }, '已暂停') : null);
}

function dock(el, ctx) {
  genericDock(el, ctx);
  const note = el.querySelector('.dock-note');
  if (note && ctx.legal && ctx.legal.length) {
    note.textContent = '键盘操作：←/→ 移动 · ↑/X 顺时针旋转 · Z 逆时针旋转 · ↓ 软降 · 空格 硬降 · P 暂停';
  }
}

function onKey(e, ctx) {
  if (!ctx || ctx.busy || !Array.isArray(ctx.legal) || !ctx.legal.length) return false;
  const ids = new Set(ctx.legal.map((a) => String(a.id)));
  const map = {
    ArrowLeft: 'left', a: 'left', A: 'left',
    ArrowRight: 'right', d: 'right', D: 'right',
    ArrowUp: 'rotate_cw', x: 'rotate_cw', X: 'rotate_cw', w: 'rotate_cw', W: 'rotate_cw',
    z: 'rotate_ccw', Z: 'rotate_ccw',
    ArrowDown: 'soft_drop', s: 'soft_drop', S: 'soft_drop',
    ' ': 'hard_drop',
    p: ids.has('resume') ? 'resume' : 'pause',
    P: ids.has('resume') ? 'resume' : 'pause',
  };
  const act = map[e.key];
  if (act && ids.has(act)) {
    ctx.act(act);
    return true;
  }
  return false;
}

function destroy(st) {
  if (!st) return;
  st.tetCanvas = null;
  st.nextBox = null;
  st.statsBox = null;
}

export const tetrisRenderer = { render, dock, onKey, destroy };
export const renderers = { tetris: tetrisRenderer };
export function rendererFor(gameId) {
  return renderers[gameId] || null;
}
