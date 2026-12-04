export const GAME_ID = 'xiangqi';
export const GAME_TITLE = '中国象棋';
export const GAME_CATEGORY = 'board';
export const RULES_VERSION = 'cxq-2020-v1';
export const RULES_NAME = '2020 中国象棋协会《象棋竞赛规则》（核心标准版）';

export const ROWS = 10;
export const COLS = 9;
export const BOARD_SIZE = ROWS * COLS;

export const RED = 'red';
export const BLACK = 'black';

export const DEFAULT_NO_CAPTURE_LIMIT = 120; // 60 full moves (120 half-moves)
export const MIN_NO_CAPTURE_LIMIT = 10;
export const MAX_NO_CAPTURE_LIMIT = 400;

export const PUBLIC_OPTIONS = Object.freeze(['randomFirst', 'noCaptureLimit']);

export const RULE_SUMMARY = Object.freeze({
  rulesVersion: RULES_VERSION,
  rulesName: RULES_NAME,
  seats: 2,
  board: '10×9 标准棋盘（楚河汉界与九宫，UCCI/ICCS 坐标）',
  seating: '默认 0 号位执红先行，1 号位执黑；开启 randomFirst 时优先通过独立 seats 随机流抽签决定红黑先手',
  movement: '蹩马腿、塞象眼且相/象不过河、炮架隔一子吃子、兵/卒过河前后走法、禁将帅照面（飞将）与自陷将',
  victory: '将死判胜；困毙（无合法着法且未被将军）判困毙方负',
  repetition: '单方长将第 3 次重复警告须变着、执意重将判负；双方长将与普通三次重复不变作和',
  draw: '连续 60 回合（默认 120 半回合，可配 10–400）无吃子自然限着判和；双方均无进攻子力判和',
  scoring: '胜方 1 分、负方 0 分、和棋各 0.5 分（按座位号索引）',
  variantDifferences:
    '本版自动化覆盖全部经典走法、困毙判负与长将裁决；人工裁判细则中依赖复杂子力保护链的“长捉/一将一捉/长兑”及自然限着扣除将军步数等亚类，统一按三次重复不变作和与连续无吃子半回合处理',
  provenance: Object.freeze([
    Object.freeze({
      id: 'cxa-2020',
      name: '中国象棋协会《象棋竞赛规则（2020）》',
      authority: '国家体育总局棋牌运动管理中心 / 中国象棋协会',
      role: '本项目 cxq-2020-v1 采用的核心规则基准',
    }),
    Object.freeze({
      id: 'wxf-2018',
      name: '世界象棋联合会《世界象棋规则》（2018 修订版）',
      authority: '世界象棋联合会（World Xiangqi Federation）',
      role: '国际赛事对照变体：走法、困毙判负、单方长将判负与 60 回合自然限着一致，捉子保护链与限着扣将细则略有差异',
    }),
    Object.freeze({
      id: 'axf',
      name: '亚洲象棋联合会《亚洲象棋比赛规例》',
      authority: '亚洲象棋联合会（Asian Xiangqi Federation）',
      role: '区域赛事对照变体：走法、飞将、困毙与长将判负一致，传统打子/捉子细分口径存在差异',
    }),
    Object.freeze({
      id: 'cxa-2011',
      name: '中国象棋协会《象棋竞赛规则（2011）》',
      authority: '中国象棋协会',
      role: 'CXA 2020 前身版本：核心棋规与 60 回合自然限着一致，2020 版主要统一了复杂捉子棋例判罚表述',
    }),
    Object.freeze({
      id: 'ucci-iccs',
      name: 'UCCI v3.0 / ICCS 中国象棋通用坐标与 FEN 规范',
      authority: '中国计算机象棋通用引擎协议（象棋百科全书网）',
      role: '4 位坐标动作编码（a0–i9）与 FEN 局面序列化标准',
    }),
  ]),
  summary:
    '双人中国象棋（CXA 2020 核心版）：10×9 棋盘，含蹩马腿、塞象眼、炮架、飞将、困毙判负、单方长将判负、双方长将与三次重复作和及 60 回合自然限着。',
});

export const INITIAL_FEN =
  'rnbakabnr/9/1c5c1/p1p1p1p1p/9/9/P1P1P1P1P/1C5C1/9/RNBAKABNR w - - 0 1';

export const FILES = Object.freeze(['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i']);
export const RANKS = Object.freeze(['9', '8', '7', '6', '5', '4', '3', '2', '1', '0']);
export const RED_FILE_LABELS = Object.freeze(['九', '八', '七', '六', '五', '四', '三', '二', '一']);
export const BLACK_FILE_LABELS = Object.freeze(['1', '2', '3', '4', '5', '6', '7', '8', '9']);
export const RED_NUMERALS = Object.freeze(['', '一', '二', '三', '四', '五', '六', '七', '八', '九']);

export const PIECE_KIND = Object.freeze({
  EMPTY: 0,
  GENERAL: 1,
  ADVISOR: 2,
  ELEPHANT: 3,
  HORSE: 4,
  CHARIOT: 5,
  CANNON: 6,
  SOLDIER: 7,
});

// Signed integer piece codes: positive = Red, negative = Black, 0 = Empty.
export const CHAR_TO_PIECE = Object.freeze({
  K: PIECE_KIND.GENERAL,
  A: PIECE_KIND.ADVISOR,
  B: PIECE_KIND.ELEPHANT,
  E: PIECE_KIND.ELEPHANT,
  N: PIECE_KIND.HORSE,
  H: PIECE_KIND.HORSE,
  R: PIECE_KIND.CHARIOT,
  C: PIECE_KIND.CANNON,
  P: PIECE_KIND.SOLDIER,
  k: -PIECE_KIND.GENERAL,
  a: -PIECE_KIND.ADVISOR,
  b: -PIECE_KIND.ELEPHANT,
  e: -PIECE_KIND.ELEPHANT,
  n: -PIECE_KIND.HORSE,
  h: -PIECE_KIND.HORSE,
  r: -PIECE_KIND.CHARIOT,
  c: -PIECE_KIND.CANNON,
  p: -PIECE_KIND.SOLDIER,
});

export const PIECE_TO_CHAR = Object.freeze({
  [PIECE_KIND.GENERAL]: 'K',
  [PIECE_KIND.ADVISOR]: 'A',
  [PIECE_KIND.ELEPHANT]: 'B',
  [PIECE_KIND.HORSE]: 'N',
  [PIECE_KIND.CHARIOT]: 'R',
  [PIECE_KIND.CANNON]: 'C',
  [PIECE_KIND.SOLDIER]: 'P',
  [-PIECE_KIND.GENERAL]: 'k',
  [-PIECE_KIND.ADVISOR]: 'a',
  [-PIECE_KIND.ELEPHANT]: 'b',
  [-PIECE_KIND.HORSE]: 'n',
  [-PIECE_KIND.CHARIOT]: 'r',
  [-PIECE_KIND.CANNON]: 'c',
  [-PIECE_KIND.SOLDIER]: 'p',
});

export const PIECE_VALUES = Object.freeze({
  [PIECE_KIND.EMPTY]: 0,
  [PIECE_KIND.GENERAL]: 10000,
  [PIECE_KIND.ADVISOR]: 200,
  [PIECE_KIND.ELEPHANT]: 200,
  [PIECE_KIND.HORSE]: 400,
  [PIECE_KIND.CHARIOT]: 900,
  [PIECE_KIND.CANNON]: 450,
  [PIECE_KIND.SOLDIER]: 100,
});

export const PIECE_META = Object.freeze({
  K: Object.freeze({ code: 'K', kind: PIECE_KIND.GENERAL, type: 'general', side: RED, label: '帅', value: 10000 }),
  A: Object.freeze({ code: 'A', kind: PIECE_KIND.ADVISOR, type: 'advisor', side: RED, label: '仕', value: 200 }),
  B: Object.freeze({ code: 'B', kind: PIECE_KIND.ELEPHANT, type: 'elephant', side: RED, label: '相', value: 200 }),
  N: Object.freeze({ code: 'N', kind: PIECE_KIND.HORSE, type: 'horse', side: RED, label: '马', value: 400 }),
  R: Object.freeze({ code: 'R', kind: PIECE_KIND.CHARIOT, type: 'chariot', side: RED, label: '车', value: 900 }),
  C: Object.freeze({ code: 'C', kind: PIECE_KIND.CANNON, type: 'cannon', side: RED, label: '炮', value: 450 }),
  P: Object.freeze({ code: 'P', kind: PIECE_KIND.SOLDIER, type: 'soldier', side: RED, label: '兵', value: 100 }),
  k: Object.freeze({ code: 'k', kind: PIECE_KIND.GENERAL, type: 'general', side: BLACK, label: '将', value: 10000 }),
  a: Object.freeze({ code: 'a', kind: PIECE_KIND.ADVISOR, type: 'advisor', side: BLACK, label: '士', value: 200 }),
  b: Object.freeze({ code: 'b', kind: PIECE_KIND.ELEPHANT, type: 'elephant', side: BLACK, label: '象', value: 200 }),
  n: Object.freeze({ code: 'n', kind: PIECE_KIND.HORSE, type: 'horse', side: BLACK, label: '马', value: 400 }),
  r: Object.freeze({ code: 'r', kind: PIECE_KIND.CHARIOT, type: 'chariot', side: BLACK, label: '车', value: 900 }),
  c: Object.freeze({ code: 'c', kind: PIECE_KIND.CANNON, type: 'cannon', side: BLACK, label: '炮', value: 450 }),
  p: Object.freeze({ code: 'p', kind: PIECE_KIND.SOLDIER, type: 'soldier', side: BLACK, label: '卒', value: 100 }),
});

export const BOARD_COORDS = Object.freeze({
  rows: ROWS,
  cols: COLS,
  files: FILES,
  ranks: RANKS,
  redFiles: RED_FILE_LABELS,
  blackFiles: BLACK_FILE_LABELS,
  riverAfterRow: 4,
  palaces: Object.freeze({
    black: Object.freeze({ rowMin: 0, rowMax: 2, colMin: 3, colMax: 5 }),
    red: Object.freeze({ rowMin: 7, rowMax: 9, colMin: 3, colMax: 5 }),
  }),
});

export function opponentSide(side) {
  return side === RED ? BLACK : RED;
}

export function sideSign(side) {
  return side === RED ? 1 : -1;
}

export function sideLabel(side) {
  return side === RED ? '红方' : '黑方';
}

export function rcToIdx(row, col) {
  return row * COLS + col;
}

export function idxToRc(idx) {
  return { row: Math.floor(idx / COLS), col: idx % COLS };
}

export function rcToCoord(row, col) {
  return `${FILES[col]}${ROWS - 1 - row}`;
}

export function idxToCoord(idx) {
  const row = Math.floor(idx / COLS);
  const col = idx % COLS;
  return `${FILES[col]}${ROWS - 1 - row}`;
}

export function coordToRc(coord) {
  if (typeof coord !== 'string' || coord.length !== 2) return null;
  const col = coord.charCodeAt(0) - 97; // 'a' = 97
  const rank = coord.charCodeAt(1) - 48; // '0' = 48
  if (col < 0 || col >= COLS || rank < 0 || rank >= ROWS) return null;
  return { row: ROWS - 1 - rank, col };
}

export function moveToId(fromIdx, toIdx) {
  return `${idxToCoord(fromIdx)}${idxToCoord(toIdx)}`;
}

export function idToMove(actionId) {
  if (typeof actionId !== 'string' || actionId.length !== 4) return null;
  const from = coordToRc(actionId.slice(0, 2));
  const to = coordToRc(actionId.slice(2, 4));
  if (!from || !to) return null;
  return {
    fromRow: from.row,
    fromCol: from.col,
    toRow: to.row,
    toCol: to.col,
    fromIdx: rcToIdx(from.row, from.col),
    toIdx: rcToIdx(to.row, to.col),
  };
}

export function mirrorIdx(idx) {
  const row = Math.floor(idx / COLS);
  const col = idx % COLS;
  return (ROWS - 1 - row) * COLS + col;
}

export function pieceCodeToInfo(code) {
  if (!code) return null;
  const meta = PIECE_META[code];
  if (!meta) return null;
  return {
    code: meta.code,
    type: meta.type,
    side: meta.side,
    label: meta.label,
  };
}

// Piece-Square Tables (Red perspective: row 0 = Black back rank, row 9 = Red back rank).
// Each table has exactly 90 integers (10 rows x 9 cols), horizontally symmetric.
export const PST_RED = Object.freeze({
  [PIECE_KIND.GENERAL]: Object.freeze([
    0,  0,  0,  0,  0,  0,  0,  0,  0,
    0,  0,  0,  0,  0,  0,  0,  0,  0,
    0,  0,  0,  0,  0,  0,  0,  0,  0,
    0,  0,  0,  0,  0,  0,  0,  0,  0,
    0,  0,  0,  0,  0,  0,  0,  0,  0,
    0,  0,  0,  0,  0,  0,  0,  0,  0,
    0,  0,  0,  0,  0,  0,  0,  0,  0,
    0,  0,  0, -15, -12, -15, 0, 0, 0,
    0,  0,  0, -5,   2,  -5,  0, 0, 0,
    0,  0,  0,  6,  14,   6,  0, 0, 0,
  ]),
  [PIECE_KIND.ADVISOR]: Object.freeze([
    0,  0,  0,  0,  0,  0,  0,  0,  0,
    0,  0,  0,  0,  0,  0,  0,  0,  0,
    0,  0,  0,  0,  0,  0,  0,  0,  0,
    0,  0,  0,  0,  0,  0,  0,  0,  0,
    0,  0,  0,  0,  0,  0,  0,  0,  0,
    0,  0,  0,  0,  0,  0,  0,  0,  0,
    0,  0,  0,  0,  0,  0,  0,  0,  0,
    0,  0,  0,  4,  0,  4,  0,  0,  0,
    0,  0,  0,  0, 22,  0,  0,  0,  0,
    0,  0,  0, 12,  0, 12,  0,  0,  0,
  ]),
  [PIECE_KIND.ELEPHANT]: Object.freeze([
    0,  0,  0,  0,  0,  0,  0,  0,  0,
    0,  0,  0,  0,  0,  0,  0,  0,  0,
    0,  0,  0,  0,  0,  0,  0,  0,  0,
    0,  0,  0,  0,  0,  0,  0,  0,  0,
    0,  0,  0,  0,  0,  0,  0,  0,  0,
    0,  0, 16,  0,  0,  0, 16,  0,  0,
    0,  0,  0,  0,  0,  0,  0,  0,  0,
    2,  0,  0,  0, 24,  0,  0,  0,  2,
    0,  0,  0,  0,  0,  0,  0,  0,  0,
    0,  0, 12,  0,  0,  0, 12,  0,  0,
  ]),
  [PIECE_KIND.HORSE]: Object.freeze([
     4,  8, 16, 12,  4, 12, 16,  8,  4,
     6, 20, 48, 36, 28, 36, 48, 20,  6,
    12, 26, 44, 52, 46, 52, 44, 26, 12,
     8, 24, 38, 44, 44, 44, 38, 24,  8,
     6, 22, 34, 38, 36, 38, 34, 22,  6,
     2, 16, 28, 30, 30, 30, 28, 16,  2,
     0, 12, 22, 24, 20, 24, 22, 12,  0,
    -6,  8, 24, 16, 20, 16, 24,  8, -6,
   -10,  2,  8, 12,  4, 12,  8,  2, -10,
   -16, -6,  4,  0, -4,  0,  4, -6, -16,
  ]),
  [PIECE_KIND.CHARIOT]: Object.freeze([
    16, 24, 20, 28, 24, 28, 20, 24, 16,
    20, 32, 28, 42, 38, 42, 28, 32, 20,
    14, 26, 24, 34, 28, 34, 24, 26, 14,
    18, 30, 28, 36, 34, 36, 28, 30, 18,
    16, 28, 24, 34, 30, 34, 24, 28, 16,
    12, 22, 20, 30, 24, 30, 20, 22, 12,
     6, 18, 16, 24, 18, 24, 16, 18,  6,
     4, 16, 14, 22, 14, 22, 14, 16,  4,
     2, 14, 12, 20, 12, 20, 12, 14,  2,
   -10, 12,  8, 24,  6, 24,  8, 12, -10,
  ]),
  [PIECE_KIND.CANNON]: Object.freeze([
     6, 14, 16, 20, 22, 20, 16, 14,  6,
     6, 12, 14, 18, 24, 18, 14, 12,  6,
     4, 10, 12, 16, 28, 16, 12, 10,  4,
     2,  8, 12, 16, 26, 16, 12,  8,  2,
     0,  6, 10, 14, 24, 14, 10,  6,  0,
     0,  4,  8, 12, 20, 12,  8,  4,  0,
     0,  2,  6, 10, 18, 10,  6,  2,  0,
    -4,  4,  8, 14, 34, 14,  8,  4, -4,
    -6,  0,  4,  8, 18,  8,  4,  0, -6,
    -8, -2,  2,  6, 10,  6,  2, -2, -8,
  ]),
  [PIECE_KIND.SOLDIER]: Object.freeze([
     6,  10,  16,  22,  24,  22,  16,  10,  6,
    40,  70, 105, 130, 145, 130, 105,  70, 40,
    38,  68, 100, 124, 138, 124, 100,  68, 38,
    30,  58,  90, 110, 118, 110,  90,  58, 30,
    24,  46,  76,  92,  98,  92,  76,  46, 24,
     4,   0,  18,   0,  22,   0,  18,   0,  4,
     0,   0,   6,   0,  10,   0,   6,   0,  0,
     0,   0,   0,   0,   0,   0,   0,   0,  0,
     0,   0,   0,   0,   0,   0,   0,   0,  0,
     0,   0,   0,   0,   0,   0,   0,   0,  0,
  ]),
});
