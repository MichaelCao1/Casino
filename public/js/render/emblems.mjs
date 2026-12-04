// Apple 简约风游戏徽记（统一构图、柔和渐变底色、居中单主体矢量插画）。
// 底色由 CSS 自定义属性驱动：浅色外观用柔和粉彩，深色外观自动压暗到同色相 L≈17–24%，
// 与 #1C1C1E 卡身融为一体（见 styles.css 的 .emblem 规则）。所有花色与棋子均为矢量绘制，
// 不依赖各系统渲染不一致的 Unicode 符号。
import { s } from '../dom.mjs';

let uid = 0;

const SANS = '-apple-system, BlinkMacSystemFont, "SF Pro Text", "Helvetica Neue", Arial, sans-serif';
const CJK = '"PingFang SC", "Songti SC", "Noto Serif SC", "Noto Sans SC", serif';

/** 与主题相关的投影：深色下自动加重，浅色下保持轻柔。 */
const SHADOW = { fill: '#000000', style: 'fill-opacity: var(--emb-shade, 0.16)' };

function hexToHsl(hex) {
  const m = /^#?([\da-f]{2})([\da-f]{2})([\da-f]{2})$/i.exec(hex);
  if (!m) return { h: 0, s: 0, l: 50 };
  const [r, g, b] = [m[1], m[2], m[3]].map((x) => parseInt(x, 16) / 255);
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  let h = 0;
  let sat = 0;
  if (max !== min) {
    const d = max - min;
    sat = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    if (max === r) h = (g - b) / d + (g < b ? 6 : 0);
    else if (max === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
    h *= 60;
  }
  return { h, s: sat * 100, l: l * 100 };
}

/** 由浅色粉彩推导深色底：保留色相，饱和度收敛，明度落在 17–24%。 */
export function darkVariant(hex, lightness) {
  const { h, s: sat } = hexToHsl(hex);
  const ds = Math.min(34, Math.max(8, sat * 0.5));
  return `hsl(${Math.round(h)} ${Math.round(ds)}% ${lightness}%)`;
}

function backdrop(gid, c1, c2) {
  return {
    vars: `--emb-l1:${c1};--emb-l2:${c2};--emb-d1:${darkVariant(c1, 24)};--emb-d2:${darkVariant(c2, 17)}`,
    nodes: [
      s('defs', null,
        s('linearGradient', { id: gid, x1: '0%', y1: '0%', x2: '100%', y2: '100%' },
          s('stop', { offset: '0%', style: `stop-color: var(--emb-1, ${c1})` }),
          s('stop', { offset: '100%', style: `stop-color: var(--emb-2, ${c2})` })),
        s('radialGradient', { id: `${gid}-glow`, cx: '50%', cy: '44%', r: '58%' },
          s('stop', { offset: '0%', style: 'stop-color: #ffffff; stop-opacity: var(--emb-glow, 0.45)' }),
          s('stop', { offset: '100%', style: 'stop-color: #ffffff; stop-opacity: 0' }))),
      s('rect', { x: 0, y: 0, width: 320, height: 200, fill: `url(#${gid})` }),
      s('rect', { x: 0, y: 0, width: 320, height: 200, fill: `url(#${gid}-glow)` }),
    ],
  };
}

/* ---------- 矢量花色 ---------- */

const SUIT_PATHS = {
  heart: 'M0 9C-6 4.2-11 0.2-11-4.4C-11-8.2-8.2-11-5-11C-2.6-11-0.9-9.7 0-7.9C0.9-9.7 2.6-11 5-11C8.2-11 11-8.2 11-4.4C11 0.2 6 4.2 0 9Z',
  spade: 'M0-11C-5.5-6.4-11-2.6-11 2C-11 5.2-8.6 7.6-5.6 7.6C-3.7 7.6-2.1 6.8-1.1 5.4L-3 11H3L1.1 5.4C2.1 6.8 3.7 7.6 5.6 7.6C8.6 7.6 11 5.2 11 2C11-2.6 5.5-6.4 0-11Z',
  diamond: 'M0-11.5C2.6-7.4 5.4-3.6 8.5 0C5.4 3.6 2.6 7.4 0 11.5C-2.6 7.4-5.4 3.6-8.5 0C-5.4-3.6-2.6-7.4 0-11.5Z',
};

function suitShape(suit, x, y, scale, color) {
  const tf = `translate(${x} ${y}) scale(${scale})`;
  if (suit === 'club') {
    return s('g', { transform: tf, fill: color },
      s('circle', { cx: 0, cy: -5.4, r: 5 }),
      s('circle', { cx: -5.6, cy: 2, r: 5 }),
      s('circle', { cx: 5.6, cy: 2, r: 5 }),
      s('path', { d: 'M-1.3 1L-3.4 11H3.4L1.3 1Z' }));
  }
  return s('path', { d: SUIT_PATHS[suit] || SUIT_PATHS.spade, transform: tf, fill: color });
}

function playCard(x, y, rank, suit, color, rot = 0) {
  return s('g', { transform: `translate(${x} ${y}) rotate(${rot})` },
    s('rect', { x: -30, y: -42, width: 60, height: 84, rx: 9, transform: 'translate(2 5)', ...SHADOW }),
    s('rect', { x: -30, y: -42, width: 60, height: 84, rx: 9, fill: '#ffffff', stroke: 'rgba(0,0,0,0.08)', 'stroke-width': 1 }),
    s('text', { x: -21, y: -19, 'font-size': 17, 'font-weight': 700, fill: color, 'font-family': SANS }, rank),
    suitShape(suit, -15.5, -7, 0.42, color),
    suitShape(suit, 1, 13, 1.12, color));
}

function chip(x, y, color, r = 17) {
  return s('g', null,
    s('circle', { cx: x + 1, cy: y + 4, r, ...SHADOW }),
    s('circle', { cx: x, cy: y, r, fill: color }),
    s('circle', { cx: x, cy: y, r: r - 3.5, fill: 'none', stroke: '#ffffff', 'stroke-width': 3.5, 'stroke-dasharray': '5.2 5.2', opacity: 0.9 }),
    s('circle', { cx: x, cy: y, r: r - 8, fill: 'rgba(255,255,255,0.22)' }));
}

/* ---------- 棋子与棋盘 ---------- */

function goStone(cx, cy, color, r = 10.5) {
  return s('g', null,
    s('circle', { cx: cx + 1.2, cy: cy + 2.2, r, ...SHADOW }),
    s('circle', {
      cx, cy, r,
      fill: color === 'b' ? '#1c1c1e' : '#ffffff',
      stroke: color === 'b' ? '#000000' : 'rgba(60,60,67,0.22)',
      'stroke-width': 1,
    }),
    color === 'b'
      ? s('circle', { cx: cx - r * 0.3, cy: cy - r * 0.3, r: r * 0.28, fill: 'rgba(255,255,255,0.22)' })
      : s('circle', { cx: cx - r * 0.3, cy: cy - r * 0.3, r: r * 0.25, fill: 'rgba(255,255,255,0.9)' }));
}

function miniBoard(x0, y0, size, n, { wood = '#e6c289', pad = 12, hoshi = [] } = {}) {
  const step = size / (n - 1);
  const out = [
    s('rect', { x: x0 - pad, y: y0 - pad + 5, width: size + pad * 2, height: size + pad * 2, rx: 14, ...SHADOW }),
    s('rect', { x: x0 - pad, y: y0 - pad, width: size + pad * 2, height: size + pad * 2, rx: 14, fill: wood, stroke: 'rgba(92,58,24,0.22)', 'stroke-width': 1 }),
  ];
  for (let i = 0; i < n; i++) {
    out.push(s('line', { x1: x0, y1: y0 + i * step, x2: x0 + size, y2: y0 + i * step, stroke: 'rgba(74,44,16,0.48)', 'stroke-width': 1 }));
    out.push(s('line', { x1: x0 + i * step, y1: y0, x2: x0 + i * step, y2: y0 + size, stroke: 'rgba(74,44,16,0.48)', 'stroke-width': 1 }));
  }
  for (const [c, r] of hoshi) out.push(s('circle', { cx: x0 + c * step, cy: y0 + r * step, r: 2.6, fill: 'rgba(74,44,16,0.7)' }));
  return out;
}

const KNIGHT = 'M9 42C9 35 14 30.5 18.5 26.5C14.5 27.6 10.6 28.2 8.2 26.4C5.2 24.4 5.2 21.2 7.2 19.2L15.6 9.4L16.6 2.6L21.2 7C29.6 7.8 34.4 15.6 33.6 25.6C33.1 32.4 31.8 37.6 31.6 42Z';

function knight(x, y, scale, fill, stroke) {
  return s('g', { transform: `translate(${x} ${y}) scale(${scale})` },
    s('rect', { x: 4, y: 41, width: 32, height: 7, rx: 3, transform: 'translate(1 3)', ...SHADOW }),
    s('path', { d: KNIGHT, fill, stroke, 'stroke-width': 1.1, 'stroke-linejoin': 'round' }),
    s('rect', { x: 4, y: 40, width: 32, height: 7.5, rx: 3, fill, stroke, 'stroke-width': 1.1 }),
    s('circle', { cx: 16.2, cy: 14.6, r: 1.7, fill: fill === '#ffffff' ? '#1c1c1e' : '#ffffff', opacity: 0.85 }));
}

function pawn(x, y, scale, fill, stroke) {
  return s('g', { transform: `translate(${x} ${y}) scale(${scale})` },
    s('rect', { x: 6, y: 41, width: 28, height: 7, rx: 3, transform: 'translate(1 3)', ...SHADOW }),
    s('path', { d: 'M12.5 41C13.6 33 16.6 27.6 16.8 23H23.2C23.4 27.6 26.4 33 27.5 41Z', fill, stroke, 'stroke-width': 1.1, 'stroke-linejoin': 'round' }),
    s('rect', { x: 12.5, y: 20.5, width: 15, height: 4.5, rx: 2.2, fill, stroke, 'stroke-width': 1.1 }),
    s('circle', { cx: 20, cy: 13.5, r: 7.2, fill, stroke, 'stroke-width': 1.1 }),
    s('rect', { x: 6, y: 40, width: 28, height: 7.5, rx: 3, fill, stroke, 'stroke-width': 1.1 }));
}

/* ---------- 麻将 ---------- */

function mjTile(x, y, top, bottom, color, rot = 0, back = '#2e7d62') {
  return s('g', { transform: `translate(${x} ${y}) rotate(${rot})` },
    s('rect', { x: -21, y: -26, width: 42, height: 58, rx: 7, transform: 'translate(2 6)', ...SHADOW }),
    s('rect', { x: -21, y: -24, width: 42, height: 56, rx: 7, fill: back }),
    s('rect', { x: -21, y: -28, width: 42, height: 56, rx: 7, fill: '#fcfaf5', stroke: 'rgba(60,60,67,0.16)', 'stroke-width': 1 }),
    s('text', {
      x: 0, y: bottom ? -2 : 9,
      'font-size': bottom ? 19 : 24, 'font-weight': 700,
      'text-anchor': 'middle', fill: color,
      'font-family': CJK,
    }, top),
    bottom ? s('text', {
      x: 0, y: 19, 'font-size': 14, 'font-weight': 600,
      'text-anchor': 'middle', fill: color,
      'font-family': CJK,
    }, bottom) : null);
}

function makeMahjong(mark, accentColor, c1, c2, backColor = '#2b7a62') {
  return (gid) => {
    const bg = backdrop(gid, c1, c2);
    return [bg, [
      mjTile(112, 108, '五', '萬', '#c42b2b', -11, backColor),
      mjTile(160, 98, mark, '', accentColor, 0, backColor),
      mjTile(208, 108, '八', '筒', '#0a64c8', 11, backColor),
    ]];
  };
}

/* ---------- 徽记表：每项返回 [backdrop, 前景节点数组] ---------- */

const EMBLEMS = {
  // 围棋：暖沙底、7 路木盘带星位，黑白对杀的棋形，大棋子。
  go: (gid) => [backdrop(gid, '#f6e7cf', '#e9d3b0'), [
    ...miniBoard(100, 40, 120, 7, { hoshi: [[1, 1], [5, 1], [3, 3], [1, 5], [5, 5]] }),
    goStone(120, 60, 'b'),
    goStone(140, 80, 'w'),
    goStone(160, 60, 'b'),
    goStone(180, 100, 'w'),
    goStone(160, 120, 'b'),
    goStone(200, 80, 'b'),
    goStone(120, 100, 'w'),
    goStone(160, 80, 'w'),
  ]],

  // 五子棋：清爽天青底、细密 9 路浅木盘，横向五连高亮胶囊，小棋子。
  gomoku: (gid) => {
    const x0 = 92; const y0 = 32; const st = 17;
    const at = (c, r) => [x0 + c * st, y0 + r * st];
    return [backdrop(gid, '#e2edf2', '#cadde6'), [
      ...miniBoard(x0, y0, st * 8, 9, { wood: '#efd6a6', pad: 12 }),
      s('rect', { x: at(2, 4)[0] - 12, y: at(2, 4)[1] - 12, width: st * 4 + 24, height: 24, rx: 12, fill: '#0a84ff', 'fill-opacity': 0.18, stroke: '#0a84ff', 'stroke-opacity': 0.55, 'stroke-width': 1.5 }),
      ...[2, 3, 4, 5, 6].map((c) => goStone(...at(c, 4), 'b', 7.4)),
      goStone(...at(3, 2), 'w', 7.4),
      goStone(...at(5, 3), 'w', 7.4),
      goStone(...at(4, 6), 'w', 7.4),
      goStone(...at(6, 6), 'w', 7.4),
    ]];
  },

  xiangqi: (gid) => {
    const disc = (x, y, ch, color) => s('g', null,
      s('circle', { cx: x + 1, cy: y + 4, r: 24, ...SHADOW }),
      s('circle', { cx: x, cy: y, r: 24, fill: '#fcf5e6', stroke: color, 'stroke-width': 2.5 }),
      s('circle', { cx: x, cy: y, r: 19, fill: 'none', stroke: color, 'stroke-width': 1, opacity: 0.45 }),
      s('text', {
        x, y: y + 9, 'font-size': 24, 'font-weight': 700,
        'text-anchor': 'middle', fill: color,
        'font-family': '"KaiTi", "STKaiti", "Songti SC", "Noto Serif SC", serif',
      }, ch));
    return [backdrop(gid, '#f5e4ca', '#e3c89e'), [
      s('rect', { x: 64, y: 35, width: 192, height: 140, rx: 14, ...SHADOW }),
      s('rect', { x: 64, y: 30, width: 192, height: 140, rx: 14, fill: '#e8c488', stroke: 'rgba(74,44,16,0.22)', 'stroke-width': 1 }),
      s('line', { x1: 82, y1: 100, x2: 238, y2: 100, stroke: 'rgba(74,44,16,0.28)', 'stroke-width': 1, 'stroke-dasharray': '4 4' }),
      disc(122, 102, '帥', '#c42b2b'),
      disc(198, 98, '將', '#1c1c1e'),
    ]];
  },

  chess: (gid) => {
    const sqs = [];
    for (let r = 0; r < 4; r++) {
      for (let c = 0; c < 4; c++) {
        sqs.push(s('rect', { x: 88 + c * 36, y: 34 + r * 33, width: 36, height: 33, fill: (r + c) % 2 ? '#b88f69' : '#f2dfc2' }));
      }
    }
    return [backdrop(gid, '#eceef2', '#d7dce5'), [
      s('rect', { x: 88, y: 39, width: 144, height: 132, rx: 14, ...SHADOW }),
      s('clipPath', { id: `${gid}-clip` }, s('rect', { x: 88, y: 34, width: 144, height: 132, rx: 14 })),
      s('g', { 'clip-path': `url(#${gid}-clip)` }, ...sqs),
      pawn(166, 58, 1.42, '#ffffff', 'rgba(28,28,30,0.55)'),
      knight(100, 50, 1.6, '#1c1c1e', '#000000'),
    ]];
  },

  'mahjong-hub': makeMahjong('發', '#17754d', '#d9efe6', '#c1e3d6', '#216e55'),
  'mj-riichi': makeMahjong('立', '#c42b2b', '#dcefe7', '#c5e3d7', '#1f5f82'),
  'mj-sichuan': makeMahjong('川', '#c42b2b', '#e5f0e2', '#cfe2cc', '#2a7357'),
  'mj-guangdong': makeMahjong('粤', '#0a64c8', '#d9eeee', '#c1e1e2', '#1d6673'),
  'mj-tuidaohu': makeMahjong('和', '#17754d', '#e4efe8', '#cde0d4', '#2e755c'),
  'mj-hunan': makeMahjong('中', '#c42b2b', '#f2e6e4', '#e5d1ce', '#266b52'),
  'mj-changsha': makeMahjong('長', '#b26a00', '#efeae0', '#dfd5c3', '#23664c'),

  // 德州：两张扇形底牌。
  holdem: (gid) => [backdrop(gid, '#d8e8f8', '#c6dbf5'), [
    playCard(136, 102, 'A', 'spade', '#1c1c1e', -11),
    playCard(184, 102, 'K', 'heart', '#d92d20', 11),
  ]],

  // 二十一点：A + J 平铺成手牌，旁边一枚下注筹码（不再使用文字徽章）。
  blackjack: (gid) => [backdrop(gid, '#d9ece5', '#c2dfd4'), [
    playCard(142, 98, 'A', 'spade', '#1c1c1e', -4),
    playCard(178, 104, 'J', 'diamond', '#0a64c8', 6),
    chip(110, 146, '#ff453a'),
  ]],

  'chinese-poker': (gid) => {
    const mini = (x, y, accent) => s('g', null,
      s('rect', { x, y: y + 2, width: 22, height: 30, rx: 4, ...SHADOW }),
      s('rect', { x, y, width: 22, height: 30, rx: 4, fill: '#ffffff', stroke: 'rgba(0,0,0,0.08)', 'stroke-width': 1 }),
      s('circle', { cx: x + 11, cy: y + 15, r: 3.5, fill: accent, opacity: 0.8 }));
    const out = [];
    [[3, 44, '#1c1c1e'], [5, 84, '#d92d20'], [5, 124, '#0a64c8']].forEach(([n, y, col]) => {
      const x0 = 160 - (n * 27 - 5) / 2;
      for (let i = 0; i < n; i++) out.push(mini(x0 + i * 27, y, col));
    });
    return [backdrop(gid, '#f3e5e2', '#e6d0cb'), out];
  },

  tanks: (gid) => {
    const tank = (x, y, color, rot) => s('g', { transform: `translate(${x} ${y}) rotate(${rot})` },
      s('rect', { x: -16, y: -15, width: 32, height: 34, rx: 7, transform: 'translate(2 4)', ...SHADOW }),
      s('rect', { x: -16, y: -15, width: 6, height: 30, rx: 2.5, fill: '#3a3a3c' }),
      s('rect', { x: 10, y: -15, width: 6, height: 30, rx: 2.5, fill: '#3a3a3c' }),
      s('rect', { x: -11, y: -13, width: 22, height: 26, rx: 5, fill: color }),
      s('circle', { cx: 0, cy: 0, r: 6.5, fill: 'rgba(255,255,255,0.28)' }),
      s('rect', { x: -2.4, y: -24, width: 4.8, height: 17, rx: 2, fill: color }));
    return [backdrop(gid, '#dde9ec', '#c8dbe2'), [
      s('rect', { x: 136, y: 80, width: 48, height: 48, rx: 10, ...SHADOW }),
      s('rect', { x: 140, y: 78, width: 40, height: 40, rx: 9, fill: '#c86044' }),
      s('rect', { x: 144, y: 82, width: 32, height: 6, rx: 3, fill: 'rgba(255,255,255,0.22)' }),
      tank(94, 80, '#0a84ff', 110),
      tank(226, 126, '#ff6b4a', 290),
      s('circle', { cx: 146, cy: 62, r: 4, fill: '#0a84ff' }),
      s('line', { x1: 122, y1: 71, x2: 141, y2: 64, stroke: '#0a84ff', 'stroke-width': 2.5, 'stroke-linecap': 'round', opacity: 0.5 }),
    ]];
  },

  tetris: (gid) => {
    const blk = (x, y, fill) => s('g', null,
      s('rect', { x: x + 1, y: y + 3, width: 26, height: 26, rx: 6, ...SHADOW }),
      s('rect', { x, y, width: 26, height: 26, rx: 6, fill }),
      s('rect', { x: x + 3, y: y + 3, width: 20, height: 5, rx: 2.5, fill: 'rgba(255,255,255,0.32)' }));
    return [backdrop(gid, '#e5e7f5', '#d2d8ef'), [
      // Blue J-piece
      blk(98, 96, '#0a84ff'), blk(98, 125, '#0a84ff'), blk(127, 125, '#0a84ff'), blk(156, 125, '#0a84ff'),
      // Orange L-piece
      blk(156, 52, '#ff9f0a'), blk(185, 52, '#ff9f0a'), blk(214, 52, '#ff9f0a'), blk(214, 81, '#ff9f0a'),
      // Green square accent
      blk(185, 125, '#30d158'), blk(214, 125, '#30d158'),
    ]];
  },

  default: (gid) => [backdrop(gid, '#e5e5ea', '#d1d1d6'), [
    s('circle', { cx: 160, cy: 100, r: 34, fill: '#0a84ff' }),
  ]],
};

export function emblem(id) {
  const draw = EMBLEMS[id] || EMBLEMS.default;
  const gid = `emb-${String(id).replace(/[^\w-]/g, '')}-${++uid}`;
  const [bg, fg] = draw(gid);
  return s('svg', {
    class: 'emblem',
    viewBox: '0 0 320 200',
    preserveAspectRatio: 'xMidYMid slice',
    'aria-hidden': 'true',
    focusable: 'false',
    style: bg.vars,
  }, ...bg.nodes, ...fg);
}
