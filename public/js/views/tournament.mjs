// 赛事：真实 /api/tournaments 服务。报名（真人或带策略的 Bot）→ /start 补齐 Bot → /next 生成子局 →
// 真人在对局页亲自打完 / 全 Bot 子局自动推进 → /settle 由服务端读取权威终态 → 积分榜与冠军。
// 赛事凭据按赛事保存在本机；重新打开页面即可续赛，/replay 把每个子局登记进对局记录以便复盘。
import { h, icon, toast, segmented, fmtNum, fmtTime, shortHash, setChildren, emptyState } from '../dom.mjs';
import { createLibrary } from '../strategy.mjs';
import { playToEnd } from '../runner.mjs';
import { tournamentLimits, ruleLines } from '../catalog.mjs';

const LIST_KEY = 'tournaments';
const DEMO_GAMES = ['gomoku', 'chess', 'xiangqi', 'go'];

export function savedTournaments(store) {
  const list = store.get(LIST_KEY, []);
  return Array.isArray(list) ? list.filter((x) => x && x.id && x.token) : [];
}

export function rememberTournament(store, rec) {
  const list = savedTournaments(store).filter((x) => x.id !== rec.id);
  list.unshift({ ...rec, savedAt: Date.now() });
  store.set(LIST_KEY, list.slice(0, 30));
}

export function tournamentToken(store, id) {
  const rec = savedTournaments(store).find((x) => x.id === id);
  return rec ? rec.token : null;
}

function matchLink(t, fixtureId, seats) {
  return { id: t.id, fixtureId, ...(t.format === 'freezeout' && Array.isArray(seats)
    ? { names: seats.map(id => nameOf(t, id)) } : {}) };
}

export async function enterTournamentHand(app, tournament, token) {
  const hand = tournament.pending;
  if (!hand?.matchId || !hand.matchToken || !token) throw new Error('当前没有可以入座的牌局');
  const snap = await app.api.getMatch(hand.matchId, hand.matchToken);
  const previous = app.store.match(hand.matchId);
  app.store.rememberMatch({
    ...previous, id: hand.matchId, token: hand.matchToken, game: tournament.game,
    seats: hand.seats.length, mode: snap.mode, humanSeat: snap.humanSeat,
    createdAt: previous?.createdAt ?? Date.now(), tournament: matchLink(tournament, hand.id, hand.seats),
  });
  app.snapshots.set(hand.matchId, snap);
  location.hash = '#/match/' + encodeURIComponent(hand.matchId);
}

export async function startPokerTournament(app, body, startingStack, handsPerLevel) {
  const entrants = Array.from({ length: body.seats }, (_, seat) => {
    const human = body.mode === 'pve' && seat === (body.humanSeat ?? 0);
    return human ? { name: '你', human: true } : { name: 'Bot ' + (seat + 1), profile: body.profiles?.[seat] ?? null };
  });
  const t = await app.api.createTournament({
    game: 'holdem', capacity: body.seats, mode: body.mode, level: body.level, startingStack, handsPerLevel, entrants,
  });
  if (!t?.id || !t.token) throw new Error('赛事服务未返回赛事凭据');
  rememberTournament(app.store, { id: t.id, token: t.token, game: 'holdem', mode: body.mode, createdAt: Date.now() });
  try {
    // An already running v1 server exposes the same freezeout via separate registration calls.
    if (t.status === 'registering') {
      for (const player of entrants) await app.api.joinTournament(t.id, t.token, player);
      await app.api.startTournament(t.id, t.token, { fillBots: false });
    }
    const first = await app.api.nextFixture(t.id, t.token);
    await enterTournamentHand(app, first, t.token);
  } catch (err) {
    location.hash = '#/tournament?id=' + encodeURIComponent(t.id);
    toast('锦标赛已保存，可从赛事页继续。' + err.message, 'error');
  }
}

export function statusKind(status) {
  const s = String(status || '').toLowerCase();
  if (['finished', 'complete', 'completed', 'done', 'ended'].includes(s)) return 'done';
  if (['active', 'running', 'started', 'playing', 'in-progress'].includes(s)) return 'active';
  return 'registration';
}

const STATUS_TEXT = { done: '已结束', active: '进行中', registration: '报名中' };
const STAND_LABELS = {
  rank: '名次', points: '积分', score: '局分', chips: '筹码', stack: '筹码', stacks: '筹码', wins: '胜', draws: '和', losses: '负',
  byes: '轮空', rankPoints: '名次分', placementPoints: '名次分', total: '累计', played: '已赛', eliminated: '淘汰',
  forfeited: '弃权', forfeit: '弃权', net: '净输赢', matchScore: '局分', tiebreak: '破同分',
};
const HIDDEN_KEYS = new Set(['id', 'playerId', 'player', 'name', 'seat', 'profile', 'human', 'bot', 'strategy', 'hash']);

function playerId(x) {
  if (x == null) return null;
  if (typeof x !== 'object') return x;
  return x.playerId ?? x.id ?? x.player ?? null;
}

export function nameOf(t, pid) {
  const p = (t.players || []).find((x) => x && (x.id === pid || x.playerId === pid));
  if (p && p.name) return String(p.name);
  return pid == null ? '轮空' : `选手 ${pid}`;
}

/** 积分榜行：服务端字段原样展示，只把选手编号换成名字。 */
export function standingRows(t) {
  const list = Array.isArray(t.standings) ? t.standings : [];
  const cols = [];
  for (const row of list) {
    if (!row || typeof row !== 'object') continue;
    for (const [k, v] of Object.entries(row)) {
      if (HIDDEN_KEYS.has(k) || k === 'rank' || cols.includes(k)) continue;
      if (v == null || typeof v === 'object') continue;
      cols.push(k);
    }
  }
  const rows = list.map((row, i) => (row && typeof row === 'object'
    ? { rank: row.rank ?? i + 1, pid: playerId(row), values: cols.map((k) => row[k]) }
    : { rank: i + 1, pid: row, values: cols.map(() => null) }));
  return { cols, rows };
}

function fmtCell(v) {
  if (typeof v === 'boolean') return v ? '是' : '否';
  if (typeof v === 'number') return fmtNum(Math.round(v * 100) / 100);
  return v == null ? '–' : String(v);
}

function outcomeText(t, r) {
  const hasNested = r.outcome && typeof r.outcome === 'object';
  const o = hasNested ? r.outcome : r;
  const seats = Array.isArray(r.seats) ? r.seats : null;
  const seatLabel = (s) => (seats ? nameOf(t, playerId(seats[s])) : `${s + 1} 号位`);
  // 服务端 settleFixture 写入 r.winners 时已转为选手 ID，而原始 outcome.winners 为座位序号。
  const winnerLabel = (w) => (hasNested ? seatLabel(w) : nameOf(t, playerId(w)));
  const parts = [];
  if (Array.isArray(o.winners)) parts.push(o.winners.length ? `胜：${o.winners.map(winnerLabel).join('、')}` : '和局');
  if (Array.isArray(o.scores)) parts.push(`得分 ${o.scores.map((x, s) => `${seatLabel(s)} ${fmtCell(x)}`).join('，')}`);
  if (o.reason) parts.push(String(o.reason));
  if (!parts.length && r.points && typeof r.points === 'object') parts.push(Object.entries(r.points).map(([k, v]) => `${nameOf(t, isNaN(k) ? k : Number(k))} +${fmtCell(v)}`).join('，'));
  return parts.join(' · ') || '已结算';
}

export function mount(root, app, params) {
  const lib = createLibrary(app.store);
  let alive = true;
  const host = h('div', { class: 'tour-body' });
  root.append(h('section', { class: 'tour' },
    h('header', { class: 'page-head' },
      h('h1', { class: 'display-sm' }, '经典棋牌赛事'),
      h('p', { class: 'lede' }, app.demoMode
        ? '报名、补 Bot、逐局对弈，静态预览支持体验单桌锦标赛与全 Bot 演示赛流程。'
        : '报名、补 Bot、逐局真实对战，名次由本地赛事服务按权威终态结算。'),
      h('a', { class: 'back-link', href: 'examples/gomoku-cup.html' }, '回看完整示例赛 · 五子棋三席循环赛')),
    host));

  const id = params.query.get('id');
  let cleanupBoard = null;
  if (id) cleanupBoard = boardView(id, params.query.get('auto') === '1');
  else homeView();

  function go(tid, auto = false) {
    location.hash = `#/tournament?id=${encodeURIComponent(tid)}${auto ? '&auto=1' : ''}`;
  }

  // ---------------- 列表 + 新建 ----------------
  function homeView() {
    const form = {
      game: 'holdem', mode: 'pve', capacity: 4, startingStack: 1000, handsPerLevel: 5, rounds: 4, name: '玩家',
      bots: [],
    };
    const err = h('p', { class: 'form-error', role: 'alert' });
    const formHost = h('div');
    const listHost = h('div');
    let busy = false;

    function eligible() {
      return app.catalog.filter((g) => tournamentLimits(g.id));
    }

    function drawForm() {
      const games = eligible();
      if (!games.some((g) => g.id === form.game)) form.game = games[0].id;
      const g = app.game(form.game);
      const lim = tournamentLimits(g.id);
      form.capacity = Math.max(lim.min, Math.min(lim.max, form.capacity));
      const strategies = lib.list(g.id).filter((e) => lib.profile(e.id));
      const isMj = g.id.startsWith('mj-');
      const botRows = form.bots.map((b, i) => h('li', { class: 'entrant' },
        h('label', { class: 'field' }, h('span', { class: 'sr-only' }, `第 ${i + 1} 位 Bot 名称`),
          h('input', { class: 'input', value: b.name, maxlength: 24, onInput: (e) => { b.name = e.target.value; } })),
        h('label', { class: 'field' }, h('span', { class: 'sr-only' }, `第 ${i + 1} 位 Bot 策略`),
          h('select', { class: 'input', value: b.strategyId || '', onChange: (e) => { b.strategyId = e.target.value; } },
            h('option', { value: '' }, '内置 Bot'),
            strategies.map((sx) => h('option', { value: sx.id }, `${sx.name} v${sx.active}`)))),
        h('button', { type: 'button', class: 'btn btn-quiet btn-icon', 'aria-label': `移除 ${b.name || 'Bot'}`, onClick: () => { form.bots.splice(i, 1); drawForm(); } }, icon('trash'))));

      formHost.replaceChildren(h('form', {
        class: 'tour-form',
        onSubmit: (e) => { e.preventDefault(); create(); },
      },
      h('h2', { class: 'section-h' }, '新建赛事'),
      h('div', { class: 'form-grid' },
        h('label', { class: 'field' }, h('span', { class: 'field-label' }, '游戏'),
          h('select', { class: 'input', value: form.game, onChange: (e) => { form.game = e.target.value; form.bots = []; drawForm(); } },
            games.map((x) => h('option', { value: x.id }, `${x.title}${x.ready ? '' : '（未就绪）'}`)))),
        segmented({
          name: 'tour-mode', legend: '参赛方式', value: form.mode,
          options: [{ value: 'pve', label: '我亲自参赛' }, { value: 'bots', label: '全 Bot' }],
          onChange: (v) => { form.mode = v; drawForm(); },
        }),
        h('label', { class: 'field' }, h('span', { class: 'field-label' }, `人数（${lim.min}–${lim.max}）`),
          h('input', { class: 'input', type: 'number', min: lim.min, max: lim.max, step: isMj ? 4 : 1, value: form.capacity, onInput: (e) => { form.capacity = Number(e.target.value); } })),
        form.mode === 'pve' ? h('label', { class: 'field' }, h('span', { class: 'field-label' }, '你的名字'),
          h('input', { class: 'input', value: form.name, maxlength: 24, onInput: (e) => { form.name = e.target.value; } })) : null,
        g.id === 'holdem' ? h('label', { class: 'field' }, h('span', { class: 'field-label' }, '初始筹码'),
          h('input', { class: 'input', type: 'number', min: 100, step: 100, value: form.startingStack, onInput: (e) => { form.startingStack = Number(e.target.value); } })) : null,
        g.id === 'holdem' ? h('label', { class: 'field' }, h('span', { class: 'field-label' }, '每级手数（盲注翻倍）'),
          h('input', { class: 'input', type: 'number', min: 1, max: 50, value: form.handsPerLevel, onInput: (e) => { form.handsPerLevel = Number(e.target.value); } })) : null,
        isMj || g.id === 'blackjack' || g.id === 'tanks' || g.id === 'tetris' ? h('label', { class: 'field' }, h('span', { class: 'field-label' }, g.id === 'blackjack' ? '手数' : '轮数'),
          h('input', { class: 'input', type: 'number', min: 1, max: 32, value: form.rounds, onInput: (e) => { form.rounds = Number(e.target.value); } })) : null),
      h('p', { class: 'muted' }, `赛制：${lim.format}。人数不足时开赛自动补内置 Bot。`),
      ruleLines(g.ruleSummary).length ? h('details', { class: 'rules-details' }, h('summary', null, `${g.title} 规则要点`),
        h('ul', { class: 'rules-list' }, ruleLines(g.ruleSummary).map((l) => h('li', null, l.label ? h('strong', null, `${l.label}：`) : null, l.text)))) : null,
      h('h3', { class: 'mini-h' }, `指定策略的 Bot 选手（${form.bots.length}）`),
      botRows.length ? h('ol', { class: 'entrants' }, botRows) : null,
      h('div', { class: 'form-actions' },
        h('button', {
          type: 'button', class: 'btn btn-quiet', disabled: form.bots.length >= lim.max - (form.mode === 'pve' ? 1 : 0),
          onClick: () => { form.bots.push({ name: `Bot ${String.fromCharCode(65 + form.bots.length)}`, strategyId: '' }); drawForm(); },
        }, icon('plus'), '添加 Bot 选手')),
      err,
      h('div', { class: 'form-actions' },
        h('button', { type: 'submit', class: 'btn btn-primary btn-lg', disabled: !g.ready || busy }, icon('trophy'), '创建并报名'),
        g.ready ? null : h('p', { class: 'muted' }, '所选游戏引擎未就绪。'))));
    }

    async function create() {
      if (busy) return;
      const g = app.game(form.game);
      const lim = tournamentLimits(g.id);
      err.textContent = '';
      if (!Number.isInteger(form.capacity) || form.capacity < lim.min || form.capacity > lim.max) { err.textContent = `人数需在 ${lim.min} 到 ${lim.max} 之间`; return; }
      const body = { game: g.id, capacity: form.capacity, mode: form.mode };
      if (g.id === 'holdem') { body.startingStack = form.startingStack; body.handsPerLevel = form.handsPerLevel; }
      if (g.id.startsWith('mj-') || g.id === 'blackjack' || g.id === 'tanks' || g.id === 'tetris') body.rounds = form.rounds;
      busy = true;
      drawForm();
      try {
        const t = await app.api.createTournament(body);
        if (!t || !t.id || !t.token) throw new Error('赛事服务未返回编号与凭据');
        rememberTournament(app.store, { id: t.id, token: t.token, game: g.id, mode: form.mode, createdAt: Date.now() });
        if (form.mode === 'pve') await app.api.joinTournament(t.id, t.token, { name: (form.name || '玩家').trim(), human: true });
        for (const b of form.bots) {
          const profile = b.strategyId ? lib.profile(b.strategyId) : null;
          await app.api.joinTournament(t.id, t.token, profile ? { name: b.name.trim() || 'Bot', profile } : { name: b.name.trim() || 'Bot' });
        }
        go(t.id);
      } catch (e) {
        err.textContent = e.message;
        busy = false;
        drawForm();
      }
    }

    async function demo() {
      const g = DEMO_GAMES.map((x) => app.game(x)).find((x) => x && x.ready);
      if (!g) { toast('没有可用的棋类引擎来运行演示赛', 'error'); return; }
      try {
        const t = await app.api.createTournament({ game: g.id, capacity: 3, mode: 'bots' });
        rememberTournament(app.store, { id: t.id, token: t.token, game: g.id, mode: 'bots', createdAt: Date.now(), demo: true });
        await app.api.startTournament(t.id, t.token, { fillBots: true });
        go(t.id, true);
      } catch (e) {
        toast(`演示赛创建失败：${e.message}`, 'error');
      }
    }

    function drawList() {
      const list = savedTournaments(app.store);
      listHost.replaceChildren(h('section', { class: 'tour-saved' },
        h('div', { class: 'tour-saved-head' },
          h('h2', { class: 'section-h' }, '我的赛事'),
          h('button', { type: 'button', class: 'btn btn-primary', onClick: demo }, icon('bot'), '一键全 Bot 演示赛')),
        h('p', { class: 'muted' }, '演示赛：3 名内置 Bot 单循环，自动打完 3 局并结算，每局都能在对局记录里复盘。'),
        list.length ? h('ul', { class: 'match-list', role: 'list' }, list.map((r) => {
          const g = app.game(r.game);
          return h('li', { class: 'match-row' },
            h('div', { class: 'match-row-main' },
              h('h3', { class: 'match-row-title' }, `${g ? g.title : r.game}${r.demo ? ' · 演示赛' : ''}`),
              h('p', { class: 'muted' }, `${fmtTime(r.createdAt)} · ${r.mode === 'bots' ? '全 Bot' : '真人参赛'} · 赛事 ${shortHash(r.id, 8)}`)),
            h('div', { class: 'match-row-actions' },
              h('a', { class: 'btn btn-quiet', href: `#/tournament?id=${encodeURIComponent(r.id)}` }, icon('trophy'), '打开'),
              h('button', {
                type: 'button', class: 'btn btn-quiet btn-icon', 'aria-label': '移除本地赛事凭据',
                onClick: () => {
                  if (!confirm('移除后本浏览器将无法再访问该赛事，确定吗？')) return;
                  app.store.set(LIST_KEY, savedTournaments(app.store).filter((x) => x.id !== r.id));
                  drawList();
                },
              }, icon('trash'))));
        })) : emptyState('还没有赛事', '在下方新建一场赛事，或点击右上角运行全 Bot 演示赛。', null, { iconName: 'trophy', compact: true })));
    }

    host.replaceChildren(listHost, formHost);
    drawList();
    drawForm();
    const off = app.onCatalog(() => { if (alive && !busy) { drawForm(); drawList(); } });
    cleanupBoard = off;
  }

  // ---------------- 赛事看板 ----------------
  function boardView(tid, autoStart) {
    const token = tournamentToken(app.store, tid);
    if (!token) {
      host.replaceChildren(h('section', { class: 'panel panel-error' },
        h('h2', { class: 'panel-h' }, '没有这个赛事的凭据'),
        h('p', null, '赛事凭据只保存在创建它的浏览器中。'),
        h('a', { class: 'btn btn-quiet', href: '#/tournament' }, '返回赛事列表')));
      return null;
    }
    let t = null;
    let child = null; // 当前子局快照
    let running = false;
    let stop = false;
    let live = '';
    let error = null;

    async function refresh() {
      try {
        t = await app.api.tournament(tid, token);
        error = null;
        await inspectPending();
        await registerReplay();
      } catch (e) {
        error = e;
      }
      draw();
    }

    function rememberChild(p) {
      if (!p || !p.matchId || !p.matchToken) return;
      const prev = app.store.match(p.matchId);
      app.store.rememberMatch({
        ...(prev || {}),
        id: p.matchId, token: p.matchToken, game: t.game, seats: Array.isArray(p.seats) ? p.seats.length : prev && prev.seats,
        mode: child ? child.mode : prev && prev.mode, createdAt: prev ? prev.createdAt : Date.now(),
        tournament: matchLink(t, p.id, p.seats),
      });
    }

    async function inspectPending() {
      child = null;
      const p = t && t.pending;
      if (!p || !p.matchId || !p.matchToken) return;
      try { child = await app.api.getMatch(p.matchId, p.matchToken); } catch { child = null; }
      rememberChild(p);
      if (child && child.outcome) await settle(p);
    }

    async function registerReplay() {
      try {
        const rep = await app.api.tournamentReplay(tid, token);
        for (const ev of (rep && rep.events) || []) {
          if (!ev.matchId || !ev.matchToken) continue;
          const prev = app.store.match(ev.matchId);
          if (prev && prev.token) { if (!prev.finished) app.store.updateMatch(ev.matchId, { finished: true }); continue; }
          app.store.rememberMatch({ id: ev.matchId, token: ev.matchToken, game: t.game, finished: true, createdAt: Date.now(), tournament: matchLink(t, ev.fixtureId, ev.seats) });
        }
      } catch { /* 回放登记失败不影响续赛 */ }
    }

    async function settle(p) {
      t = await app.api.settleFixture(tid, token, { fixtureId: p.id, matchId: p.matchId });
      app.store.updateMatch(p.matchId, { finished: true });
      child = null;
    }

    async function startNow() {
      try {
        t = await app.api.startTournament(tid, token, { fillBots: true });
        toast('已开赛，空位由内置 Bot 补齐');
        draw();
      } catch (e) { toast(e.message, 'error'); }
    }

    async function nextFixture() {
      t = await app.api.nextFixture(tid, token);
      await inspectPending();
      return t;
    }

    function humanInMatch(snap) {
      return snap && snap.mode === 'pve' && Number.isInteger(snap.humanSeat);
    }

    async function autoRun() {
      if (running) return;
      running = true;
      stop = false;
      draw();
      try {
        while (alive && !stop) {
          if (statusKind(t.status) === 'done') break;
          if (!t.pending) { await nextFixture(); draw(); if (!t.pending) { if (statusKind(t.status) !== 'done') await refresh(); break; } continue; }
          const p = t.pending;
          if (!child) { await inspectPending(); if (!t.pending) continue; }
          if (humanInMatch(child) && !child.outcome) {
            rememberChild(p);
            toast('轮到你的对局：打完后自动结算并返回赛事', 'info');
            location.hash = `#/match/${encodeURIComponent(p.matchId)}`;
            break;
          }
          live = `第 ${p.id} 场对局中`;
          draw();
          let steps = 0;
          const outcome = await playToEnd(app.api, p.matchId, p.matchToken, {
            shouldStop: () => stop || !alive,
            onSnapshot: () => { steps++; if (steps % 20 === 0) { live = `第 ${p.id} 场已推进 ${steps} 步`; drawLive(); } },
          });
          if (!outcome) break;
          await settle(p);
          live = '';
          draw();
        }
        await registerReplay();
      } catch (e) {
        toast(e.message, 'error');
        error = e;
      } finally {
        running = false;
        live = '';
        if (alive) draw();
      }
    }

    const liveEl = h('p', { class: 'muted', 'aria-live': 'polite' });
    function drawLive() { liveEl.textContent = live; }

    function draw() {
      if (!alive) return;
      if (!t) {
        host.replaceChildren(error
          ? h('section', { class: 'panel panel-error' }, h('h2', { class: 'panel-h' }, '无法读取赛事'), h('p', null, error.message),
            h('div', { class: 'panel-actions' }, h('button', { type: 'button', class: 'btn btn-primary', onClick: refresh }, icon('refresh'), '重试'),
              h('a', { class: 'btn btn-quiet', href: '#/tournament' }, '返回列表')))
          : h('p', { class: 'muted' }, '正在读取赛事…'));
        return;
      }
      const g = app.game(t.game);
      const kind = statusKind(t.status);
      const poker = t.format === 'freezeout';
      const remaining = poker ? t.standings.filter(s => s.stack > 0 && !s.forfeited).length : 0;
      const total = Number.isInteger(t.total) ? t.total : null;
      const done = Number.isInteger(t.completed) ? t.completed : (t.results || []).length;
      const pct = poker && t.players.length > 1 ? Math.round(100 * (t.players.length - remaining) / (t.players.length - 1))
        : total ? Math.round((done / total) * 100) : kind === 'done' ? 100 : 0;
      const st = standingRows(t);
      const champs = kind === 'done' ? st.rows.filter((r) => Number(r.rank) === 1) : [];
      const p = t.pending;
      drawLive();

      const pendingBox = p ? h('section', { class: 'tour-pending' },
        h('h2', { class: 'section-h' }, poker ? `第 ${p.id} 手 · 盲注 ${fmtNum(p.options.smallBlind)} / ${fmtNum(p.options.bigBlind)}`
          : `第 ${p.id} 场${p.round != null ? ` · 第 ${p.round} 轮` : ''}`),
        Array.isArray(p.seats) ? h('ol', { class: 'seat-rows' }, p.seats.map((pid, s) => h('li', { class: 'seat-row', style: { '--seat-color': `var(--seat-${s % 6})` } },
          h('span', { class: 'seat-badge', 'aria-hidden': 'true' }, String(s + 1)),
          h('span', { class: 'seat-who' }, nameOf(t, playerId(pid))),
          h('span', { class: 'muted' }, child && child.humanSeat === s ? '你' : '')))) : null,
        child ? h('p', { class: 'muted' }, child.outcome ? '子局已结束，正在结算…' : `子局进行中 · 序号 ${child.sequence ?? 0}`) : null,
        h('div', { class: 'form-actions' },
          p.matchId && humanInMatch(child) && !(child && child.outcome)
            ? h('a', { class: 'btn btn-primary', href: `#/match/${encodeURIComponent(p.matchId)}`, onClick: () => rememberChild(p) }, icon('play'), '进入对局')
            : null,
          p.matchId && child && !humanInMatch(child) && !child.outcome
            ? h('button', { type: 'button', class: 'btn btn-primary', disabled: running, onClick: autoRun }, icon('play'), '自动打完并继续')
            : null,
          p.matchId && child && child.outcome
            ? h('button', { type: 'button', class: 'btn btn-primary', onClick: async () => { try { await settle(p); draw(); } catch (e) { toast(e.message, 'error'); } } }, '结算本场')
            : null,
          p.matchId ? h('a', { class: 'btn btn-quiet', href: `#/replay/${encodeURIComponent(p.matchId)}`, onClick: () => rememberChild(p) }, icon('replay'), '回放') : null)) : null;

      host.replaceChildren(h('div', { class: 'tour-board' },
        h('a', { class: 'back-link', href: '#/tournament' }, icon('back'), '赛事列表'),
        h('div', { class: 'tour-summary' },
          h('h2', { class: 'section-h' }, `${g ? g.title : t.game} · ${poker ? '单桌淘汰锦标赛' : t.format || tournamentLimits(t.game)?.format || '赛事'}`),
          h('p', { class: 'muted' }, [
            STATUS_TEXT[kind],
            t.mode === 'bots' ? '全 Bot' : '真人参赛',
            `${(t.players || []).length}/${t.capacity ?? '–'} 名选手`,
            poker && t.startingStack ? `初始筹码 ${fmtNum(t.startingStack)}` : null,
            poker && t.handsPerLevel ? `每 ${t.handsPerLevel} 手升盲` : null,
            !poker && t.format !== 'round-robin' && t.rounds ? `${t.rounds} 轮` : null,
          ].filter(Boolean).join(' · ')),
          h('div', { class: 'progress', role: 'progressbar', 'aria-valuemin': 0, 'aria-valuemax': total ?? 100, 'aria-valuenow': total ? done : pct, 'aria-label': '赛事进度' },
            h('span', { style: { width: `${pct}%` } })),
          h('p', { class: 'muted' }, poker ? `已完成 ${done} 手 · ${remaining} 人在场` : total ? `已完成 ${done} / ${total} 场` : `已完成 ${done} 场`),
          liveEl,
          champs.length ? h('p', { class: 'champion' }, icon('trophy'), champs.length > 1 ? `并列冠军：${champs.map((r) => nameOf(t, r.pid)).join('、')}` : `冠军：${nameOf(t, champs[0].pid)}`) : null,
          error ? h('p', { class: 'form-error' }, error.message) : null,
          h('div', { class: 'form-actions' },
            kind === 'registration' ? h('button', { type: 'button', class: 'btn btn-primary', onClick: startNow }, icon('play'), '开赛（补齐 Bot）') : null,
            kind === 'active' && !running ? h('button', { type: 'button', class: 'btn btn-primary', onClick: autoRun }, icon('play'), p ? '继续赛事' : '下一场') : null,
            running ? h('button', { type: 'button', class: 'btn btn-quiet', onClick: () => { stop = true; } }, icon('pause'), '暂停') : null,
            h('button', { type: 'button', class: 'btn btn-quiet', disabled: running, onClick: refresh }, icon('refresh'), '刷新'))),
        pendingBox,
        h('section', { class: 'table-scroll' },
          h('h2', { class: 'section-h' }, kind === 'registration' ? '报名选手' : poker ? '筹码排名' : '积分榜'),
          kind === 'registration' || !st.rows.length
            ? h('ul', { class: 'roster' }, (t.players || []).map((pl) => h('li', null,
              h('strong', null, pl.name || `选手 ${pl.id}`), h('span', { class: 'muted' }, pl.human ? ' · 真人' : ' · Bot'))))
            : h('table', { class: 'data standings' },
              h('thead', null, h('tr', null, h('th', { scope: 'col' }, '名次'), h('th', { scope: 'col' }, '选手'), st.cols.map((c) => h('th', { scope: 'col' }, STAND_LABELS[c] || c)))),
              h('tbody', null, st.rows.map((r) => h('tr', { class: Number(r.rank) === 1 && kind === 'done' ? 'is-top' : null },
                h('td', null, String(r.rank)),
                h('th', { scope: 'row' }, nameOf(t, r.pid)),
                r.values.map((v) => h('td', null, fmtCell(v)))))))),
        (t.results || []).length ? h('section', { class: 'table-scroll' },
          h('h2', { class: 'section-h' }, '赛果与复盘'),
          h('table', { class: 'data' },
            h('thead', null, h('tr', null, ['场次', '对阵', '结果', '复盘'].map((x) => h('th', { scope: 'col' }, x)))),
            h('tbody', null, t.results.map((r) => {
              const rec = r.matchId ? app.store.match(r.matchId) : null;
              return h('tr', null,
                h('td', null, String(r.fixtureId ?? '–')),
                h('td', null, Array.isArray(r.seats) ? r.seats.map((pid, s) => `${s + 1} 号 ${nameOf(t, playerId(pid))}`).join('，') : '–'),
                h('td', { class: 'wrap' }, outcomeText(t, r)),
                h('td', null, rec && rec.token
                  ? h('span', { class: 'cell-links' }, h('a', { href: `#/analysis/${encodeURIComponent(r.matchId)}` }, '分析'), ' · ', h('a', { href: `#/replay/${encodeURIComponent(r.matchId)}` }, '回放'))
                  : '–'));
            })))) : null));
    }

    refresh().then(() => { if (autoStart && alive && t && statusKind(t.status) !== 'done') autoRun(); });
    const off = app.onCatalog(() => { if (!running) draw(); });
    return () => { stop = true; off(); };
  }

  return () => { alive = false; if (cleanupBoard) cleanupBoard(); };
}
