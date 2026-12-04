// GitHub Pages 静态预览演示引擎：仅在无本地后端服务（如 github.io 或 ?demo=1）时自动启用。
// 让所有 15 款游戏在纯静态环境下均可进入真实渲染器并交互体验 Apple 简约风对局界面。
import { GAME_IDS } from './catalog.mjs';

const WINDS = ['E', 'S', 'W', 'N'];
const WIND_CN = { E: '东', S: '南', W: '西', N: '北' };

function clone(v) {
  return JSON.parse(JSON.stringify(v));
}

function makeId(prefix = 'demo') {
  return `${prefix}-${Math.random().toString(36).slice(2, 10)}`;
}

/* ------------------------------------------------------------------ 德州扑克演示 */

function initHoldem(seats = 6, mode = 'pve', humanSeat = 0) {
  const n = Math.max(2, Math.min(7, seats || 6));
  const me = mode === 'pve' ? Math.min(humanSeat || 0, n - 1) : null;
  const players = Array.from({ length: n }, (_, i) => ({
    seat: i,
    name: i === me ? '你' : `Bot ${i + 1}`,
    stack: i === 1 ? 990 : i === 2 ? 980 : 1000,
    bet: i === 1 ? 10 : i === 2 ? 20 : 0,
    folded: i > 2 && i !== me,
    allIn: false,
    out: false,
    cards: i === me ? ['As', 'Kh'] : [],
    hidden: 2,
    lastAction: i > 2 && i !== me ? '弃牌' : (i === 1 ? '小盲 10' : i === 2 ? '大盲 20' : null),
  }));
  return {
    streetIdx: 0,
    boardDeck: ['Ad', '7c', '2s', 'Kc', '9s'],
    view: {
      street: 'preflop',
      handNumber: 1,
      pot: 30,
      button: me ?? 0,
      toCall: 20,
      table: { currentBet: 20 },
      community: [],
      hand: me != null ? ['As', 'Kh'] : [],
      players,
      message: '翻牌前：静态演示模式，可体验跟注、加注浮层与摊牌流程',
    },
    legal: me != null ? holdemLegal(20, 40, 1000) : [],
    turn: me ?? 0,
    history: [
      { type: 'action', seat: 1, action: '小盲 10' },
      { type: 'action', seat: 2, action: '大盲 20' },
    ],
    outcome: null,
  };
}

function holdemLegal(toCall, minRaise, maxRaise) {
  const out = [{ id: 'fold', label: '弃牌' }];
  if (toCall > 0) out.push({ id: 'call', label: `跟注 ${toCall}` });
  else out.push({ id: 'check', label: '过牌' });
  if (maxRaise > minRaise) {
    out.push({ id: `raise:${minRaise}`, label: `加注至 ${minRaise}`, amount: minRaise });
    out.push({ id: `raise:${Math.min(maxRaise, minRaise * 2)}`, label: `加注至 ${Math.min(maxRaise, minRaise * 2)}`, amount: Math.min(maxRaise, minRaise * 2) });
    out.push({ id: `raise:${maxRaise}`, label: `全下 ${maxRaise}`, amount: maxRaise });
  }
  return out;
}

function stepHoldem(rec, actionId) {
  const s = rec.data;
  const v = s.view;
  const me = rec.humanSeat ?? 0;
  const pMe = v.players.find((p) => p.seat === me);
  if (actionId === 'fold') {
    if (pMe) { pMe.folded = true; pMe.lastAction = '弃牌'; }
    s.history.push({ type: 'action', seat: me, action: '弃牌' });
    s.legal = [];
    s.outcome = {
      winners: [2],
      reason: '你已弃牌，Bot 3 赢得底池（静态演示）',
      scores: v.players.map((p) => (p.seat === 2 ? p.stack + v.pot : p.stack)),
    };
    return;
  }
  const raiseMatch = /^raise:(\d+)$/.exec(String(actionId));
  const add = raiseMatch ? Math.max(v.toCall, Number(raiseMatch[1]) - (pMe?.bet || 0)) : v.toCall;
  if (pMe && add > 0) {
    const pay = Math.min(pMe.stack, add);
    pMe.stack -= pay;
    pMe.bet += pay;
    v.pot += pay;
    if (pMe.stack === 0) pMe.allIn = true;
    pMe.lastAction = raiseMatch ? `加注至 ${pMe.bet}` : (pay > 0 ? `跟注 ${pay}` : '过牌');
  }
  // Bot 2 演示跟注
  const bot2 = v.players[2];
  if (bot2 && !bot2.folded && pMe && pMe.bet > bot2.bet) {
    const diff = Math.min(bot2.stack, pMe.bet - bot2.bet);
    bot2.stack -= diff;
    bot2.bet += diff;
    v.pot += diff;
    bot2.lastAction = `跟注 ${pMe.bet}`;
  }
  s.history.push({ type: 'action', seat: me, action: pMe?.lastAction || String(actionId) });
  s.streetIdx += 1;
  const streets = ['preflop', 'flop', 'turn', 'river', 'showdown'];
  const counts = [0, 3, 4, 5, 5];
  const nextStreet = streets[Math.min(s.streetIdx, 4)];
  v.street = nextStreet;
  v.community = s.boardDeck.slice(0, counts[Math.min(s.streetIdx, 4)]);
  for (const p of v.players) p.bet = 0;
  v.toCall = 0;
  v.table = { currentBet: 0 };

  if (nextStreet === 'showdown' || pMe?.allIn) {
    v.street = 'showdown';
    v.community = s.boardDeck.slice();
    if (bot2) bot2.cards = ['Qd', 'Js'];
    if (pMe) pMe.stack += v.pot;
    v.message = '摊牌：你以两对（A、K）赢得底池';
    s.legal = [];
    s.outcome = {
      winners: [me],
      reason: '摊牌胜利：两对 A、K（静态演示局）',
      scores: v.players.map((p) => p.stack),
    };
  } else {
    const cn = { flop: '翻牌圈', turn: '转牌圈', river: '河牌圈' }[nextStreet] || nextStreet;
    v.message = `${cn}：轮到你行动，底池 ${v.pot}`;
    s.legal = holdemLegal(0, 20, pMe ? pMe.stack : 500);
  }
}

/* ------------------------------------------------------------------ 围棋 / 五子棋演示 */

function initGrid(game) {
  const size = game === 'go' ? 19 : 15;
  const board = Array.from({ length: size }, () => Array(size).fill(0));
  const seed = game === 'go'
    ? [[3, 3, 1], [3, 15, 2], [15, 3, 1], [15, 15, 2], [9, 9, 1], [15, 13, 2]]
    : [[7, 7, 1], [7, 8, 2], [6, 7, 1], [8, 8, 2], [8, 6, 1], [6, 8, 2]];
  for (const [r, c, v] of seed) board[r][c] = v;
  const last = seed[seed.length - 1];
  return {
    size,
    board,
    lastMove: { row: last[0], col: last[1] },
    moves: seed.length,
    history: seed.map(([r, c, v]) => ({ type: 'move', seat: v === 1 ? 0 : 1, action: `${r},${c}` })),
  };
}

function gridSnapshot(rec) {
  const { size, board, lastMove, moves, history } = rec.data;
  const legal = [];
  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) {
      if (board[r][c] === 0) legal.push({ id: `${r},${c}`, row: r, col: c, label: `落子 (${r + 1},${c + 1})` });
    }
  }
  return {
    view: {
      board: clone(board),
      size,
      myColor: 'b',
      komi: rec.game === 'go' ? 7.5 : null,
      captures: rec.game === 'go' ? [0, 0] : null,
      lastMove,
      moveCount: moves,
      message: '轮到黑方落子（静态演示：点击交叉点即可对弈）',
    },
    legal,
    turn: 0,
    history: clone(history),
    outcome: null,
  };
}

function stepGrid(rec, actionId) {
  const m = /^(\d+),(\d+)$/.exec(String(actionId));
  if (!m) return;
  const r = Number(m[1]);
  const c = Number(m[2]);
  const { size, board, history } = rec.data;
  if (r < 0 || r >= size || c < 0 || c >= size || board[r][c] !== 0) return;
  board[r][c] = 1;
  rec.data.moves += 1;
  history.push({ type: 'move', seat: 0, action: `${r},${c}` });
  // 演示白棋在附近回应一子
  const dirs = [[0, 1], [1, 0], [-1, 0], [0, -1], [1, 1], [-1, -1], [1, -1], [-1, 1]];
  for (const [dr, dc] of dirs) {
    const nr = r + dr;
    const nc = c + dc;
    if (nr >= 0 && nr < size && nc >= 0 && nc < size && board[nr][nc] === 0) {
      board[nr][nc] = 2;
      rec.data.lastMove = { row: nr, col: nc };
      rec.data.moves += 1;
      history.push({ type: 'move', seat: 1, action: `${nr},${nc}` });
      return;
    }
  }
  rec.data.lastMove = { row: r, col: c };
}

/* ------------------------------------------------------------------ 中国象棋演示 */

function initXiangqi() {
  const grid = [
    ['r', 'n', 'b', 'a', 'k', 'a', 'b', 'n', 'r'],
    [null, null, null, null, null, null, null, null, null],
    [null, 'c', null, null, null, null, null, 'c', null],
    ['p', null, 'p', null, 'p', null, 'p', null, 'p'],
    [null, null, null, null, null, null, null, null, null],
    [null, null, null, null, null, null, null, null, null],
    ['P', null, 'P', null, 'P', null, 'P', null, 'P'],
    [null, 'C', null, null, null, null, null, 'C', null],
    [null, null, null, null, null, null, null, null, null],
    ['R', 'N', 'B', 'A', 'K', 'A', 'B', 'N', 'R'],
  ];
  return {
    grid,
    fullMove: 1,
    lastMove: null,
    capturedBy: { red: [], black: [] },
    stepIdx: 0,
    history: [],
  };
}

function xqLegal(grid) {
  const out = [];
  const add = (fr, fc, tr, tc, label) => {
    if (grid[fr]?.[fc] && /^[RNBAKCP]$/.test(grid[fr][fc])) {
      const files = 'abcdefghi';
      const id = `${files[fc]}${9 - fr}${files[tc]}${9 - tr}`;
      out.push({ id, from: [fr, fc], to: [tr, tc], label });
    }
  };
  add(7, 7, 7, 4, '炮二平五');
  add(7, 1, 7, 4, '炮八平五');
  add(9, 7, 7, 6, '马二进三');
  add(9, 1, 7, 2, '马八进七');
  add(6, 2, 5, 2, '兵七进一');
  add(6, 6, 5, 6, '兵三进一');
  add(9, 6, 7, 4, '相三进五');
  add(9, 5, 8, 4, '仕四进五');
  add(7, 4, 3, 4, '炮五进四');
  add(7, 6, 5, 5, '马三进四');
  add(5, 2, 4, 2, '兵七进一');
  return out;
}

function stepXiangqi(rec, actionId) {
  const legal = xqLegal(rec.data.grid);
  const mv = legal.find((x) => x.id === actionId);
  if (!mv) return;
  const [fr, fc] = mv.from;
  const [tr, tc] = mv.to;
  const cap = rec.data.grid[tr][tc];
  if (cap) rec.data.capturedBy.red.push(cap);
  rec.data.grid[tr][tc] = rec.data.grid[fr][fc];
  rec.data.grid[fr][fc] = null;
  rec.data.history.push({ type: 'move', seat: 0, action: mv.label });

  const replies = [
    [[2, 1], [2, 4], '炮2平5'],
    [[0, 7], [2, 6], '马8进7'],
    [[3, 6], [4, 6], '卒7进1'],
    [[0, 1], [2, 2], '马2进3'],
  ];
  const rep = replies[rec.data.stepIdx % replies.length];
  rec.data.stepIdx += 1;
  const [[rfr, rfc], [rtr, rtc], rlbl] = rep;
  if (rec.data.grid[rfr]?.[rfc] && /^[rnbakcp]$/.test(rec.data.grid[rfr][rfc])) {
    rec.data.grid[rtr][rtc] = rec.data.grid[rfr][rfc];
    rec.data.grid[rfr][rfc] = null;
    const files = 'abcdefghi';
    rec.data.lastMove = { from: `${files[rfc]}${9 - rfr}`, to: `${files[rtc]}${9 - rtr}` };
    rec.data.history.push({ type: 'move', seat: 1, action: rlbl });
  } else {
    const files = 'abcdefghi';
    rec.data.lastMove = { from: `${files[fc]}${9 - fr}`, to: `${files[tc]}${9 - tr}` };
  }
  rec.data.fullMove += 1;
}

/* ------------------------------------------------------------------ 国际象棋演示 */

function initChess() {
  const board = [
    ['r', 'n', 'b', 'q', 'k', 'b', 'n', 'r'],
    ['p', 'p', 'p', 'p', 'p', 'p', 'p', 'p'],
    [null, null, null, null, null, null, null, null],
    [null, null, null, null, null, null, null, null],
    [null, null, null, null, null, null, null, null],
    [null, null, null, null, null, null, null, null],
    ['P', 'P', 'P', 'P', 'P', 'P', 'P', 'P'],
    ['R', 'N', 'B', 'Q', 'K', 'B', 'N', 'R'],
  ];
  return { board, fullmoveNumber: 1, lastMove: null, captured: { w: [], b: [] }, stepIdx: 0, history: [] };
}

function chessLegal(board) {
  const out = [];
  const files = 'abcdefgh';
  const add = (fr, fc, tr, tc) => {
    if (board[fr]?.[fc] && /^[RNBQKP]$/.test(board[fr][fc])) {
      const id = `${files[fc]}${8 - fr}${files[tc]}${8 - tr}`;
      out.push({ id, from: [fr, fc], to: [tr, tc], label: id });
    }
  };
  add(6, 4, 4, 4); add(6, 4, 5, 4);
  add(6, 3, 4, 3); add(6, 3, 5, 3);
  add(6, 2, 4, 2); add(7, 6, 5, 5); add(7, 1, 5, 2);
  add(7, 5, 4, 2); add(7, 5, 3, 1); add(5, 5, 3, 4);
  return out;
}

function stepChess(rec, actionId) {
  const mv = chessLegal(rec.data.board).find((x) => x.id === actionId);
  if (!mv) return;
  const [fr, fc] = mv.from;
  const [tr, tc] = mv.to;
  const cap = rec.data.board[tr][tc];
  if (cap) rec.data.captured.w.push(cap.toLowerCase());
  rec.data.board[tr][tc] = rec.data.board[fr][fc];
  rec.data.board[fr][fc] = null;
  rec.data.history.push({ type: 'move', seat: 0, action: mv.id });

  const replies = [[[1, 4], [3, 4]], [[0, 1], [2, 2]], [[0, 6], [2, 5]], [[1, 3], [2, 3]]];
  const rep = replies[rec.data.stepIdx % replies.length];
  rec.data.stepIdx += 1;
  const files = 'abcdefgh';
  const [[rfr, rfc], [rtr, rtc]] = rep;
  if (rec.data.board[rfr]?.[rfc] && /^[rnbqkp]$/.test(rec.data.board[rfr][rfc])) {
    rec.data.board[rtr][rtc] = rec.data.board[rfr][rfc];
    rec.data.board[rfr][rfc] = null;
    rec.data.lastMove = { from: `${files[rfc]}${8 - rfr}`, to: `${files[rtc]}${8 - rtr}` };
    rec.data.history.push({ type: 'move', seat: 1, action: `${files[rfc]}${8 - rfr}${files[rtc]}${8 - rtr}` });
  }
  rec.data.fullmoveNumber += 1;
}

/* ------------------------------------------------------------------ 麻将演示（6 种地方规则通用） */

function mkTile(code, id, red = false) {
  return { id, code, suit: code[1], rank: Number(code[0]), copy: 0, red };
}

function initMahjong(variant) {
  const hand = ['1m', '2m', '3m', '5m', '6m', '2p', '3p', '4p', '6s', '7s', '8s', '1z', '5z'].map((c, i) => mkTile(c, 100 + i));
  const drawn = mkTile('4m', 120);
  const drawPool = ['7m', '5p', '9s', '2z', '3m', '6p', '8m', '1p', '4s', '7p'].map((c, i) => mkTile(c, 200 + i));
  const mkPlayer = (seat, extra = {}) => ({
    seat, seatWind: WINDS[seat], seatWindLabel: WIND_CN[WINDS[seat]], score: variant === 'mj-riichi' ? 25000 : 100,
    active: true, won: false, riichi: false, doubleRiichi: false, ippatsu: false, isMenzen: true,
    handCount: 13, standingCount: 13, hasDrawnTile: false,
    hand: null, drawnTile: null, pendingSwapTiles: null, pendingSwapCount: 0, swapReceipt: null,
    voidSuit: null, voidSuitSelected: false, melds: [], discards: [], discardLog: [], flowers: [], winRecord: null,
    ...extra,
  });
  const players = [
    mkPlayer(0, { hand, drawnTile: drawn, handCount: 14, hasDrawnTile: true, discardLog: [{ tileId: 10, code: '9m', red: false, turn: 1 }], discards: [mkTile('9m', 10)] }),
    mkPlayer(1, { discardLog: [{ tileId: 11, code: '1p', red: false, turn: 2 }], discards: [mkTile('1p', 11)] }),
    mkPlayer(2, { discardLog: [{ tileId: 12, code: '4z', red: false, turn: 3 }], discards: [mkTile('4z', 12)] }),
    mkPlayer(3, { discardLog: [{ tileId: 13, code: '9p', red: false, turn: 4 }], discards: [mkTile('9p', 13)] }),
  ];
  return { variant, players, drawPool, drawIdx: 0, wallRemaining: 62, turnNumber: 5, history: [] };
}

function mahjongSnapshot(rec) {
  const d = rec.data;
  const me = d.players[0];
  const all = [...(me.hand || []), ...(me.drawnTile ? [me.drawnTile] : [])];
  const legal = all.map((t) => ({
    id: `discard:${t.id}`, type: 'discard', label: `打出 ${t.code}`, tileId: t.id, tile: t,
    isTsumogiri: Boolean(me.drawnTile && t.id === me.drawnTile.id),
  }));
  return {
    view: {
      kind: 'mahjong', gameId: d.variant, variant: d.variant, version: '1.0.0', phase: 'play_turn',
      setupPhaseId: null, seats: 4, viewerSeat: 0, roundWind: 'E', roundWindLabel: '东', dealer: 0, currentSeat: 0,
      activeSeats: [0, 1, 2, 3], turnNumber: d.turnNumber, dice: [3, 5], deckSize: 136,
      wallRemaining: d.wallRemaining, deadWallCount: d.variant === 'mj-riichi' ? 14 : 0,
      rinshanRemaining: 0,
      doraIndicators: d.variant === 'mj-riichi' ? [mkTile('4p', 400)] : [],
      doraCodes: d.variant === 'mj-riichi' ? ['5p'] : [],
      uraDoraIndicators: [], riichiSticks: 0, honba: 0, tableKongs: 0,
      hand: me.hand, drawnTile: me.drawnTile, pendingDiscard: null, claimWindow: null,
      table: { players: d.players, wildTileCodes: d.variant === 'mj-hunan' ? ['5z'] : [], swapDirection: null },
      players: d.players, recentEvents: [], settlement: null, ruleSummary: {},
      message: `轮到你行动（余牌 ${d.wallRemaining} 张 · 静态演示）`,
    },
    legal,
    turn: 0,
    history: clone(d.history),
    outcome: null,
  };
}

function stepMahjong(rec, actionId) {
  const m = /^discard:(\d+)$/.exec(String(actionId));
  if (!m) return;
  const tid = Number(m[1]);
  const d = rec.data;
  const me = d.players[0];
  const pool = [...me.hand, ...(me.drawnTile ? [me.drawnTile] : [])];
  const idx = pool.findIndex((t) => t.id === tid);
  if (idx < 0) return;
  const [thrown] = pool.splice(idx, 1);
  me.hand = pool;
  me.discards.push(thrown);
  me.discardLog.push({ tileId: thrown.id, code: thrown.code, red: false, turn: d.turnNumber });
  d.history.push({ type: 'discard', seat: 0, action: `打出 ${thrown.code}` });
  const next = d.drawPool[d.drawIdx % d.drawPool.length];
  d.drawIdx += 1;
  me.drawnTile = { ...next, id: 300 + d.drawIdx };
  d.wallRemaining = Math.max(0, d.wallRemaining - 4);
  d.turnNumber += 1;
}

/* ------------------------------------------------------------------ 二十一点演示 */

function initBlackjack() {
  return {
    phase: 'player_turn',
    dealerCards: ['Th', '7c'],
    dealerRevealed: false,
    playerCards: ['As', '8d'],
    bet: 50,
    chips: 950,
    drawDeck: ['2c', '5h', '4s', '9d'],
    drawIdx: 0,
    history: [{ type: 'deal', seat: 0, action: '下注 50' }],
    outcome: null,
  };
}

function bjTotal(cards) {
  let sum = 0; let aces = 0;
  for (const c of cards) {
    const r = c[0];
    if (r === 'A') { sum += 11; aces += 1; }
    else if ('TJQK'.includes(r)) sum += 10;
    else sum += Number(r) || 0;
  }
  while (sum > 21 && aces > 0) { sum -= 10; aces -= 1; }
  return { total: sum, soft: aces > 0 };
}

function blackjackSnapshot(rec) {
  const d = rec.data;
  const pt = bjTotal(d.playerCards);
  const dt = bjTotal(d.dealerRevealed ? d.dealerCards : [d.dealerCards[0]]);
  return {
    view: {
      phase: d.phase,
      viewerSeat: 0,
      turnSeat: d.outcome ? null : 0,
      turnHandIndex: 0,
      handNumber: 1,
      maxHands: 10,
      handsCompleted: d.outcome ? 1 : 0,
      rules: { maxHands: 10, soft17: 'stand' },
      shoe: { remaining: 298, total: 312 },
      table: {
        dealer: {
          cards: d.dealerRevealed ? d.dealerCards : [d.dealerCards[0]],
          holeCardHidden: !d.dealerRevealed,
          revealed: d.dealerRevealed,
          total: d.dealerRevealed ? dt.total : null,
          visibleTotal: dt.total,
          isSoft: dt.soft,
          isBust: dt.total > 21,
          isBlackjack: false,
        },
        seats: [{
          seat: 0, chips: d.chips, active: true,
          hands: [{
            cards: d.playerCards, bet: d.bet, total: pt.total, isSoft: pt.soft,
            isBust: pt.total > 21, status: d.outcome ? 'settled' : 'playing',
          }],
        }],
      },
      message: d.outcome ? d.outcome.reason : '你的回合：可选择要牌、停牌或加倍（静态演示）',
    },
    legal: d.outcome ? [] : [
      { id: 'hit', label: '要牌' },
      { id: 'stand', label: '停牌' },
      { id: 'double', label: '加倍' },
    ],
    turn: d.outcome ? null : 0,
    history: clone(d.history),
    outcome: d.outcome,
  };
}

function stepBlackjack(rec, actionId) {
  const d = rec.data;
  if (actionId === 'hit' || actionId === 'double') {
    const c = d.drawDeck[d.drawIdx % d.drawDeck.length];
    d.drawIdx += 1;
    d.playerCards.push(c);
    if (actionId === 'double') { d.chips -= d.bet; d.bet *= 2; }
    d.history.push({ type: 'action', seat: 0, action: actionId === 'double' ? '加倍要牌' : '要牌' });
    const pt = bjTotal(d.playerCards);
    if (pt.total > 21 || actionId === 'double') actionId = 'stand';
  }
  if (actionId === 'stand') {
    d.dealerRevealed = true;
    d.phase = 'finished';
    const pt = bjTotal(d.playerCards).total;
    const dt = bjTotal(d.dealerCards).total;
    const win = pt <= 21 && (dt > 21 || pt > dt);
    if (win) d.chips += d.bet * 2;
    else if (pt === dt && pt <= 21) d.chips += d.bet;
    d.outcome = {
      winners: win ? [0] : [],
      reason: pt > 21 ? `爆牌（${pt} 点）` : (win ? `你以 ${pt} 点击败庄家 ${dt} 点（静态演示）` : `庄家 ${dt} 点获胜（静态演示）`),
      scores: [d.chips],
    };
  }
}

/* ------------------------------------------------------------------ 十三水演示 */

function initChinesePoker() {
  const handIds = ['As', 'Ks', 'Qs', 'Ah', 'Kh', '9h', '8h', '7h', '6h', '5h', 'Qd', 'Jd', '2c'];
  return { handIds, settled: false, history: [], outcome: null };
}

function chinesePokerSnapshot(rec) {
  const d = rec.data;
  const players = [0, 1, 2, 3].map((s) => ({ seat: s, name: s === 0 ? '你' : `Bot ${s}`, score: 0, ready: s > 0 || d.settled }));
  return {
    view: {
      phase: d.settled ? 'settled' : 'arrange',
      seats: 4,
      viewerSeat: 0,
      handIds: d.handIds,
      players,
      message: d.settled ? '已完成摆牌比牌（静态演示）' : '请将 13 张牌摆成头墩 3 张、中墩 5 张、尾墩 5 张（静态演示）',
    },
    legal: d.settled ? [] : [{ id: 'arrange:As,Ks,Qs|Ah,Kh,Qd,Jd,2c|9h,8h,7h,6h,5h', label: '推荐摆法（同花顺尾墩）' }],
    turn: d.settled ? null : 0,
    history: clone(d.history),
    outcome: d.outcome,
  };
}

/* ------------------------------------------------------------------ 俄罗斯方块 & 坦克演示 */

function initTetris() {
  const board = Array.from({ length: 20 }, () => Array(10).fill(0));
  const preset = [
    [19, 0, 'J'], [19, 1, 'J'], [19, 2, 'J'], [19, 3, 'O'], [19, 4, 'O'], [19, 6, 'S'], [19, 7, 'S'], [19, 8, 'I'], [19, 9, 'I'],
    [18, 0, 'J'], [18, 3, 'O'], [18, 4, 'O'], [18, 5, 'S'], [18, 6, 'S'],
  ];
  for (const [r, c, t] of preset) board[r][c] = t;
  return {
    board,
    active: { type: 'T', x: 4, y: 3, rot: 0 },
    next: ['I', 'L', 'S', 'O', 'Z'],
    score: 240,
    lines: 2,
    level: 1,
    history: [],
  };
}

function tetrisSnapshot(rec) {
  const d = rec.data;
  return {
    view: {
      board: clone(d.board),
      active: { ...d.active },
      ghost: { x: d.active.x, y: 17 },
      next: d.next,
      score: d.score,
      lines: d.lines,
      level: d.level,
      message: '键盘方向键移动与旋转，空格硬降（静态演示）',
    },
    legal: [
      { id: 'left', label: '左移' },
      { id: 'right', label: '右移' },
      { id: 'rotate_cw', label: '顺转' },
      { id: 'rotate_ccw', label: '逆转' },
      { id: 'soft_drop', label: '软降' },
      { id: 'hard_drop', label: '硬降' },
    ],
    turn: 0,
    history: clone(d.history),
    outcome: null,
  };
}

function stepTetris(rec, actionId) {
  const d = rec.data;
  if (actionId === 'left') d.active.x = Math.max(0, d.active.x - 1);
  else if (actionId === 'right') d.active.x = Math.min(7, d.active.x + 1);
  else if (actionId === 'rotate_cw') d.active.rot = (d.active.rot + 1) % 4;
  else if (actionId === 'rotate_ccw') d.active.rot = (d.active.rot + 3) % 4;
  else if (actionId === 'soft_drop') d.active.y = Math.min(16, d.active.y + 1);
  else if (actionId === 'hard_drop') {
    d.score += 30;
    const nextType = d.next.shift() || 'T';
    d.next.push(d.active.type);
    d.active = { type: nextType, x: 4, y: 2, rot: 0 };
  }
  d.history.push({ type: 'action', seat: 0, action: String(actionId) });
}

function initTanks() {
  const map = [
    '#############',
    '#.....B.....#',
    '#.B.#...#.B.#',
    '#...*...*...#',
    '#.B..~.~..B.#',
    '#.....B.....#',
    '#.B..~.~..B.#',
    '#...*...*...#',
    '#.B.#...#.B.#',
    '#.....B.....#',
    '#############',
  ];
  return {
    map,
    tick: 12,
    tanks: [
      { seat: 0, x: 2, y: 8, dir: 0, hp: 3, maxHp: 3, alive: true, score: 1 },
      { seat: 1, x: 10, y: 2, dir: 2, hp: 3, maxHp: 3, alive: true, score: 0 },
      { seat: 2, x: 10, y: 8, dir: 3, hp: 2, maxHp: 3, alive: true, score: 0 },
      { seat: 3, x: 2, y: 2, dir: 1, hp: 3, maxHp: 3, alive: true, score: 0 },
    ],
    bullets: [{ x: 6, y: 5, dir: 1, owner: 0 }],
    history: [],
  };
}

function tanksSnapshot(rec) {
  const d = rec.data;
  return {
    view: {
      map: d.map,
      tanks: clone(d.tanks),
      bullets: clone(d.bullets),
      tick: d.tick,
      message: 'WASD / 方向键移动，空格开火（静态演示）',
    },
    legal: [
      { id: 'up', label: '向上移动' },
      { id: 'down', label: '向下移动' },
      { id: 'left', label: '向左移动' },
      { id: 'right', label: '向右移动' },
      { id: 'fire', label: '开火' },
      { id: 'wait', label: '待命' },
    ],
    turn: 0,
    history: clone(d.history),
    outcome: null,
  };
}

function stepTanks(rec, actionId) {
  const d = rec.data;
  const me = d.tanks[0];
  const deltas = { up: [0, -1, 0], right: [1, 0, 1], down: [0, 1, 2], left: [-1, 0, 3] };
  if (deltas[actionId]) {
    const [dx, dy, dir] = deltas[actionId];
    me.dir = dir;
    const nx = me.x + dx;
    const ny = me.y + dy;
    const ch = d.map[ny]?.[nx];
    if (ch === '.' || ch === '*') { me.x = nx; me.y = ny; }
  } else if (actionId === 'fire') {
    d.bullets = [{ x: me.x, y: Math.max(1, me.y - 1), dir: me.dir, owner: 0 }];
  }
  d.tick += 1;
  d.history.push({ type: 'action', seat: 0, action: String(actionId) });
}

/* ------------------------------------------------------------------ 演示 API 工厂 */

export function isStaticPreviewHost() {
  if (typeof location === 'undefined') return false;
  const q = new URLSearchParams(location.search);
  if (q.get('demo') === '1') return true;
  return /\.github\.io$/i.test(location.hostname) || location.protocol === 'file:';
}

export function createDemoApi() {
  const matches = new Map();
  const tournaments = new Map();

  function buildSnap(rec) {
    let payload;
    if (rec.game === 'holdem') payload = rec.data;
    else if (rec.game === 'go' || rec.game === 'gomoku') payload = gridSnapshot(rec);
    else if (rec.game === 'xiangqi') {
      payload = {
        view: {
          grid: clone(rec.data.grid),
          perspective: 'red',
          fullMove: rec.data.fullMove,
          lastMove: rec.data.lastMove,
          capturedBy: clone(rec.data.capturedBy),
          message: '轮到红方行棋（静态演示：点击棋子即可走棋）',
        },
        legal: xqLegal(rec.data.grid),
        turn: 0,
        history: clone(rec.data.history),
        outcome: null,
      };
    } else if (rec.game === 'chess') {
      payload = {
        view: {
          board: clone(rec.data.board),
          myColor: 'w',
          fullmoveNumber: rec.data.fullmoveNumber,
          lastMove: rec.data.lastMove,
          captured: clone(rec.data.captured),
          message: '轮到白方行棋（静态演示：点击或拖拽棋子走棋）',
        },
        legal: chessLegal(rec.data.board),
        turn: 0,
        history: clone(rec.data.history),
        outcome: null,
      };
    } else if (rec.game.startsWith('mj-')) payload = mahjongSnapshot(rec);
    else if (rec.game === 'blackjack') payload = blackjackSnapshot(rec);
    else if (rec.game === 'chinese-poker') payload = chinesePokerSnapshot(rec);
    else if (rec.game === 'tetris') payload = tetrisSnapshot(rec);
    else payload = tanksSnapshot(rec);

    return {
      id: rec.id,
      token: rec.token,
      game: rec.game,
      mode: rec.mode,
      seats: rec.seats,
      humanSeat: rec.humanSeat,
      sequence: rec.sequence,
      view: payload.view,
      legal: payload.legal,
      turn: payload.turn,
      history: payload.history,
      outcome: payload.outcome,
      commitment: { algorithm: 'demo-preview', hash: 'static-github-pages-preview' },
    };
  }

  function createRec(body) {
    const game = body.game || 'holdem';
    const seats = body.seats || (game === 'holdem' ? 6 : game.startsWith('mj-') ? 4 : 2);
    const mode = body.mode || 'pve';
    const humanSeat = mode === 'pve' ? (body.humanSeat ?? 0) : null;
    let data;
    if (game === 'holdem') data = initHoldem(seats, mode, humanSeat ?? 0);
    else if (game === 'go' || game === 'gomoku') data = initGrid(game);
    else if (game === 'xiangqi') data = initXiangqi();
    else if (game === 'chess') data = initChess();
    else if (game.startsWith('mj-')) data = initMahjong(game);
    else if (game === 'blackjack') data = initBlackjack();
    else if (game === 'chinese-poker') data = initChinesePoker();
    else if (game === 'tetris') data = initTetris();
    else data = initTanks();

    const rec = { id: makeId('demo'), token: 'demo-token', game, mode, seats, humanSeat, sequence: 1, data };
    matches.set(rec.id, rec);
    return rec;
  }

  return {
    isDemo: true,
    async catalog() {
      return {
        tournamentEntrants: false,
        games: GAME_IDS.map((id) => ({
          id,
          ready: true,
          version: 'demo',
          publicOptions: id === 'go' ? ['boardSize', 'komi', 'randomFirst']
            : id === 'mj-riichi' ? ['akaDora', 'kuitan', 'kiriageMangan', 'abortiveDraws']
              : id === 'xiangqi' ? ['randomFirst', 'noCaptureLimit']
                : [],
        })),
      };
    },
    async createMatch(body) {
      return buildSnap(createRec(body || {}));
    },
    async getMatch(id) {
      const rec = matches.get(id);
      if (!rec) throw new Error('演示对局已过期，请从大厅重新进入');
      return buildSnap(rec);
    },
    async act(id, _token, { action }) {
      const rec = matches.get(id);
      if (!rec) throw new Error('演示对局已过期，请从大厅重新进入');
      rec.sequence += 1;
      if (rec.game === 'holdem') stepHoldem(rec, action);
      else if (rec.game === 'go' || rec.game === 'gomoku') stepGrid(rec, action);
      else if (rec.game === 'xiangqi') stepXiangqi(rec, action);
      else if (rec.game === 'chess') stepChess(rec, action);
      else if (rec.game.startsWith('mj-')) stepMahjong(rec, action);
      else if (rec.game === 'blackjack') stepBlackjack(rec, action);
      else if (rec.game === 'chinese-poker') {
        rec.data.settled = true;
        rec.data.outcome = { winners: [0], reason: '你以同花顺尾墩赢得本局（静态演示）', scores: [12, -4, -4, -4] };
      } else if (rec.game === 'tetris') stepTetris(rec, action);
      else stepTanks(rec, action);
      return buildSnap(rec);
    },
    async step(id) {
      return this.getMatch(id);
    },
    async undoMatch(id) {
      return this.getMatch(id);
    },
    async resignMatch(id) {
      const rec = matches.get(id);
      if (!rec) throw new Error('演示对局已过期');
      const snap = buildSnap(rec);
      snap.legal = [];
      snap.outcome = { winners: [1], reason: '已认输（静态演示）', scores: [0, 1] };
      return snap;
    },
    async createTournament(body) {
      const id = makeId('tour');
      const seats = body?.seats || 6;
      const players = Array.from({ length: seats }, (_, i) => ({ id: `p${i}`, name: i === 0 ? '你' : `Bot ${i + 1}`, human: i === 0 }));
      const t = {
        id, token: 'demo-tour', game: body?.game || 'holdem', status: 'running', completed: 0,
        players,
        standings: players.map((p, i) => ({ id: p.id, name: p.name, rank: i + 1, stack: body?.startingStack || 1000, forfeited: false })),
      };
      tournaments.set(id, t);
      return t;
    },
    async joinTournament(id) { return tournaments.get(id); },
    async startTournament(id) { return tournaments.get(id); },
    async nextFixture(id) {
      const t = tournaments.get(id) || { id, game: 'holdem', players: [{ name: '你', human: true }] };
      const rec = createRec({ game: t.game || 'holdem', seats: t.players.length || 6, mode: 'pve', humanSeat: 0 });
      const snap = buildSnap(rec);
      return {
        ...t,
        fixture: { id: (t.completed || 0) + 1, matchId: snap.id, token: snap.token, names: t.players.map((p) => p.name) },
        match: snap,
      };
    },
    async settleFixture(id) {
      const t = tournaments.get(id);
      if (t) t.completed += 1;
      return t || { id, status: 'running', completed: 1, players: [], standings: [] };
    },
    async analysis() { throw new Error('静态预览模式不支持深度复盘分析，请在本地运行 npm start 体验完整功能'); },
    async replay() { throw new Error('静态预览模式不支持完整回放，请在本地运行 npm start 体验完整功能'); },
    async replayAll() { return { events: [] }; },
    async botCompile() { throw new Error('静态预览模式未连接本地编译服务，请在本地运行 npm start'); },
    async botValidate() { throw new Error('静态预览模式未连接本地校验服务，请在本地运行 npm start'); },
  };
}
