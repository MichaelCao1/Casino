// 60Hz 实时竞技场视图：原生 WebSocket 驱动的「即时全向坦克大战 V2」与「即时下落俄罗斯方块 V2」。
import { h, icon, setChildren, toast, fmtNum, isTypingTarget } from '../dom.mjs';
import { isMuted, toggleMute, playSfx } from '../sfx.mjs';
import { drawTetrisBoard, drawMiniPiece } from '../render/tetromino.mjs';

const SEAT_COLORS = ['#0a84ff', '#30d158', '#ff9f0a', '#ff453a', '#5ac8fa', '#ac8e68'];
const WORLD_W = 1200;
const WORLD_H = 900;
const CELL = 60;

function wsUrlFor(path) {
  const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${proto}//${location.host}${path}`;
}

function roundRect(g, x, y, w, hgt, r) {
  g.beginPath();
  if (typeof g.roundRect === 'function') g.roundRect(x, y, w, hgt, r);
  else g.rect(x, y, w, hgt);
}

/* ------------------------------------------------------------------ 坦克 V2 渲染与粒子 */

function drawTanksFrame(canvas, st, particles, mouseWorld, mySeat, nowMs) {
  if (!canvas || !st || !st.grid) return;
  const frame = canvas.parentElement;
  const availW = Math.max(320, (frame ? frame.clientWidth : 900) - 2);
  const availH = Math.max(260, (typeof window !== 'undefined' ? window.innerHeight - 230 : 540));
  const scale = Math.min(availW / WORLD_W, availH / WORLD_H);
  const cssW = Math.floor(WORLD_W * scale);
  const cssH = Math.floor(WORLD_H * scale);
  const dpr = typeof window !== 'undefined' ? Math.min(2, window.devicePixelRatio || 1) : 1;
  if (canvas.width !== Math.round(cssW * dpr) || canvas.height !== Math.round(cssH * dpr)) {
    canvas.width = Math.round(cssW * dpr);
    canvas.height = Math.round(cssH * dpr);
    canvas.style.width = `${cssW}px`;
    canvas.style.height = `${cssH}px`;
  }
  const g = canvas.getContext('2d');
  if (!g) return;
  g.setTransform(scale * dpr, 0, 0, scale * dpr, 0, 0);

  // 地板纹理
  g.fillStyle = '#141618';
  g.fillRect(0, 0, WORLD_W, WORLD_H);
  g.strokeStyle = 'rgba(255,255,255,0.035)';
  g.lineWidth = 1;
  g.beginPath();
  for (let x = 0; x <= WORLD_W; x += CELL) { g.moveTo(x, 0); g.lineTo(x, WORLD_H); }
  for (let y = 0; y <= WORLD_H; y += CELL) { g.moveTo(0, y); g.lineTo(WORLD_W, y); }
  g.stroke();

  const cols = st.arena?.cols || 20;
  const rows = st.arena?.rows || 15;
  const brickMap = new Map();
  for (const b of st.bricks || []) brickMap.set(`${b.col},${b.row}`, b.hp);

  const bushes = [];
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const k = st.grid[r * cols + c];
      const x = c * CELL;
      const y = r * CELL;
      if (k === 'steel') {
        g.fillStyle = '#6c7e7c';
        g.fillRect(x + 1, y + 1, CELL - 2, CELL - 2);
        g.fillStyle = '#9db2af';
        g.fillRect(x + 4, y + 4, CELL - 8, 10);
        g.strokeStyle = '#384644';
        g.lineWidth = 2;
        g.strokeRect(x + 1, y + 1, CELL - 2, CELL - 2);
      } else if (k === 'brick') {
        const hp = brickMap.get(`${c},${r}`) ?? 3;
        g.fillStyle = hp === 3 ? '#b85038' : hp === 2 ? '#9c432e' : '#7a3324';
        g.fillRect(x + 1, y + 1, CELL - 2, CELL - 2);
        g.strokeStyle = '#572216';
        g.lineWidth = 2;
        g.beginPath();
        g.moveTo(x, y + CELL * 0.5); g.lineTo(x + CELL, y + CELL * 0.5);
        g.moveTo(x + CELL * 0.5, y); g.lineTo(x + CELL * 0.5, y + CELL * 0.5);
        g.moveTo(x + CELL * 0.25, y + CELL * 0.5); g.lineTo(x + CELL * 0.25, y + CELL);
        g.moveTo(x + CELL * 0.75, y + CELL * 0.5); g.lineTo(x + CELL * 0.75, y + CELL);
        g.stroke();
        if (hp < 3) {
          g.strokeStyle = '#1b0c09';
          g.lineWidth = hp === 1 ? 3 : 2;
          g.beginPath();
          g.moveTo(x + 12, y + 10); g.lineTo(x + 30, y + 32); g.lineTo(x + 48, y + 24);
          if (hp === 1) { g.moveTo(x + 30, y + 32); g.lineTo(x + 18, y + 52); }
          g.stroke();
        }
      } else if (k === 'water') {
        g.fillStyle = '#1f5b87';
        g.fillRect(x, y, CELL, CELL);
        const wave = Math.sin(nowMs * 0.004 + c * 0.7 + r * 0.5) * 3;
        g.strokeStyle = 'rgba(130,206,245,0.45)';
        g.lineWidth = 2;
        g.beginPath();
        g.moveTo(x + 8, y + 22 + wave); g.quadraticCurveTo(x + 30, y + 14 + wave, x + 52, y + 22 + wave);
        g.moveTo(x + 10, y + 42 - wave); g.quadraticCurveTo(x + 30, y + 34 - wave, x + 50, y + 42 - wave);
        g.stroke();
      } else if (k === 'bush') {
        bushes.push([x, y]);
      }
    }
  }

  // 安全区毒圈
  if (st.zone) {
    g.save();
    g.strokeStyle = st.zone.shrinking ? 'rgba(255, 86, 86, 0.85)' : 'rgba(120, 210, 175, 0.35)';
    g.lineWidth = st.zone.shrinking ? 4 : 2;
    g.setLineDash(st.zone.shrinking ? [14, 8] : [8, 8]);
    g.beginPath();
    g.arc(st.zone.cx, st.zone.cy, st.zone.radius, 0, Math.PI * 2);
    g.stroke();
    g.restore();
  }

  // 炮弹与拖尾
  for (const b of st.bullets || []) {
    const col = SEAT_COLORS[b.owner % SEAT_COLORS.length];
    const spd = Math.hypot(b.vx, b.vy) || 1;
    const tx = b.x - (b.vx / spd) * 24;
    const ty = b.y - (b.vy / spd) * 24;
    g.save();
    g.strokeStyle = b.bounces > 0 ? '#7ef3ff' : col;
    g.lineWidth = 5;
    g.lineCap = 'round';
    g.globalAlpha = 0.55;
    g.beginPath();
    g.moveTo(tx, ty); g.lineTo(b.x, b.y);
    g.stroke();
    g.globalAlpha = 1;
    g.fillStyle = b.bounces > 0 ? '#e0fdff' : '#fff7c2';
    g.beginPath();
    g.arc(b.x, b.y, 5.5, 0, Math.PI * 2);
    g.fill();
    g.restore();
  }

  // 坦克主体与独立 360° 炮塔
  for (const t of st.tanks || []) {
    if (!t.alive || t.stealthed) continue;
    const col = SEAT_COLORS[t.seat % SEAT_COLORS.length];
    const isMe = t.seat === mySeat;

    // 瞄准辅助线（仅玩家）
    if (isMe && mouseWorld) {
      g.save();
      g.strokeStyle = 'rgba(255,250,235,0.22)';
      g.setLineDash([6, 6]);
      g.lineWidth = 1.5;
      g.beginPath();
      g.moveTo(t.x, t.y);
      g.lineTo(t.x + Math.cos(t.turretAngle) * 180, t.y + Math.sin(t.turretAngle) * 180);
      g.stroke();
      g.restore();
    }

    // 履带车体（按移动方向 bodyAngle 旋转）
    g.save();
    g.translate(t.x, t.y);
    if (t.inBush) g.globalAlpha = 0.65;
    if (t.dashing) {
      g.strokeStyle = '#7ef3ff';
      g.lineWidth = 3;
      g.beginPath();
      g.arc(0, 0, 27, 0, Math.PI * 2);
      g.stroke();
    }
    g.rotate(t.bodyAngle || 0);
    g.fillStyle = '#141a1d';
    roundRect(g, -21, -20, 42, 9, 3); g.fill();
    roundRect(g, -21, 11, 42, 9, 3); g.fill();
    g.fillStyle = col;
    roundRect(g, -18, -14, 36, 28, 6); g.fill();
    g.strokeStyle = 'rgba(0,0,0,0.45)';
    g.lineWidth = 2;
    g.stroke();
    // 车头标识
    g.fillStyle = 'rgba(255,255,255,0.4)';
    g.fillRect(10, -8, 5, 16);
    g.restore();

    // 独立 360° 炮塔与炮管
    g.save();
    g.translate(t.x, t.y);
    if (t.inBush) g.globalAlpha = 0.72;
    g.rotate(t.turretAngle || 0);
    g.fillStyle = '#1e282b';
    roundRect(g, 6, -4.5, 24, 9, 2); g.fill();
    g.fillStyle = col;
    g.fillRect(8, -2.5, 20, 5);
    g.beginPath();
    g.arc(0, 0, 11.5, 0, Math.PI * 2);
    g.fillStyle = col;
    g.fill();
    g.strokeStyle = '#121a1c';
    g.lineWidth = 2;
    g.stroke();
    g.restore();

    // 编号、血条与三发弹匣
    g.save();
    g.fillStyle = '#fffdf6';
    g.font = '700 12px system-ui, sans-serif';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText(String(t.seat + 1), t.x, t.y + 0.5);

    const hpW = 42;
    const hpRatio = Math.max(0, Math.min(1, t.hp / (t.maxHp || 100)));
    g.fillStyle = 'rgba(0,0,0,0.65)';
    g.fillRect(t.x - hpW / 2, t.y - 32, hpW, 6);
    g.fillStyle = hpRatio > 0.5 ? '#59d97b' : hpRatio > 0.25 ? '#f2c94c' : '#ff5e57';
    g.fillRect(t.x - hpW / 2 + 1, t.y - 31, (hpW - 2) * hpRatio, 4);

    if (isMe) {
      g.strokeStyle = '#fffdf6';
      g.setLineDash([4, 4]);
      g.lineWidth = 1.5;
      g.beginPath();
      g.arc(t.x, t.y, 28, 0, Math.PI * 2);
      g.stroke();
      g.setLineDash([]);
      // 3 发弹匣格
      const ammo = t.ammo ?? 3;
      for (let i = 0; i < 3; i++) {
        const ax = t.x - 16 + i * 11.5;
        const ay = t.y + 26;
        g.fillStyle = 'rgba(0,0,0,0.65)';
        g.fillRect(ax, ay, 9.5, 4.5);
        if (i < ammo) {
          g.fillStyle = '#ffd166';
          g.fillRect(ax + 1, ay + 1, 7.5, 2.5);
        } else if (i === ammo && t.reloadProgress > 0) {
          g.fillStyle = 'rgba(255,209,102,0.5)';
          g.fillRect(ax + 1, ay + 1, 7.5 * t.reloadProgress, 2.5);
        }
      }
    }
    g.restore();
  }

  // 半透明草丛顶层（实现隐身藏匿感）
  for (const [x, y] of bushes) {
    g.save();
    g.globalAlpha = 0.78;
    g.fillStyle = '#2d6a38';
    for (const [dx, dy, rad] of [[18, 18, 16], [42, 19, 15], [30, 34, 18], [16, 44, 14], [45, 44, 14]]) {
      g.beginPath();
      g.arc(x + dx, y + dy, rad, 0, Math.PI * 2);
      g.fill();
    }
    g.fillStyle = '#479450';
    g.beginPath();
    g.arc(x + 28, y + 28, 10, 0, Math.PI * 2);
    g.fill();
    g.restore();
  }

  // 粒子特效（开火、跳弹火花、爆炸）
  for (const p of particles) {
    g.save();
    g.globalAlpha = Math.max(0, p.life / p.maxLife);
    g.fillStyle = p.color;
    g.beginPath();
    g.arc(p.x, p.y, p.size, 0, Math.PI * 2);
    g.fill();
    g.restore();
  }

  // 鼠标准星
  if (mouseWorld && mySeat != null) {
    g.save();
    g.strokeStyle = '#ffdf7e';
    g.lineWidth = 2;
    g.beginPath();
    g.arc(mouseWorld.x, mouseWorld.y, 11, 0, Math.PI * 2);
    g.moveTo(mouseWorld.x - 16, mouseWorld.y); g.lineTo(mouseWorld.x - 6, mouseWorld.y);
    g.moveTo(mouseWorld.x + 6, mouseWorld.y); g.lineTo(mouseWorld.x + 16, mouseWorld.y);
    g.moveTo(mouseWorld.x, mouseWorld.y - 16); g.lineTo(mouseWorld.x, mouseWorld.y - 6);
    g.moveTo(mouseWorld.x, mouseWorld.y + 6); g.lineTo(mouseWorld.x, mouseWorld.y + 16);
    g.stroke();
    g.restore();
  }
}

function spawnParticles(particles, events) {
  for (const ev of events || []) {
    if (ev.type === 'fire') {
      for (let i = 0; i < 6; i++) {
        const a = (ev.angle || 0) + (Math.random() - 0.5) * 0.7;
        const spd = 90 + Math.random() * 140;
        particles.push({ x: ev.x, y: ev.y, vx: Math.cos(a) * spd, vy: Math.sin(a) * spd, size: 3.5, color: '#ffe599', life: 0.16, maxLife: 0.16 });
      }
    } else if (ev.type === 'ricochet' || ev.type === 'spark') {
      for (let i = 0; i < 9; i++) {
        const a = Math.random() * Math.PI * 2;
        const spd = 80 + Math.random() * 180;
        particles.push({ x: ev.x, y: ev.y, vx: Math.cos(a) * spd, vy: Math.sin(a) * spd, size: 3, color: ev.type === 'ricochet' ? '#7ef3ff' : '#ffd166', life: 0.24, maxLife: 0.24 });
      }
    } else if (ev.type === 'brick_hit' || ev.type === 'brick_break') {
      const n = ev.type === 'brick_break' ? 14 : 6;
      for (let i = 0; i < n; i++) {
        const a = Math.random() * Math.PI * 2;
        const spd = 50 + Math.random() * 160;
        particles.push({ x: ev.x, y: ev.y, vx: Math.cos(a) * spd, vy: Math.sin(a) * spd, size: 4, color: '#d46a4a', life: 0.32, maxLife: 0.32 });
      }
    } else if (ev.type === 'hit' || ev.type === 'explode') {
      const n = ev.type === 'explode' ? 28 : 10;
      for (let i = 0; i < n; i++) {
        const a = Math.random() * Math.PI * 2;
        const spd = 60 + Math.random() * (ev.type === 'explode' ? 280 : 150);
        particles.push({ x: ev.x, y: ev.y, vx: Math.cos(a) * spd, vy: Math.sin(a) * spd, size: ev.type === 'explode' ? 6 : 3.5, color: i % 2 ? '#ff6b5a' : '#ffd166', life: ev.type === 'explode' ? 0.55 : 0.24, maxLife: ev.type === 'explode' ? 0.55 : 0.24 });
      }
    }
  }
}

/* ------------------------------------------------------------------ 视图挂载 */

export function mount(root, app, { id }) {
  const saved = app.store.get(`rt:${id}`, null);
  if (!saved || !saved.token) {
    root.append(h('section', { class: 'empty-state' },
      h('h2', null, '无法连接实时房间'),
      h('p', { class: 'muted' }, '未找到该实时房间的访问令牌，请重新开启一局。'),
      h('a', { class: 'btn btn-primary', href: '#/' }, '返回大厅')));
    return () => {};
  }

  let alive = true;
  let state = saved.state || null;
  const game = saved.game || (state && state.game) || 'tanks';
  const mySeat = saved.mySeat ?? null;
  let ws = null;
  let rafId = 0;
  let sendTimer = 0;
  let particles = [];
  let lastFrameMs = performance.now();
  let lastTickSeen = -1;

  // 坦克键盘与鼠标状态
  const keysDown = new Set();
  let mouseWorld = null;
  let mouseFire = false;
  let pendingDash = false;

  // 俄罗斯方块 DAS/ARR 状态
  const dasTimers = new Map();

  // 回放状态
  let replayFrames = [];
  let replayMode = false;
  let replayIdx = 0;
  let replaySpeed = 1;
  let replayAccum = 0;

  let inspectorOpen = Boolean(app.store.get('inspectorOpen', false));
  const titleEl = h('h1', { class: 'match-title' }, game === 'tanks' ? '坦克大战' : '俄罗斯方块');
  const statusEl = h('p', { class: 'match-status', role: 'status' }, '正在连接…');
  const controls = h('div', { class: 'match-controls' });
  const outcomeBox = h('section', { class: 'outcome', hidden: true });
  const stage = h('div', { class: 'stage rt-stage' });
  const dock = h('div', { class: 'dock rt-dock' });
  const sideRoster = h('div', { class: 'rt-roster' });
  const sideFeed = h('ol', { class: 'log rt-feed' });
  const sideTelemetry = h('div', { class: 'rt-telemetry' });

  const setInspector = (open) => {
    inspectorOpen = Boolean(open);
    app.store.set('inspectorOpen', inspectorOpen);
    section.classList.toggle('inspector-open', inspectorOpen);
    sidePanel.hidden = !inspectorOpen;
    backdrop.hidden = !inspectorOpen;
    drawControls();
  };

  const backdrop = h('div', {
    class: 'inspector-backdrop',
    hidden: !inspectorOpen,
    onClick: () => setInspector(false),
  });

  const sidePanel = h('aside', { class: 'match-side', 'aria-label': '对局信息', hidden: !inspectorOpen },
    h('div', { class: 'inspector-head' },
      h('h2', { class: 'inspector-title' }, '对局信息'),
      h('button', { type: 'button', class: 'icon-pill', 'aria-label': '收起侧栏', onClick: () => setInspector(false) }, icon('close'))),
    h('section', { class: 'side-block' }, h('h3', { class: 'side-h' }, game === 'tanks' ? '战车状态' : '对阵成绩'), sideRoster),
    h('section', { class: 'side-block' }, h('h3', { class: 'side-h' }, game === 'tanks' ? '战况记录' : '消行记录'), sideFeed),
    h('details', { class: 'side-block fair-details' },
      h('summary', { class: 'side-h' }, '性能遥测'),
      sideTelemetry));

  const section = h('section', { class: ['match', 'rt-match', `game-${game}`, inspectorOpen && 'inspector-open'] },
    h('header', { class: 'match-bar' },
      h('a', { class: 'icon-pill match-back', href: `#/play/${game}`, 'aria-label': '返回开局设置', title: '返回开局设置' }, icon('back')),
      h('div', { class: 'match-heading' }, titleEl, statusEl),
      controls),
    h('div', { class: 'match-grid' },
      h('div', { class: 'match-main' }, outcomeBox, stage, dock),
      backdrop,
      sidePanel));
  root.append(section);

  // 舞台 DOM（区分 Tanks / Tetris）
  let tankCanvas = null;
  const tetBoards = [];

  if (game === 'tanks') {
    tankCanvas = h('canvas', { class: 'rt-canvas', role: 'img', 'aria-label': '坦克竞技场' });
    stage.append(h('div', { class: 'rt-canvas-frame' }, tankCanvas));
    dock.append(
      h('p', { class: 'dock-note rt-key-legend' },
        h('kbd', null, 'WASD'), ' 移动 · ', h('kbd', null, '鼠标'), ' 瞄准 · ', h('kbd', null, '左键 / 空格'), ' 开火 · ', h('kbd', null, 'Shift'), ' 冲刺 · ', h('kbd', null, 'P'), ' 暂停'),
      h('div', { class: 'action-row rt-touch-row' },
        h('button', { type: 'button', class: 'btn btn-primary btn-sm', onMousedown: () => { mouseFire = true; }, onMouseup: () => { mouseFire = false; }, onClick: (e) => { e.currentTarget.blur(); sendTankInput(true, false); } }, '开火'),
        h('button', { type: 'button', class: 'btn btn-quiet btn-sm', onClick: (e) => { e.currentTarget.blur(); pendingDash = true; sendTankInput(false, true); } }, '冲刺')));
  } else {
    const gridWrap = h('div', { class: 'rt-tet-arena' });
    stage.append(gridWrap);
    const nBoards = state?.boards?.length || 2;
    const miniW = nBoards > 1 ? 52 : 72;
    const miniH = nBoards > 1 ? 30 : 36;
    for (let i = 0; i < nBoards; i++) {
      const mainC = h('canvas', { class: 'tet-canvas' });
      const holdC = h('canvas', { width: miniW, height: miniH + 4, class: 'tet-mini-canvas' });
      const nextCs = Array.from({ length: 5 }, () => h('canvas', { width: miniW, height: miniH, class: 'tet-mini-canvas' }));
      const metaEl = h('div', { class: 'rt-tet-meta' });
      const card = h('div', { class: ['rt-tet-board', i === mySeat && 'is-me', nBoards > 1 && 'is-vs'] },
        h('div', { class: 'rt-tet-title' }, i === mySeat ? '你的棋盘' : `AI ${i + 1} 号`),
        h('div', { class: 'rt-tet-inner' },
          h('div', { class: 'tet-side-col is-narrow' },
            h('div', { class: 'tet-panel' }, h('div', { class: 'tet-panel-h' }, '暂存'), holdC),
            metaEl),
          h('div', { class: 'tet-board-frame' }, mainC),
          h('div', { class: 'tet-side-col is-narrow' },
            h('div', { class: 'tet-panel' }, h('div', { class: 'tet-panel-h' }, '下一方块'), ...nextCs))));
      gridWrap.append(card);
      tetBoards.push({ mainC, holdC, nextCs, metaEl, card });
    }
    dock.append(
      h('p', { class: 'dock-note rt-key-legend' },
        h('kbd', null, '← →'), ' 移动 · ', h('kbd', null, '↑ / Z'), ' 旋转 · ', h('kbd', null, '↓'), ' 软降 · ', h('kbd', null, '空格'), ' 硬降 · ', h('kbd', null, 'C'), ' 暂存 · ', h('kbd', null, 'P'), ' 暂停'),
      h('div', { class: 'action-row rt-touch-row' },
        ...[['left', '← 左移'], ['right', '→ 右移'], ['rotate_ccw', '逆转'], ['rotate_cw', '顺转'], ['soft_drop', '软降'], ['hard_drop', '硬降'], ['hold', '暂存']].map(([act, lbl]) =>
          h('button', { type: 'button', class: 'btn btn-quiet btn-sm', onClick: (e) => { e.currentTarget.blur(); sendTetrisAction(act); } }, lbl))));
  }

  function sendJson(obj) {
    if (ws && ws.readyState === 1) ws.send(JSON.stringify(obj));
  }

  function sendTetrisAction(action) {
    if (!state || state.outcome || state.paused || mySeat == null) return;
    sendJson({ type: 'input', action });
    if (action === 'hard_drop') playSfx('place');
  }

  function sendTankInput(forceFire = false, forceDash = false) {
    if (game !== 'tanks' || !state || state.outcome || state.paused || mySeat == null) return;
    let mx = 0; let my = 0;
    if (keysDown.has('w') || keysDown.has('arrowup')) my -= 1;
    if (keysDown.has('s') || keysDown.has('arrowdown')) my += 1;
    if (keysDown.has('a') || keysDown.has('arrowleft')) mx -= 1;
    if (keysDown.has('d') || keysDown.has('arrowright')) mx += 1;
    const me = (state.tanks || []).find((t) => t.seat === mySeat);
    let turretAngle = me ? me.turretAngle : 0;
    if (me && mouseWorld) {
      turretAngle = Math.atan2(mouseWorld.y - me.y, mouseWorld.x - me.x);
    } else if (mx !== 0 || my !== 0) {
      turretAngle = Math.atan2(my, mx);
    }
    const fire = forceFire || mouseFire || keysDown.has(' ');
    const dash = forceDash || pendingDash;
    pendingDash = false;
    sendJson({ type: 'input', moveX: mx, moveY: my, turretAngle, fire, dash });
  }

  async function rematch() {
    try {
      const created = await app.api.createRealtimeRoom({
        game,
        mode: saved.mode || 'pve',
        seats: saved.seats || (game === 'tanks' ? 4 : 2),
        options: saved.options || {},
        botLevel: saved.botLevel ?? 3,
      });
      app.store.set(`rt:${created.id}`, { ...created, options: saved.options || {}, botLevel: saved.botLevel ?? 3 });
      location.hash = `#/realtime/${encodeURIComponent(created.id)}`;
    } catch (err) {
      toast((err && err.message) || '创建新对局失败', 'error');
    }
  }

  function drawControls() {
    const muted = isMuted();
    const paused = Boolean(state && state.paused);
    setChildren(controls,
      state && !state.outcome ? h('button', {
        type: 'button', class: 'btn btn-quiet btn-sm',
        onClick: (e) => { e.currentTarget.blur(); sendJson({ type: 'control', action: paused ? 'resume' : 'pause' }); },
      }, paused ? '继续' : '暂停') : null,
      h('button', { type: 'button', class: 'btn btn-primary btn-sm', onClick: (e) => { e.currentTarget.blur(); rematch(); } }, '再来一局'),
      h('div', { class: 'control-capsule', role: 'group', 'aria-label': '对局工具' },
        h('button', {
          type: 'button', class: 'capsule-btn',
          'aria-label': muted ? '开启音效' : '静音',
          title: muted ? '开启音效' : '静音',
          onClick: (e) => { e.currentTarget.blur(); toggleMute(); drawControls(); },
        }, icon(muted ? 'mute' : 'sound')),
        h('button', {
          type: 'button', class: ['capsule-btn', inspectorOpen && 'is-active'],
          'aria-expanded': inspectorOpen ? 'true' : 'false',
          'aria-label': inspectorOpen ? '隐藏对局信息' : '展开对局信息',
          title: '对局信息与记录',
          onClick: (e) => { e.currentTarget.blur(); setInspector(!inspectorOpen); },
        }, icon('sidebar'))));
  }

  function updateSidePanels(s) {
    if (!s) return;
    if (game === 'tanks') {
      const zoneTip = s.zone?.shrinking ? '毒圈收缩中!' : `安全区 ${Math.round(s.zone?.radius || 0)}m`;
      statusEl.textContent = s.outcome
        ? `对局结束 · ${s.outcome.reason}`
        : `${s.mapName || '战区'} · ${s.time.toFixed(1)}s · ${zoneTip}${s.paused ? ' · 已暂停' : ''}`;
      setChildren(sideRoster, ...(s.tanks || []).map((t) =>
        h('div', { class: ['rt-roster-row', !t.alive && 'is-dead', t.seat === mySeat && 'is-me'] },
          h('span', { class: 'rt-dot', style: { background: SEAT_COLORS[t.seat % SEAT_COLORS.length] } }),
          h('span', { class: 'rt-name' }, t.seat === mySeat ? `${t.seat + 1}号 · 你` : `${t.seat + 1}号 · ${t.archetypeLabel || 'AI'}`),
          h('span', { class: 'rt-val' }, t.alive ? `HP ${t.hp} · 击杀 ${t.kills}` : `已淘汰 · 击杀 ${t.kills}`))));
      setChildren(sideFeed, ...(s.killFeed || []).slice().reverse().map((k) =>
        h('li', { class: 'log-item' }, `${k.time.toFixed(1)}s · ${k.killer != null ? `${k.killer + 1}号` : '毒圈'} ${k.cause} ${k.victim + 1}号`)));
    } else {
      statusEl.textContent = s.outcome
        ? `对局结束 · ${s.outcome.reason}`
        : `${s.gameMode === 'vs' ? '双人垃圾行对战' : s.gameMode === 'sprint' ? `40行竞速` : '马拉松'} · ${s.time.toFixed(1)}s${s.paused ? ' · 已暂停' : ''}`;
      setChildren(sideRoster, ...(s.boards || []).map((b) =>
        h('div', { class: ['rt-roster-row', !b.alive && 'is-dead', b.seat === mySeat && 'is-me'] },
          h('span', { class: 'rt-dot', style: { background: SEAT_COLORS[b.seat % SEAT_COLORS.length] } }),
          h('span', { class: 'rt-name' }, b.seat === mySeat ? '你' : `AI ${b.seat + 1}号`),
          h('span', { class: 'rt-val' }, `${fmtNum(b.score)} 分 · ${b.lines} 行 · ${b.pps} PPS`))));
    }

    const aiRows = (s.metrics || []).filter((m) => m.isAi);
    setChildren(sideTelemetry,
      h('div', { class: 'rt-tel-line' }, `权威帧率：60 Hz（当前第 ${s.tick} 帧）`),
      ...aiRows.map((m) =>
        h('div', { class: 'rt-tel-line' }, `${m.seat + 1}号 AI：均值 ${m.avgLatencyMs}ms · 峰值 ${m.maxLatencyMs}ms · 迟到帧 ${m.lateFrames}`)));

    if (s.outcome && outcomeBox.hidden) {
      outcomeBox.hidden = false;
      drawControls();
      const speedBtns = [0.5, 1, 2, 4].map((spd) =>
        h('button', {
          type: 'button',
          class: ['btn btn-sm', replaySpeed === spd ? 'btn-primary' : 'btn-quiet'],
          onClick: () => { replaySpeed = spd; replayMode = true; replayIdx = 0; },
        }, `回放 ${spd}×`));
      setChildren(outcomeBox,
        h('div', { class: 'outcome-head' },
          h('h2', null, s.outcome.winners?.includes(mySeat) ? '胜利!' : '本局结束'),
          h('p', null, s.outcome.reason || '')),
        h('div', { class: 'outcome-actions' },
          h('button', { type: 'button', class: 'btn btn-primary', onClick: rematch }, '再来一局'),
          replayFrames.length > 5 ? h('span', { class: 'rt-replay-speeds' }, ...speedBtns) : null,
          h('a', { class: 'btn btn-quiet', href: `#/play/${game}` }, '更换地图/模式')));
    }
  }

  function renderFrame(nowMs) {
    if (!alive) return;
    const dt = Math.min(0.05, Math.max(0.001, (nowMs - lastFrameMs) / 1000));
    lastFrameMs = nowMs;

    let displayState = state;
    if (replayMode && replayFrames.length > 0) {
      replayAccum += dt * 30 * replaySpeed;
      while (replayAccum >= 1) {
        replayAccum -= 1;
        replayIdx = (replayIdx + 1) % replayFrames.length;
      }
      displayState = replayFrames[replayIdx];
    }

    // 更新粒子
    particles = particles.filter((p) => {
      p.life -= dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vx *= 0.94;
      p.vy *= 0.94;
      return p.life > 0;
    });

    if (displayState) {
      if (game === 'tanks') {
        drawTanksFrame(tankCanvas, displayState, particles, replayMode ? null : mouseWorld, mySeat, nowMs);
      } else {
        const boards = displayState.boards || [];
        boards.forEach((b, idx) => {
          const slot = tetBoards[idx];
          if (!slot) return;
          const vh = typeof window !== 'undefined' ? window.innerHeight : 712;
          const maxCell = boards.length > 1 ? 23 : 28;
          const cell = Math.max(16, Math.min(maxCell, Math.floor((vh - 230) / 20)));
          drawTetrisBoard(slot.mainC, b, { cell, showGarbage: boards.length > 1 });
          drawMiniPiece(slot.holdC, b.hold, b.holdUsed);
          (b.next || []).slice(0, 5).forEach((type, ni) => drawMiniPiece(slot.nextCs[ni], type));
          setChildren(slot.metaEl,
            h('div', { class: 'tet-stat' }, h('span', null, '分'), h('strong', null, fmtNum(b.score))),
            h('div', { class: 'tet-stat' }, h('span', null, '行'), h('strong', null, String(b.lines))),
            h('div', { class: 'tet-stat' }, h('span', null, '级'), h('strong', null, String(b.level))),
            b.garbageSent > 0 ? h('div', { class: 'tet-stat is-sub' }, `送垃圾 ${b.garbageSent}`) : null);
        });
      }
    }

    rafId = requestAnimationFrame(renderFrame);
  }

  // WebSocket 连接
  const wsPath = saved.wsPath || `/ws/realtime/${id}?token=${encodeURIComponent(saved.token)}`;
  ws = new WebSocket(wsUrlFor(wsPath));
  ws.addEventListener('open', () => {
    if (!alive) return;
    drawControls();
  });
  ws.addEventListener('message', (ev) => {
    if (!alive) return;
    let msg;
    try { msg = JSON.parse(ev.data); } catch { return; }
    if (msg.type === 'state') {
      state = msg;
      if (msg.tick !== lastTickSeen) {
        lastTickSeen = msg.tick;
        if (replayFrames.length < 3600) replayFrames.push(msg);
        if (game === 'tanks' && msg.events?.length) {
          spawnParticles(particles, msg.events);
          if (msg.events.some((e) => e.type === 'explode')) playSfx('win');
          else if (msg.events.some((e) => e.type === 'fire' && e.seat === mySeat)) playSfx('fire');
        } else if (game === 'tetris' && msg.events?.length) {
          for (const e of msg.events) {
            if (e.type === 'clear') {
              playSfx('clear');
              if (e.banner) {
                sideFeed.prepend(h('li', { class: 'log-item' }, `${msg.time.toFixed(1)}s · ${e.seat === mySeat ? '你' : `${e.seat + 1}号 AI`} ${e.banner}${e.attack > 0 ? ` (+${e.attack} 垃圾行)` : ''}`));
                while (sideFeed.children.length > 10) sideFeed.lastChild.remove();
              }
            }
          }
        }
      }
      updateSidePanels(msg);
    }
  });
  ws.addEventListener('close', () => {
    if (alive && state && !state.outcome) statusEl.textContent = '实时连接已断开';
  });

  // 鼠标与键盘事件监听
  const onMouseMove = (e) => {
    if (!tankCanvas) return;
    const rect = tankCanvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    mouseWorld = {
      x: ((e.clientX - rect.left) / rect.width) * WORLD_W,
      y: ((e.clientY - rect.top) / rect.height) * WORLD_H,
    };
  };
  const onMouseDown = (e) => {
    if (e.button === 0) { mouseFire = true; sendTankInput(true, false); }
    else if (e.button === 2) { pendingDash = true; sendTankInput(false, true); }
  };
  const onMouseUp = (e) => { if (e.button === 0) mouseFire = false; };
  const onCtxMenu = (e) => e.preventDefault();

  if (tankCanvas) {
    tankCanvas.addEventListener('mousemove', onMouseMove);
    tankCanvas.addEventListener('mousedown', onMouseDown);
    tankCanvas.addEventListener('contextmenu', onCtxMenu);
    window.addEventListener('mouseup', onMouseUp);
    sendTimer = setInterval(() => sendTankInput(false, false), 33);
  }

  const startDas = (key, action) => {
    if (dasTimers.has(key)) return;
    sendTetrisAction(action);
    const tOut = setTimeout(() => {
      const iv = setInterval(() => sendTetrisAction(action), 28);
      dasTimers.set(key, { type: 'iv', id: iv });
    }, 130);
    dasTimers.set(key, { type: 'to', id: tOut });
  };
  const stopDas = (key) => {
    const entry = dasTimers.get(key);
    if (!entry) return;
    if (entry.type === 'to') clearTimeout(entry.id);
    else clearInterval(entry.id);
    dasTimers.delete(key);
  };

  const onKeyDown = (e) => {
    if (!alive || isTypingTarget(e.target)) return;
    const lk = e.key.toLowerCase();
    if (lk === 'p') {
      e.preventDefault();
      sendJson({ type: 'control', action: state?.paused ? 'resume' : 'pause' });
      return;
    }
    if (game === 'tanks') {
      if (['w', 'a', 's', 'd', 'arrowup', 'arrowdown', 'arrowleft', 'arrowright', ' '].includes(lk)) {
        e.preventDefault();
        keysDown.add(lk);
        sendTankInput(lk === ' ', false);
      } else if (lk === 'shift') {
        e.preventDefault();
        pendingDash = true;
        sendTankInput(false, true);
      }
    } else {
      const tetrisKeys = ['arrowleft', 'arrowright', 'arrowdown', 'arrowup', ' ', 'a', 'd', 's', 'w', 'x', 'z', 'c', 'shift'];
      if (tetrisKeys.includes(lk)) e.preventDefault();
      if (e.repeat && !['arrowleft', 'arrowright', 'arrowdown'].includes(lk)) return;
      if (lk === 'arrowleft' || lk === 'a') startDas(lk, 'left');
      else if (lk === 'arrowright' || lk === 'd') startDas(lk, 'right');
      else if (lk === 'arrowdown' || lk === 's') startDas(lk, 'soft_drop');
      else if (lk === 'arrowup' || lk === 'x' || lk === 'w') sendTetrisAction('rotate_cw');
      else if (lk === 'z') sendTetrisAction('rotate_ccw');
      else if (lk === ' ') sendTetrisAction('hard_drop');
      else if (lk === 'c' || lk === 'shift') sendTetrisAction('hold');
    }
  };
  const onKeyUp = (e) => {
    const lk = e.key.toLowerCase();
    keysDown.delete(lk);
    stopDas(lk);
  };

  window.addEventListener('keydown', onKeyDown);
  window.addEventListener('keyup', onKeyUp);
  drawControls();
  if (state) updateSidePanels(state);
  rafId = requestAnimationFrame(renderFrame);

  return () => {
    alive = false;
    cancelAnimationFrame(rafId);
    if (sendTimer) clearInterval(sendTimer);
    for (const k of [...dasTimers.keys()]) stopDas(k);
    window.removeEventListener('keydown', onKeyDown);
    window.removeEventListener('keyup', onKeyUp);
    window.removeEventListener('mouseup', onMouseUp);
    if (ws) try { ws.close(); } catch { /* 忽略 */ }
  };
}
