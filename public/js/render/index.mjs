// 渲染器注册表：专用视图优先，其余游戏使用 schema 驱动的通用适配视图。
// 麻将、王者棋盘（国际象棋/中国象棋）、方块、二十一点、十三水由并行分支交付，挂载前以可选动态导入加载；
// 模块缺失或加载失败时保留通用视图，不影响对局。
import * as holdem from './holdem.mjs';
import * as intersection from './intersection.mjs';
import * as tanks from './tanks.mjs';
import * as generic from './generic.mjs';

export const MAHJONG_IDS = Object.freeze(['mj-riichi', 'mj-sichuan', 'mj-guangdong', 'mj-tuidaohu', 'mj-hunan', 'mj-changsha']);

const MAP = {
  holdem,
  gomoku: intersection,
  go: intersection,
  tanks,
};

const NAMES = new Map([
  [holdem, '德州牌桌'],
  [intersection, '交叉点棋盘'],
  [tanks, '坦克竞技场'],
  [generic, '通用适配视图'],
]);

/** 并行分支交付的命名空间模块（路径相对本文件）。 */
export const OPTIONAL_RENDERERS = Object.freeze([
  { path: './mahjong.mjs', ids: MAHJONG_IDS, name: '麻将牌桌' },
  { path: './royal-boards.mjs', ids: ['chess', 'xiangqi'], name: '经典棋盘' },
  { path: './tetromino.mjs', ids: ['tetris'], name: '方块赛场' },
  { path: './blackjack.mjs', ids: ['blackjack'], name: '二十一点牌桌' },
  { path: './chinese-poker.mjs', ids: ['chinese-poker'], name: '十三水牌桌' },
]);

const isRenderer = (r) => Boolean(r && typeof r.render === 'function');

/** 从模块中取出某个游戏的渲染器：支持按 ID 的表、rendererFor(id)、或整个模块即渲染器。 */
export function pickRenderer(mod, id) {
  if (!mod) return null;
  const pools = [mod, mod.default].filter(Boolean);
  for (const m of pools) {
    for (const key of ['renderers', 'byGame', 'RENDERERS', 'registry']) {
      const table = m[key];
      if (table && typeof table === 'object' && isRenderer(table[id])) return table[id];
    }
    if (typeof m.rendererFor === 'function') {
      try { const r = m.rendererFor(id); if (isRenderer(r)) return r; } catch { /* 忽略 */ }
    }
    if (isRenderer(m[id])) return m[id];
  }
  for (const m of pools) if (isRenderer(m)) return m;
  return null;
}

/** 注册一个模块（也供测试注入）。返回成功注册的 ID。 */
export function registerModule(mod, ids, name) {
  const done = [];
  for (const id of ids) {
    const r = pickRenderer(mod, id);
    if (!r) continue;
    MAP[id] = r;
    if (!NAMES.has(r)) NAMES.set(r, name);
    done.push(id);
  }
  return done;
}

export const optionalStatus = {};

let readyPromise = null;
/** 加载全部可选渲染器；单个失败只记录状态。可重复调用。 */
export function loadOptionalRenderers(importer = (p) => import(p)) {
  if (readyPromise) return readyPromise;
  readyPromise = Promise.all(OPTIONAL_RENDERERS.map(async (spec) => {
    try {
      const mod = await importer(new URL(spec.path, import.meta.url).href);
      const ids = registerModule(mod, spec.ids, spec.name);
      optionalStatus[spec.path] = ids.length ? 'loaded' : 'no-renderer';
    } catch {
      optionalStatus[spec.path] = 'pending';
    }
  })).then(() => optionalStatus);
  return readyPromise;
}

export function rendererFor(gameId) {
  return MAP[gameId] || generic;
}

export function rendererName(gameId) {
  return NAMES.get(rendererFor(gameId)) || '专用视图';
}
