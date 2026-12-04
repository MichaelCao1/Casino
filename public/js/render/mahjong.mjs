// 麻将牌桌渲染器（mj-riichi / mj-sichuan / mj-guangdong / mj-tuidaohu / mj-hunan / mj-changsha 共用）。
// 构图：红木桌框 + 方形翡翠毡面 + 自动麻将机中控面板（门风、分数、庄家、立直棒、余牌、宝牌/癞子/骰子）
// + 四家牌河（各自朝向本家，对家牌面翻正便于阅读）+ 副露（鸣牌横置指示来源）+ 手牌托盘（点选出牌）。
// 数据只取自 ctx.view / ctx.snapshot / ctx.legal；所有动作 ID 原样来自引擎 legal 列表，不自造动作。
import { displaySeat, mySeatOf, seatName } from '../models/common.mjs';

/* ------------------------------------------------------------------ 常量 */

const TILE_RE = /^[1-9][mpszf]$/;
const RANK_CN = ['', '一', '二', '三', '四', '五', '六', '七', '八', '九'];
const SUIT_CN = { m: '万', p: '筒', s: '条' };
const HONOR_CN = { 1: '东', 2: '南', 3: '西', 4: '北', 5: '白', 6: '发', 7: '中' };
const HONOR_FACE = { 1: '東', 2: '南', 3: '西', 4: '北', 6: '發', 7: '中' };
const FLOWER_CN = { 1: '春', 2: '夏', 3: '秋', 4: '冬', 5: '梅', 6: '兰', 7: '竹', 8: '菊' };
const WIND_CN = { E: '东', S: '南', W: '西', N: '北' };
const WIND_FACE = { E: '東', S: '南', W: '西', N: '北' };
const SEAT_FALLBACK = ['#e9b949', '#5fc4c0', '#ee7f62', '#a99cf0', '#8fd16a', '#f08fb8'];
const VARIANT_TITLE = {
  'mj-riichi': '日本立直麻将',
  'mj-sichuan': '四川血战到底',
  'mj-guangdong': '广东麻将',
  'mj-tuidaohu': '推倒胡',
  'mj-hunan': '湖南麻将',
  'mj-changsha': '长沙麻将',
};
const VARIANT_RULE_BADGE = {
  'mj-riichi': '立直 · 赤宝牌 · 振听',
  'mj-sichuan': '血战到底 · 换三张 · 定缺',
  'mj-guangdong': '鸡平胡 · 可吃碰杠',
  'mj-tuidaohu': '推倒胡 · 禁吃可碰杠',
  'mj-hunan': '红中癞子 · 禁吃 · 抓鸟',
  'mj-changsha': '258将 · 起手胡 · 扎鸟',
};
const PATTERN_CN = {
  pinghu: '平胡',
  pengpenghu: '碰碰胡',
  jiangjianghu: '将将胡',
  qingyise: '清一色',
  qixiaodui: '七小对',
  haohuaqixiaodui: '豪华七小对',
  shuanghaohuaqixiaodui: '双豪华七小对',
  sanhaohuaqixiaodui: '三豪华七小对',
  quanqiuren: '全球人',
  gangshangkaihua: '杠上开花',
  gangshangpao: '杠上炮',
  qiangganghu: '抢杠胡',
  haidilaoyue: '海底捞月',
  haidipao: '海底炮',
  dasixi: '大四喜',
  banbanhu: '板板胡',
  queyise: '缺一色',
  liuliushun: '六六顺',
  four_red_dragons: '四红中特例胡',
  luxury_seven_pairs: '豪华七对',
  seven_pairs: '七小对',
  all_pongs: '碰碰胡',
};
const SKIP_DETAIL_KEYS = new Set(['wildTileIds', 'tileIds', 'codes', 'winningTileIds']);
const MELD_CN = { chow: '吃', pong: '碰', open_kong: '明杠', concealed_kong: '暗杠', added_kong: '补杠' };
const DIR_CN = { clockwise: '顺时针', counterclockwise: '逆时针', across: '对家互换' };
const SETUP_CN = { swap_three: '换三张', ding_que: '定缺', opening_hu: '起手胡' };
const PHASE_CN = { setup: '开局准备', play_turn: '出牌', claim_window: '鸣牌响应', rob_kong_window: '抢杠响应', ended: '终局' };
const EVENT_STAMP = { pong: '碰', chow: '吃', kong: '杠', open_kong: '杠', ankan: '暗杠', kakan: '补杠', riichi_declared: '立直' };
const TILE_KEY_CN = {
  birds: '扎鸟', birdTiles: '扎鸟', zhaniao: '扎鸟', niao: '抓鸟', niaoTiles: '抓鸟', zhuaniao: '抓鸟',
  horses: '买马', horseTiles: '买马', maTiles: '买马', maima: '买马',
};
const NUM_KEY_CN = { han: '番', fan: '番', totalFan: '总番', fu: '符', gen: '根', points: '点', basePoints: '基本点' };
const SHAPE_CN = {
  standard: '基本和型', seven_pairs: '七对', sevenPairs: '七对', thirteen_orphans: '国士无双',
  thirteenOrphans: '国士无双', all_258: '将将胡', jiangjianghu: '将将胡',
};

/** 引擎 type 或 ID 前缀 → 行动区分类 */
const KIND = {
  ron: 'win', tsumo: 'win',
  kong: 'kong', ankan: 'kong', kakan: 'kong',
  pong: 'pong', chow: 'chow', pass: 'pass',
  riichi: 'riichi', discard: 'discard',
  swap_pick: 'swap', ding_que: 'void', void: 'void',
};

/* ------------------------------------------------------------------ 小工具 */

const isObj = (v) => v != null && typeof v === 'object' && !Array.isArray(v);
const arr = (v) => (Array.isArray(v) ? v : []);
const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);

function fmt(n) {
  return typeof n === 'number' && Number.isFinite(n) ? n.toLocaleString('zh-CN') : '–';
}

function signed(n) {
  if (typeof n !== 'number' || !Number.isFinite(n)) return '–';
  if (n > 0) return `+${fmt(n)}`;
  if (n < 0) return `−${fmt(-n)}`;
  return '±0';
}

function labelOf(a) {
  return a ? String(a.label ?? a.name ?? a.id ?? '') : '';
}

/** 轻量元素构造（与共享 dom.mjs 的 h 语义一致；html 仅用于本模块的常量 SVG 字符串）。 */
function h(tag, props, ...children) {
  const el = document.createElement(tag);
  if (props) {
    for (const [k, v] of Object.entries(props)) {
      if (v == null || v === false) continue;
      if (k === 'class') el.className = Array.isArray(v) ? v.filter(Boolean).join(' ') : String(v);
      else if (k === 'style') {
        for (const [sk, sv] of Object.entries(v)) {
          if (sv == null) continue;
          if (sk.startsWith('--')) el.style.setProperty(sk, String(sv));
          else el.style[sk] = sv;
        }
      } else if (k === 'html') el.innerHTML = v;
      else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2).toLowerCase(), v);
      else el.setAttribute(k, v === true ? '' : String(v));
    }
  }
  for (const c of children.flat(Infinity)) {
    if (c == null || c === false || c === true) continue;
    el.append(typeof c === 'object' ? c : String(c));
  }
  return el;
}

function seatStyle(seat) {
  return { '--seat-color': `var(--seat-${seat % 6}, ${SEAT_FALLBACK[seat % 6]})` };
}

function stateOf(ctx) {
  if (!ctx.state || typeof ctx.state !== 'object') ctx.state = {};
  return ctx.state;
}

function isLive(ctx) {
  return Boolean(ctx && ctx.interactive !== false && typeof ctx.act === 'function');
}

function isCapture() {
  try {
    return Boolean(typeof document !== 'undefined' && document.documentElement
      && document.documentElement.classList && document.documentElement.classList.contains('capture'));
  } catch {
    return false;
  }
}

/* ------------------------------------------------------------------ 牌张 */

export function tileLabel(code, red = false) {
  if (typeof code !== 'string' || !TILE_RE.test(code)) return '未知牌';
  const rank = Number(code[0]);
  const suit = code[1];
  if (suit === 'z') return HONOR_CN[rank] || '字牌';
  if (suit === 'f') return FLOWER_CN[rank] || '花牌';
  return `${red ? '赤' : ''}${RANK_CN[rank]}${SUIT_CN[suit]}`;
}

/** 规范化引擎牌张 { id, code, red } / { hidden:true } / "5m"。无法识别返回 null。 */
export function parseTile(t) {
  if (typeof t === 'string') return TILE_RE.test(t) ? parseTile({ code: t }) : null;
  if (!isObj(t)) return null;
  if (t.hidden) return { hidden: true, id: null };
  const code = typeof t.code === 'string' ? t.code : null;
  if (!code || !TILE_RE.test(code)) return null;
  if (code[1] === 'z' && Number(code[0]) > 7) return null;
  return {
    id: Number.isInteger(t.id) ? t.id : null,
    code,
    suit: code[1],
    rank: Number(code[0]),
    red: Boolean(t.red),
    label: tileLabel(code, t.red),
  };
}

/* 筒子圆点：[x, y, 色] 于 10×14 视框，半径按点数 */
const P_LAYOUT = {
  1: [[5, 7, 'r']],
  2: [[5, 3.6, 'g'], [5, 10.4, 'b']],
  3: [[2.6, 2.7, 'b'], [5, 7, 'r'], [7.4, 11.3, 'g']],
  4: [[2.9, 3.6, 'b'], [7.1, 3.6, 'g'], [2.9, 10.4, 'g'], [7.1, 10.4, 'b']],
  5: [[2.6, 3.1, 'b'], [7.4, 3.1, 'g'], [5, 7, 'r'], [2.6, 10.9, 'g'], [7.4, 10.9, 'b']],
  6: [[2.9, 2.5, 'g'], [7.1, 2.5, 'g'], [2.9, 7.2, 'r'], [7.1, 7.2, 'r'], [2.9, 11.5, 'r'], [7.1, 11.5, 'r']],
  7: [[2.2, 2, 'g'], [5, 3.3, 'g'], [7.8, 4.6, 'g'], [2.9, 8.3, 'r'], [7.1, 8.3, 'r'], [2.9, 11.9, 'r'], [7.1, 11.9, 'r']],
  8: [[2.9, 1.9, 'b'], [7.1, 1.9, 'b'], [2.9, 5.3, 'b'], [7.1, 5.3, 'b'], [2.9, 8.7, 'b'], [7.1, 8.7, 'b'], [2.9, 12.1, 'b'], [7.1, 12.1, 'b']],
  9: [[2.2, 2.4, 'b'], [5, 2.4, 'b'], [7.8, 2.4, 'b'], [2.2, 7, 'r'], [5, 7, 'r'], [7.8, 7, 'r'], [2.2, 11.6, 'g'], [5, 11.6, 'g'], [7.8, 11.6, 'g']],
};
const P_R = { 1: 3.7, 2: 2.6, 3: 2.05, 4: 2.05, 5: 1.9, 6: 1.85, 7: 1.55, 8: 1.55, 9: 1.3 };

/* 条子竹节：[x, y, 色]，w 宽 hh 高 */
const S_LAYOUT = {
  2: { w: 1.5, hh: 4.4, pts: [[5, 3.9, 'g'], [5, 10.1, 'b']] },
  3: { w: 1.5, hh: 4.4, pts: [[5, 3.9, 'g'], [3, 10.1, 'b'], [7, 10.1, 'b']] },
  4: { w: 1.5, hh: 4.4, pts: [[3, 3.9, 'g'], [7, 3.9, 'b'], [3, 10.1, 'b'], [7, 10.1, 'g']] },
  5: { w: 1.4, hh: 4.4, pts: [[2.7, 3.9, 'g'], [7.3, 3.9, 'b'], [5, 7, 'r'], [2.7, 10.1, 'b'], [7.3, 10.1, 'g']] },
  6: { w: 1.4, hh: 4.4, pts: [[2.2, 3.9, 'g'], [5, 3.9, 'g'], [7.8, 3.9, 'g'], [2.2, 10.1, 'b'], [5, 10.1, 'b'], [7.8, 10.1, 'b']] },
  7: { w: 1.4, hh: 3.6, pts: [[5, 2.6, 'r'], [2.2, 7.2, 'g'], [5, 7.2, 'g'], [7.8, 7.2, 'g'], [2.2, 11.5, 'b'], [5, 11.5, 'b'], [7.8, 11.5, 'b']] },
  8: { w: 1.2, hh: 4.4, pts: [[1.8, 3.9, 'g'], [3.93, 3.9, 'g'], [6.07, 3.9, 'g'], [8.2, 3.9, 'g'], [1.8, 10.1, 'b'], [3.93, 10.1, 'b'], [6.07, 10.1, 'b'], [8.2, 10.1, 'b']] },
  9: { w: 1.4, hh: 3.6, pts: [[2.2, 2.5, 'g'], [5, 2.5, 'r'], [7.8, 2.5, 'g'], [2.2, 7, 'g'], [5, 7, 'r'], [7.8, 7, 'g'], [2.2, 11.5, 'g'], [5, 11.5, 'r'], [7.8, 11.5, 'g']] },
};

const r2 = (x) => Math.round(x * 100) / 100;
const svgWrap = (inner) => `<svg viewBox="0 0 10 14" aria-hidden="true" focusable="false">${inner}</svg>`;

function pipsSVG(rank, aka) {
  const r = P_R[rank];
  let s = '';
  if (rank === 1) s += `<g class="k-g"><circle cx="5" cy="7" r="4.45" fill="none" stroke="currentColor" stroke-width=".28" stroke-dasharray=".7 .45"/></g>`;
  for (const [x, y, c0] of P_LAYOUT[rank]) {
    const c = aka ? 'r' : c0;
    s += `<g class="k-${c}"><circle cx="${x}" cy="${y}" r="${r2(r * 0.86)}" fill="none" stroke="currentColor" stroke-width="${r2(r * 0.28)}"/>`
      + `<circle cx="${x}" cy="${y}" r="${r2(r * 0.4)}" fill="currentColor"/></g>`;
  }
  return svgWrap(s);
}

function sticksSVG(rank, aka) {
  if (rank === 1) {
    return svgWrap('<g class="k-g"><path d="M6.1 5.6q2.6-1.6 3.3.5q-1.9.4-3.3-.5zM3.9 8.4q-2.6-1.6-3.3.5q1.9.4 3.3-.5z" fill="currentColor"/>'
      + '<rect x="3.9" y="2.4" width="2.2" height="10.2" rx="1.1" fill="currentColor"/>'
      + '<path d="M3.9 5.4h2.2M3.9 8.4h2.2M3.9 11.1h2.2" stroke="#fffdf5" stroke-opacity=".8" stroke-width=".24"/></g>'
      + '<g class="k-r"><circle cx="5" cy="2.1" r="1.3" fill="currentColor"/></g>');
  }
  const L = S_LAYOUT[rank];
  let s = '';
  for (const [x, y, c0] of L.pts) {
    const c = aka ? 'r' : c0;
    const x0 = r2(x - L.w / 2);
    const y0 = r2(y - L.hh / 2);
    const nd = r2(L.hh * 0.2);
    s += `<g class="k-${c}"><rect x="${x0}" y="${y0}" width="${L.w}" height="${L.hh}" rx="${r2(L.w / 2)}" fill="currentColor"/>`
      + `<path d="M${x0} ${r2(y)}h${L.w}M${x0} ${r2(y0 + nd)}h${L.w}M${x0} ${r2(y0 + L.hh - nd)}h${L.w}" stroke="#fffdf5" stroke-opacity=".75" stroke-width=".2"/></g>`;
  }
  return svgWrap(s);
}

const FACE_CACHE = new Map();

function faceHTML(t) {
  const key = `${t.code}${t.red ? 'r' : ''}`;
  if (FACE_CACHE.has(key)) return FACE_CACHE.get(key);
  let out;
  if (t.suit === 'm') out = `<span class="mj-g mj-g-m"><b>${RANK_CN[t.rank]}</b><i>萬</i></span>`;
  else if (t.suit === 'p') out = pipsSVG(t.rank, t.red);
  else if (t.suit === 's') out = sticksSVG(t.rank, t.red);
  else if (t.suit === 'z') out = t.rank === 5 ? '<span class="mj-g mj-g-haku"></span>' : `<span class="mj-g mj-g-z mj-z${t.rank}">${HONOR_FACE[t.rank]}</span>`;
  else out = `<span class="mj-g mj-g-f mj-f${t.rank <= 4 ? 'a' : 'b'}"><b>${FLOWER_CN[t.rank]}</b><i>${t.rank <= 4 ? t.rank : t.rank - 4}</i></span>`;
  FACE_CACHE.set(key, out);
  return out;
}

const DICE = {
  1: [[5, 5]], 2: [[2.8, 2.8], [7.2, 7.2]], 3: [[2.6, 2.6], [5, 5], [7.4, 7.4]],
  4: [[2.8, 2.8], [7.2, 2.8], [2.8, 7.2], [7.2, 7.2]], 5: [[2.6, 2.6], [7.4, 2.6], [5, 5], [2.6, 7.4], [7.4, 7.4]],
  6: [[2.8, 2.3], [7.2, 2.3], [2.8, 5], [7.2, 5], [2.8, 7.7], [7.2, 7.7]],
};

function diceSVG(n) {
  const red = n === 1 || n === 4;
  const pips = DICE[n].map(([x, y]) => `<circle cx="${x}" cy="${y}" r="${n === 1 ? 1.7 : 1}" fill="${red ? '#c3262e' : '#1b2a3a'}"/>`).join('');
  return `<svg viewBox="0 0 10 10" aria-hidden="true" focusable="false"><rect x=".4" y=".4" width="9.2" height="9.2" rx="2.2" fill="#f7f3e8"/>${pips}</svg>`;
}

/**
 * 一张麻将牌。opts.decorative=true 时对辅助技术隐藏（外层按钮负责朗读）。
 * opts.marks=true 时在牌上加文字角标（宝/癞/缺），色彩不是唯一提示。
 */
function tileEl(t, m, opts = {}) {
  const deco = Boolean(opts.decorative);
  if (!t || t.hidden) {
    return h('span', {
      class: ['mj-tile', 'is-back', opts.cls],
      role: deco ? null : 'img',
      'aria-label': deco ? null : '暗牌',
      'aria-hidden': deco ? 'true' : null,
    });
  }
  const isDora = Boolean(m && m.doraCodes.has(t.code));
  const isWild = Boolean(m && m.wild.has(t.code));
  const isVoid = Boolean(opts.voidSuit && t.suit === opts.voidSuit);
  const notes = [isDora && '宝牌', isWild && '癞子', isVoid && '缺门', opts.note].filter(Boolean);
  const el = h('span', {
    class: ['mj-tile', `mj-s-${t.suit}`, t.red && 'is-red', isDora && 'is-dora', isWild && 'is-wild', isVoid && 'is-void', opts.cls],
    role: deco ? null : 'img',
    'aria-label': deco ? null : `${t.label}${notes.length ? `（${notes.join('，')}）` : ''}`,
    'aria-hidden': deco ? 'true' : null,
    'data-code': t.code,
  }, h('span', { class: 'mj-face', 'aria-hidden': 'true', html: faceHTML(t) }));
  if (opts.marks) {
    const is258 = Boolean(m && m.gameId === 'mj-changsha' && (t.suit === 'm' || t.suit === 'p' || t.suit === 's') && (t.rank === 2 || t.rank === 5 || t.rank === 8));
    const tag = isWild ? '癞' : isDora ? '宝' : isVoid ? '缺' : is258 ? '将' : null;
    const clsKey = isWild ? 'wild' : isDora ? 'dora' : isVoid ? 'void' : '258';
    if (tag) el.append(h('span', { class: ['mj-mark', `mj-mark-${clsKey}`], 'aria-hidden': 'true' }, tag));
  }
  return el;
}

/* ------------------------------------------------------------------ 公开牌面计数与纯前端听牌计算 */

const ALL_SUITED_CODES = [];
for (const s of ['m', 'p', 's']) for (let r = 1; r <= 9; r++) ALL_SUITED_CODES.push(`${r}${s}`);
const ALL_HONOR_CODES = ['1z', '2z', '3z', '4z', '5z', '6z', '7z'];

function candidateCodesForVariant(gameId, voidSuit) {
  let base;
  if (gameId === 'mj-sichuan' || gameId === 'mj-changsha') base = ALL_SUITED_CODES;
  else if (gameId === 'mj-hunan') base = [...ALL_SUITED_CODES, '7z'];
  else base = [...ALL_SUITED_CODES, ...ALL_HONOR_CODES];
  return voidSuit ? base.filter((c) => c[1] !== voidSuit) : base;
}

/** 仅统计所有公开可见牌张与本家手牌，零隐藏信息泄露。 */
function countVisibleCopies(m) {
  const counts = new Map();
  const bump = (code) => {
    if (typeof code === 'string' && TILE_RE.test(code)) counts.set(code, (counts.get(code) || 0) + 1);
  };
  for (const s of m.seats) {
    for (const r of s.river) {
      if (!r.claimed && r.tile && !r.tile.hidden) bump(r.tile.code);
    }
    for (const md of s.melds) {
      for (const t of md.tiles) if (t && !t.hidden) bump(t.code);
    }
    if (s.shown) {
      for (const t of s.shown.hand) if (t && !t.hidden) bump(t.code);
      if (s.shown.drawn && !s.shown.drawn.hidden) bump(s.shown.drawn.code);
    }
  }
  for (const t of m.doraInd) if (t && !t.hidden) bump(t.code);
  for (const t of m.ura) if (t && !t.hidden) bump(t.code);
  for (const t of m.hand) if (t && !t.hidden) bump(t.code);
  if (m.drawn && !m.drawn.hidden) bump(m.drawn.code);
  for (const t of m.pendingSwap) if (t && !t.hidden) bump(t.code);
  return counts;
}

function canFormMeldsIdx(counts, meldsLeft, wilds, startIdx) {
  if (meldsLeft === 0) return true;
  let i = startIdx;
  while (i < 34 && counts[i] === 0) i++;
  if (i >= 34) return wilds >= meldsLeft * 3;
  // 刻子 (需要 0..2 张癞子)
  const takeTri = Math.min(3, counts[i]);
  const needTri = 3 - takeTri;
  if (wilds >= needTri) {
    counts[i] -= takeTri;
    if (canFormMeldsIdx(counts, meldsLeft - 1, wilds - needTri, i)) {
      counts[i] += takeTri;
      return true;
    }
    counts[i] += takeTri;
  }
  // 顺子 (仅数牌 0..26 且 rank <= 7)
  if (i < 27 && (i % 9) <= 6) {
    const a = counts[i] > 0 ? 1 : 0;
    const b = counts[i + 1] > 0 ? 1 : 0;
    const c = counts[i + 2] > 0 ? 1 : 0;
    const needSeq = 3 - (a + b + c);
    if (wilds >= needSeq) {
      counts[i] -= a;
      counts[i + 1] -= b;
      counts[i + 2] -= c;
      if (canFormMeldsIdx(counts, meldsLeft - 1, wilds - needSeq, i)) {
        counts[i] += a;
        counts[i + 1] += b;
        counts[i + 2] += c;
        return true;
      }
      counts[i] += a;
      counts[i + 1] += b;
      counts[i + 2] += c;
    }
  }
  return false;
}

function codeToIdx(code) {
  const r = Number(code[0]) - 1;
  const s = code[1];
  if (s === 'm') return r;
  if (s === 'p') return 9 + r;
  if (s === 's') return 18 + r;
  if (s === 'z' && r >= 0 && r < 7) return 27 + r;
  return -1;
}

function isWinningCounts(counts, totalTiles, wilds, openMeldCount, allowSevenPairs, allowKokushi) {
  const totalWithWilds = totalTiles + wilds;
  if (totalWithWilds % 3 !== 2) return false;
  const meldsNeeded = Math.floor((totalWithWilds - 2) / 3);
  if (meldsNeeded + openMeldCount !== 4) {
    // 兼容部分副露计数差异，仅要求 totalWithWilds == 3k + 2
  }
  // 七对子 (14 张暗手)
  if (allowSevenPairs && openMeldCount === 0 && totalWithWilds === 14) {
    let odd = 0;
    for (let i = 0; i < 34; i++) if (counts[i] % 2 === 1) odd++;
    if (odd <= wilds && (wilds - odd) % 2 === 0) return true;
  }
  // 国士无双 (仅日麻/广东/推倒胡 14 张无癞子)
  if (allowKokushi && openMeldCount === 0 && totalWithWilds === 14 && wilds === 0) {
    const yao = [0, 8, 9, 17, 18, 26, 27, 28, 29, 30, 31, 32, 33];
    let hasPair = false;
    let ok = true;
    for (const idx of yao) {
      if (counts[idx] === 0) { ok = false; break; }
      if (counts[idx] >= 2) hasPair = true;
    }
    if (ok && hasPair) return true;
  }
  // 标准型：选将牌 + meldsNeeded 组面子
  for (let i = 0; i < 34; i++) {
    if (counts[i] >= 2) {
      counts[i] -= 2;
      if (canFormMeldsIdx(counts, meldsNeeded, wilds, 0)) { counts[i] += 2; return true; }
      counts[i] += 2;
    } else if (counts[i] === 1 && wilds >= 1) {
      counts[i] -= 1;
      if (canFormMeldsIdx(counts, meldsNeeded, wilds - 1, 0)) { counts[i] += 1; return true; }
      counts[i] += 1;
    }
  }
  if (wilds >= 2 && canFormMeldsIdx(counts, meldsNeeded, wilds - 2, 0)) return true;
  return false;
}

function computeDiscardWaitsMap(m) {
  const result = new Map();
  if (!m || m.ended || m.mySeat == null || !m.acts.discards.length) return result;
  const allTiles = [...m.hand, ...(m.drawn && !m.drawn.hidden ? [m.drawn] : [])].filter((t) => t && !t.hidden);
  if (allTiles.length < 2 || allTiles.length % 3 !== 2) return result;
  const voidSuit = m.me && m.me.voidSuit;
  const openMelds = m.me ? m.me.melds.length : 0;
  const allowKokushi = m.gameId === 'mj-riichi' || m.gameId === 'mj-guangdong';
  const allowSevenPairs = true;
  const candidates = candidateCodesForVariant(m.gameId, voidSuit);
  const candIndices = candidates.map((c) => [c, codeToIdx(c)]).filter(([, idx]) => idx >= 0);

  // 按牌面去重计算以保证极速 (<1ms)
  const byCodeCache = new Map();
  for (const t of allTiles) {
    if (!m.acts.byTile.has(t.id)) continue;
    if (byCodeCache.has(t.code)) {
      const cached = byCodeCache.get(t.code);
      if (cached.length) result.set(t.id, cached);
      continue;
    }
    const rest = allTiles.filter((x) => x !== t);
    if (voidSuit && rest.some((x) => x.suit === voidSuit)) {
      byCodeCache.set(t.code, []);
      continue;
    }
    const counts = new Int8Array(34);
    let wilds = 0;
    let nonWild = 0;
    for (const x of rest) {
      if (m.wild.has(x.code)) wilds++;
      else {
        const idx = codeToIdx(x.code);
        if (idx >= 0) { counts[idx]++; nonWild++; }
      }
    }
    const waits = [];
    for (const [code, idx] of candIndices) {
      if (m.wild.has(code)) {
        if (isWinningCounts(counts, nonWild, wilds + 1, openMelds, allowSevenPairs, allowKokushi)) waits.push(code);
      } else if (counts[idx] < 4) {
        counts[idx]++;
        if (isWinningCounts(counts, nonWild + 1, wilds, openMelds, allowSevenPairs, allowKokushi)) waits.push(code);
        counts[idx]--;
      }
    }
    byCodeCache.set(t.code, waits);
    if (waits.length) result.set(t.id, waits);
  }
  return result;
}

/** 横置牌（立直宣言牌、鸣牌来源）：外框占用横向尺寸，内部牌旋转 90°。 */
function sideWrap(tileNode, cls) {
  return h('span', { class: ['mj-side', cls] }, tileNode);
}

/* ------------------------------------------------------------------ 动作分类 */

function actionTileId(a, id) {
  if (Number.isInteger(a.tileId)) return a.tileId;
  if (isObj(a.tile) && Number.isInteger(a.tile.id)) return a.tile.id;
  const mm = /^(?:discard|riichi|swap_pick):(\d+)$/.exec(id);
  return mm ? Number(mm[1]) : null;
}

/** 把 legal 分到行动区各组；byTile 记录可由手牌直接触发的动作（出牌、立直、换三张、补杠）。 */
export function classifyActions(legal) {
  const out = {
    wins: [], kongs: [], pongs: [], chows: [], pass: null,
    riichi: [], discards: [], swaps: [], voids: [], extras: [],
    byTile: new Map(), all: [],
  };
  for (const a of arr(legal)) {
    if (!a || a.id == null) continue;
    const id = String(a.id);
    out.all.push(a);
    const head = id.split(':')[0];
    const kind = KIND[typeof a.type === 'string' ? a.type : ''] || KIND[head] || 'extra';
    const entryFor = (tid) => {
      if (!out.byTile.has(tid)) out.byTile.set(tid, { discard: null, riichi: null, swap: null, kakan: null, primary: null });
      return out.byTile.get(tid);
    };
    if (kind === 'win') out.wins.push(a);
    else if (kind === 'kong') {
      out.kongs.push(a);
      const tid = actionTileId(a, id);
      if ((a.type === 'kakan' || head === 'kakan') && Number.isInteger(tid)) entryFor(tid).kakan = a;
    } else if (kind === 'pong') out.pongs.push(a);
    else if (kind === 'chow') out.chows.push(a);
    else if (kind === 'pass') out.pass = a;
    else if (kind === 'void') out.voids.push(a);
    else if (kind === 'discard' || kind === 'riichi' || kind === 'swap') {
      const list = kind === 'discard' ? out.discards : kind === 'riichi' ? out.riichi : out.swaps;
      list.push(a);
      const tid = actionTileId(a, id);
      if (Number.isInteger(tid)) entryFor(tid)[kind] = a;
    } else out.extras.push(a);
  }
  for (const [tid, e] of out.byTile) {
    e.primary = e.discard || e.swap || e.riichi || null;
    if (!e.primary) out.byTile.delete(tid);
  }
  out.claimish = Boolean(out.pass || out.pongs.length || out.chows.length
    || out.wins.some((a) => String(a.id) === 'ron' || a.type === 'ron')
    || out.kongs.some((a) => String(a.id) === 'kong' || a.type === 'kong'));
  return out;
}

/* ------------------------------------------------------------------ 视图模型 */

function lastDiscardEvent(v) {
  const evs = arr(v.recentEvents);
  for (let i = evs.length - 1; i >= 0; i--) {
    const e = evs[i];
    if (isObj(e) && (e.type === 'discard' || e.type === 'riichi_discard') && isObj(e.tile) && Number.isInteger(e.seat)) {
      return { seat: e.seat, id: e.tile.id };
    }
  }
  return null;
}

/** 最近一次鸣牌/立直/和牌的印章（跳过随后的摸牌事件）；key 用于只在新事件出现时播放入场动画。 */
function stampsOf(v) {
  const evs = arr(v.recentEvents);
  for (let i = evs.length - 1, hops = 0; i >= 0 && hops < 4; i--, hops++) {
    const e = evs[i];
    if (!isObj(e)) continue;
    if (e.type === 'draw' || e.type === 'kan_dora_revealed' || e.type === 'flower') continue;
    const key = `${e.type}:${e.turn ?? ''}:${e.seat ?? arr(e.winners).join(',')}`;
    if (e.type === 'win') {
      const text = e.winType === 'tsumo' ? '自摸' : e.winType === 'rob_kong' ? '抢杠' : '胡';
      return { key, list: arr(e.winners).filter(Number.isInteger).map((seat) => ({ seat, text, win: true })) };
    }
    if (EVENT_STAMP[e.type] && Number.isInteger(e.seat)) {
      return { key, list: [{ seat: e.seat, text: e.type === 'riichi_declared' && e.doubleRiichi ? '双立直' : EVENT_STAMP[e.type] }] };
    }
    return { key: null, list: [] };
  }
  return { key: null, list: [] };
}

function riverOf(p, seat, last, pending) {
  const log = arr(p.discardLog);
  const items = log.length
    ? log.map((d) => (isObj(d) ? {
      tile: parseTile({ id: d.tileId, code: d.code, red: d.red }),
      riichi: Boolean(d.isRiichiDeclare),
      tsumogiri: Boolean(d.isTsumogiri),
      claimed: arr(d.claimedBy).length > 0 && d.claimType !== 'ron',
      ron: d.claimType === 'ron',
    } : null))
    : arr(p.discards).map((t) => ({ tile: parseTile(t), riichi: false, tsumogiri: false, claimed: false, ron: false }));
  return items.filter((x) => x && x.tile && !x.tile.hidden).map((x) => ({
    ...x,
    pending: Boolean(pending && pending.seat === seat && x.tile.id != null && pending.id === x.tile.id),
    last: Boolean(last && last.seat === seat && x.tile.id != null && last.id === x.tile.id),
  }));
}

function normMeld(md) {
  if (!isObj(md)) return null;
  const tiles = arr(md.tiles).map(parseTile).filter(Boolean);
  if (!tiles.length) return null;
  return {
    type: String(md.type || ''),
    code: typeof md.code === 'string' && TILE_RE.test(md.code) ? md.code : null,
    fromSeat: Number.isInteger(md.fromSeat) ? md.fromSeat : null,
    calledTileId: Number.isInteger(md.calledTileId) ? md.calledTileId : null,
    tiles,
  };
}

/**
 * 把权威 observe() 视图整理成渲染模型（纯函数，可单测）。
 * 座位以观察者为下方（rel 0），逆时针依次为右（下家）、上（对家）、左（上家）。
 */
export function buildModel(view, snapshot, legal, meta = null) {
  const v = isObj(view) ? view : {};
  const snap = isObj(snapshot) ? snapshot : {};
  const players = arr(v.players).length ? v.players : arr(isObj(v.table) ? v.table.players : null);
  if (!players.length || !players.every(isObj)) return null;
  const n = players.length;
  let mySeat = Number.isInteger(v.viewerSeat) ? v.viewerSeat : v.viewerSeat === null ? null : mySeatOf(snap);
  if (!(Number.isInteger(mySeat) && mySeat >= 0 && mySeat < n)) mySeat = null;
  const anchor = mySeat ?? 0;
  const phase = typeof v.phase === 'string' ? v.phase : null;
  const outcome = isObj(snap.outcome) ? snap.outcome : null;
  const ended = phase === 'ended' || Boolean(outcome);
  const settlement = isObj(v.settlement) ? v.settlement : outcome && isObj(outcome.settlement) ? outcome.settlement : null;
  const revealed = new Map();
  if (ended && settlement) for (const r of arr(settlement.revealedHands)) if (isObj(r) && Number.isInteger(r.seat)) revealed.set(r.seat, r);
  const deltas = ended ? (arr(outcome && outcome.deltas).length ? outcome.deltas : arr(settlement && settlement.scoreDeltas)) : [];
  const winners = new Set([...arr(settlement && settlement.winners), ...arr(outcome && outcome.winners)].filter(Number.isInteger));
  const tenpai = ended && settlement && Array.isArray(settlement.tenpaiSeats) ? new Set(settlement.tenpaiSeats) : null;
  const pending = isObj(v.pendingDiscard) && isObj(v.pendingDiscard.tile) && Number.isInteger(v.pendingDiscard.seat)
    ? { seat: v.pendingDiscard.seat, id: v.pendingDiscard.tile.id } : null;
  const last = pending || lastDiscardEvent(v);
  const turnSeat = ended ? null
    : Number.isInteger(snap.turn) ? snap.turn
      : phase === 'play_turn' && Number.isInteger(v.currentSeat) ? v.currentSeat : null;
  const claim = isObj(v.claimWindow) && v.claimWindow.active ? v.claimWindow : null;
  const table = isObj(v.table) ? v.table : {};
  const wildCodes = [...new Set(arr(table.wildTileCodes ?? v.wildTileCodes).filter((c) => typeof c === 'string' && TILE_RE.test(c)))];

  const seats = players.map((p, idx) => {
    const seat = Number.isInteger(p.seat) ? p.seat : idx;
    const isMe = seat === mySeat;
    const rev = revealed.get(seat) || null;
    const standing = Number.isInteger(p.standingCount) ? p.standingCount
      : Math.max(0, (num(p.handCount) ?? 0) - (p.hasDrawnTile ? 1 : 0));
    const wind = typeof p.seatWind === 'string' ? p.seatWind : null;
    return {
      seat,
      rel: (((seat - anchor) % n) + n) % n,
      isMe,
      name: seatName(snap, seat, null, mySeat),
      number: displaySeat(snap, seat),
      wind,
      windLabel: WIND_CN[wind] || (typeof p.seatWindLabel === 'string' ? p.seatWindLabel : ''),
      score: num(p.score),
      delta: ended ? num(deltas[seat]) : null,
      isDealer: v.dealer === seat,
      isTurn: turnSeat === seat,
      active: p.active !== false,
      won: Boolean(p.won) || (ended && winners.has(seat)),
      riichi: Boolean(p.riichi),
      doubleRiichi: Boolean(p.doubleRiichi),
      standing,
      hasDrawn: Boolean(p.hasDrawnTile),
      shown: !isMe && rev ? {
        hand: arr(rev.hand).map(parseTile).filter(Boolean),
        drawn: parseTile(rev.drawnTile),
      } : null,
      melds: arr(p.melds).map(normMeld).filter(Boolean),
      river: riverOf(p, seat, last, pending),
      flowers: arr(p.flowers).map(parseTile).filter(Boolean),
      voidSuit: SUIT_CN[p.voidSuit] ? p.voidSuit : null,
      voidSelected: Boolean(p.voidSuitSelected),
      swapCount: num(p.pendingSwapCount) ?? 0,
      winRecord: isObj(p.winRecord) ? p.winRecord : null,
      tenpai: tenpai ? tenpai.has(seat) : null,
      furiten: Boolean(isMe && (p.tempFuriten || p.riichiFuriten)),
      needsResponse: Boolean(isMe && claim && claim.viewerNeedsResponse),
      discarded: arr(p.discardLog).length || arr(p.discards).length,
    };
  });

  const meRaw = mySeat != null ? players.find((p, i) => (Number.isInteger(p.seat) ? p.seat : i) === mySeat) : null;
  const hand = (Array.isArray(v.hand) ? v.hand : arr(meRaw && meRaw.hand)).map(parseTile).filter((t) => t && !t.hidden);
  const drawn = parseTile(v.drawnTile !== undefined ? v.drawnTile : meRaw && meRaw.drawnTile);
  const receipt = meRaw && isObj(meRaw.swapReceipt) ? meRaw.swapReceipt : null;
  const showRecv = Boolean(receipt && !ended && (phase === 'setup' || arr(meRaw.discardLog).length === 0));
  const gameId = (typeof v.variant === 'string' && v.variant) || (typeof v.gameId === 'string' && v.gameId) || snap.game || '';
  const rs = isObj(v.ruleSummary) ? v.ruleSummary : {};
  const claimTile = claim ? parseTile(claim.tile) : pending && v.pendingDiscard ? parseTile(v.pendingDiscard.tile) : null;
  const claimFrom = claim && Number.isInteger(claim.fromSeat) ? claim.fromSeat : pending ? pending.seat : null;
  const stamp = stampsOf(v);

  return {
    gameId,
    title: VARIANT_TITLE[gameId] || (typeof rs.title === 'string' && rs.title) || (meta && meta.title) || '麻将',
    phase,
    setupId: typeof v.setupPhaseId === 'string' ? v.setupPhaseId : null,
    ended,
    outcome,
    settlement,
    reason: (settlement && typeof settlement.reason === 'string' && settlement.reason)
      || (outcome && typeof outcome.reason === 'string' && outcome.reason) || '',
    message: typeof v.message === 'string' ? v.message : '',
    mySeat,
    anchor,
    n,
    seats,
    me: seats.find((s) => s.isMe) || null,
    hand,
    drawn,
    pendingSwap: arr(meRaw && meRaw.pendingSwapTiles).map(parseTile).filter(Boolean),
    receipt: showRecv ? receipt : null,
    receivedIds: new Set(showRecv ? arr(receipt.received).map((t) => t && t.id).filter(Number.isInteger) : []),
    wall: num(v.wallRemaining),
    deadWall: num(v.deadWallCount),
    roundWindLabel: (typeof v.roundWindLabel === 'string' && v.roundWindLabel) || WIND_CN[v.roundWind] || '',
    honba: num(v.honba) ?? 0,
    sticks: num(v.riichiSticks) ?? 0,
    dice: arr(v.dice).filter((d) => Number.isInteger(d) && d >= 1 && d <= 6),
    doraInd: arr(v.doraIndicators).map(parseTile).filter(Boolean),
    doraCodes: new Set(arr(v.doraCodes).filter((c) => typeof c === 'string')),
    ura: ended ? arr(v.uraDoraIndicators).map(parseTile).filter(Boolean) : [],
    wildCodes,
    wild: new Set(wildCodes),
    swapDir: DIR_CN[table.swapDirection] || '',
    claim: claimTile ? { tile: claimTile, from: claimFrom, rob: Boolean(claim && claim.kind === 'rob_kong') || phase === 'rob_kong_window' } : null,
    turnSeat,
    lastKey: last ? `${last.seat}:${last.id}` : null,
    freshLast: false,
    stamps: stamp.list,
    stampKey: stamp.key,
    freshStamp: false,
    acts: classifyActions(legal),
  };
}

/* ------------------------------------------------------------------ 渲染：牌桌 */

function seatStatus(s, m) {
  const out = [];
  if (s.isDealer) out.push('庄');
  if (s.riichi) out.push(s.doubleRiichi ? '双立直' : '立直');
  if (s.won) out.push(!m.ended && !s.active ? '已胡' : '胡');
  if (s.voidSuit) out.push(`缺${SUIT_CN[s.voidSuit]}`);
  else if (s.voidSelected && m.setupId === 'ding_que') out.push('已定缺');
  if (m.phase === 'setup' && m.setupId === 'swap_three') out.push(`换 ${Math.min(3, s.swapCount)}/3`);
  if (m.ended && s.tenpai != null && !s.won) out.push(s.tenpai ? '听牌' : '未听');
  if (s.furiten) out.push('振听');
  if (s.needsResponse) out.push('待响应');
  else if (s.isTurn) out.push('行动中');
  return out;
}

function seatAria(s, m) {
  const parts = [`${s.windLabel ? `${s.windLabel}家 ` : ''}${s.name}`, `得分 ${fmt(s.score)}`];
  if (s.delta != null) parts.push(`本局 ${signed(s.delta)}`);
  const st = seatStatus(s, m);
  if (st.length) parts.push(st.join('，'));
  if (!s.isMe) parts.push(s.shown ? `亮牌 ${s.shown.hand.length + (s.shown.drawn ? 1 : 0)} 张` : `暗手 ${s.standing + (s.hasDrawn ? 1 : 0)} 张`);
  parts.push(`副露 ${s.melds.length} 组`, `牌河 ${s.river.length} 张`);
  return parts.join('，');
}

function meldLabel(md, s, m) {
  const seq = md.type === 'chow' ? md.tiles.map((t) => t.label).join('') : md.code ? tileLabel(md.code) : md.tiles[0] && md.tiles[0].label;
  const from = md.fromSeat != null && md.fromSeat !== s.seat ? `，来自${m.seats.find((x) => x.seat === md.fromSeat)?.name ?? `${md.fromSeat} 号位`}` : '';
  return `${MELD_CN[md.type] || '副露'} ${seq || ''}${from}`;
}

function meldEl(md, s, m) {
  const tiles = md.tiles.slice();
  let calledIdx = -1;
  const dir = md.fromSeat != null && md.fromSeat !== s.seat ? (((md.fromSeat - s.seat) % m.n) + m.n) % m.n : 0;
  if (dir && md.calledTileId != null) {
    const ci = tiles.findIndex((t) => t.id === md.calledTileId);
    if (ci >= 0) {
      const [ct] = tiles.splice(ci, 1);
      const pos = dir === m.n - 1 ? 0 : dir === 1 ? tiles.length : 1; // 上家左侧、对家居中、下家右侧
      tiles.splice(pos, 0, ct);
      calledIdx = pos;
    }
  }
  const concealed = md.type === 'concealed_kong';
  const kids = tiles.map((t, i) => {
    if (t.hidden || (concealed && (i === 0 || i === tiles.length - 1))) return tileEl(null, m, { decorative: true });
    const node = tileEl(t, m, { decorative: true });
    return i === calledIdx ? sideWrap(node) : node;
  });
  return h('span', { class: ['mj-meld', `mj-meld-${md.type || 'x'}`], role: 'img', 'aria-label': meldLabel(md, s, m) }, kids);
}

function riverEl(s, m, st) {
  const sideways = s.river.some((r) => r.riichi) ? 0.4 : 0;
  const rows = Math.max(3, Math.ceil((s.river.length + sideways) / 6));
  return h('ol', { class: 'mj-river', style: { '--rows': rows }, 'aria-label': `${s.name}牌河 ${s.river.length} 张` },
    s.river.map((r) => {
      const note = [r.riichi && '立直宣言牌', r.tsumogiri && '摸切', r.claimed && '已被鸣走', r.ron && '放铳牌', r.pending && '等待响应'].filter(Boolean).join('，');
      const node = tileEl(r.tile, m, { note: note || null });
      return h('li', {
        class: ['mj-rv', r.riichi && 'is-riichi', r.claimed && 'is-claimed', r.ron && 'is-ron', r.pending && 'is-pending', !r.pending && r.last && 'is-last', r.tsumogiri && 'is-tsumogiri', (r.pending || r.last) && m.freshLast && 'is-fresh'],
        onMouseenter: st && r.tile && r.tile.code ? () => applySameCodeHighlight(st.mjEl, r.tile.code, m) : null,
        onMouseleave: st ? () => {
          const selTile = st.mjSel != null ? [...m.hand, m.drawn].find((x) => x && x.id === st.mjSel) : null;
          applySameCodeHighlight(st.mjEl, selTile ? selTile.code : null, m);
        } : null,
      }, r.riichi ? sideWrap(node) : node);
    }));
}

function stripEl(s, m) {
  const parts = [];
  const status = seatStatus(s, m);
  parts.push(h('span', { class: 'mj-tag', 'aria-hidden': 'true' },
    h('span', { class: 'mj-tag-name' },
      s.wind ? h('b', { class: 'mj-tag-wind' }, WIND_FACE[s.wind]) : null,
      s.name),
    status.length ? h('span', { class: 'mj-tag-st' }, status.join(' · ')) : null));

  let count = 0;
  // 他家（以及旁观时的下方座位）：暗手只显示牌背与张数；终局按结算亮牌
  if (!s.isMe) {
    let kids = [];
    if (s.shown) {
      kids = s.shown.hand.map((t) => tileEl(t, m, { decorative: true }));
      if (s.shown.drawn) kids.push(tileEl(s.shown.drawn, m, { decorative: true, cls: 'is-drawn' }));
      count += kids.length;
    } else {
      for (let i = 0; i < s.standing; i++) kids.push(tileEl(null, m, { decorative: true, cls: 'is-stand' }));
      if (s.hasDrawn) kids.push(tileEl(null, m, { decorative: true, cls: 'is-stand is-drawn' }));
      count += s.standing + (s.hasDrawn ? 1 : 0);
    }
    if (kids.length) parts.push(h('span', { class: ['mj-concealed', s.shown && 'is-shown'] }, kids));
    if (m.phase === 'setup' && s.swapCount > 0) {
      const sw = [];
      for (let i = 0; i < Math.min(3, s.swapCount); i++) sw.push(tileEl(null, m, { decorative: true }));
      parts.push(h('span', { class: 'mj-swapout' }, sw));
      count += sw.length + 0.5;
    }
  }
  if (s.melds.length) {
    parts.push(h('span', { class: 'mj-melds' }, s.melds.map((md) => meldEl(md, s, m))));
    for (const md of s.melds) count += md.tiles.length + 0.6;
  }
  if (s.flowers.length) {
    parts.push(h('span', { class: 'mj-flowers', role: 'img', 'aria-label': `花牌 ${s.flowers.map((t) => t.label).join('、')}` },
      s.flowers.map((t) => tileEl(t, m, { decorative: true }))));
    count += s.flowers.length * 0.72 + 0.5;
  }
  if (s.won && s.winRecord && !m.ended) {
    const wt = parseTile(s.winRecord.winTile);
    if (wt) {
      parts.push(h('span', { class: 'mj-wontile', role: 'img', 'aria-label': `和牌 ${wt.label}` }, tileEl(wt, m, { decorative: true })));
      count += 1.5;
    }
  }
  return h('div', { class: 'mj-strip', style: { '--n': Math.max(11, Math.ceil(count + 1)) } }, parts);
}

function seatLayer(s, m, st) {
  return h('div', {
    class: ['mj-seat', `mj-rel-${s.rel % 4}`, s.isTurn && 'is-turn', s.won && 'is-won', !s.active && 'is-out', s.isMe && 'is-me', s.needsResponse && 'is-respond'],
    style: seatStyle(s.seat),
    role: 'group',
    'aria-label': seatAria(s, m),
  }, riverEl(s, m, st), stripEl(s, m));
}

function edgeEl(s, m) {
  const showDelta = m.ended && s.delta != null;
  return h('div', {
    class: ['mj-edge', `mj-rel-${s.rel % 4}`, s.isTurn && 'is-turn', s.isDealer && 'is-dealer', s.won && 'is-won'],
    style: seatStyle(s.seat),
    'aria-hidden': 'true',
  },
  s.riichi ? h('span', { class: 'mj-stick' }) : null,
  h('span', { class: 'mj-edge-band' },
    h('b', { class: 'mj-edge-wind' }, WIND_FACE[s.wind] || String(s.number)),
    showDelta
      ? h('span', { class: ['mj-edge-score', 'is-delta', s.delta > 0 ? 'is-up' : s.delta < 0 ? 'is-down' : null] }, signed(s.delta))
      : h('span', { class: 'mj-edge-score' }, fmt(s.score))));
}

function resultGlyph(m) {
  const k = m.settlement && m.settlement.kind;
  if (k === 'win') return m.settlement.winType === 'tsumo' ? '自摸' : '和';
  if (k === 'exhaustive_draw' || k === 'abortive_draw') return '流局';
  return m.outcome && arr(m.outcome.winners).length ? '和' : '终';
}

function coreEl(m) {
  let label;
  if (m.ended) label = '终局';
  else if (m.phase === 'setup') label = [SETUP_CN[m.setupId] || '开局准备', m.setupId === 'swap_three' ? m.swapDir : ''].filter(Boolean).join(' · ');
  else if (m.claim) label = m.claim.rob ? '抢杠响应' : '鸣牌响应';
  else label = m.roundWindLabel ? `${m.roundWindLabel}风圈` : '牌局';
  const led = m.ended
    ? h('span', { class: 'mj-led is-result' }, resultGlyph(m))
    : h('span', { class: 'mj-led' }, h('small', null, '余'), m.wall != null ? String(m.wall) : '–');
  const ind = [];
  if (m.doraInd.length) {
    ind.push(h('span', { class: 'mj-ind-group' }, h('span', { class: 'mj-ind-k' }, '宝'), m.doraInd.map((t) => tileEl(t, null, { decorative: true }))));
  }
  if (m.ura.length) {
    ind.push(h('span', { class: 'mj-ind-group' }, h('span', { class: 'mj-ind-k' }, '里'), m.ura.map((t) => tileEl(t, null, { decorative: true }))));
  }
  if (m.wildCodes.length) {
    ind.push(h('span', { class: 'mj-ind-group' }, h('span', { class: 'mj-ind-k' }, '癞'), m.wildCodes.map((c) => tileEl(parseTile(c), null, { decorative: true }))));
  }
  if (!ind.length && m.dice.length) {
    ind.push(h('span', { class: 'mj-dice' }, m.dice.map((d) => h('span', { class: 'mj-die', html: diceSVG(d) }))));
  }
  const extra = m.honba > 0 || m.sticks > 0 ? h('span', { class: 'mj-core-sub' }, `本场 ${m.honba} · 供托 ${m.sticks}`) : null;
  return h('div', { class: 'mj-core', 'aria-hidden': 'true' },
    h('span', { class: 'mj-core-label' }, label),
    led,
    ind.length ? h('span', { class: 'mj-ind' }, ind) : null,
    extra);
}

function plaqueAria(m) {
  const parts = [];
  if (m.roundWindLabel) parts.push(`圈风 ${m.roundWindLabel}`);
  if (m.wall != null) parts.push(`余牌 ${m.wall} 张`);
  if (m.doraInd.length) parts.push(`宝牌指示 ${m.doraInd.map((t) => t.label).join('、')}`);
  if (m.doraCodes.size) parts.push(`宝牌 ${[...m.doraCodes].map((c) => tileLabel(c)).join('、')}`);
  if (m.ura.length) parts.push(`里宝牌指示 ${m.ura.map((t) => t.label).join('、')}`);
  if (m.wildCodes.length) parts.push(`癞子 ${m.wildCodes.map((c) => tileLabel(c)).join('、')}`);
  if (m.honba || m.sticks) parts.push(`本场 ${m.honba}，供托 ${m.sticks}`);
  if (m.dice.length) parts.push(`骰子 ${m.dice.join('、')}`);
  if (m.phase === 'setup' && m.swapDir) parts.push(`换牌方向 ${m.swapDir}`);
  return parts.join('，') || '中控面板';
}

function tableEl(m, st) {
  const stamps = [];
  for (const stItem of m.stamps) {
    const seat = m.seats.find((s) => s.seat === stItem.seat);
    if (!seat) continue;
    stamps.push(h('span', { class: ['mj-stamp', `mj-at-${seat.rel % 4}`, stItem.win && 'is-win', m.freshStamp && 'is-fresh'], 'aria-hidden': 'true' }, stItem.text));
  }
  const ordered = m.seats.slice().sort((a, b) => a.rel - b.rel);
  return h('div', {
    class: 'mj-table',
    role: 'group',
    'aria-label': `${m.title}牌桌，${PHASE_CN[m.phase] || '对局中'}${m.wall != null ? `，余牌 ${m.wall} 张` : ''}`,
  },
  h('div', { class: 'mj-felt', 'aria-hidden': 'true' }),
  ordered.map((s) => seatLayer(s, m, st)),
  h('div', { class: 'mj-plaque', role: 'group', 'aria-label': plaqueAria(m) }, ordered.map((s) => edgeEl(s, m)), coreEl(m)),
  stamps);
}

/* ------------------------------------------------------------------ 渲染：手牌托盘 */

function actableIds(m) {
  const ids = [];
  for (const t of [...m.hand, m.drawn]) if (t && t.id != null && m.acts.byTile.has(t.id)) ids.push(t.id);
  return ids;
}

function verbOf(entry) {
  if (!entry || !entry.primary) return '打出';
  return entry.primary === entry.swap ? '选出换牌' : entry.primary === entry.riichi ? '立直打出' : '打出';
}

function applySameCodeHighlight(root, code, m) {
  if (!root || !root.querySelectorAll) return;
  for (const el of root.querySelectorAll('.mj-tile.is-same-code')) el.classList.remove('is-same-code');
  const chip = root.querySelector('.mj-seen-chip');
  if (!code) {
    if (chip) chip.hidden = true;
    return;
  }
  for (const el of root.querySelectorAll(`.mj-tile[data-code="${code}"]`)) el.classList.add('is-same-code');
  if (chip && m && m.visibleCounts) {
    const seen = m.visibleCounts.get(code) || 0;
    const left = Math.max(0, 4 - seen);
    chip.textContent = `${tileLabel(code)} · 已现 ${seen}/4（余 ${left}）`;
    chip.hidden = false;
  }
}

function handTileEl(t, m, ctx, st, live, isDrawn, focusId) {
  const entry = t.id != null ? m.acts.byTile.get(t.id) : null;
  const sel = Boolean(entry && st.mjSel === t.id);
  const voidSuit = m.me && m.me.voidSuit;
  const node = tileEl(t, m, { decorative: Boolean(live && entry), marks: true, voidSuit, note: isDrawn ? '刚摸到' : null });
  const waits = st.mjTenpaiHint !== false && m.tenpaiByTile ? m.tenpaiByTile.get(t.id) : null;
  const marks = [];
  if (entry && entry.riichi) marks.push(h('span', { class: 'mj-flag mj-flag-riichi', 'aria-hidden': 'true' }, '立'));
  else if (waits && waits.length) marks.push(h('span', { class: 'mj-flag mj-flag-tenpai', 'aria-hidden': 'true' }, '听'));
  if (entry && entry.kakan) marks.push(h('span', { class: 'mj-flag mj-flag-kong', 'aria-hidden': 'true' }, '杠'));
  if (m.receivedIds.has(t.id)) marks.push(h('span', { class: 'mj-flag mj-flag-recv', 'aria-hidden': 'true' }, '换'));
  const cls = ['mj-htile', isDrawn && 'is-drawn', entry && 'is-legal', m.acts.byTile.size && !entry && 'is-dim', sel && 'is-sel', m.receivedIds.has(t.id) && 'is-recv'];
  const hoverProps = {
    onMouseenter: () => applySameCodeHighlight(st.mjEl, t.code, m),
    onMouseleave: () => {
      const selTile = st.mjSel != null ? [...m.hand, m.drawn].find((x) => x && x.id === st.mjSel) : null;
      applySameCodeHighlight(st.mjEl, selTile ? selTile.code : null, m);
    },
  };
  if (!live || !entry) return h('span', { class: cls, ...hoverProps }, node, marks);
  const verb = verbOf(entry);
  const extras = [entry.riichi && '可立直', waits && waits.length && `可听 ${waits.length} 门`, entry.kakan && '可补杠', isDrawn && '刚摸到', m.receivedIds.has(t.id) && '换入牌',
    m.doraCodes.has(t.code) && '宝牌', m.wild.has(t.code) && '癞子', voidSuit && t.suit === voidSuit && '缺门'].filter(Boolean);
  return h('button', {
    type: 'button',
    class: cls,
    'data-tile-id': t.id,
    'aria-pressed': sel ? 'true' : 'false',
    'aria-label': `${t.label}${extras.length ? `（${extras.join('，')}）` : ''}，${sel ? `已选中，再按一次${verb}` : `可${verb}`}`,
    tabindex: focusId === t.id ? 0 : -1,
    disabled: Boolean(ctx.busy),
    onClick: () => onTile(st, t.id),
    onFocus: () => applySameCodeHighlight(st.mjEl, t.code, m),
    ...hoverProps,
  }, node, marks);
}

function rackEl(m, ctx, st) {
  if (m.mySeat == null) return null;
  const live = isLive(ctx);
  const ids = actableIds(m);
  const focusId = st.mjSel != null && ids.includes(st.mjSel) ? st.mjSel : ids.length ? (m.drawn && ids.includes(m.drawn.id) ? m.drawn.id : ids[0]) : null;
  const tiles = m.hand.map((t) => handTileEl(t, m, ctx, st, live, false, focusId));
  if (m.drawn && !m.drawn.hidden) tiles.push(handTileEl(m.drawn, m, ctx, st, live, true, focusId));
  const me = m.me;
  const status = me ? seatStatus(me, m).filter((x) => x !== '行动中' && x !== '待响应') : [];
  const count = m.hand.length + (m.drawn ? 1 : 0);
  const selTile = st.mjSel != null ? [...m.hand, m.drawn].find((x) => x && x.id === st.mjSel) : null;
  const hintOn = st.mjTenpaiHint !== false;
  const selWaits = hintOn && selTile && m.tenpaiByTile ? m.tenpaiByTile.get(selTile.id) : null;
  const seenText = selTile && m.visibleCounts
    ? `${selTile.label} · 已现 ${m.visibleCounts.get(selTile.code) || 0}/4（余 ${Math.max(0, 4 - (m.visibleCounts.get(selTile.code) || 0))}）`
    : '';
  const tools = h('span', { class: 'mj-rack-tools' },
    h('span', { class: 'mj-seen-chip', hidden: !seenText }, seenText),
    !m.ended && live ? h('button', {
      type: 'button',
      class: ['mj-hint-toggle', hintOn && 'is-on'],
      'aria-pressed': hintOn ? 'true' : 'false',
      onClick: () => { st.mjTenpaiHint = !hintOn; rerender(st); },
    }, hintOn ? '听牌提示：开' : '听牌提示：关') : null);
  const cap = h('div', { class: 'mj-rack-cap' },
    h('span', { class: 'mj-rack-who' },
      me && me.wind ? h('b', { class: 'mj-rack-wind', style: seatStyle(me.seat) }, WIND_FACE[me.wind]) : null,
      `${me && me.windLabel ? `${me.windLabel}家 · ` : ''}你的手牌 ${count} 张`),
    status.length ? h('span', { class: 'mj-rack-st' }, status.join(' · ')) : null,
    m.receipt && arr(m.receipt.received).length ? h('span', { class: 'mj-rack-recv' },
      `换入（来自${seatName(ctx.snapshot, m.receipt.fromSeat)}）`,
      h('span', { class: 'mj-mini', role: 'img', 'aria-label': arr(m.receipt.received).map((t) => parseTile(t)?.label).filter(Boolean).join('、') },
        arr(m.receipt.received).map(parseTile).filter(Boolean).map((t) => tileEl(t, m, { decorative: true })))) : null,
    tools);
  const waitsBar = selWaits && selWaits.length ? h('div', { class: 'mj-waits-bar', role: 'status' },
    h('strong', null, `打出 ${selTile.label} 听 ${selWaits.length} 门：`),
    selWaits.slice(0, 12).map((code) => {
      const left = Math.max(0, 4 - ((m.visibleCounts && m.visibleCounts.get(code)) || 0));
      return h('span', { class: 'mj-wait-item' },
        tileEl(parseTile(code), m, { decorative: true }),
        h('span', null, tileLabel(code)),
        h('span', { class: 'mj-wait-left' }, `余${left}`));
    })) : null;
  const tray = m.pendingSwap.length ? h('div', { class: 'mj-swaptray' },
    h('span', null, `待换出 ${m.pendingSwap.length}/3`),
    h('span', { class: 'mj-mini', role: 'img', 'aria-label': m.pendingSwap.map((t) => t.label).join('、') },
      m.pendingSwap.map((t) => tileEl(t, m, { decorative: true })))) : null;
  const acting = live && ids.length > 0;
  return h('div', {
    class: ['mj-rack', acting && 'is-acting'],
    role: 'group',
    'aria-label': acting ? '你的手牌：高亮的牌可选，← → 切换，回车或再点一次确认' : '你的手牌',
    style: me ? seatStyle(me.seat) : null,
  }, cap, h('div', { class: 'mj-hand' }, tiles.length ? tiles : h('span', { class: 'mj-hand-empty' }, '暂无手牌')), waitsBar, tray);
}

/* ------------------------------------------------------------------ 渲染：结算 */

function detailLines(details) {
  if (!isObj(details)) return [];
  const out = [];
  const seen = new Set();
  const pushLine = (s) => {
    if (!s || seen.has(s)) return;
    seen.add(s);
    out.push(s);
  };
  const hasPatternLabels = Array.isArray(details.patternLabels) && details.patternLabels.length > 0;
  for (const [k, val] of Object.entries(details)) {
    if (SKIP_DETAIL_KEYS.has(k)) continue;
    if (k === 'patterns' && hasPatternLabels) continue;
    if (k === 'pairCodes258' && Array.isArray(val) && val.length) {
      pushLine(`258将：${val.map((c) => tileLabel(c)).join('、')}`);
      continue;
    }
    if (Array.isArray(val) && val.length && val.every((x) => typeof x === 'string' || (isObj(x) && (typeof x.name === 'string' || typeof x.label === 'string')))) {
      for (const x of val) {
        if (typeof x === 'string') {
          if (TILE_RE.test(x)) pushLine(tileLabel(x));
          else pushLine(PATTERN_CN[x] || x);
        } else {
          const amt = x.han ?? x.fan ?? x.value ?? x.points;
          pushLine([x.name ?? x.label, typeof amt === 'number' ? `${amt}${x.han != null ? ' 番' : x.fan != null ? ' 番' : ''}` : null].filter(Boolean).join(' '));
        }
      }
    } else if (NUM_KEY_CN[k] && typeof val === 'number' && Number.isFinite(val)) {
      pushLine(`${fmt(val)} ${NUM_KEY_CN[k]}`);
    }
  }
  return out.slice(0, 18);
}

function extractBirdCards(m) {
  const s = m.settlement;
  const bd = isObj(s && s.breakdown) ? s.breakdown : null;
  if (!bd) return null;
  // 湖南麻将：winners[].birdEvaluations 含每张鸟牌及中鸟状态
  const hunanWin = arr(bd.winners).find((w) => isObj(w) && Array.isArray(w.birdEvaluations) && w.birdEvaluations.length);
  if (hunanWin) {
    const cards = hunanWin.birdEvaluations.map((ev) => {
      const tile = parseTile(ev.tile || ev);
      if (!tile) return null;
      return { tile, hit: Boolean(ev.hit || ev.isHit), tag: ev.hit || ev.isHit ? '中鸟' : '未中' };
    }).filter(Boolean);
    if (cards.length) return { label: `抓鸟（${cards.length}中${cards.filter((c) => c.hit).length}）`, cards };
  }
  // 长沙麻将：breakdown.birds = [{ tile, is159, targetSeat }]
  if (Array.isArray(bd.birds) && bd.birds.length) {
    const rule159 = bd.birdRule === '159';
    const winnerSet = new Set(arr(s.winners));
    const cards = bd.birds.map((b) => {
      const tile = parseTile(isObj(b) && b.tile ? b.tile : b);
      if (!tile) return null;
      const hit = isObj(b)
        ? (rule159 ? Boolean(b.is159) : (winnerSet.has(b.targetSeat) || b.targetSeat === bd.fromSeat))
        : false;
      const tag = hit ? '中鸟' : (isObj(b) && Number.isInteger(b.targetSeat) ? `${b.targetSeat + 1}号位` : '未中');
      return { tile, hit, tag };
    }).filter(Boolean);
    if (cards.length) return { label: `扎鸟（${cards.length}张）`, cards };
  }
  return null;
}

function tileLists(node, key = '', depth = 0, out = []) {
  if (node == null || typeof node !== 'object' || depth > 3 || out.length >= 4) return out;
  if (Array.isArray(node)) {
    if (TILE_KEY_CN[key] && node.length) {
      const tiles = node.map((x) => parseTile(isObj(x) && x.tile ? x.tile : x));
      if (tiles.every(Boolean)) out.push({ label: TILE_KEY_CN[key], tiles });
    }
    return out;
  }
  for (const [k, val] of Object.entries(node)) tileLists(val, k, depth + 1, out);
  return out;
}

function resultEl(m) {
  if (!m.ended) return null;
  const s = m.settlement || {};
  const bd = isObj(s.breakdown) ? s.breakdown : null;
  let head = '本局结束';
  if (s.kind === 'win') head = s.winType === 'tsumo' ? '自摸和牌' : s.winType === 'rob_kong' ? '抢杠胡' : '荣和';
  else if (s.kind === 'exhaustive_draw') head = '荒牌流局';
  else if (s.kind === 'abortive_draw') head = '中途流局';
  const winTile = parseTile(s.winTile);
  const rows = m.seats.slice().sort((a, b) => a.seat - b.seat).map((seat) => {
    const tags = [];
    if (seat.won) tags.push(seat.winRecord && seat.winRecord.winType === 'tsumo' ? '自摸' : '和牌');
    if (s.kind === 'win' && s.winType !== 'tsumo' && s.fromSeat === seat.seat) tags.push('放铳');
    if (seat.tenpai != null && !seat.won) tags.push(seat.tenpai ? '听牌' : '未听');
    if (seat.riichi) tags.push('立直');
    if (seat.voidSuit) tags.push(`缺${SUIT_CN[seat.voidSuit]}`);
    if (bd && Array.isArray(bd.baseDeltas) && Array.isArray(bd.birdDeltas)) {
      const baseD = bd.baseDeltas[seat.seat];
      const birdD = bd.birdDeltas[seat.seat];
      if (baseD || birdD) tags.push(`牌型 ${signed(baseD)} · 扎鸟 ${signed(birdD)}`);
    }
    return h('li', { class: ['mj-res-row', seat.won && 'is-win', seat.isMe && 'is-me'], style: seatStyle(seat.seat) },
      h('b', { class: 'mj-res-wind', 'aria-hidden': 'true' }, WIND_FACE[seat.wind] || String(seat.number)),
      h('span', { class: 'mj-res-name' }, seat.name, seat.isDealer ? '（庄）' : ''),
      h('span', { class: ['mj-res-delta', seat.delta > 0 && 'is-up', seat.delta < 0 && 'is-down'] }, seat.delta != null ? signed(seat.delta) : '–'),
      h('span', { class: 'mj-res-score' }, fmt(seat.score)),
      h('span', { class: 'mj-res-tags' }, tags.join(' · ')));
  });
  const details = [];
  for (const seat of m.seats) {
    if (!seat.winRecord) continue;
    const lines = [...arr(seat.winRecord.shapes).map((x) => SHAPE_CN[x]).filter(Boolean), ...detailLines(seat.winRecord.details)];
    const wInfo = bd && Array.isArray(bd.winners) ? bd.winners.find((w) => isObj(w) && w.seat === seat.seat) : null;
    if (wInfo && typeof wInfo.handUnitScore === 'number') {
      lines.push(`胡分 ${wInfo.handUnitScore}/家${wInfo.birdBonusPerPayer ? ` + 鸟分 ${wInfo.birdBonusPerPayer}/家` : ''}`);
    }
    if (lines.length) details.push(h('li', null, h('b', null, `${seat.name}：`), lines.join(' · ')));
  }
  const hist = arr(s.winHistory).length > 1 ? h('ol', { class: 'mj-res-hist', 'aria-label': '和牌记录' },
    s.winHistory.filter(isObj).map((w) => {
      const t = parseTile(w.winTile);
      return h('li', null, t ? tileEl(t, m, {}) : null, h('span', null, typeof w.reason === 'string' ? w.reason : ''));
    })) : null;
  const birds = extractBirdCards(m);
  const birdsEl = birds ? h('div', { class: 'mj-birds-box' },
    h('strong', null, birds.label),
    birds.cards.map((c) => h('span', { class: ['mj-bird-card', c.hit && 'is-hit'] },
      tileEl(c.tile, m, { decorative: true }),
      h('span', { class: 'mj-bird-tag' }, c.tag)))) : null;
  const lists = birdsEl ? [] : tileLists(s.breakdown).map((x) => h('p', { class: 'mj-res-tiles' }, h('span', null, x.label),
    h('span', { class: 'mj-mini' }, x.tiles.map((t) => tileEl(t, m, {})))));
  return h('section', { class: 'mj-result', 'aria-label': '本局结算' },
    h('h3', { class: 'mj-res-h' }, head, winTile ? h('span', { class: 'mj-res-win' }, tileEl(winTile, m, {})) : null),
    m.reason ? h('p', { class: 'mj-res-reason' }, m.reason) : null,
    h('ol', { class: 'mj-res-rows' }, rows),
    details.length ? h('ul', { class: 'mj-res-detail' }, details) : null,
    birdsEl,
    hist,
    lists);
}

/* ------------------------------------------------------------------ 交互 */

function rerender(st) {
  if (!st.mjEl || !st.mjCtx) return;
  render(st.mjEl, st.mjCtx);
  if (st.mjDockEl && st.mjDockEl.isConnected !== false) dock(st.mjDockEl, st.mjCtx);
}

function announce(st, text) {
  if (st.mjLive) st.mjLive.textContent = text;
}

function onTile(st, tileId) {
  const ctx = st.mjCtx;
  const m = st.mj;
  if (!ctx || !m || ctx.busy || !isLive(ctx)) return;
  const entry = m.acts.byTile.get(tileId);
  if (!entry) return;
  if (st.mjSel === tileId) {
    st.mjSel = null;
    ctx.act(entry.primary.id);
    return;
  }
  st.mjSel = tileId;
  st.mjWantFocus = true;
  rerender(st);
  const t = [...m.hand, m.drawn].find((x) => x && x.id === tileId);
  announce(st, `已选 ${t ? t.label : ''}，再按一次${verbOf(entry)}`);
}

function moveSel(st, dir) {
  const m = st.mj;
  if (!m) return;
  const ids = actableIds(m);
  if (!ids.length) return;
  let i = ids.indexOf(st.mjSel);
  if (i < 0) i = dir > 0 ? (m.drawn && ids.includes(m.drawn.id) ? ids.indexOf(m.drawn.id) : 0) : ids.length - 1;
  else i = (i + dir + ids.length) % ids.length;
  st.mjSel = ids[i];
  st.mjWantFocus = true;
  rerender(st);
  const t = [...m.hand, m.drawn].find((x) => x && x.id === st.mjSel);
  announce(st, `已选 ${t ? t.label : ''}，回车${verbOf(m.acts.byTile.get(st.mjSel))}`);
}

/* ------------------------------------------------------------------ 对外：render / dock / onKey */

export function render(el, ctx) {
  const st = stateOf(ctx);
  const m = buildModel(ctx.view, ctx.snapshot, ctx.legal, ctx.meta);
  st.mj = m;
  st.mjEl = el;
  st.mjCtx = ctx;
  if (!m) {
    const msg = ctx.view && typeof ctx.view.message === 'string' ? ctx.view.message : '等待牌局数据…';
    el.replaceChildren(h('div', { class: 'mj mj-empty' }, h('p', { class: 'mj-empty-msg' }, msg)));
    return;
  }
  m.visibleCounts = countVisibleCopies(m);
  m.tenpaiByTile = computeDiscardWaitsMap(m);
  if (st.mjSel != null && !m.acts.byTile.has(st.mjSel)) st.mjSel = null;
  // 整桌每次快照都会重建，入场动画只给新出现的弃牌与印章，避免重复播放
  m.freshLast = Boolean(m.lastKey && m.lastKey !== st.mjLastKey);
  m.freshStamp = Boolean(m.stampKey && m.stampKey !== st.mjStampKey);
  st.mjLastKey = m.lastKey;
  st.mjStampKey = m.stampKey;
  const live = isLive(ctx);
  const active = typeof document !== 'undefined' ? document.activeElement : null;
  const rackHadFocus = Boolean(active && el.contains && el.contains(active) && active.closest && active.closest('.mj-rack'));

  const phaseText = m.phase === 'setup' ? SETUP_CN[m.setupId] || PHASE_CN.setup : PHASE_CN[m.phase] || '';
  const ruleBadge = VARIANT_RULE_BADGE[m.gameId];
  const head = h('div', { class: 'mj-head' },
    h('strong', { class: 'mj-title' }, m.title),
    ruleBadge ? h('span', { class: 'mj-rule-badge' }, ruleBadge) : null,
    m.deadWall > 0 ? h('span', { class: 'mj-deadwall-chip' }, `王牌 ${m.deadWall}`) : null,
    m.me && m.me.furiten ? h('span', { class: 'mj-alert-badge' }, '振听 · 仅可自摸') : null,
    phaseText ? h('span', { class: 'mj-phase' }, phaseText) : null,
    m.message && !m.ended ? h('span', { class: 'mj-msg' }, m.message) : null);

  const root = h('div', {
    class: ['mj', m.gameId && `mj-v-${m.gameId}`, m.ended && 'is-ended', live && m.acts.byTile.size && 'is-acting', isCapture() && 'is-capture'],
    'data-variant': m.gameId || null,
    'data-phase': m.phase || null,
  }, h('div', { class: 'mj-stage' }, head, tableEl(m, st), rackEl(m, ctx, st), resultEl(m)));

  el.replaceChildren(root);
  if (st.mjSel != null) {
    const selTile = [...m.hand, m.drawn].find((x) => x && x.id === st.mjSel);
    if (selTile) applySameCodeHighlight(el, selTile.code, m);
  }
  if ((rackHadFocus || st.mjWantFocus) && live && !isCapture()) {
    st.mjWantFocus = false;
    const target = (st.mjSel != null && root.querySelector(`[data-tile-id="${st.mjSel}"]`)) || root.querySelector('.mj-hand [tabindex="0"]');
    if (target && typeof target.focus === 'function') target.focus({ preventScroll: true });
  } else {
    st.mjWantFocus = false;
  }
}

function suitCounts(m) {
  const c = { m: 0, p: 0, s: 0 };
  for (const t of [...m.hand, m.drawn]) if (t && c[t.suit] != null) c[t.suit] += 1;
  return c;
}

function actButton(a, ctx, o = {}) {
  const base = labelOf(a);
  const label = o.label || base;
  const live = isLive(ctx);
  const keyText = o.kbd || (o.key ? o.key.toUpperCase() : o.hotkey || null);
  return h('button', {
    type: 'button',
    class: ['btn', 'act', 'mj-act', o.primary && 'btn-primary', o.tone && `mj-tone-${o.tone}`],
    'data-action-id': String(a.id),
    'data-hotkey': o.hotkey || null,
    'data-key': o.key || null,
    'aria-keyshortcuts': o.key ? o.key.toUpperCase() : o.hotkey || null,
    'aria-label': label !== base ? `${label}（${base}）` : null,
    title: base || null,
    disabled: Boolean(ctx.busy || a.disabled || !live),
    onClick: () => {
      if (!isLive(ctx) || ctx.busy) return;
      const st = stateOf(ctx);
      st.mjSel = null;
      ctx.act(a.id);
    },
  },
  keyText ? h('kbd', { 'aria-hidden': 'true' }, keyText) : null,
  h('span', { class: 'act-label' }, label),
  o.tiles && o.tiles.length ? h('span', { class: 'mj-mini', 'aria-hidden': 'true' },
    o.tiles.map((t) => tileEl(t.tile || t, null, { decorative: true, cls: t.called ? 'is-called' : null }))) : null,
  o.sub ? h('span', { class: 'act-reason' }, o.sub) : null);
}

function allActionsDetails(ctx, legal) {
  const live = isLive(ctx);
  const sel = h('select', {
    class: 'input action-select',
    size: Math.min(8, Math.max(3, legal.length)),
    'aria-label': `全部合法动作（${legal.length} 个）`,
  }, legal.map((a) => h('option', { value: String(a.id) }, labelOf(a))));
  const run = () => {
    if (!live || ctx.busy || !sel.value) return;
    const a = legal.find((x) => String(x.id) === sel.value);
    if (a) ctx.act(a.id);
  };
  sel.addEventListener('dblclick', run);
  sel.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); run(); } });
  return h('details', { class: 'all-actions mj-all' },
    h('summary', null, `全部合法动作（${legal.length}）`),
    h('div', { class: 'action-list' }, sel,
      h('button', { type: 'button', class: 'btn btn-quiet', disabled: Boolean(ctx.busy || !live), onClick: run }, '执行所选动作')));
}

function waitingFor(ctx, m) {
  if (m.ended) return `本局已结束${m.reason ? `：${m.reason}` : ''}`;
  if (m.phase === 'setup') return m.message || '等待其他玩家完成开局准备…';
  if (m.phase === 'claim_window' || m.phase === 'rob_kong_window') return m.message || '等待他家响应…';
  const t = ctx.snapshot && Number.isInteger(ctx.snapshot.turn) ? ctx.snapshot.turn : m.turnSeat;
  if (Number.isInteger(t)) return `等待 ${seatName(ctx.snapshot, t)} 行动…`;
  return m.message || '等待对局推进…';
}

export function waitingText(ctx) {
  const m = ctx && ctx.state && ctx.state.mj;
  if (m) return waitingFor(ctx, m);
  const snap = (ctx && ctx.snapshot) || {};
  if (snap.outcome) return '对局已结束';
  if (Number.isInteger(snap.turn)) return `等待 ${seatName(snap, snap.turn)} 行动…`;
  return '等待对局推进…';
}

export function dock(el, ctx) {
  const st = stateOf(ctx);
  st.mjDockEl = el;
  const m = st.mj;
  const legal = arr(ctx.legal).filter((a) => a && a.id != null);
  const wrap = h('div', { class: 'mj-dock' });
  el.replaceChildren(wrap);
  const live = h('p', { class: ['dock-note', 'mj-dock-note', 'mj-live'], 'aria-live': 'polite' });
  st.mjLive = live;

  if (!m) {
    live.textContent = waitingText(ctx);
    wrap.append(live);
    if (legal.length) {
      wrap.append(h('div', { class: ['action-row', 'mj-acts'] }, legal.slice(0, 9).map((a, i) => actButton(a, ctx, { hotkey: String(i + 1) }))));
      wrap.append(allActionsDetails(ctx, legal));
    }
    return;
  }
  if (!legal.length) {
    live.textContent = waitingFor(ctx, m);
    wrap.append(live);
    return;
  }

  const A = m.acts;
  const used = new Set();
  let hk = 0;
  const hot = () => (hk < 9 ? String(++hk) : null);
  const btn = (a, o = {}) => {
    used.add(String(a.id));
    return actButton(a, ctx, { hotkey: hot(), ...o });
  };
  const rows = [];
  const keys = [];

  // 定缺
  if (A.voids.length) {
    const counts = suitCounts(m);
    live.textContent = '定缺：选择本局不要的一门花色。打完该门之前不能和牌，其他玩家在全部定缺后才看到你的选择。';
    rows.push(A.voids.map((a) => {
      const suit = typeof a.suit === 'string' ? a.suit : String(a.id).split(':')[1];
      return btn(a, { label: `缺${SUIT_CN[suit] || suit}`, sub: SUIT_CN[suit] ? `手中 ${counts[suit]} 张` : null });
    }));
  }

  // 吃碰杠和响应（含抢杠）
  if (A.claimish) {
    const c = m.claim;
    if (c) {
      const fromName = Number.isInteger(c.from) ? seatName(ctx.snapshot, c.from) : '对手';
      wrap.append(h('p', { class: ['dock-note', 'mj-claim-lead'] },
        h('span', null, `${fromName}${c.rob ? '加杠' : '打出'}`),
        h('span', { class: 'mj-mini mj-mini-lg', role: 'img', 'aria-label': c.tile.label }, tileEl(c.tile, m, { decorative: true })),
        h('span', null, c.tile.label)));
    }
    live.textContent = '请选择响应；不需要时选「过」。';
    const row = [];
    const ct = c ? c.tile : null;
    A.wins.forEach((a, i) => row.push(btn(a, { label: c && c.rob ? '抢杠胡' : '和', key: i === 0 ? 'h' : null, tone: 'win', tiles: ct ? [ct] : null })));
    A.kongs.forEach((a, i) => {
      const code = a.code || (ct && ct.code);
      const t = parseTile(code);
      row.push(btn(a, { label: '杠', key: i === 0 ? 'k' : null, tone: 'claim', tiles: t ? [t, t, t, t] : null }));
    });
    A.pongs.forEach((a, i) => {
      const t = parseTile(a.code || (ct && ct.code));
      row.push(btn(a, { label: /赤/.test(labelOf(a)) ? '碰（含赤）' : '碰', key: i === 0 ? 'p' : null, tone: 'claim', tiles: t ? [t, t, t] : null }));
    });
    A.chows.forEach((a, i) => {
      const seq = arr(a.sequenceCodes).map((code) => ({ tile: parseTile(code), called: code === a.code })).filter((x) => x.tile);
      row.push(btn(a, { label: '吃', key: i === 0 ? 'c' : null, tone: 'claim', tiles: seq }));
    });
    A.extras.forEach((a) => row.push(btn(a)));
    if (A.pass) row.push(btn(A.pass, { label: '过', key: 'g', tone: 'pass' }));
    rows.push(row);
    keys.push('H 和', 'K 杠', 'P 碰', 'C 吃', 'G 过');
  }

  // 换三张
  if (A.swaps.length) {
    const picked = Number.isInteger(A.swaps[0].pickedCount) ? A.swaps[0].pickedCount : m.pendingSwap.length;
    const entry = st.mjSel != null ? A.byTile.get(st.mjSel) : null;
    const t = entry ? [...m.hand, m.drawn].find((x) => x && x.id === st.mjSel) : null;
    live.textContent = t
      ? `已选 ${t.label}，再点一次或按回车换出（已选 ${picked}/3）`
      : `换三张：已选 ${picked}/3${m.swapDir ? ` · ${m.swapDir}` : ''}。只能选同一花色，点选高亮的手牌，再点一次确认，或一键选出同门最弱 3 张。`;
    const swapRow = [];
    if (entry && entry.swap && t) swapRow.push(btn(entry.swap, { label: `换出 ${t.label}`, kbd: '回车', primary: true, tiles: [t] }));
    if (picked < 3) {
      const bySuit = new Map();
      for (const a of A.swaps) {
        const tileObj = a.tile && parseTile(a.tile);
        const suit = a.suit || (tileObj && tileObj.suit);
        if (!suit) continue;
        if (!bySuit.has(suit)) bySuit.set(suit, []);
        bySuit.get(suit).push(a);
      }
      const need = 3 - picked;
      for (const [suit, list] of bySuit) {
        if (list.length < need) continue;
        // 挑边张孤张优先（1、9、2、8）
        const ranked = list.slice().sort((x, y) => {
          const rx = (x.tile && Number(x.tile.rank || x.tile.code?.[0])) || 5;
          const ry = (y.tile && Number(y.tile.rank || y.tile.code?.[0])) || 5;
          return Math.abs(ry - 5) - Math.abs(rx - 5);
        });
        const chosen = ranked.slice(0, need);
        swapRow.push(h('button', {
          type: 'button',
          class: 'btn btn-quiet mj-act',
          'data-swap-suit': suit,
          disabled: Boolean(ctx.busy || !isLive(ctx)),
          onClick: async () => {
            if (!isLive(ctx) || ctx.busy) return;
            st.mjSel = null;
            for (const item of chosen) {
              await ctx.act(item.id);
            }
          },
        }, `一键换出 ${need} 张${SUIT_CN[suit] || suit}`));
      }
    }
    if (swapRow.length) rows.push(swapRow);
    for (const a of A.swaps) used.add(String(a.id));
  }

  // 本家出牌回合
  if (A.discards.length || A.riichi.length) {
    const entry = st.mjSel != null ? A.byTile.get(st.mjSel) : null;
    const t = entry ? [...m.hand, m.drawn].find((x) => x && x.id === st.mjSel) : null;
    const row = [];
    if (entry && t && entry.discard) {
      row.push(btn(entry.discard, { label: `打出 ${t.label}${entry.discard.isTsumogiri ? '（摸切）' : ''}`, kbd: '回车', primary: true, tiles: [t] }));
    }
    if (entry && t && entry.riichi) {
      const waits = arr(entry.riichi.waits).map((c) => tileLabel(c)).join('、');
      row.push(btn(entry.riichi, { label: `立直 打出 ${t.label}`, key: 'r', tone: 'riichi', sub: waits ? `听 ${waits}` : null }));
    }
    A.wins.forEach((a, i) => {
      if (A.claimish) return;
      row.push(btn(a, { label: String(a.id) === 'tsumo' || a.type === 'tsumo' ? '自摸' : '和', key: i === 0 ? 'h' : null, tone: 'win', tiles: a.tile ? [parseTile(a.tile)].filter(Boolean) : null }));
    });
    A.kongs.forEach((a, i) => {
      if (A.claimish) return;
      const tt = parseTile(a.code || (a.tile && a.tile.code));
      const isAn = a.type === 'ankan' || String(a.id).startsWith('ankan:');
      row.push(btn(a, { label: isAn ? '暗杠' : '补杠', key: i === 0 ? 'k' : null, tone: 'claim', tiles: tt ? (isAn ? [tt, tt, tt, tt] : [tt]) : null }));
    });
    if (!A.claimish) A.extras.forEach((a) => row.push(btn(a)));
    if (row.length) rows.push(row);
    for (const a of A.discards) used.add(String(a.id));
    for (const a of A.riichi) used.add(String(a.id));
    const riichiTip = A.riichi.length && !(entry && entry.riichi) ? `可立直：带「立」标记的 ${A.riichi.length} 张牌。` : '';
    live.textContent = t
      ? `已选 ${t.label}，再点一次或按回车打出。${riichiTip}`
      : `点选高亮的手牌，再点一次打出；也可用 ← → 选择、回车确认。${riichiTip}`;
    keys.push('← → 选牌', '回车 打出', 'Esc 取消');
    if (A.riichi.length) keys.push('R 立直');
    if (A.wins.length && !A.claimish) keys.push('H 自摸');
    if (A.kongs.length && !A.claimish) keys.push('K 杠');
  }

  // 其他尚未出现在行动区的合法动作（例如起手胡、九种九牌、海底等变体动作）
  const rest = legal.filter((a) => !used.has(String(a.id)));
  if (rest.length && rest.length <= 9) rows.push(rest.map((a) => btn(a)));

  wrap.prepend(live);
  for (const r of rows) if (r.length) wrap.append(h('div', { class: ['action-row', 'mj-acts'] }, r));
  wrap.append(allActionsDetails(ctx, legal));
  if (keys.length) wrap.append(h('p', { class: ['dock-hint', 'mj-keys'] }, `快捷键：${keys.join(' · ')}；数字键按按钮顺序。`));
}

export function onKey(e, ctx) {
  const st = ctx && ctx.state;
  const m = st && st.mj;
  if (!m || !isLive(ctx) || !arr(ctx.legal).length || e.altKey || e.ctrlKey || e.metaKey) return false;
  const active = typeof document !== 'undefined' ? document.activeElement : null;
  const inRack = Boolean(active && active.closest && active.closest('.mj-rack'));
  const onControl = Boolean(!inRack && active && active.closest && active.closest('button, a[href], summary, select, input, textarea, [contenteditable="true"]'));
  const k = e.key;
  if ((k === 'ArrowLeft' || k === 'ArrowRight') && m.acts.byTile.size && !onControl) {
    moveSel(st, k === 'ArrowLeft' ? -1 : 1);
    return true;
  }
  if (k === 'Escape' && st.mjSel != null) {
    st.mjSel = null;
    st.mjWantFocus = inRack;
    rerender(st);
    announce(st, '已取消选择');
    return true;
  }
  if ((k === 'Enter' || k === ' ') && !inRack && !onControl && st.mjSel != null) {
    const entry = m.acts.byTile.get(st.mjSel);
    if (entry && !ctx.busy) {
      st.mjSel = null;
      ctx.act(entry.primary.id);
      return true;
    }
    return false;
  }
  const lk = typeof k === 'string' && k.length === 1 ? k.toLowerCase() : '';
  if (lk && 'hkpcgr'.includes(lk) && st.mjDockEl) {
    const b = st.mjDockEl.querySelector(`[data-key="${lk}"]`);
    if (b && !b.disabled) {
      b.click();
      return true;
    }
  }
  return false;
}

export function destroy(st) {
  if (!st) return;
  st.mj = null;
  st.mjEl = null;
  st.mjCtx = null;
  st.mjDockEl = null;
  st.mjLive = null;
  st.mjSel = null;
}
