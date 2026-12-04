// 坦克大战竞技场：Canvas 网格地图（钢墙/砖墙/水/草）、坦克朝向与编号、炮弹、HUD 血量表；方向键/WASD + 空格，触屏方向盘。
import { h, setChildren } from '../dom.mjs';
import { normalizeTanks, DIR_ANGLE } from '../models/tanks.mjs';
import { displaySeat, seatName } from '../models/common.mjs';
import { tankTags, pickTankAction } from '../actions.mjs';
import { genericDock } from './dock.mjs';

export const SEAT_COLORS = ['#ffb627', '#5cc8ff', '#ff6b5a', '#b9a3ff', '#7ddc6a', '#ff8fc7'];
const DIR_TEXT = { up: '朝上', down: '朝下', left: '朝左', right: '朝右' };

function roundRect(g, x, y, w, hgt, r) {
  g.beginPath();
  if (typeof g.roundRect === 'function') g.roundRect(x, y, w, hgt, r);
  else g.rect(x, y, w, hgt);
}

function drawCell(g, kind, x, y, cell) {
  if (kind === 'wall') {
    g.fillStyle = '#8fa3a0';
    g.fillRect(x, y, cell, cell);
    g.fillStyle = '#c5d3d0';
    g.fillRect(x + 2, y + 2, cell - 4, cell * 0.22);
    g.strokeStyle = '#4c5f5b';
    g.lineWidth = 1;
    g.strokeRect(x + 0.5, y + 0.5, cell - 1, cell - 1);
  } else if (kind === 'brick') {
    g.fillStyle = '#b5523b';
    g.fillRect(x, y, cell, cell);
    g.strokeStyle = '#6e2e20';
    g.lineWidth = Math.max(1, cell * 0.06);
    const hh = cell / 2;
    g.beginPath();
    g.moveTo(x, y + hh); g.lineTo(x + cell, y + hh);
    g.moveTo(x + cell / 2, y); g.lineTo(x + cell / 2, y + hh);
    g.moveTo(x + cell / 4, y + hh); g.lineTo(x + cell / 4, y + cell);
    g.moveTo(x + (3 * cell) / 4, y + hh); g.lineTo(x + (3 * cell) / 4, y + cell);
    g.stroke();
  } else if (kind === 'water') {
    g.fillStyle = '#2f6f9f';
    g.fillRect(x, y, cell, cell);
    g.strokeStyle = '#7fb8e0';
    g.lineWidth = 1;
    g.beginPath();
    g.moveTo(x + cell * 0.15, y + cell * 0.55);
    g.quadraticCurveTo(x + cell * 0.35, y + cell * 0.35, x + cell * 0.5, y + cell * 0.55);
    g.quadraticCurveTo(x + cell * 0.65, y + cell * 0.75, x + cell * 0.85, y + cell * 0.55);
    g.stroke();
  } else if (kind === 'bush') {
    g.fillStyle = '#3f7d3a';
    for (const [dx, dy] of [[0.3, 0.3], [0.7, 0.3], [0.5, 0.6], [0.25, 0.72], [0.75, 0.72]]) {
      g.beginPath();
      g.arc(x + cell * dx, y + cell * dy, cell * 0.24, 0, Math.PI * 2);
      g.fill();
    }
  }
}

function drawTank(g, t, cell, color, isMe, number) {
  const cx = (t.x + 0.5) * cell;
  const cy = (t.y + 0.5) * cell;
  const sz = cell * 0.44;
  g.save();
  g.translate(cx, cy);
  g.globalAlpha = t.alive ? 1 : 0.35;
  g.rotate((DIR_ANGLE[t.dir] * Math.PI) / 180);
  g.fillStyle = '#121212';
  g.fillRect(-sz, -sz, sz * 0.42, sz * 2);
  g.fillRect(sz - sz * 0.42, -sz, sz * 0.42, sz * 2);
  g.fillStyle = color;
  roundRect(g, -sz * 0.62, -sz * 0.82, sz * 1.24, sz * 1.64, sz * 0.2);
  g.fill();
  g.fillRect(-sz * 0.13, -sz * 1.22, sz * 0.26, sz);
  g.fillStyle = 'rgba(0,0,0,0.28)';
  g.beginPath();
  g.arc(0, 0, sz * 0.46, 0, Math.PI * 2);
  g.fill();
  g.restore();
  g.save();
  g.fillStyle = '#fffaf0';
  g.font = `700 ${Math.max(9, Math.round(cell * 0.36))}px system-ui, sans-serif`;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText(String(number), cx, cy + 0.5);
  if (isMe) {
    g.strokeStyle = '#fffaf0';
    g.setLineDash([3, 3]);
    g.lineWidth = 1.5;
    g.beginPath();
    g.arc(cx, cy, cell * 0.62, 0, Math.PI * 2);
    g.stroke();
  }
  if (!t.alive) {
    g.strokeStyle = '#ff6b5a';
    g.setLineDash([]);
    g.lineWidth = 2;
    g.beginPath();
    g.moveTo(cx - sz * 0.6, cy - sz * 0.6); g.lineTo(cx + sz * 0.6, cy + sz * 0.6);
    g.moveTo(cx + sz * 0.6, cy - sz * 0.6); g.lineTo(cx - sz * 0.6, cy + sz * 0.6);
    g.stroke();
  }
  g.restore();
}

function draw(st) {
  const m = st.tanks;
  const canvas = st.canvas;
  if (!m || !canvas || !canvas.isConnected) return;
  const frame = canvas.parentElement;
  const availW = Math.max(240, frame.clientWidth - 4);
  const maxH = Math.max(280, Math.min(540, window.innerHeight - 210));
  const cell = Math.max(12, Math.floor(Math.min(availW / m.width, maxH / m.height)));
  const w = cell * m.width;
  const hgt = cell * m.height;
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(hgt * dpr)) {
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(hgt * dpr);
    canvas.style.width = `${w}px`;
    canvas.style.height = `${hgt}px`;
  }
  const g = canvas.getContext('2d');
  if (!g) return;
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  const isLight = typeof document !== 'undefined' && document.documentElement.dataset.theme === 'light';
  g.fillStyle = isLight ? '#234a3e' : '#16302a';
  g.fillRect(0, 0, w, hgt);
  g.strokeStyle = isLight ? 'rgba(255,255,255,0.1)' : 'rgba(255,255,255,0.06)';
  g.lineWidth = 1;
  g.beginPath();
  for (let x = 0; x <= m.width; x++) { g.moveTo(x * cell + 0.5, 0); g.lineTo(x * cell + 0.5, hgt); }
  for (let y = 0; y <= m.height; y++) { g.moveTo(0, y * cell + 0.5); g.lineTo(w, y * cell + 0.5); }
  g.stroke();
  const bushes = [];
  for (let r = 0; r < m.height; r++) {
    for (let c = 0; c < m.width; c++) {
      const k = m.cells[r][c];
      if (k === 'bush') bushes.push([c, r]);
      else if (k !== 'empty') drawCell(g, k, c * cell, r * cell, cell);
    }
  }
  for (const b of m.bullets) {
    const bx = (b.x + 0.5) * cell;
    const by = (b.y + 0.5) * cell;
    const back = { up: [0, 1], down: [0, -1], left: [1, 0], right: [-1, 0] }[b.dir] || [0, 0];
    g.strokeStyle = 'rgba(255,243,176,0.45)';
    g.lineWidth = Math.max(2, cell * 0.12);
    g.beginPath();
    g.moveTo(bx, by);
    g.lineTo(bx + back[0] * cell * 0.5, by + back[1] * cell * 0.5);
    g.stroke();
    g.fillStyle = '#fff3b0';
    g.beginPath();
    g.arc(bx, by, Math.max(2.5, cell * 0.12), 0, Math.PI * 2);
    g.fill();
  }
  for (const t of m.tanks) drawTank(g, t, cell, SEAT_COLORS[((t.seat % 6) + 6) % 6], t.seat === m.mySeat, displaySeat(st.ctx.snapshot, t.seat));
  for (const [c, r] of bushes) {
    g.globalAlpha = 0.85;
    drawCell(g, 'bush', c * cell, r * cell, cell);
    g.globalAlpha = 1;
  }
}

export function render(el, ctx) {
  const m = normalizeTanks(ctx.view, ctx.snapshot);
  const st = ctx.state;
  st.tanks = m;
  st.ctx = ctx;
  if (!st.canvas || !el.contains(st.canvas)) {
    st.canvas = h('canvas', { class: 'arena-canvas', role: 'img' });
    st.hud = h('div', { class: 'arena-hud' });
    st.sr = h('ul', { class: 'sr-only' });
    el.replaceChildren(h('div', { class: 'arena-wrap' },
      h('div', { class: 'arena-frame' }, st.canvas), st.hud, st.sr));
    if (st.ro) st.ro.disconnect();
    if (typeof ResizeObserver === 'function') {
      let lastW = 0;
      st.ro = new ResizeObserver(() => {
        const wNow = st.canvas.parentElement ? st.canvas.parentElement.clientWidth : 0;
        if (Math.abs(wNow - lastW) > 2) { lastW = wNow; draw(st); }
      });
      st.ro.observe(el);
    }
  }
  draw(st);
  const me = m.tanks.find((t) => t.seat === m.mySeat);
  const alive = m.tanks.filter((t) => t.alive).length;
  st.canvas.setAttribute('aria-label', `坦克竞技场 ${m.width}×${m.height}，第 ${m.tick ?? 0} 帧，存活 ${alive} 辆${me ? `。你的坦克在第 ${me.y + 1} 行第 ${me.x + 1} 列，${DIR_TEXT[me.dir]}${me.hp != null ? `，生命 ${me.hp}` : ''}` : ''}`);
  setChildren(st.hud,
    h('p', { class: 'hud-tick' }, `第 ${m.tick ?? 0} 帧${m.maxTick ? ` / ${m.maxTick}` : ''} · 存活 ${alive}/${m.tanks.length}`),
    h('ul', { class: 'hud-list' }, m.tanks.map((t) => {
      const pct = t.hp != null && t.maxHp ? Math.max(0, Math.min(100, (t.hp / t.maxHp) * 100)) : null;
      return h('li', { class: ['hud-row', !t.alive && 'is-dead', t.seat === m.mySeat && 'is-me'], style: { '--seat-color': SEAT_COLORS[((t.seat % 6) + 6) % 6] } },
        h('span', { class: 'hud-swatch', 'aria-hidden': 'true' }, String(displaySeat(ctx.snapshot, t.seat))),
        h('span', { class: 'hud-name' }, seatName(ctx.snapshot, t.seat, t.name)),
        pct != null ? h('span', { class: 'hud-bar', role: 'meter', 'aria-valuemin': 0, 'aria-valuemax': t.maxHp, 'aria-valuenow': t.hp, 'aria-label': '生命' }, h('span', { style: { width: `${pct}%` } })) : null,
        h('span', { class: 'hud-val' }, [t.hp != null ? `生命 ${t.hp}` : null, t.score != null ? `击毁 ${t.score}` : null, t.alive ? null : '已击毁'].filter(Boolean).join(' · ')));
    })));
  st.sr.replaceChildren(...m.tanks.map((t) => h('li', null, `${displaySeat(ctx.snapshot, t.seat)} 号坦克 第 ${t.y + 1} 行第 ${t.x + 1} 列 ${DIR_TEXT[t.dir]} ${t.alive ? '' : '已击毁'}`)));
}

export function destroy(st) {
  if (st.ro) st.ro.disconnect();
  st.ro = null;
}

export function dock(el, ctx) {
  if (!ctx.legal.length) return genericDock(el, ctx, { idle: h('p', { class: 'dock-hint' }, 'WASD / 方向键移动 · 空格 开火 · X 待命') });
  const used = new Set();
  const pad = (tags, label, key, cls) => {
    const a = pickTankAction(ctx.legal, new Set(tags));
    if (a) used.add(a.id);
    return h('button', {
      type: 'button', class: ['btn', 'pad-btn', cls],
      disabled: Boolean(!a || ctx.busy),
      'data-action-id': a ? a.id : null,
      'aria-keyshortcuts': key,
      'aria-label': a ? `${label}（${a.label || a.id}）` : `${label}（当前不可用）`,
      onClick: () => a && ctx.act(a.id),
    }, label);
  };
  const hasAbs = ctx.legal.some((a) => ['up', 'down', 'left', 'right'].some((d) => tankTags(a).has(d)));
  const hasRel = ctx.legal.some((a) => ['turn-left', 'turn-right', 'forward', 'back'].some((d) => tankTags(a).has(d)));
  const pads = [];
  if (hasAbs || !hasRel) {
    pads.push(h('div', { class: 'dpad', role: 'group', 'aria-label': '移动方向' },
      h('span'), pad(['up'], '↑', 'ArrowUp W', 'pad-up'), h('span'),
      pad(['left'], '←', 'ArrowLeft A', 'pad-left'), pad(['stay'], '停', 'X', 'pad-stay'), pad(['right'], '→', 'ArrowRight D', 'pad-right'),
      h('span'), pad(['down'], '↓', 'ArrowDown S', 'pad-down'), h('span')));
  }
  if (hasRel) {
    pads.push(h('div', { class: 'dpad', role: 'group', 'aria-label': '相对操控' },
      h('span'), pad(['forward'], '前进', 'ArrowUp W', 'pad-up'), h('span'),
      pad(['turn-left'], '左转', 'ArrowLeft A', 'pad-left'), pad(['stay'], '停', 'X', 'pad-stay'), pad(['turn-right'], '右转', 'ArrowRight D', 'pad-right'),
      h('span'), pad(['back'], '后退', 'ArrowDown S', 'pad-down'), h('span')));
  }
  const fire = pad(['fire'], '开火', 'Space J', 'pad-fire');
  genericDock(el, ctx, {
    exclude: used,
    lead: h('div', { class: 'tank-dock-inner' },
      h('div', { class: 'tank-controls tank-touch-only' }, ...pads, fire),
      h('div', { class: 'tank-kbd-bar' },
        h('span', null, h('kbd', null, 'W A S D'), ' / ', h('kbd', null, '↑ ↓ ← →'), ' 移动'),
        h('span', null, h('kbd', null, '空格'), ' 开火'),
        h('span', null, h('kbd', null, 'X'), ' 待命'))),
  });
}

const KEYMAP = {
  arrowup: 'up', w: 'up', arrowdown: 'down', s: 'down', arrowleft: 'left', a: 'left', arrowright: 'right', d: 'right',
  ' ': 'fire', j: 'fire', x: 'stay',
};
const REL = { up: 'forward', down: 'back', left: 'turn-left', right: 'turn-right' };

function resolve(ctx, tag) {
  let a = pickTankAction(ctx.legal, new Set([tag]));
  if (!a && REL[tag]) a = pickTankAction(ctx.legal, new Set([REL[tag]]));
  return a;
}

export function onKey(e, ctx) {
  const tag = KEYMAP[e.key.toLowerCase()];
  if (!tag) return false;
  const st = ctx.state;
  if (!st.held) st.held = new Set();
  if (tag !== 'stay' && tag !== 'fire') st.held.add(tag);
  if (!ctx.legal.length || ctx.busy) return true;
  if (tag === 'fire') {
    for (const d of st.held) {
      const combo = pickTankAction(ctx.legal, new Set([d, 'fire']));
      if (combo) { ctx.act(combo.id); return true; }
    }
  }
  const a = resolve(ctx, tag);
  if (a) ctx.act(a.id);
  return true;
}

export function onKeyUp(e, ctx) {
  const tag = KEYMAP[e.key.toLowerCase()];
  if (tag && ctx.state.held) ctx.state.held.delete(tag);
}

/** 按住方向键时，新一帧自动重复该方向 */
export function heldAction(ctx) {
  const held = ctx.state.held;
  if (!held || !held.size || !ctx.legal.length) return null;
  const tag = [...held][held.size - 1];
  return resolve(ctx, tag);
}
