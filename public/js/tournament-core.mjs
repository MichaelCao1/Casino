// 赛事编排（纯逻辑）：循环赛、瑞士制、多人桌轮转；记分、破同分、并列名次、重复结算防护。
// 每张桌子对应服务端一局真实对局；本模块只负责对阵与名次。

export const FORMATS = Object.freeze({
  rr: { id: 'rr', label: '循环赛', note: '每两名选手各交手一次，逐轮交替先后手。人数为奇数时每轮一人轮空。' },
  swiss: { id: 'swiss', label: '瑞士制', note: '按积分相近配对并避免重复交手，轮空给当前排名最低且未轮空过的选手。' },
  tables: { id: 'tables', label: '多人桌轮转', note: '每轮按固定种子重新分桌并轮换座次，按桌内名次记分。' },
});

export const TIEBREAK_TEXT = '轮空记 1 分且不计对手分。两人局胜 1 分、和 0.5 分、负 0 分；多人桌按名次记分（末位 0 分，每高一名加 1 分，同分平分）。破同分依次比较积分、对手分（Buchholz）、累计局分，仍相同则并列。';

export function formatsFor(game) {
  if (!game) return [];
  if (game.maxSeats === 2 && game.minSeats <= 2) return [FORMATS.rr, FORMATS.swiss];
  if (game.minSeats <= 2 && game.maxSeats > 2) return [FORMATS.tables, FORMATS.rr, FORMATS.swiss];
  return [FORMATS.tables];
}

export function roundRobin(n) {
  const ids = Array.from({ length: n }, (_, i) => i);
  if (n % 2) ids.push(null);
  const m = ids.length;
  const rounds = [];
  let arr = ids.slice();
  for (let r = 0; r < m - 1; r++) {
    const tables = [];
    for (let i = 0; i < m / 2; i++) {
      let a = arr[i];
      let b = arr[m - 1 - i];
      if (a === null || b === null) {
        tables.push({ seats: [a ?? b], bye: true });
        continue;
      }
      if ((r + i) % 2 === 1) [a, b] = [b, a];
      tables.push({ seats: [a, b], bye: false });
    }
    rounds.push(tables);
    arr = [arr[0], arr[m - 1], ...arr.slice(1, m - 1)];
  }
  return rounds;
}

function pairKey(a, b) {
  return a < b ? `${a}-${b}` : `${b}-${a}`;
}

function backtrack(pool, played) {
  if (!pool.length) return [];
  const [a, ...rest] = pool;
  for (let i = 0; i < rest.length; i++) {
    const b = rest[i];
    if (played.has(pairKey(a, b))) continue;
    const sub = backtrack(rest.filter((_, j) => j !== i), played);
    if (sub) return [[a, b], ...sub];
  }
  return null;
}

export function swissPairings(n, tables) {
  const st = standings(n, tables);
  const played = new Set();
  const byes = new Set();
  const firsts = new Map();
  for (const t of tables) {
    if (t.bye) byes.add(t.seats[0]);
    else if (t.seats.length === 2) {
      played.add(pairKey(t.seats[0], t.seats[1]));
      firsts.set(t.seats[0], (firsts.get(t.seats[0]) || 0) + 1);
    }
  }
  const order = st.map((r) => r.id);
  let byeId = null;
  if (order.length % 2) {
    for (let i = order.length - 1; i >= 0; i--) {
      if (!byes.has(order[i])) { byeId = order[i]; break; }
    }
    if (byeId == null) byeId = order[order.length - 1];
  }
  const pool = order.filter((id) => id !== byeId);
  let pairs = backtrack(pool, played);
  if (!pairs) {
    pairs = [];
    for (let i = 0; i + 1 < pool.length; i += 2) pairs.push([pool[i], pool[i + 1]]);
  }
  const out = pairs.map(([a, b]) => {
    const fa = firsts.get(a) || 0;
    const fb = firsts.get(b) || 0;
    return { seats: fa <= fb ? [a, b] : [b, a], bye: false };
  });
  if (byeId != null) out.push({ seats: [byeId], bye: true });
  return out;
}

export function tableRotation(n, seats, rounds) {
  const out = [];
  for (let r = 0; r < rounds; r++) {
    const order = Array.from({ length: n }, (_, i) => i);
    if (r > 0) {
      let s = Math.imul(r + 1, 2654435761) >>> 0;
      for (let i = n - 1; i > 0; i--) {
        s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
        const j = s % (i + 1);
        [order[i], order[j]] = [order[j], order[i]];
      }
    }
    const tables = [];
    for (let t = 0; t * seats < n; t++) {
      const members = order.slice(t * seats, t * seats + seats);
      const shift = members.length ? r % members.length : 0;
      tables.push({ seats: [...members.slice(shift), ...members.slice(0, shift)], bye: members.length < 2 });
    }
    out.push(tables);
  }
  return out;
}

function fin(v) {
  return typeof v === 'number' && Number.isFinite(v) ? v : 0;
}

export function scoreTable(table, outcome) {
  const res = {};
  if (table.bye) {
    res[table.seats[0]] = { points: 1, result: 'bye', score: 0 };
    return res;
  }
  const winners = new Set(Array.isArray(outcome && outcome.winners) ? outcome.winners : []);
  const scores = Array.isArray(outcome && outcome.scores) ? outcome.scores : [];
  if (table.seats.length === 2) {
    const draw = winners.size !== 1;
    table.seats.forEach((id, s) => {
      const w = winners.has(s);
      res[id] = { points: draw ? 0.5 : w ? 1 : 0, result: draw ? 'draw' : w ? 'win' : 'loss', score: fin(scores[s]) };
    });
    return res;
  }
  const n = table.seats.length;
  const order = table.seats.map((id, s) => ({ id, score: fin(scores[s]), win: winners.has(s) ? 1 : 0 }));
  order.sort((a, b) => (b.win - a.win) || (b.score - a.score));
  let i = 0;
  while (i < order.length) {
    let j = i;
    while (j + 1 < order.length && order[j + 1].win === order[i].win && order[j + 1].score === order[i].score) j++;
    let sum = 0;
    for (let k = i; k <= j; k++) sum += n - 1 - k;
    const pts = sum / (j - i + 1);
    for (let k = i; k <= j; k++) {
      res[order[k].id] = { points: pts, result: order[k].win ? 'win' : 'place', place: i + 1, score: order[k].score };
    }
    i = j + 1;
  }
  return res;
}

export function standings(n, tables) {
  const rows = Array.from({ length: n }, (_, id) => ({
    id, played: 0, points: 0, wins: 0, draws: 0, losses: 0, byes: 0, score: 0, opponents: [], buchholz: 0, rank: 0,
  }));
  for (const t of tables) {
    if (!t.awards) continue;
    for (const [idStr, a] of Object.entries(t.awards)) {
      const id = Number(idStr);
      const r = rows[id];
      if (!r) continue;
      r.points += a.points;
      r.score += a.score || 0;
      if (a.result === 'bye') { r.byes++; continue; }
      r.played++;
      if (a.result === 'win') r.wins++;
      else if (a.result === 'draw') r.draws++;
      else if (a.result === 'loss') r.losses++;
      for (const o of t.seats) if (o !== id) r.opponents.push(o);
    }
  }
  for (const r of rows) r.buchholz = r.opponents.reduce((sum, o) => sum + (rows[o] ? rows[o].points : 0), 0);
  rows.sort((a, b) => (b.points - a.points) || (b.buchholz - a.buchholz) || (b.score - a.score) || (a.id - b.id));
  rows.forEach((r, i) => {
    const prev = rows[i - 1];
    r.rank = prev && prev.points === r.points && prev.buchholz === r.buchholz && prev.score === r.score ? prev.rank : i + 1;
  });
  return rows;
}

export function validateRegistration({ game, format, entrants, seatsPerTable, rounds }) {
  const errors = [];
  if (!game) { errors.push('请选择游戏'); return errors; }
  const count = Array.isArray(entrants) ? entrants.length : 0;
  if (count > 32) errors.push('报名人数最多 32 人');
  const names = (entrants || []).map((e) => String(e.name || '').trim());
  if (names.some((x) => !x)) errors.push('每位选手都需要名称');
  if (new Set(names).size !== names.length) errors.push('选手名称不能重复');
  if (format === 'tables') {
    if (!Number.isInteger(seatsPerTable) || seatsPerTable < Math.max(2, game.minSeats) || seatsPerTable > game.maxSeats) {
      errors.push(`每桌人数必须在 ${Math.max(2, game.minSeats)} 到 ${game.maxSeats} 之间`);
    }
  } else if (game.minSeats > 2) {
    errors.push(`${game.title}需要至少 ${game.minSeats} 人同桌，请选择多人桌轮转`);
  }
  if (format === 'swiss' || format === 'tables') {
    if (!Number.isInteger(rounds) || rounds < 1 || rounds > 12) errors.push('轮数必须是 1 到 12 的整数');
  }
  return errors;
}

/** 自动补 Bot：至少 minimum 人，且人数为 multiple 的倍数（多人桌）。 */
export function fillWithBots(entrants, { minimum = 2, multiple = 1 } = {}) {
  const out = entrants.slice();
  let k = 1;
  const names = new Set(out.map((e) => e.name));
  const target = () => Math.max(minimum, Math.ceil(out.length / multiple) * multiple);
  while (out.length < target()) {
    let name = `补位 Bot ${k++}`;
    while (names.has(name)) name = `补位 Bot ${k++}`;
    names.add(name);
    out.push({ name, strategyId: null, auto: true });
  }
  return out;
}

export function createTournament({ id, game, format, entrants, seatsPerTable, rounds, level }) {
  const n = entrants.length;
  let planned;
  if (format === 'rr') planned = roundRobin(n);
  else if (format === 'tables') planned = tableRotation(n, seatsPerTable, rounds);
  else planned = [swissPairings(n, [])];
  const t = {
    id: id || `t-${Date.now().toString(36)}`,
    game: game.id,
    gameTitle: game.title,
    format,
    level,
    seatsPerTable: format === 'tables' ? seatsPerTable : 2,
    totalRounds: format === 'rr' ? planned.length : rounds,
    entrants,
    rounds: [],
    createdAt: Date.now(),
    finishedAt: null,
  };
  planned.forEach((tables, r) => addRound(t, tables, r));
  return t;
}

function addRound(t, tables, r) {
  t.rounds.push(tables.map((tb, i) => ({
    id: `r${r + 1}t${i + 1}`,
    round: r + 1,
    seats: tb.seats,
    bye: tb.bye,
    status: 'pending',
    matchId: null,
    token: null,
    outcome: null,
    awards: null,
  })));
}

export function allTables(t) {
  return t.rounds.flat();
}

/** 瑞士制在上一轮全部结束后生成下一轮。返回是否新增。 */
export function advance(t) {
  if (t.format !== 'swiss') return false;
  const last = t.rounds[t.rounds.length - 1];
  if (!last || last.some((tb) => !tb.awards)) return false;
  if (t.rounds.length >= t.totalRounds) return false;
  addRound(t, swissPairings(t.entrants.length, allTables(t)), t.rounds.length);
  return true;
}

export function nextPendingTable(t) {
  for (const round of t.rounds) {
    for (const tb of round) if (!tb.awards) return tb;
  }
  return null;
}

/** 记录结果；同一桌重复提交会被忽略，保证榜单不变。 */
export function recordResult(t, tableId, outcome) {
  const tb = allTables(t).find((x) => x.id === tableId);
  if (!tb || tb.awards) return false;
  tb.outcome = outcome || null;
  tb.awards = scoreTable(tb, outcome);
  tb.status = tb.bye ? 'bye' : 'done';
  if (isComplete(t) && !t.finishedAt) t.finishedAt = Date.now();
  return true;
}

export function progress(t) {
  const tables = allTables(t);
  const done = tables.filter((x) => x.awards).length;
  let total = tables.length;
  if (t.format === 'swiss') {
    const per = Math.ceil(t.entrants.length / 2);
    total = Math.max(total, per * t.totalRounds);
  }
  return { done, total };
}

export function isComplete(t) {
  if (t.format === 'swiss' && t.rounds.length < t.totalRounds) return false;
  return allTables(t).every((x) => x.awards);
}

export function champions(t) {
  if (!isComplete(t)) return [];
  const st = standings(t.entrants.length, allTables(t));
  return st.filter((r) => r.rank === 1).map((r) => r.id);
}
