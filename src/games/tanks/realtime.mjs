// 即时全向坦克大战 V2 权威物理仿真引擎（60Hz 连续二维坐标、全向移动、独立 360° 炮塔、扫掠弹道、钢墙跳弹、草丛隐身、毒圈缩圈、三流派实时 AI）。
import { createHash } from 'node:crypto';

export const WORLD_W = 1200;
export const WORLD_H = 900;
export const CELL = 60;
export const GRID_COLS = WORLD_W / CELL; // 20
export const GRID_ROWS = WORLD_H / CELL; // 15

export const TANK_RADIUS = 20;
export const TANK_SPEED = 215;
export const DASH_MULT = 2.35;
export const DASH_DURATION = 0.18;
export const DASH_COOLDOWN = 3.2;
export const TURRET_RATE = 5.6; // rad/s
export const BULLET_SPEED = 570;
export const BULLET_RADIUS = 5;
export const BULLET_DAMAGE = 34;
export const MAX_HP = 100;
export const MAX_AMMO = 3;
export const RELOAD_TIME = 1.15;
export const FIRE_COOLDOWN = 0.22;
export const REVEAL_RADIUS = 115;
export const MUZZLE_REVEAL_TIME = 0.65;
export const ZONE_SHRINK_START = 45;
export const ZONE_MIN_RADIUS = 135;
export const ZONE_DPS = 10;
export const MATCH_MAX_TIME = 120;

// 地图字符编码：. 空地, # 钢墙(跳弹), B 砖墙(3HP可破坏), ~ 水域(禁行但子弹可越过), G 草丛(隐身)
const MAP_TEMPLATES = {
  bastion: {
    name: '堡垒要塞',
    maxBounces: 1,
    rows: [
      '####################',
      '#....B........B....#',
      '#..GG....##....GG..#',
      '#..G..B......B..G..#',
      '#.....#..~~..#.....#',
      '#..B..#..~~..#..B..#',
      '#..B....G..G....B..#',
      '#....##.GGGG.##....#',
      '#..B....G..G....B..#',
      '#..B..#..~~..#..B..#',
      '#.....#..~~..#.....#',
      '#..G..B......B..G..#',
      '#..GG....##....GG..#',
      '#....B........B....#',
      '####################',
    ],
  },
  crossroads: {
    name: '十字路口',
    maxBounces: 1,
    rows: [
      '####################',
      '#......B....B......#',
      '#..##..B....B..##..#',
      '#..#..GG....GG..#..#',
      '#.....G..##..G.....#',
      '#..BB....~~....BB..#',
      '#.....#......#.....#',
      '#..~~....GG....~~..#',
      '#.....#......#.....#',
      '#..BB....~~....BB..#',
      '#.....G..##..G.....#',
      '#..#..GG....GG..#..#',
      '#..##..B....B..##..#',
      '#......B....B......#',
      '####################',
    ],
  },
  mist: {
    name: '迷雾林地',
    maxBounces: 1,
    rows: [
      '####################',
      '#...GGG......GGG...#',
      '#..GG..B....B..GG..#',
      '#..G...#....#...G..#',
      '#.....GGG..GGG.....#',
      '#..B..G..~~..G..B..#',
      '#..#....G~~G....#..#',
      '#....GG..##..GG....#',
      '#..#....G~~G....#..#',
      '#..B..G..~~..G..B..#',
      '#.....GGG..GGG.....#',
      '#..G...#....#...G..#',
      '#..GG..B....B..GG..#',
      '#...GGG......GGG...#',
      '####################',
    ],
  },
  ricochet: {
    name: '跳弹回廊',
    maxBounces: 2,
    rows: [
      '####################',
      '#..................#',
      '#..###..BBBB..###..#',
      '#..#............#..#',
      '#..#..##....##..#..#',
      '#.....#..GG..#.....#',
      '#..B.....##.....B..#',
      '#..B..#..GG..#..B..#',
      '#..B.....##.....B..#',
      '#.....#..GG..#.....#',
      '#..#..##....##..#..#',
      '#..#............#..#',
      '#..###..BBBB..###..#',
      '#..................#',
      '####################',
    ],
  },
};

export const TANK_MAPS = Object.keys(MAP_TEMPLATES);

const SPAWN_POINTS = [
  [1.8 * CELL, 1.8 * CELL, Math.PI * 0.25],
  [18.2 * CELL, 13.2 * CELL, -Math.PI * 0.75],
  [18.2 * CELL, 1.8 * CELL, Math.PI * 0.75],
  [1.8 * CELL, 13.2 * CELL, -Math.PI * 0.25],
  [10.0 * CELL, 1.6 * CELL, Math.PI * 0.5],
  [10.0 * CELL, 13.4 * CELL, -Math.PI * 0.5],
];

const ARCHETYPES = ['intercept', 'dodger', 'ricochet'];
const ARCHETYPE_NAMES = {
  intercept: '截击预判 AI',
  dodger: '势场机动 AI',
  ricochet: '跳弹伏击 AI',
};

function makeRng(seed) {
  let s = (seed >>> 0) || 0x12345678;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

function normAngle(a) {
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
}

function stepAngle(current, target, maxDelta) {
  const diff = normAngle(target - current);
  if (Math.abs(diff) <= maxDelta) return normAngle(target);
  return normAngle(current + Math.sign(diff) * maxDelta);
}

function cellTypeAt(state, col, row) {
  if (col < 0 || col >= GRID_COLS || row < 0 || row >= GRID_ROWS) return 'steel';
  return state.grid[row * GRID_COLS + col];
}

function isSolidForTank(kind) {
  return kind === 'steel' || kind === 'brick' || kind === 'water';
}

function isSolidForBullet(kind) {
  return kind === 'steel' || kind === 'brick';
}

function isInBush(state, x, y) {
  const col = Math.floor(x / CELL);
  const row = Math.floor(y / CELL);
  return cellTypeAt(state, col, row) === 'bush';
}

/** 圆与网格障碍碰撞分离（支持贴墙平滑滑行） */
function resolveTankWallCollisions(state, tank) {
  const r = TANK_RADIUS;
  const minCol = Math.max(0, Math.floor((tank.x - r - 2) / CELL));
  const maxCol = Math.min(GRID_COLS - 1, Math.floor((tank.x + r + 2) / CELL));
  const minRow = Math.max(0, Math.floor((tank.y - r - 2) / CELL));
  const maxRow = Math.min(GRID_ROWS - 1, Math.floor((tank.y + r + 2) / CELL));

  for (let row = minRow; row <= maxRow; row++) {
    for (let col = minCol; col <= maxCol; col++) {
      if (!isSolidForTank(state.grid[row * GRID_COLS + col])) continue;
      const rx0 = col * CELL;
      const ry0 = row * CELL;
      const rx1 = rx0 + CELL;
      const ry1 = ry0 + CELL;
      const cx = clamp(tank.x, rx0, rx1);
      const cy = clamp(tank.y, ry0, ry1);
      const dx = tank.x - cx;
      const dy = tank.y - cy;
      const d2 = dx * dx + dy * dy;
      if (d2 < r * r) {
        if (d2 > 1e-8) {
          const d = Math.sqrt(d2);
          const push = r - d;
          tank.x += (dx / d) * push;
          tank.y += (dy / d) * push;
        } else {
          // 圆心在格子内：推出最近边
          const left = tank.x - rx0;
          const right = rx1 - tank.x;
          const top = tank.y - ry0;
          const bottom = ry1 - tank.y;
          const m = Math.min(left, right, top, bottom);
          if (m === left) tank.x = rx0 - r;
          else if (m === right) tank.x = rx1 + r;
          else if (m === top) tank.y = ry0 - r;
          else tank.y = ry1 + r;
        }
      }
    }
  }
  tank.x = clamp(tank.x, CELL + r, WORLD_W - CELL - r);
  tank.y = clamp(tank.y, CELL + r, WORLD_H - CELL - r);
}

/** 射线/线段与静态墙体碰撞（解析 Slab 求交，避免高速炮弹穿墙） */
function raycastWalls(state, x0, y0, x1, y1) {
  const dx = x1 - x0;
  const dy = y1 - y0;
  const minCol = Math.max(0, Math.floor(Math.min(x0, x1) / CELL) - 1);
  const maxCol = Math.min(GRID_COLS - 1, Math.floor(Math.max(x0, x1) / CELL) + 1);
  const minRow = Math.max(0, Math.floor(Math.min(y0, y1) / CELL) - 1);
  const maxRow = Math.min(GRID_ROWS - 1, Math.floor(Math.max(y0, y1) / CELL) + 1);

  let best = null;
  for (let row = minRow; row <= maxRow; row++) {
    for (let col = minCol; col <= maxCol; col++) {
      const kind = state.grid[row * GRID_COLS + col];
      if (!isSolidForBullet(kind)) continue;
      const rx0 = col * CELL - BULLET_RADIUS;
      const ry0 = row * CELL - BULLET_RADIUS;
      const rx1 = (col + 1) * CELL + BULLET_RADIUS;
      const ry1 = (row + 1) * CELL + BULLET_RADIUS;

      let tMin = 0;
      let tMax = 1;
      let nx = 0;
      let ny = 0;

      if (Math.abs(dx) < 1e-9) {
        if (x0 < rx0 || x0 > rx1) continue;
      } else {
        let tx1 = (rx0 - x0) / dx;
        let tx2 = (rx1 - x0) / dx;
        let curNx = -1;
        if (tx1 > tx2) {
          const tmp = tx1; tx1 = tx2; tx2 = tmp;
          curNx = 1;
        }
        if (tx1 > tMin) {
          tMin = tx1;
          nx = curNx;
          ny = 0;
        }
        tMax = Math.min(tMax, tx2);
        if (tMin > tMax) continue;
      }

      if (Math.abs(dy) < 1e-9) {
        if (y0 < ry0 || y0 > ry1) continue;
      } else {
        let ty1 = (ry0 - y0) / dy;
        let ty2 = (ry1 - y0) / dy;
        let curNy = -1;
        if (ty1 > ty2) {
          const tmp = ty1; ty1 = ty2; ty2 = tmp;
          curNy = 1;
        }
        if (ty1 > tMin) {
          tMin = ty1;
          nx = 0;
          ny = curNy;
        }
        tMax = Math.min(tMax, ty2);
        if (tMin > tMax) continue;
      }

      if (tMin >= 0 && tMin <= 1 && (!best || tMin < best.t)) {
        best = {
          t: tMin,
          x: x0 + dx * tMin,
          y: y0 + dy * tMin,
          nx: nx || (Math.abs(dx) >= Math.abs(dy) ? -Math.sign(dx) : 0),
          ny: ny || (Math.abs(dy) > Math.abs(dx) ? -Math.sign(dy) : 0),
          col,
          row,
          kind,
        };
      }
    }
  }
  return best;
}

/** 扫掠线段与圆相交测试 */
function segmentCircleHit(x0, y0, x1, y1, cx, cy, rad) {
  const dx = x1 - x0;
  const dy = y1 - y0;
  const fx = x0 - cx;
  const fy = y0 - cy;
  const a = dx * dx + dy * dy;
  if (a < 1e-9) return fx * fx + fy * fy <= rad * rad ? 0 : null;
  const b = 2 * (fx * dx + fy * dy);
  const c = fx * fx + fy * fy - rad * rad;
  let disc = b * b - 4 * a * c;
  if (disc < 0) return null;
  disc = Math.sqrt(disc);
  const t1 = (-b - disc) / (2 * a);
  const t2 = (-b + disc) / (2 * a);
  if (t1 >= 0 && t1 <= 1) return t1;
  if (t2 >= 0 && t2 <= 1 && t1 < 0) return 0;
  return null;
}

export function hasLineOfSight(grid, x0, y0, x1, y1) {
  const dist = Math.hypot(x1 - x0, y1 - y0);
  const steps = Math.max(2, Math.ceil(dist / 18));
  for (let i = 1; i < steps; i++) {
    const t = i / steps;
    const col = Math.floor((x0 + (x1 - x0) * t) / CELL);
    const row = Math.floor((y0 + (y1 - y0) * t) / CELL);
    if (col < 0 || col >= GRID_COLS || row < 0 || row >= GRID_ROWS) return false;
    const k = grid[row * GRID_COLS + col];
    if (k === 'steel' || k === 'brick') return false;
  }
  return true;
}

function buildMap(mapId) {
  const tpl = MAP_TEMPLATES[mapId] || MAP_TEMPLATES.bastion;
  const grid = new Array(GRID_COLS * GRID_ROWS).fill('empty');
  const brickHp = new Map();
  for (let r = 0; r < GRID_ROWS; r++) {
    const line = tpl.rows[r] || '';
    for (let c = 0; c < GRID_COLS; c++) {
      const ch = line[c] || '.';
      const idx = r * GRID_COLS + c;
      if (ch === '#') grid[idx] = 'steel';
      else if (ch === 'B') {
        grid[idx] = 'brick';
        brickHp.set(idx, 3);
      } else if (ch === '~') grid[idx] = 'water';
      else if (ch === 'G') grid[idx] = 'bush';
    }
  }
  return { mapId: MAP_TEMPLATES[mapId] ? mapId : 'bastion', mapName: tpl.name, maxBounces: tpl.maxBounces, grid, brickHp };
}

export function defaultInput() {
  return { moveX: 0, moveY: 0, turretAngle: 0, fire: false, dash: false };
}

export function sanitizeInput(raw) {
  if (!raw || typeof raw !== 'object') return defaultInput();
  let moveX = Number(raw.moveX);
  let moveY = Number(raw.moveY);
  if (!Number.isFinite(moveX)) moveX = 0;
  if (!Number.isFinite(moveY)) moveY = 0;
  const mag = Math.hypot(moveX, moveY);
  if (mag > 1) {
    moveX /= mag;
    moveY /= mag;
  }
  const turretAngle = Number.isFinite(Number(raw.turretAngle)) ? normAngle(Number(raw.turretAngle)) : null;
  return {
    moveX: Math.round(moveX * 1000) / 1000,
    moveY: Math.round(moveY * 1000) / 1000,
    ...(turretAngle != null ? { turretAngle: Math.round(turretAngle * 10000) / 10000 } : {}),
    fire: Boolean(raw.fire),
    dash: Boolean(raw.dash),
  };
}

export function create({ seats = 4, seed = 42, options = {}, mode = 'pve' } = {}) {
  const n = clamp(Number.isInteger(seats) ? seats : 4, 2, 6);
  const rng = makeRng(seed);
  const requestedMap = typeof options.map === 'string' && MAP_TEMPLATES[options.map]
    ? options.map
    : TANK_MAPS[Math.floor(rng() * TANK_MAPS.length)];
  const map = buildMap(requestedMap);
  const maxBounces = Number.isInteger(options.maxBounces) ? clamp(options.maxBounces, 0, 3) : map.maxBounces;
  const maxTime = Number.isFinite(Number(options.maxTime)) ? clamp(Number(options.maxTime), 30, 300) : MATCH_MAX_TIME;

  const tanks = Array.from({ length: n }, (_, s) => {
    const sp = SPAWN_POINTS[s % SPAWN_POINTS.length];
    return {
      seat: s,
      x: sp[0],
      y: sp[1],
      vx: 0,
      vy: 0,
      bodyAngle: sp[2],
      turretAngle: sp[2],
      hp: MAX_HP,
      maxHp: MAX_HP,
      alive: true,
      ammo: MAX_AMMO,
      reloadTimer: 0,
      fireCd: 0.25,
      dashTimer: 0,
      dashCd: 0,
      dashVx: 0,
      dashVy: 0,
      revealTimer: 0,
      inBush: false,
      kills: 0,
      damageDealt: 0,
      shotsFired: 0,
      shotsHit: 0,
      eliminatedAt: null,
      archetype: mode === 'pve' && s === 0 ? 'human' : ARCHETYPES[s % ARCHETYPES.length],
    };
  });

  return {
    tick: 0,
    time: 0,
    seed,
    seats: n,
    mode,
    mapId: map.mapId,
    mapName: map.mapName,
    maxBounces,
    maxTime,
    grid: map.grid,
    brickHp: map.brickHp,
    tanks,
    bullets: [],
    nextBulletId: 1,
    zone: {
      cx: WORLD_W / 2,
      cy: WORLD_H / 2,
      radius: Math.hypot(WORLD_W / 2, WORLD_H / 2),
      maxRadius: Math.hypot(WORLD_W / 2, WORLD_H / 2),
      shrinking: false,
    },
    events: [],
    killFeed: [],
    outcome: null,
  };
}

export function step(state, frameInputs, dt = 1 / 60) {
  if (state.outcome) return state;
  state.tick += 1;
  state.time = Math.round((state.tick * dt) * 1000) / 1000;
  state.events = [];

  // 1. 毒圈收缩
  if (state.time >= ZONE_SHRINK_START) {
    state.zone.shrinking = true;
    const progress = clamp((state.time - ZONE_SHRINK_START) / (state.maxTime - ZONE_SHRINK_START), 0, 1);
    state.zone.radius = state.zone.maxRadius - (state.zone.maxRadius - ZONE_MIN_RADIUS) * progress;
  }

  // 2. 更新坦克移动、冲刺、炮塔转向、弹匣装填与开火
  for (const t of state.tanks) {
    if (!t.alive) continue;
    const inp = frameInputs[t.seat] || defaultInput();
    if (t.fireCd > 0) t.fireCd = Math.max(0, t.fireCd - dt);
    if (t.dashCd > 0) t.dashCd = Math.max(0, t.dashCd - dt);
    if (t.revealTimer > 0) t.revealTimer = Math.max(0, t.revealTimer - dt);

    if (t.ammo < MAX_AMMO) {
      t.reloadTimer += dt;
      if (t.reloadTimer >= RELOAD_TIME) {
        t.ammo += 1;
        t.reloadTimer = t.ammo < MAX_AMMO ? t.reloadTimer - RELOAD_TIME : 0;
      }
    }

    // 炮塔独立 360° 追踪（限速防机器人瞬移自瞄）
    if (Number.isFinite(inp.turretAngle)) {
      t.turretAngle = stepAngle(t.turretAngle, inp.turretAngle, TURRET_RATE * dt);
    }

    let mx = Number.isFinite(inp.moveX) ? inp.moveX : 0;
    let my = Number.isFinite(inp.moveY) ? inp.moveY : 0;
    const mag = Math.hypot(mx, my);
    if (mag > 1) { mx /= mag; my /= mag; }

    // 冲刺触发
    if (inp.dash && t.dashCd <= 0 && t.dashTimer <= 0) {
      const dirX = mag > 0.1 ? mx / mag : Math.cos(t.bodyAngle);
      const dirY = mag > 0.1 ? my / mag : Math.sin(t.bodyAngle);
      t.dashVx = dirX * TANK_SPEED * DASH_MULT;
      t.dashVy = dirY * TANK_SPEED * DASH_MULT;
      t.dashTimer = DASH_DURATION;
      t.dashCd = DASH_COOLDOWN;
      t.revealTimer = Math.max(t.revealTimer, 0.35);
      state.events.push({ type: 'dash', seat: t.seat, x: Math.round(t.x), y: Math.round(t.y) });
    }

    if (t.dashTimer > 0) {
      t.dashTimer = Math.max(0, t.dashTimer - dt);
      t.vx = t.dashVx;
      t.vy = t.dashVy;
    } else {
      const targetVx = mx * TANK_SPEED;
      const targetVy = my * TANK_SPEED;
      const accel = Math.min(1, dt * 14);
      t.vx += (targetVx - t.vx) * accel;
      t.vy += (targetVy - t.vy) * accel;
      if (mag > 0.08) {
        t.bodyAngle = stepAngle(t.bodyAngle, Math.atan2(my, mx), 9.5 * dt);
      }
    }

    t.x += t.vx * dt;
    t.y += t.vy * dt;
    resolveTankWallCollisions(state, t);
    t.inBush = isInBush(state, t.x, t.y);

    // 毒圈持续扣血
    const distFromCenter = Math.hypot(t.x - state.zone.cx, t.y - state.zone.cy);
    if (distFromCenter > state.zone.radius) {
      t.hp = Math.max(0, t.hp - ZONE_DPS * dt);
      if (t.hp <= 0) {
        eliminateTank(state, t, null, '毒圈淘汰');
        continue;
      }
    }

    // 发射炮弹
    if (inp.fire && t.ammo > 0 && t.fireCd <= 0) {
      t.ammo -= 1;
      t.fireCd = FIRE_COOLDOWN;
      t.shotsFired += 1;
      t.revealTimer = MUZZLE_REVEAL_TIME;
      const cos = Math.cos(t.turretAngle);
      const sin = Math.sin(t.turretAngle);
      const bx = t.x + cos * (TANK_RADIUS + 6);
      const by = t.y + sin * (TANK_RADIUS + 6);
      state.bullets.push({
        id: state.nextBulletId++,
        owner: t.seat,
        x: bx,
        y: by,
        vx: cos * BULLET_SPEED,
        vy: sin * BULLET_SPEED,
        bounces: 0,
        maxBounces: state.maxBounces,
        age: 0,
        maxAge: 2.6,
      });
      state.events.push({ type: 'fire', seat: t.seat, x: Math.round(bx), y: Math.round(by), angle: t.turretAngle });
    }
  }

  // 3. 坦克间圆形弹性分离
  for (let i = 0; i < state.tanks.length; i++) {
    const a = state.tanks[i];
    if (!a.alive) continue;
    for (let j = i + 1; j < state.tanks.length; j++) {
      const b = state.tanks[j];
      if (!b.alive) continue;
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const d = Math.hypot(dx, dy);
      const minD = TANK_RADIUS * 2;
      if (d < minD && d > 1e-6) {
        const push = (minD - d) * 0.5;
        const nx = dx / d;
        const ny = dy / d;
        a.x -= nx * push; a.y -= ny * push;
        b.x += nx * push; b.y += ny * push;
        resolveTankWallCollisions(state, a);
        resolveTankWallCollisions(state, b);
      }
    }
  }

  // 4. 扫掠连续弹道与跳弹/破坏/命中
  const nextBullets = [];
  for (const b of state.bullets) {
    b.age += dt;
    if (b.age >= b.maxAge) continue;

    let remain = 1;
    let alive = true;
    let subSteps = 0;
    while (remain > 1e-4 && alive && subSteps < 3) {
      subSteps += 1;
      const x0 = b.x;
      const y0 = b.y;
      const x1 = x0 + b.vx * dt * remain;
      const y1 = y0 + b.vy * dt * remain;

      const wallHit = raycastWalls(state, x0, y0, x1, y1);
      let tankHit = null;
      for (const t of state.tanks) {
        if (!t.alive) continue;
        // 刚出膛 0.08s 内不误伤自己；跳弹后可击中自己
        if (t.seat === b.owner && b.bounces === 0 && b.age < 0.08) continue;
        const ht = segmentCircleHit(x0, y0, x1, y1, t.x, t.y, TANK_RADIUS + BULLET_RADIUS);
        if (ht != null && (!tankHit || ht < tankHit.t)) {
          tankHit = { t: ht, tank: t, x: x0 + (x1 - x0) * ht, y: y0 + (y1 - y0) * ht };
        }
      }

      if (tankHit && (!wallHit || tankHit.t <= wallHit.t)) {
        const target = tankHit.tank;
        const shooter = state.tanks[b.owner];
        target.hp = Math.max(0, target.hp - BULLET_DAMAGE);
        target.revealTimer = Math.max(target.revealTimer, 0.5);
        if (shooter && shooter.seat !== target.seat) {
          shooter.damageDealt += BULLET_DAMAGE;
          shooter.shotsHit += 1;
        }
        state.events.push({ type: 'hit', target: target.seat, by: b.owner, x: Math.round(tankHit.x), y: Math.round(tankHit.y), bounced: b.bounces > 0 });
        if (target.hp <= 0) {
          eliminateTank(state, target, b.owner, b.bounces > 0 ? '跳弹击毁' : '炮弹击毁');
        }
        alive = false;
      } else if (wallHit) {
        if (wallHit.kind === 'brick') {
          const idx = wallHit.row * GRID_COLS + wallHit.col;
          const hp = (state.brickHp.get(idx) ?? 3) - 1;
          if (hp <= 0) {
            state.grid[idx] = 'empty';
            state.brickHp.delete(idx);
            state.events.push({ type: 'brick_break', col: wallHit.col, row: wallHit.row, x: Math.round(wallHit.x), y: Math.round(wallHit.y) });
          } else {
            state.brickHp.set(idx, hp);
            state.events.push({ type: 'brick_hit', col: wallHit.col, row: wallHit.row, hp, x: Math.round(wallHit.x), y: Math.round(wallHit.y) });
          }
          alive = false;
        } else if (wallHit.kind === 'steel' && b.bounces < b.maxBounces) {
          b.x = wallHit.x + wallHit.nx * 1.5;
          b.y = wallHit.y + wallHit.ny * 1.5;
          if (wallHit.nx !== 0) b.vx = -b.vx;
          if (wallHit.ny !== 0) b.vy = -b.vy;
          b.bounces += 1;
          remain *= (1 - wallHit.t);
          state.events.push({ type: 'ricochet', x: Math.round(wallHit.x), y: Math.round(wallHit.y) });
        } else {
          state.events.push({ type: 'spark', x: Math.round(wallHit.x), y: Math.round(wallHit.y) });
          alive = false;
        }
      } else {
        b.x = x1;
        b.y = y1;
        remain = 0;
      }
    }

    if (alive) nextBullets.push(b);
  }
  state.bullets = nextBullets;

  // 5. 胜负判定
  const aliveTanks = state.tanks.filter((t) => t.alive);
  if (aliveTanks.length <= 1 || state.time >= state.maxTime) {
    finalizeOutcome(state);
  }
  return state;
}

function eliminateTank(state, victim, killerSeat, cause) {
  if (!victim.alive) return;
  victim.alive = false;
  victim.hp = 0;
  victim.eliminatedAt = state.time;
  if (killerSeat != null && killerSeat !== victim.seat && state.tanks[killerSeat]) {
    state.tanks[killerSeat].kills += 1;
  }
  const entry = { tick: state.tick, time: state.time, killer: killerSeat, victim: victim.seat, cause };
  state.killFeed.push(entry);
  if (state.killFeed.length > 8) state.killFeed.shift();
  state.events.push({ type: 'explode', seat: victim.seat, by: killerSeat, x: Math.round(victim.x), y: Math.round(victim.y), cause });
}

function finalizeOutcome(state) {
  if (state.outcome) return;
  const ranked = state.tanks.slice().sort((a, b) => {
    if (a.alive !== b.alive) return a.alive ? -1 : 1;
    if (a.kills !== b.kills) return b.kills - a.kills;
    if (a.hp !== b.hp) return b.hp - a.hp;
    if (a.damageDealt !== b.damageDealt) return b.damageDealt - a.damageDealt;
    return (b.eliminatedAt ?? 999) - (a.eliminatedAt ?? 999);
  });
  const top = ranked[0];
  const winners = ranked.filter((t) =>
    t.alive === top.alive && t.kills === top.kills && Math.round(t.hp) === Math.round(top.hp) && t.damageDealt === top.damageDealt,
  ).map((t) => t.seat);
  const scores = state.tanks.map((t) => Math.round((t.alive ? 200 : 0) + t.kills * 120 + t.hp + t.damageDealt * 0.5));
  state.outcome = {
    winners,
    scores,
    reason: winners.length === 1
      ? `${winners[0] + 1} 号位坦克获胜（击毁 ${state.tanks[winners[0]].kills}，剩余血量 ${Math.ceil(state.tanks[winners[0]].hp)}）`
      : '时间到，按战绩平局结算',
    durationSec: state.time,
    ranking: ranked.map((t, idx) => ({
      rank: idx + 1,
      seat: t.seat,
      alive: t.alive,
      hp: Math.ceil(t.hp),
      kills: t.kills,
      damageDealt: t.damageDealt,
      accuracy: t.shotsFired > 0 ? Math.round((t.shotsHit / t.shotsFired) * 100) : 0,
      archetype: t.archetype,
    })),
  };
}

/**
 * 视野隔离观测（人类与 AI 共享同一套草丛隐身规则，保证竞技公平）。
 */
export function observe(state, viewerSeat = null) {
  const viewer = viewerSeat != null ? state.tanks[viewerSeat] : null;
  const bricks = [];
  for (const [idx, hp] of state.brickHp.entries()) {
    bricks.push({ col: idx % GRID_COLS, row: Math.floor(idx / GRID_COLS), hp });
  }

  const tanks = [];
  for (const t of state.tanks) {
    let visible = true;
    if (viewer && viewer.alive && t.seat !== viewer.seat && t.alive && !state.outcome) {
      if (t.inBush && t.revealTimer <= 0) {
        const dist = Math.hypot(t.x - viewer.x, t.y - viewer.y);
        if (dist > REVEAL_RADIUS) visible = false;
      }
    }
    if (!visible) {
      tanks.push({
        seat: t.seat,
        alive: t.alive,
        stealthed: true,
        hp: Math.ceil(t.hp),
        maxHp: t.maxHp,
        kills: t.kills,
        archetype: t.archetype,
        archetypeLabel: ARCHETYPE_NAMES[t.archetype] || '玩家',
      });
      continue;
    }
    tanks.push({
      seat: t.seat,
      x: Math.round(t.x * 10) / 10,
      y: Math.round(t.y * 10) / 10,
      vx: Math.round(t.vx * 10) / 10,
      vy: Math.round(t.vy * 10) / 10,
      bodyAngle: Math.round(t.bodyAngle * 1000) / 1000,
      turretAngle: Math.round(t.turretAngle * 1000) / 1000,
      hp: Math.ceil(t.hp),
      maxHp: t.maxHp,
      alive: t.alive,
      stealthed: false,
      inBush: t.inBush,
      ammo: t.ammo,
      maxAmmo: MAX_AMMO,
      reloadProgress: t.ammo < MAX_AMMO ? Math.round((t.reloadTimer / RELOAD_TIME) * 100) / 100 : 1,
      dashReady: t.dashCd <= 0,
      dashCd: Math.round(t.dashCd * 10) / 10,
      dashing: t.dashTimer > 0,
      kills: t.kills,
      damageDealt: t.damageDealt,
      archetype: t.archetype,
      archetypeLabel: ARCHETYPE_NAMES[t.archetype] || '玩家',
    });
  }

  return {
    tick: state.tick,
    time: state.time,
    maxTime: state.maxTime,
    mapId: state.mapId,
    mapName: state.mapName,
    maxBounces: state.maxBounces,
    arena: { width: WORLD_W, height: WORLD_H, cellSize: CELL, cols: GRID_COLS, rows: GRID_ROWS },
    grid: state.grid,
    bricks,
    zone: {
      cx: state.zone.cx,
      cy: state.zone.cy,
      radius: Math.round(state.zone.radius * 10) / 10,
      shrinking: state.zone.shrinking,
    },
    tanks,
    bullets: state.bullets.map((b) => ({
      id: b.id,
      owner: b.owner,
      x: Math.round(b.x * 10) / 10,
      y: Math.round(b.y * 10) / 10,
      vx: Math.round(b.vx * 10) / 10,
      vy: Math.round(b.vy * 10) / 10,
      bounces: b.bounces,
    })),
    events: state.events,
    killFeed: state.killFeed,
    outcome: state.outcome,
  };
}

export function replayHash(state) {
  const payload = {
    tick: state.tick,
    mapId: state.mapId,
    tanks: state.tanks.map((t) => [t.seat, Math.round(t.x * 10), Math.round(t.y * 10), Math.round(t.hp), t.alive ? 1 : 0, t.kills]),
    bullets: state.bullets.map((b) => [b.id, Math.round(b.x * 10), Math.round(b.y * 10), b.bounces]),
    bricks: [...state.brickHp.entries()].sort((a, b) => a[0] - b[0]),
    outcome: state.outcome?.winners ?? null,
  };
  return createHash('sha256').update(JSON.stringify(payload)).digest('hex').slice(0, 16);
}

/* ------------------------------------------------------------------ 三流派公平实时 AI */

function findBankShotAngle(grid, me, target) {
  // 测试四面边界或附近钢墙的镜像反射点
  const walls = [
    { axis: 'x', pos: CELL + BULLET_RADIUS },
    { axis: 'x', pos: WORLD_W - CELL - BULLET_RADIUS },
    { axis: 'y', pos: CELL + BULLET_RADIUS },
    { axis: 'y', pos: WORLD_H - CELL - BULLET_RADIUS },
  ];
  for (const w of walls) {
    const mx = w.axis === 'x' ? 2 * w.pos - target.x : target.x;
    const my = w.axis === 'y' ? 2 * w.pos - target.y : target.y;
    const dx = mx - me.x;
    const dy = my - me.y;
    const t = w.axis === 'x' ? (w.pos - me.x) / (dx || 1e-6) : (w.pos - me.y) / (dy || 1e-6);
    if (t <= 0.05 || t >= 0.95) continue;
    const bx = me.x + dx * t;
    const by = me.y + dy * t;
    if (bx < CELL || bx > WORLD_W - CELL || by < CELL || by > WORLD_H - CELL) continue;
    if (hasLineOfSight(grid, me.x, me.y, bx, by) && hasLineOfSight(grid, bx, by, target.x, target.y)) {
      return Math.atan2(by - me.y, bx - me.x);
    }
  }
  return null;
}

export function createAiController({ seat, level = 3, archetype = null } = {}) {
  const style = archetype || ARCHETYPES[seat % ARCHETYPES.length];
  const skill = clamp(Number(level) || 3, 1, 10) / 10; // 0.1 .. 1.0
  let wanderAngle = (seat * 1.7) % (Math.PI * 2);
  let strafeDir = seat % 2 === 0 ? 1 : -1;
  let lastSwitchTick = 0;

  return {
    style,
    decide(obs) {
      const me = obs.tanks.find((t) => t.seat === seat);
      if (!me || !me.alive || obs.outcome) return defaultInput();

      // 1. 寻找最近可见敌人（严格遵守草丛隐身）
      const enemies = obs.tanks.filter((t) => t.seat !== seat && t.alive && !t.stealthed);
      let target = null;
      let bestDist = Infinity;
      for (const e of enemies) {
        const d = Math.hypot(e.x - me.x, e.y - me.y);
        if (d < bestDist) { bestDist = d; target = e; }
      }

      // 2. 来袭炮弹势场规避
      let dodgeX = 0;
      let dodgeY = 0;
      let urgentDash = false;
      for (const b of obs.bullets) {
        if (b.owner === seat && b.bounces === 0) continue;
        const rx = me.x - b.x;
        const ry = me.y - b.y;
        const bSpd = Math.hypot(b.vx, b.vy) || 1;
        const ux = b.vx / bSpd;
        const uy = b.vy / bSpd;
        const proj = rx * ux + ry * uy;
        if (proj < -15 || proj > 260) continue;
        const perpX = rx - ux * proj;
        const perpY = ry - uy * proj;
        const perpD = Math.hypot(perpX, perpY);
        if (perpD < TANK_RADIUS + 34) {
          const side = perpD > 1 ? 1 / perpD : 1;
          const weight = (1 - proj / 280) * (style === 'dodger' ? 2.4 : 1.5) * (0.5 + skill * 0.7);
          const nx = perpD > 1 ? perpX * side : -uy;
          const ny = perpD > 1 ? perpY * side : ux;
          dodgeX += nx * weight;
          dodgeY += ny * weight;
          if (proj < 115 && perpD < TANK_RADIUS + 14 && me.dashReady && skill >= 0.3) {
            urgentDash = true;
          }
        }
      }

      // 3. 毒圈安全区拉力
      let moveX = dodgeX;
      let moveY = dodgeY;
      const zdx = obs.zone.cx - me.x;
      const zdy = obs.zone.cy - me.y;
      const zDist = Math.hypot(zdx, zdy);
      if (zDist > obs.zone.radius - 75) {
        moveX += (zdx / (zDist || 1)) * 2.2;
        moveY += (zdy / (zDist || 1)) * 2.2;
      }

      // 4. 墙体排斥（防卡角）
      const myCol = Math.floor(me.x / CELL);
      const myRow = Math.floor(me.y / CELL);
      for (let dr = -1; dr <= 1; dr++) {
        for (let dc = -1; dc <= 1; dc++) {
          if (dr === 0 && dc === 0) continue;
          const r = myRow + dr;
          const c = myCol + dc;
          const k = (r < 0 || r >= GRID_ROWS || c < 0 || c >= GRID_COLS) ? 'steel' : obs.grid[r * GRID_COLS + c];
          if (isSolidForTank(k)) {
            const wx = (c + 0.5) * CELL;
            const wy = (r + 0.5) * CELL;
            const dx = me.x - wx;
            const dy = me.y - wy;
            const d = Math.hypot(dx, dy);
            if (d < CELL * 0.98 && d > 1) {
              const push = (CELL * 0.98 - d) / (CELL * 0.98) * 1.4;
              moveX += (dx / d) * push;
              moveY += (dy / d) * push;
            }
          }
        }
      }

      // 5. 进攻走位与瞄准（分三流派）
      let turretAngle = me.turretAngle;
      let fire = false;

      if (target) {
        const dx = target.x - me.x;
        const dy = target.y - me.y;
        const dist = Math.hypot(dx, dy) || 1;
        const directLos = hasLineOfSight(obs.grid, me.x, me.y, target.x, target.y);

        // 线性弹道提前量预判 (Lead Targeting)
        const leadFactor = style === 'intercept' ? 0.95 : 0.65 * skill + 0.25;
        const tFlight = clamp(dist / BULLET_SPEED, 0, 1.1) * leadFactor;
        const aimX = target.x + target.vx * tFlight;
        const aimY = target.y + target.vy * tFlight;
        let desiredAim = Math.atan2(aimY - me.y, aimX - me.x);

        if (obs.tick - lastSwitchTick > 90) {
          strafeDir = -strafeDir;
          lastSwitchTick = obs.tick;
        }

        const preferDist = style === 'dodger' ? 320 : style === 'ricochet' ? 360 : 250;
        const ux = dx / dist;
        const uy = dy / dist;
        if (dist > preferDist + 55) {
          moveX += ux * 0.9;
          moveY += uy * 0.9;
        } else if (dist < preferDist - 60) {
          moveX -= ux * 0.85;
          moveY -= uy * 0.85;
        }
        // 环绕横移
        moveX += -uy * strafeDir * (style === 'dodger' ? 1.1 : 0.75);
        moveY += ux * strafeDir * (style === 'dodger' ? 1.1 : 0.75);

        if (directLos) {
          turretAngle = desiredAim;
          const aimErr = Math.abs(normAngle(desiredAim - me.turretAngle));
          if (aimErr < 0.16 && me.ammo > 0) fire = true;
        } else if (style === 'ricochet' && obs.maxBounces > 0 && me.ammo >= 2) {
          const bank = findBankShotAngle(obs.grid, me, target);
          if (bank != null) {
            turretAngle = bank;
            if (Math.abs(normAngle(bank - me.turretAngle)) < 0.14) fire = true;
          } else {
            turretAngle = desiredAim;
          }
        } else {
          // 前方若有砖墙挡路，低频破墙
          turretAngle = desiredAim;
          const nx = me.x + Math.cos(me.turretAngle) * 75;
          const ny = me.y + Math.sin(me.turretAngle) * 75;
          const c = Math.floor(nx / CELL);
          const r = Math.floor(ny / CELL);
          if (c >= 0 && c < GRID_COLS && r >= 0 && r < GRID_ROWS && obs.grid[r * GRID_COLS + c] === 'brick' && me.ammo >= 2) {
            fire = true;
          }
        }
      } else {
        // 无可见目标时向安全区中心或巡逻方向推进
        if (obs.tick % 90 === 0) wanderAngle = normAngle(wanderAngle + 0.9);
        const cx = obs.zone.cx - me.x;
        const cy = obs.zone.cy - me.y;
        const cd = Math.hypot(cx, cy) || 1;
        moveX += (cx / cd) * 0.55 + Math.cos(wanderAngle) * 0.5;
        moveY += (cy / cd) * 0.55 + Math.sin(wanderAngle) * 0.5;
        turretAngle = Math.atan2(moveY, moveX);
      }

      const mag = Math.hypot(moveX, moveY);
      if (mag > 1) { moveX /= mag; moveY /= mag; }
      return sanitizeInput({ moveX, moveY, turretAngle, fire, dash: urgentDash });
    },
  };
}

export const realtimeTanksEngine = {
  id: 'tanks',
  title: '坦克大战 V2（即时全向竞技）',
  minSeats: 2,
  maxSeats: 6,
  maps: TANK_MAPS,
  defaultInput,
  sanitizeInput,
  create,
  step,
  observe,
  replayHash,
  createAiController,
};
