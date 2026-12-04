// 竞技场公平发牌与批量压测：棋类平衡开局库、牌类/麻将复式发牌（Duplicate Dealing）与零磁盘高吞吐内存批测。
import { chooseBotAction } from '../platform/bot.mjs';
import { computeGlicko2, computeOpenSkill } from './metrics.mjs';
import { RealtimeSession } from '../realtime/session.mjs';

/**
 * 确定性棋类平衡开局库：避免纯确定性 AI 反复下出 100% 相同的单局。
 * 每条开局都会成对互换黑白/红黑先后手（Pairwise Swap），确保绝对公平。
 */
export const OPENING_BOOKS = Object.freeze({
  gomoku: Object.freeze([
    { name: '浦月开局', moves: ['7,7', '6,6', '8,6'] },
    { name: '花月开局', moves: ['7,7', '7,6', '8,6'] },
    { name: '寒星开局', moves: ['7,7', '7,5', '7,6'] },
    { name: '松月开局', moves: ['7,7', '7,6', '7,8'] },
    { name: '峡月开局', moves: ['7,7', '6,6', '6,8'] },
    { name: '水月开局', moves: ['7,7', '6,6', '7,8'] },
    { name: '云月开局', moves: ['7,7', '6,6', '7,6'] },
    { name: '斜月开局', moves: ['7,7', '6,6', '8,8'] },
  ]),
  chess: Object.freeze([
    { name: '意大利开局', moves: ['e2e4', 'e7e5', 'g1f3', 'b8c6', 'f1c4'] },
    { name: '西西里防御', moves: ['e2e4', 'c7c5', 'g1f3', 'd7d6'] },
    { name: '后翼弃兵', moves: ['d2d4', 'd7d5', 'c2c4', 'e7e6'] },
    { name: '法兰西防御', moves: ['e2e4', 'e7e6', 'd2d4', 'd7d5'] },
    { name: '卡罗-康防御', moves: ['e2e4', 'c7c6', 'd2d4', 'd7d5'] },
    { name: '西班牙开局', moves: ['e2e4', 'e7e5', 'g1f3', 'b8c6', 'f1b5'] },
    { name: '英国式开局', moves: ['c2c4', 'e7e5', 'b1c3', 'g8f6'] },
    { name: '印度防御', moves: ['d2d4', 'g8f6', 'c2c4', 'g7g6'] },
  ]),
  xiangqi: Object.freeze([
    { name: '中炮对屏风马', moves: ['h2e2', 'h9g7', 'h0g2', 'b9c7'] },
    { name: '仙人指路对卒底炮', moves: ['c3c4', 'b7c7'] },
    { name: '飞相局对过宫炮', moves: ['c0e2', 'h7d7'] },
    { name: '起马局对挺卒', moves: ['b0c2', 'c6c5'] },
  ]),
  go: Object.freeze([
    { name: '对角星位', moves: ['3,3', '15,15'] },
    { name: '平行星位', moves: ['3,3', '15,3'] },
    { name: '星小目', moves: ['3,3', '15,16'] },
    { name: '错小目', moves: ['3,2', '15,16'] },
  ]),
});

export function openingFor(game, index) {
  const book = OPENING_BOOKS[game];
  if (!book || !book.length) return null;
  return book[Math.abs(index) % book.length];
}

/**
 * 复式发牌排班（Duplicate Dealing）：同一随机种子轮换所有席位偏移，
 * 使每一位参赛者都能执同一手牌打完所有座位，大幅降低牌运方差。
 */
export function createDuplicateSchedule(entrants, { baseSeed = 1000, deals = 4 } = {}) {
  const n = entrants.length;
  const schedule = [];
  for (let d = 0; d < deals; d++) {
    const seed = baseSeed + d * 7919;
    for (let rot = 0; rot < n; rot++) {
      const lineup = entrants.map((_, i) => entrants[(i + rot) % n]);
      schedule.push({ dealIndex: d, rotation: rot, seed, lineup });
    }
  }
  return schedule;
}

function makeSeededRng(seed) {
  let s = (seed >>> 0) || 1;
  const next = () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return {
    next,
    int(n) { return Math.floor(next() * n); },
    shuffle(list) {
      const arr = [...list];
      for (let i = arr.length - 1; i > 0; i--) {
        const j = Math.floor(next() * (i + 1));
        const tmp = arr[i]; arr[i] = arr[j]; arr[j] = tmp;
      }
      return arr;
    },
  };
}

/**
 * 解析参赛者单步决策：支持 built-in level (1..10)、Track A profile、Track B Agent (js-worker / wasm / stdio / ws)。
 */
async function resolveEntrantMove(adapter, state, seat, entrant, timeoutMs) {
  const view = adapter.observe(state, seat);
  const legal = adapter.legal(state, seat);
  if (!legal || !legal.length) return { action: null, ms: 0, timeout: false };

  if (entrant.kind === 'track-b' && entrant.runtime) {
    const res = await entrant.runtime.act(view, legal, { game: adapter.id, seat }, timeoutMs);
    const ids = new Set(legal.map((a) => (typeof a === 'string' ? a : a.id)));
    if (res.ok && ids.has(String(res.value))) {
      return { action: String(res.value), ms: res.ms, timeout: false };
    }
    return { action: typeof legal[0] === 'string' ? legal[0] : legal[0].id, ms: res.ms, timeout: Boolean(res.timeout), fallback: true };
  }

  if (entrant.kind === 'profile' && entrant.profile && typeof adapter.signals === 'function') {
    const sigs = adapter.signals(view, legal);
    const chosen = chooseBotAction(entrant.profile, sigs, legal);
    return { action: chosen, ms: 0, timeout: false };
  }

  const level = entrant.level ?? 5;
  const chosen = adapter.bot(view, legal, level);
  return { action: typeof chosen === 'string' ? chosen : chosen?.id ?? legal[0].id, ms: 0, timeout: false };
}

/**
 * 零磁盘高吞吐内存批量评测器：
 * - 支持回合制游戏（含棋类平衡开局库 + 牌类复式发牌）
 * - 支持 60Hz 实时游戏（Tanks V2 / Tetris V2 预算离线模式）
 * - 自动产出 Glicko-2（2人）或 OpenSkill（多人）科学实力评分与延迟遥测。
 */
export async function runHeadlessBatch({
  adapter = null,
  realtimeEngine = null,
  entrants = [],
  matches = 4,
  openingBook = true,
  duplicate = true,
  timeoutMs = 120,
  baseSeed = 202604,
  options = {},
  maxSteps = 400,
  agentFactory = null,
} = {}) {
  const results = [];
  const glickoMatches = [];
  const openSkillTables = [];
  const statsById = new Map(entrants.map((e) => [e.id, {
    id: e.id, name: e.name, kind: e.kind, verifiedRuntime: e.kind === 'track-b' || e.kind === 'builtin',
    games: 0, wins: 0, draws: 0, losses: 0, totalScore: 0, timeouts: 0, fallbacks: 0, totalMs: 0, calls: 0,
  }]));

  const seats = entrants.length;
  const schedule = duplicate
    ? createDuplicateSchedule(entrants, { baseSeed, deals: Math.max(1, Math.ceil(matches / seats)) }).slice(0, matches)
    : Array.from({ length: matches }, (_, i) => ({
      dealIndex: i,
      rotation: i % seats,
      seed: baseSeed + i * 7919,
      lineup: entrants.map((_, s) => entrants[(s + i) % seats]),
    }));

  for (let idx = 0; idx < schedule.length; idx++) {
    const item = schedule[idx];
    const instantiated = [];
    const activeLineup = [];
    for (let s = 0; s < item.lineup.length; s++) {
      const e = item.lineup[s];
      if (e.kind === 'track-b' && agentFactory) {
        const rt = await agentFactory(e, { game: realtimeEngine?.id || adapter?.id, seat: s, seats });
        instantiated.push(rt);
        activeLineup.push({ ...e, runtime: rt });
      } else {
        activeLineup.push(e);
      }
    }

    let outcome;
    try {
      if (realtimeEngine) {
        const aiControllers = {};
        activeLineup.forEach((e, s) => {
          if (e.kind === 'track-b' && e.runtime) {
            aiControllers[s] = { decide: (obs, meta) => e.runtime.decide(obs, meta, Math.min(20, timeoutMs)) };
          } else {
            aiControllers[s] = realtimeEngine.createAiController({ seat: s, level: e.level ?? 5, options });
          }
        });
        const session = new RealtimeSession({
          engine: realtimeEngine,
          seats,
          mode: 'bots',
          seed: item.seed,
          options,
          aiControllers,
          clock: 'budgeted-headless',
        });
        const run = await session.runHeadless({ maxTicks: 60 * 60, budgetMs: Math.min(20, timeoutMs) });
        outcome = run.outcome || { winners: [], scores: Array(seats).fill(0), reason: '超时结算' };
        for (let s = 0; s < seats; s++) {
          const st = statsById.get(activeLineup[s].id);
          const m = run.metrics[s];
          if (st && m) {
            st.calls += m.decisions;
            st.timeouts += m.timeouts;
            st.totalMs += m.avgLatencyMs * m.decisions;
          }
        }
      } else {
        const rng = makeSeededRng(item.seed);
        let state = adapter.create({ seats, rng, options });
        if (openingBook) {
          const op = openingFor(adapter.id, item.dealIndex);
          if (op) {
            for (const mv of op.moves) {
              const actors = adapter.actors(state);
              if (!actors.length) break;
              const legal = adapter.legal(state, actors[0]);
              if (legal.some((a) => (typeof a === 'string' ? a : a.id) === mv)) {
                state = adapter.apply(state, actors[0], mv);
              } else break;
            }
          }
        }
        let steps = 0;
        while (!adapter.outcome(state) && steps < maxSteps) {
          const actors = adapter.actors(state);
          if (!actors.length) break;
          const seat = actors[0];
          const ent = activeLineup[seat];
          const move = await resolveEntrantMove(adapter, state, seat, ent, timeoutMs);
          const st = statsById.get(ent.id);
          if (st) {
            st.calls += 1;
            st.totalMs += move.ms;
            if (move.timeout) st.timeouts += 1;
            if (move.fallback) st.fallbacks += 1;
          }
          if (!move.action) break;
          state = adapter.apply(state, seat, move.action);
          steps += 1;
        }
        outcome = adapter.outcome(state) || { winners: [], scores: Array(seats).fill(0), reason: '达到最大步数' };
      }
    } finally {
      for (const rt of instantiated) await rt.destroy().catch(() => {});
    }

    const winners = Array.isArray(outcome.winners) ? outcome.winners : [];
    const scores = Array.isArray(outcome.scores) ? outcome.scores : Array(seats).fill(0);
    const tableForSkill = [];
    for (let s = 0; s < seats; s++) {
      const ent = activeLineup[s];
      const st = statsById.get(ent.id);
      const isWin = winners.includes(s) && winners.length === 1;
      const isDraw = winners.length === 0 || (winners.includes(s) && winners.length > 1);
      if (st) {
        st.games += 1;
        if (isWin) st.wins += 1;
        else if (isDraw) st.draws += 1;
        else st.losses += 1;
        st.totalScore += Number(scores[s]) || 0;
      }
      tableForSkill.push({ id: ent.id, score: isWin ? 1000 + (Number(scores[s]) || 0) : Number(scores[s]) || 0 });
    }
    if (seats === 2) {
      const s0Win = winners.includes(0) && winners.length === 1;
      const draw = winners.length !== 1;
      glickoMatches.push({ a: activeLineup[0].id, b: activeLineup[1].id, scoreA: draw ? 0.5 : s0Win ? 1 : 0 });
    } else {
      openSkillTables.push(tableForSkill);
    }
    results.push({ index: idx, seed: item.seed, lineup: activeLineup.map((e) => e.id), winners, scores, reason: outcome.reason || '' });
  }

  const ratings = seats === 2 ? computeGlicko2(glickoMatches) : computeOpenSkill(openSkillTables);
  const standings = [...statsById.values()].map((st) => {
    const r = ratings.get(st.id) || { system: seats === 2 ? 'glicko2' : 'openskill', rating: 1500, rd: 350 };
    return {
      ...st,
      winRate: st.games > 0 ? Math.round((st.wins / st.games) * 1000) / 1000 : 0,
      avgScore: st.games > 0 ? Math.round((st.totalScore / st.games) * 100) / 100 : 0,
      avgMs: st.calls > 0 ? Math.round((st.totalMs / st.calls) * 100) / 100 : 0,
      rating: r.rating,
      rd: r.rd,
      ratingSystem: r.system,
      ratingInterval: r.interval || null,
    };
  }).sort((a, b) => b.rating - a.rating || b.wins - a.wins);

  return {
    game: realtimeEngine?.id || adapter?.id,
    matchesPlayed: results.length,
    openingBookUsed: Boolean(!realtimeEngine && openingBook && OPENING_BOOKS[adapter?.id]),
    duplicateUsed: Boolean(duplicate),
    standings,
    results,
  };
}
