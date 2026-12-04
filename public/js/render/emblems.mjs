// Apple 简约风游戏徽记（统一构图、柔和渐变底色、居中单主体矢量插画）。
import { s } from '../dom.mjs';

let uid = 0;

function grad(id, c1, c2) {
  return s('linearGradient', { id, x1: '0%', y1: '0%', x2: '100%', y2: '100%' },
    s('stop', { offset: '0%', 'stop-color': c1 }),
    s('stop', { offset: '100%', 'stop-color': c2 }));
}

function backdrop(gid, c1, c2) {
  return [
    s('defs', null, grad(gid, c1, c2)),
    s('rect', { x: 0, y: 0, width: 320, height: 200, fill: `url(#${gid})` }),
  ];
}

function goStone(cx, cy, color, r = 10.5) {
  return s('g', null,
    s('circle', { cx: cx + 1.5, cy: cy + 2.5, r, fill: 'rgba(0,0,0,0.18)' }),
    s('circle', {
      cx, cy, r,
      fill: color === 'b' ? '#1c1c1e' : '#ffffff',
      stroke: color === 'b' ? '#000000' : 'rgba(60,60,67,0.22)',
      'stroke-width': 1,
    }),
    color === 'b'
      ? s('circle', { cx: cx - 3, cy: cy - 3, r: r * 0.28, fill: 'rgba(255,255,255,0.22)' })
      : s('circle', { cx: cx - 3, cy: cy - 3, r: r * 0.25, fill: 'rgba(255,255,255,0.9)' }));
}

function playCard(x, y, rank, suit, color, rot = 0) {
  return s('g', { transform: `translate(${x} ${y}) rotate(${rot})` },
    s('rect', { x: -30, y: -42, width: 60, height: 84, rx: 9, fill: 'rgba(0,0,0,0.16)', transform: 'translate(2 5)' }),
    s('rect', { x: -30, y: -42, width: 60, height: 84, rx: 9, fill: '#ffffff', stroke: 'rgba(0,0,0,0.08)', 'stroke-width': 1 }),
    s('text', { x: -20, y: -20, 'font-size': 18, 'font-weight': 700, fill: color, 'font-family': '-apple-system, BlinkMacSystemFont, sans-serif' }, rank),
    s('text', { x: 0, y: 18, 'font-size': 30, fill: color, 'text-anchor': 'middle', 'font-family': '-apple-system, BlinkMacSystemFont, sans-serif' }, suit));
}

function mjTile(x, y, top, bottom, color, rot = 0, back = '#2e7d62') {
  return s('g', { transform: `translate(${x} ${y}) rotate(${rot})` },
    s('rect', { x: -21, y: -26, width: 42, height: 58, rx: 7, fill: 'rgba(0,0,0,0.16)', transform: 'translate(2 6)' }),
    s('rect', { x: -21, y: -24, width: 42, height: 56, rx: 7, fill: back }),
    s('rect', { x: -21, y: -28, width: 42, height: 56, rx: 7, fill: '#fcfaf5', stroke: 'rgba(60,60,67,0.16)', 'stroke-width': 1 }),
    s('text', {
      x: 0, y: bottom ? -2 : 9,
      'font-size': bottom ? 19 : 24, 'font-weight': 700,
      'text-anchor': 'middle', fill: color,
      'font-family': '"PingFang SC", "Songti SC", serif',
    }, top),
    bottom ? s('text', {
      x: 0, y: 19, 'font-size': 14, 'font-weight': 600,
      'text-anchor': 'middle', fill: color,
      'font-family': '"PingFang SC", "Songti SC", serif',
    }, bottom) : null);
}

function makeMahjong(mark, accentColor, c1, c2, backColor = '#2b7a62') {
  return (gid) => [
    ...backdrop(gid, c1, c2),
    mjTile(112, 108, '五', '萬', '#c42b2b', -11, backColor),
    mjTile(160, 98, mark, '', accentColor, 0, backColor),
    mjTile(208, 108, '八', '筒', '#0a64c8', 11, backColor),
  ];
}

function miniBoard(x0, y0, size, n) {
  const step = size / (n - 1);
  const out = [
    s('rect', { x: x0 - 12, y: y0 - 10, width: size + 24, height: size + 24, rx: 14, fill: 'rgba(0,0,0,0.14)', transform: 'translate(0 5)' }),
    s('rect', { x: x0 - 12, y: y0 - 12, width: size + 24, height: size + 24, rx: 14, fill: '#e6c289', stroke: 'rgba(92,58,24,0.22)', 'stroke-width': 1 }),
  ];
  for (let i = 0; i < n; i++) {
    out.push(s('line', { x1: x0, y1: y0 + i * step, x2: x0 + size, y2: y0 + i * step, stroke: 'rgba(74,44,16,0.48)', 'stroke-width': 1 }));
    out.push(s('line', { x1: x0 + i * step, y1: y0, x2: x0 + i * step, y2: y0 + size, stroke: 'rgba(74,44,16,0.48)', 'stroke-width': 1 }));
  }
  return out;
}

const EMBLEMS = {
  go: (gid) => [
    ...backdrop(gid, '#f6e7cf', '#e9d3b0'),
    ...miniBoard(100, 40, 120, 7),
    goStone(120, 60, 'b'),
    goStone(140, 80, 'w'),
    goStone(160, 60, 'b'),
    goStone(180, 100, 'w'),
    goStone(160, 120, 'b'),
    goStone(200, 80, 'b'),
    goStone(120, 100, 'w'),
  ],

  gomoku: (gid) => [
    ...backdrop(gid, '#f3e5cf', '#e4cfa8'),
    ...miniBoard(100, 40, 120, 7),
    s('line', { x1: 118, y1: 58, x2: 202, y2: 142, stroke: '#0a84ff', 'stroke-width': 3.5, 'stroke-linecap': 'round', opacity: 0.4 }),
    ...[0, 1, 2, 3, 4].map((i) => goStone(120 + i * 20, 60 + i * 20, 'b', 9.5)),
    goStone(140, 60, 'w', 9.5),
    goStone(180, 80, 'w', 9.5),
    goStone(140, 120, 'w', 9.5),
  ],

  xiangqi: (gid) => {
    const disc = (x, y, ch, color) => s('g', null,
      s('circle', { cx: x + 1, cy: y + 4, r: 24, fill: 'rgba(0,0,0,0.16)' }),
      s('circle', { cx: x, cy: y, r: 24, fill: '#fcf5e6', stroke: color, 'stroke-width': 2.5 }),
      s('circle', { cx: x, cy: y, r: 19, fill: 'none', stroke: color, 'stroke-width': 1, opacity: 0.45 }),
      s('text', {
        x, y: y + 9, 'font-size': 24, 'font-weight': 700,
        'text-anchor': 'middle', fill: color,
        'font-family': '"KaiTi", "STKaiti", "Songti SC", serif',
      }, ch));
    return [
      ...backdrop(gid, '#f5e4ca', '#e3c89e'),
      s('rect', { x: 64, y: 30, width: 192, height: 140, rx: 14, fill: '#e8c488', stroke: 'rgba(74,44,16,0.22)', 'stroke-width': 1 }),
      s('line', { x1: 82, y1: 100, x2: 238, y2: 100, stroke: 'rgba(74,44,16,0.28)', 'stroke-width': 1, 'stroke-dasharray': '4 4' }),
      disc(122, 102, '帥', '#c42b2b'),
      disc(198, 98, '將', '#1c1c1e'),
    ];
  },

  chess: (gid) => {
    const out = [
      ...backdrop(gid, '#eceef2', '#d7dce5'),
      s('rect', { x: 88, y: 34, width: 144, height: 132, rx: 14, fill: 'rgba(0,0,0,0.12)', transform: 'translate(0 5)' }),
      s('clipPath', { id: `${gid}-clip` }, s('rect', { x: 88, y: 34, width: 144, height: 132, rx: 14 })),
    ];
    const sqs = [];
    for (let r = 0; r < 4; r++) {
      for (let c = 0; c < 4; c++) {
        sqs.push(s('rect', { x: 88 + c * 36, y: 34 + r * 33, width: 36, height: 33, fill: (r + c) % 2 ? '#b88f69' : '#f2dfc2' }));
      }
    }
    out.push(s('g', { 'clip-path': `url(#${gid}-clip)` }, ...sqs));
    out.push(s('text', { x: 134, y: 122, 'font-size': 56, fill: '#1c1c1e', 'text-anchor': 'middle' }, '♞'));
    out.push(s('text', { x: 186, y: 98, 'font-size': 56, fill: '#ffffff', stroke: '#1c1c1e', 'stroke-width': 1.2, 'text-anchor': 'middle' }, '♛'));
    return out;
  },

  'mahjong-hub': makeMahjong('發', '#17754d', '#d9efe6', '#c1e3d6', '#216e55'),
  'mj-riichi': makeMahjong('立', '#c42b2b', '#dcefe7', '#c5e3d7', '#1f5f82'),
  'mj-sichuan': makeMahjong('川', '#c42b2b', '#e5f0e2', '#cfe2cc', '#2a7357'),
  'mj-guangdong': makeMahjong('粤', '#0a64c8', '#d9eeee', '#c1e1e2', '#1d6673'),
  'mj-tuidaohu': makeMahjong('和', '#17754d', '#e4efe8', '#cde0d4', '#2e755c'),
  'mj-hunan': makeMahjong('中', '#c42b2b', '#f2e6e4', '#e5d1ce', '#266b52'),
  'mj-changsha': makeMahjong('長', '#b26a00', '#efeae0', '#dfd5c3', '#23664c'),

  holdem: (gid) => [
    ...backdrop(gid, '#d8e8f8', '#c6dbf5'),
    playCard(136, 102, 'A', '♠', '#1c1c1e', -11),
    playCard(184, 102, 'K', '♥', '#d92d20', 11),
  ],

  blackjack: (gid) => [
    ...backdrop(gid, '#d9ece5', '#c2dfd4'),
    playCard(134, 104, 'A', '♠', '#1c1c1e', -9),
    playCard(180, 102, 'J', '♦', '#0a64c8', 9),
    s('rect', { x: 204, y: 42, width: 44, height: 28, rx: 14, fill: '#1c1c1e' }),
    s('text', { x: 226, y: 61, 'font-size': 15, 'font-weight': 700, fill: '#ffffff', 'text-anchor': 'middle', 'font-family': '-apple-system, sans-serif' }, '21'),
  ],

  'chinese-poker': (gid) => {
    const mini = (x, y, fill = '#ffffff', accent = '#d92d20') => s('g', null,
      s('rect', { x, y: y + 2, width: 22, height: 30, rx: 4, fill: 'rgba(0,0,0,0.12)' }),
      s('rect', { x, y, width: 22, height: 30, rx: 4, fill, stroke: 'rgba(0,0,0,0.08)', 'stroke-width': 1 }),
      s('circle', { cx: x + 11, cy: y + 15, r: 3.5, fill: accent, opacity: 0.75 }));
    const out = [...backdrop(gid, '#f3e5e2', '#e6d0cb')];
    [[3, 44, '#1c1c1e'], [5, 84, '#d92d20'], [5, 124, '#0a64c8']].forEach(([n, y, col]) => {
      const x0 = 160 - (n * 27 - 5) / 2;
      for (let i = 0; i < n; i++) out.push(mini(x0 + i * 27, y, '#ffffff', col));
    });
    return out;
  },

  tanks: (gid) => {
    const tank = (x, y, color, rot) => s('g', { transform: `translate(${x} ${y}) rotate(${rot})` },
      s('rect', { x: -16, y: -15, width: 32, height: 34, rx: 7, fill: 'rgba(0,0,0,0.14)', transform: 'translate(2 4)' }),
      s('rect', { x: -16, y: -15, width: 6, height: 30, rx: 2.5, fill: '#2c2c2e' }),
      s('rect', { x: 10, y: -15, width: 6, height: 30, rx: 2.5, fill: '#2c2c2e' }),
      s('rect', { x: -11, y: -13, width: 22, height: 26, rx: 5, fill: color }),
      s('circle', { cx: 0, cy: 0, r: 6.5, fill: 'rgba(255,255,255,0.28)' }),
      s('rect', { x: -2.4, y: -24, width: 4.8, height: 17, rx: 2, fill: color }));
    return [
      ...backdrop(gid, '#dde9ec', '#c8dbe2'),
      s('rect', { x: 136, y: 76, width: 48, height: 48, rx: 10, fill: '#3a3a3c', opacity: 0.16 }),
      s('rect', { x: 142, y: 82, width: 36, height: 36, rx: 8, fill: '#c86044', opacity: 0.9 }),
      tank(94, 80, '#0a84ff', 110),
      tank(226, 126, '#ff6b4a', 290),
      s('circle', { cx: 146, cy: 62, r: 4, fill: '#0a84ff' }),
      s('line', { x1: 122, y1: 71, x2: 141, y2: 64, stroke: '#0a84ff', 'stroke-width': 2.5, 'stroke-linecap': 'round', opacity: 0.5 }),
    ];
  },

  tetris: (gid) => {
    const blk = (x, y, fill) => s('g', null,
      s('rect', { x: x + 1, y: y + 3, width: 26, height: 26, rx: 6, fill: 'rgba(0,0,0,0.14)' }),
      s('rect', { x, y, width: 26, height: 26, rx: 6, fill }),
      s('rect', { x: x + 3, y: y + 3, width: 20, height: 5, rx: 2.5, fill: 'rgba(255,255,255,0.32)' }));
    return [
      ...backdrop(gid, '#e5e7f5', '#d2d8ef'),
      // Blue J-piece
      blk(98, 96, '#0a84ff'), blk(98, 125, '#0a84ff'), blk(127, 125, '#0a84ff'), blk(156, 125, '#0a84ff'),
      // Orange L-piece
      blk(156, 52, '#ff9f0a'), blk(185, 52, '#ff9f0a'), blk(214, 52, '#ff9f0a'), blk(214, 81, '#ff9f0a'),
      // Green square accent
      blk(185, 125, '#30d158'), blk(214, 125, '#30d158'),
    ];
  },

  default: (gid) => [
    ...backdrop(gid, '#e5e5ea', '#d1d1d6'),
    s('circle', { cx: 160, cy: 100, r: 34, fill: '#0a84ff' }),
  ],
};

export function emblem(id) {
  const draw = EMBLEMS[id] || EMBLEMS.default;
  const gid = `emb-${id}-${++uid}`;
  return s('svg', {
    class: 'emblem',
    viewBox: '0 0 320 200',
    preserveAspectRatio: 'xMidYMid slice',
    'aria-hidden': 'true',
    focusable: 'false',
  }, ...draw(gid));
}
