// 大厅卡片的占位徽记（矢量插画）。它们不是实机封面：真实封面由回放截图生成后登记在 covers/manifest.json。
import { s } from '../dom.mjs';

const WOOD = '#e3b873';
const INK = '#3a2410';
const FELT = '#0f5a43';

function bg(fill) {
  return s('rect', { x: 0, y: 0, width: 160, height: 100, fill });
}

function grid(x0, y0, size, n, stroke = INK) {
  const step = size / (n - 1);
  const out = [];
  for (let i = 0; i < n; i++) {
    out.push(s('line', { x1: x0, y1: y0 + i * step, x2: x0 + size, y2: y0 + i * step, stroke, 'stroke-width': 0.8 }));
    out.push(s('line', { x1: x0 + i * step, y1: y0, x2: x0 + i * step, y2: y0 + size, stroke, 'stroke-width': 0.8 }));
  }
  return out;
}

function stone(cx, cy, color, r = 5.4) {
  return s('circle', { cx, cy, r, fill: color === 'b' ? '#16110c' : '#f8f4ea', stroke: color === 'b' ? '#000' : '#9d927c', 'stroke-width': 0.6 });
}

function card(x, y, rank, suit, color, rot = 0) {
  return s('g', { transform: `translate(${x} ${y}) rotate(${rot})` },
    s('rect', { x: -13, y: -18, width: 26, height: 36, rx: 3, fill: '#fffaf0', stroke: '#c9bfa8', 'stroke-width': 0.8 }),
    s('text', { x: -8, y: -6, 'font-size': 10, 'font-weight': 700, fill: color, 'font-family': 'system-ui, sans-serif' }, rank),
    s('text', { x: 0, y: 12, 'font-size': 14, fill: color, 'text-anchor': 'middle', 'font-family': 'system-ui, sans-serif' }, suit));
}

function miniCard(x, y, fill = '#fffaf0') {
  return s('rect', { x, y, width: 11, height: 15, rx: 1.6, fill, stroke: '#c9bfa8', 'stroke-width': 0.6 });
}

function tile(x, y, top, bottom, color) {
  return s('g', { transform: `translate(${x} ${y})` },
    s('rect', { x: 0, y: 4, width: 26, height: 36, rx: 4, fill: '#2f8f6a' }),
    s('rect', { x: 0, y: 0, width: 26, height: 36, rx: 4, fill: '#fbf6e9', stroke: '#d8ccb0', 'stroke-width': 0.8 }),
    s('text', { x: 13, y: bottom ? 17 : 24, 'font-size': bottom ? 13 : 17, 'text-anchor': 'middle', fill: color, 'font-weight': 700, 'font-family': 'system-ui, sans-serif' }, top),
    bottom ? s('text', { x: 13, y: 31, 'font-size': 10, 'text-anchor': 'middle', fill: color, 'font-family': 'system-ui, sans-serif' }, bottom) : null);
}

function mahjong(mark) {
  return () => [
    bg('#173f37'),
    s('ellipse', { cx: 80, cy: 86, rx: 70, ry: 10, fill: '#0f2d27' }),
    tile(30, 32, '五', '万', '#c0392b'),
    tile(67, 26, mark, '', '#1d6b4f'),
    tile(104, 32, '七', '筒', '#1f63d6'),
  ];
}

function tank(x, y, color, rot) {
  return s('g', { transform: `translate(${x} ${y}) rotate(${rot})` },
    s('rect', { x: -9, y: -9, width: 4, height: 18, fill: '#111' }),
    s('rect', { x: 5, y: -9, width: 4, height: 18, fill: '#111' }),
    s('rect', { x: -6, y: -8, width: 12, height: 16, rx: 2, fill: color }),
    s('circle', { cx: 0, cy: 0, r: 4, fill: '#00000040' }),
    s('rect', { x: -1.3, y: -15, width: 2.6, height: 10, fill: color }));
}

const EMBLEMS = {
  go: () => [bg(WOOD), ...grid(40, 10, 80, 9), stone(60, 30, 'b'), stone(70, 40, 'w'), stone(80, 30, 'b'), stone(90, 50, 'w'), stone(70, 60, 'b'), stone(100, 40, 'b'), stone(60, 50, 'w')],
  gomoku: () => [bg(WOOD), ...grid(40, 10, 80, 9), ...[0, 1, 2, 3, 4].map((i) => stone(50 + i * 10, 20 + i * 10, 'b')), stone(60, 20, 'w'), stone(70, 30, 'w'), stone(90, 30, 'w'), stone(100, 70, 'w')],
  'mj-riichi': mahjong('立'),
  'mj-sichuan': mahjong('川'),
  'mj-guangdong': mahjong('粤'),
  'mj-tuidaohu': mahjong('推'),
  'mj-hunan': mahjong('湘'),
  'mj-changsha': mahjong('长'),
  tanks: () => {
    const out = [bg('#1b2f2a')];
    for (let x = 0; x < 160; x += 10) out.push(s('line', { x1: x, y1: 0, x2: x, y2: 100, stroke: '#ffffff10' }));
    for (let y = 0; y < 100; y += 10) out.push(s('line', { x1: 0, y1: y, x2: 160, y2: y, stroke: '#ffffff10' }));
    for (const [x, y] of [[60, 30], [70, 30], [60, 40], [90, 60], [100, 60], [100, 50], [30, 70], [120, 20]]) {
      out.push(s('rect', { x: x + 0.5, y: y + 0.5, width: 9, height: 9, fill: '#b5523b', stroke: '#7a3324', 'stroke-width': 0.8 }));
    }
    out.push(tank(35, 35, '#ffb627', 90), tank(125, 70, '#5cc8ff', 270), tank(80, 82, '#ff6b5a', 0));
    out.push(s('circle', { cx: 60, cy: 35, r: 2, fill: '#fff3b0' }));
    return out;
  },
  xiangqi: () => {
    const out = [bg(WOOD), ...grid(30, 10, 80, 5)];
    out.push(s('rect', { x: 30, y: 46, width: 100, height: 8, fill: WOOD }));
    out.push(s('text', { x: 80, y: 53, 'font-size': 7, 'text-anchor': 'middle', fill: INK, 'font-family': 'serif' }, '楚 河      汉 界'));
    const piece = (x, y, t, c) => s('g', null, s('circle', { cx: x, cy: y, r: 9, fill: '#fbf1d8', stroke: c, 'stroke-width': 1.6 }), s('text', { x, y: y + 4, 'font-size': 11, 'text-anchor': 'middle', fill: c, 'font-weight': 700, 'font-family': 'serif' }, t));
    out.push(piece(70, 30, '将', '#1a1a1a'), piece(110, 30, '车', '#1a1a1a'), piece(50, 70, '炮', '#c0392b'), piece(90, 78, '帅', '#c0392b'));
    return out;
  },
  chess: () => {
    const out = [bg('#1d4a42')];
    for (let r = 0; r < 4; r++) for (let c = 0; c < 6; c++) {
      out.push(s('rect', { x: 32 + c * 16, y: 18 + r * 16, width: 16, height: 16, fill: (r + c) % 2 ? '#b07a45' : '#f0d9b5' }));
    }
    out.push(s('text', { x: 64, y: 62, 'font-size': 30, fill: '#16110c', 'text-anchor': 'middle' }, '♞'));
    out.push(s('text', { x: 100, y: 46, 'font-size': 30, fill: '#fffaf0', stroke: '#16110c', 'stroke-width': 0.6, 'text-anchor': 'middle' }, '♛'));
    return out;
  },
  holdem: () => [
    bg('#173f37'),
    s('ellipse', { cx: 80, cy: 56, rx: 72, ry: 38, fill: '#5a3418' }),
    s('ellipse', { cx: 80, cy: 56, rx: 66, ry: 33, fill: FELT }),
    card(66, 52, 'A', '♠', '#16110c', -10),
    card(92, 52, 'K', '♥', '#d22d2d', 10),
    s('circle', { cx: 120, cy: 70, r: 6, fill: '#ffb627', stroke: '#fffaf0', 'stroke-width': 1.5, 'stroke-dasharray': '2 2' }),
    s('circle', { cx: 40, cy: 70, r: 6, fill: '#ff6b5a', stroke: '#fffaf0', 'stroke-width': 1.5, 'stroke-dasharray': '2 2' }),
  ],
  blackjack: () => [
    bg('#173f37'),
    s('path', { d: 'M8 10 H152 V60 A72 40 0 0 1 8 60 Z', fill: FELT }),
    card(62, 54, 'A', '♠', '#16110c', -8),
    card(88, 54, 'K', '♦', '#1f63d6', 8),
    s('text', { x: 130, y: 34, 'font-size': 16, 'font-weight': 700, fill: '#ffb627', 'text-anchor': 'middle', 'font-family': 'system-ui, sans-serif' }, '21'),
  ],
  'chinese-poker': () => {
    const out = [bg('#173f37')];
    [[3, 16], [5, 41], [5, 66]].forEach(([n, y]) => {
      const x0 = 80 - (n * 13) / 2;
      for (let i = 0; i < n; i++) out.push(miniCard(x0 + i * 13, y));
    });
    out.push(s('text', { x: 140, y: 26, 'font-size': 9, fill: '#b8c7bb', 'font-family': 'system-ui, sans-serif' }, '头墩'));
    out.push(s('text', { x: 140, y: 52, 'font-size': 9, fill: '#b8c7bb', 'font-family': 'system-ui, sans-serif' }, '中墩'));
    out.push(s('text', { x: 140, y: 78, 'font-size': 9, fill: '#b8c7bb', 'font-family': 'system-ui, sans-serif' }, '尾墩'));
    return out;
  },
  tetris: () => {
    const out = [bg('#1b2f2a'), s('rect', { x: 55, y: 6, width: 50, height: 90, fill: '#10231f', stroke: '#3f7d71' })];
    const cell = (c, r, color) => s('rect', { x: 55 + c * 10 + 0.5, y: 6 + r * 10 + 0.5, width: 9, height: 9, rx: 1.5, fill: color });
    [[0, 8, '#5cc8ff'], [1, 8, '#5cc8ff'], [2, 8, '#5cc8ff'], [3, 8, '#5cc8ff'], [4, 8, '#ffb627'], [4, 7, '#ffb627'], [3, 7, '#ffb627'], [0, 7, '#b9a3ff'], [1, 7, '#b9a3ff'], [0, 6, '#b9a3ff'], [2, 2, '#ff6b5a'], [3, 2, '#ff6b5a'], [3, 3, '#ff6b5a'], [4, 3, '#ff6b5a']]
      .forEach(([c, r, color]) => out.push(cell(c, r, color)));
    return out;
  },
  default: () => [bg('#173f37'), s('circle', { cx: 80, cy: 50, r: 22, fill: '#ffb627' })],
};

export function emblem(id) {
  const draw = EMBLEMS[id] || EMBLEMS.default;
  return s('svg', { class: 'emblem', viewBox: '0 0 160 100', preserveAspectRatio: 'xMidYMid slice', 'aria-hidden': 'true', focusable: 'false' }, ...draw());
}
