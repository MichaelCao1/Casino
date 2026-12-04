// 坦克大战视图归一化（纯函数）。方向数字约定 0 上 1 右 2 下 3 左，若引擎不同在集成时修正。
import { normalizeGrid } from './grid.mjs';
import { num, mySeatOf } from './common.mjs';

const DIRS = {
  up: 'up', u: 'up', n: 'up', north: 'up', 上: 'up', 北: 'up',
  down: 'down', d: 'down', s: 'down', south: 'down', 下: 'down', 南: 'down',
  left: 'left', l: 'left', w: 'left', west: 'left', 左: 'left', 西: 'left',
  right: 'right', r: 'right', e: 'right', east: 'right', 右: 'right', 东: 'right',
};

export const DIR_ANGLE = Object.freeze({ up: 0, right: 90, down: 180, left: 270 });

export function normDir(v) {
  if (typeof v === 'number' && Number.isFinite(v)) return ['up', 'right', 'down', 'left'][((Math.round(v) % 4) + 4) % 4];
  if (typeof v === 'string') return DIRS[v.trim().toLowerCase()] ?? 'up';
  if (v && typeof v === 'object') {
    const dx = num(v.dx ?? v.x) ?? 0;
    const dy = num(v.dy ?? v.y) ?? 0;
    if (Math.abs(dx) > Math.abs(dy)) return dx > 0 ? 'right' : 'left';
    if (dy) return dy > 0 ? 'down' : 'up';
  }
  return 'up';
}

export function cellKind(v) {
  if (v == null || v === false || v === 0) return 'empty';
  if (typeof v === 'object') return cellKind(v.kind ?? v.type ?? v.tile ?? null);
  const t = String(v).trim().toLowerCase();
  if (['', '.', ' ', 'empty', 'floor', '0', '_'].includes(t)) return 'empty';
  if (['b', 'brick', '+', '2', 'soft', 'destructible'].includes(t)) return 'brick';
  if (['~', 'water', 'w~', '3', 'river'].includes(t)) return 'water';
  if (['*', 'bush', 'grass', 'g', 'forest', '4'].includes(t)) return 'bush';
  if (['#', 'w', 'wall', 'steel', 's', 'x', '1', 'rock', 'stone', 'hard', 'true'].includes(t)) return 'wall';
  return 'wall';
}

function pos(t, axis) {
  const direct = num(t[axis]);
  if (direct != null) return direct;
  const idx = axis === 'x' ? 0 : 1;
  for (const k of ['pos', 'position', 'at', 'cell']) {
    const p = t[k];
    if (Array.isArray(p)) return num(p[idx]);
    if (p && typeof p === 'object') { const n = num(p[axis]); if (n != null) return n; }
  }
  return num(axis === 'x' ? t.col : t.row);
}

export function normalizeTanks(view, snapshot) {
  const v = view && typeof view === 'object' ? view : {};
  const arena = (v.arena && typeof v.arena === 'object' ? v.arena : null) || (v.table && typeof v.table === 'object' ? v.table : null) || {};
  const pick = (...keys) => {
    for (const src of [v, arena]) for (const k of keys) if (src[k] !== undefined && src[k] !== null) return src[k];
    return undefined;
  };
  const g = normalizeGrid(pick('map', 'board', 'grid', 'tiles', 'terrain'));
  let width = num(pick('width', 'w', 'cols')) ?? (g ? g.cols : null);
  let height = num(pick('height', 'h', 'rows')) ?? (g ? g.rows : null);
  const tanksRaw = pick('tanks', 'players', 'units') ?? [];
  const bulletsRaw = pick('bullets', 'shells', 'projectiles', 'missiles') ?? [];
  const tanks = (Array.isArray(tanksRaw) ? tanksRaw : []).filter((t) => t && typeof t === 'object').map((t, i) => {
    const hp = num(t.hp ?? t.health ?? t.life ?? t.lives);
    const dead = t.dead === true || t.destroyed === true || t.alive === false || (hp != null && hp <= 0);
    return {
      seat: Number.isInteger(t.seat) ? t.seat : Number.isInteger(t.owner) ? t.owner : Number.isInteger(t.id) ? t.id : i,
      x: pos(t, 'x') ?? 0,
      y: pos(t, 'y') ?? 0,
      dir: normDir(t.dir ?? t.facing ?? t.heading ?? t.direction ?? t.orientation),
      hp,
      maxHp: num(t.maxHp ?? t.maxHealth ?? t.maxLife),
      alive: !dead,
      score: num(t.score ?? t.kills ?? t.points),
      cooldown: num(t.cooldown ?? t.reload),
      name: typeof t.name === 'string' ? t.name : null,
    };
  });
  const bullets = (Array.isArray(bulletsRaw) ? bulletsRaw : []).filter((b) => b && typeof b === 'object').map((b) => ({
    x: pos(b, 'x') ?? 0,
    y: pos(b, 'y') ?? 0,
    dir: normDir(b.dir ?? b.facing ?? b.heading ?? b.direction),
    owner: Number.isInteger(b.owner) ? b.owner : Number.isInteger(b.seat) ? b.seat : null,
  }));
  if (width == null) width = Math.max(13, ...tanks.map((t) => Math.ceil(t.x) + 1));
  if (height == null) height = Math.max(13, ...tanks.map((t) => Math.ceil(t.y) + 1));
  const cells = Array.from({ length: height }, (_, r) => Array.from({ length: width }, (_, c) => (g && g.cells[r] ? cellKind(g.cells[r][c]) : 'empty')));
  const wallsRaw = pick('walls', 'obstacles', 'blocks');
  if (Array.isArray(wallsRaw)) {
    for (const w of wallsRaw) {
      const x = Array.isArray(w) ? num(w[0]) : num(w && w.x);
      const y = Array.isArray(w) ? num(w[1]) : num(w && w.y);
      if (x == null || y == null || y < 0 || x < 0 || y >= height || x >= width) continue;
      cells[Math.floor(y)][Math.floor(x)] = Array.isArray(w) ? 'wall' : cellKind(w.kind ?? w.type ?? 'wall');
    }
  }
  return {
    width,
    height,
    cells,
    tanks,
    bullets,
    tick: num(pick('tick', 'frame', 'time', 'turn')),
    maxTick: num(pick('maxTicks', 'tickLimit', 'limit', 'maxTick')),
    message: typeof v.message === 'string' ? v.message : null,
    mySeat: mySeatOf(snapshot),
  };
}
