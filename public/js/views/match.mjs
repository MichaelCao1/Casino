// 对局页：权威快照驱动的牌桌/棋盘/竞技场、行动区、座位状态、事件记录、公平性承诺与终局面板。
import { h, icon, segmented, toast, fmtNum, copyText, shortHash, errorPanel, isTypingTarget, setChildren, confirmDialog } from '../dom.mjs';
import { isMuted, toggleMute, playSfx } from '../sfx.mjs';
import { createRunner } from '../runner.mjs';
import { rendererFor, rendererName } from '../render/index.mjs';
import { genericDock } from '../render/dock.mjs';
import { seatCountOf, mySeatOf, seatName, displaySeat, describeEvent, outcomeSummary, turnText, num } from '../models/common.mjs';
import { rankedSnapshot } from '../models/ranked-seats.mjs';
import { startMatch } from './setup.mjs';
import { enterTournamentHand, tournamentToken } from './tournament.mjs';

const BOARD_RESIGN_GAMES = new Set(['go', 'gomoku', 'chess', 'xiangqi']);

const SPEEDS = { slow: 900, normal: 420, fast: 120, instant: 0 };
const SPEED_OPTIONS = [
  { value: 'slow', label: '慢' },
  { value: 'normal', label: '中' },
  { value: 'fast', label: '快' },
  { value: 'instant', label: '即时' },
];

function seatStat(view, i) {
  const v = view && typeof view === 'object' ? view : {};
  const lists = [v.players, v.seats, v.tanks, v.table && v.table.players].filter(Array.isArray);
  for (const list of lists) {
    const p = list.find((x, idx) => x && typeof x === 'object' && (x.seat === i || (x.seat == null && idx === i)));
    if (!p) continue;
    for (const [k, label] of [['stack', '筹码'], ['chips', '筹码'], ['score', '得分'], ['points', '分数'], ['hp', '生命']]) {
      const n = num(p[k]);
      if (n != null) return `${label} ${fmtNum(n)}`;
    }
  }
  return null;
}

export function mount(root, app, { id, query }) {
  const rec = app.store.match(id);
  if (!rec || !rec.token) {
    root.append(errorPanel(new Error('这个浏览器里没有该对局的访问令牌，无法继续或观看。'), {
      title: '无法打开对局',
      action: { label: '查看对局记录', href: '#/matches' },
    }));
    return () => {};
  }

  let speed = SPEEDS[app.store.get('speed', 'normal')] != null ? app.store.get('speed', 'normal') : 'normal';
  let paused = query && query.get('paused') === '1';
  let busy = false;
  let snapshot = null;
  let ctx = null;
  let outcomeShown = false;
  let heldTimer = null;
  let alive = true;
  let controlsMode = null;
  const rstate = {};
  let gameId = rec.game;
  let renderer = rendererFor(gameId);

  const isHoldemTournament = () => gameId === 'holdem' && rec.tournament;
  function matchTitle() {
    const title = app.game(gameId)?.title || gameId;
    return isHoldemTournament() ? `${title} · 锦标赛第 ${rec.tournament.fixtureId} 手` : title;
  }
  const titleEl = h('h1', { class: 'match-title' }, matchTitle());
  const statusEl = h('p', { class: 'match-status', role: 'status', 'aria-live': 'polite' }, '正在连接对局…');
  const stage = h('div', { class: 'stage', 'data-renderer': rendererName(gameId) });
  const dock = h('div', { class: 'dock', role: 'region', 'aria-label': '行动区' });
  const seatsBox = h('ol', { class: 'seat-list' });
  const logBox = h('ol', { class: 'log', 'aria-label': '对局事件' });
  const fairBox = h('div', { class: 'fair' });
  const outcomeBox = h('section', { class: 'outcome', hidden: true, 'aria-labelledby': 'outcome-title' });
  const controls = h('div', { class: 'match-controls' });
  const section = h('section', { class: `match game-${gameId}` },
    h('header', { class: 'match-bar' },
      h('a', { class: 'btn btn-quiet btn-icon', href: '#/', 'aria-label': '返回大厅' }, icon('back')),
      h('div', { class: 'match-heading' }, titleEl, statusEl),
      controls),
    h('div', { class: 'match-grid' },
      h('div', { class: 'match-main' }, outcomeBox, stage, dock),
      h('aside', { class: 'match-side', 'aria-label': '对局信息' },
        h('a',{class:'back-link',href:'#/league?game='+encodeURIComponent(gameId)},'开发者视图 · 胜率榜'),
        h('section', { class: 'side-block' }, h('h2', { class: 'side-h' }, '座位'), seatsBox),
        h('section', { class: 'side-block' }, h('h2', { class: 'side-h' }, '事件记录'), logBox),
        h('details', { class: 'side-block fair-details' }, h('summary', { class: 'side-h' }, '公平性与审计'), fairBox))));
  root.append(section);

  const runner = createRunner({
    api: app.api,
    id,
    token: rec.token,
    initial: app.snapshots.get(id) || null,
    delay: () => SPEEDS[speed],
    autoplay: () => !paused || (snapshot && snapshot.mode === 'pve'),
    onSnapshot: (s) => draw(s),
    onBusy: (b) => {
      busy = b;
      section.classList.toggle('is-busy', b);
      if (ctx) {
        ctx.busy = b;
        drawDock();
        if (!b && snapshot && !snapshot.outcome && stage.querySelector('button[disabled]')) {
          try { renderer.render(stage, ctx); } catch { /* 忽略 */ }
        }
      }
    },
    onError: (err) => handleError(err),
  });

  function handleError(err) {
    if (!alive) return;
    if (err && err.status === 409) { toast('对局状态已推进，已重新同步', 'info', { timeout: 2500 }); return; }
    if (!snapshot) {
      stage.replaceChildren(errorPanel(err, { title: '无法载入对局', retry: () => { stage.replaceChildren(); start(); } }));
      statusEl.textContent = '载入失败';
    } else {
      toast((err && err.message) || String(err), 'error', { action: { label: '重试推进', run: () => runner.kick() } });
    }
  }
  app.snapshots.delete(id);

  function actionSfx(actionId) {
    if (!actionId) return;
    const id = String(actionId);
    if (gameId === 'go' || gameId === 'gomoku' || gameId === 'chess' || gameId === 'xiangqi') playSfx('place');
    else if (gameId.startsWith('mj-')) playSfx(/^(ron|tsumo|pong|chow|kong|ankan|kakan|riichi)/.test(id) ? 'claim' : 'tile');
    else if (gameId === 'holdem' || gameId === 'blackjack') playSfx(/^(raise|call|bet|double|split)/.test(id) ? 'chip' : 'card');
    else if (gameId === 'chinese-poker') playSfx('card');
    else if (gameId === 'tanks') playSfx(id === 'fire' ? 'fire' : 'place');
    else if (gameId === 'tetris') playSfx(id === 'hard_drop' ? 'clear' : 'place');
  }

  async function doResign(nativeActionId = null) {
    if (busy || !snapshot || snapshot.outcome) return;
    const ok = await confirmDialog({
      title: '确认认输？',
      message: '认输后将立即结束本局并判对手获胜，无法撤销。',
      confirmLabel: '确认认输',
      cancelLabel: '继续对局',
      danger: true,
    });
    if (!ok || !alive) return;
    if (nativeActionId) {
      await runner.act(nativeActionId);
      return;
    }
    try {
      const next = await app.api.resignMatch(id, rec.token, { sequence: snapshot.sequence, key: `resign-${Date.now()}` });
      if (next && alive) draw(next);
    } catch (err) {
      handleError(err);
    }
  }

  function drawControls() {
    const isBots = snapshot ? snapshot.mode === 'bots' : rec.mode === 'bots';
    const isPvePractice = !isBots && !rec.tournament && snapshot && !snapshot.outcome;
    const canUndo = Boolean(isPvePractice && snapshot.sequence > 0 && BOARD_RESIGN_GAMES.has(gameId));
    const canResign = Boolean(isPvePractice && BOARD_RESIGN_GAMES.has(gameId));
    const nativeResign = snapshot?.legal?.find((a) => a && a.id === 'resign');
    const muted = isMuted();
    setChildren(controls,
      segmented({
        name: 'match-speed', legend: 'Bot 速度', compact: true, options: SPEED_OPTIONS, value: speed,
        onChange: (v) => { speed = v; app.store.set('speed', v); },
      }),
      canUndo ? h('button', {
        type: 'button', class: 'btn btn-quiet btn-sm', 'aria-label': '悔棋一步',
        disabled: busy,
        onClick: async () => {
          const ok = await runner.undo();
          if (ok) toast('已回退到你上一步前', 'info', { timeout: 2000 });
        },
      }, icon('undo'), '悔棋') : null,
      canResign ? h('button', {
        type: 'button', class: 'btn btn-quiet btn-sm btn-danger', 'aria-label': '认输',
        disabled: busy,
        onClick: () => doResign(nativeResign ? nativeResign.id : null),
      }, icon('flag'), '认输') : null,
      isBots ? h('button', {
        type: 'button', class: 'btn btn-quiet btn-icon', 'aria-pressed': paused ? 'true' : 'false',
        'aria-label': paused ? '继续自动推进' : '暂停自动推进',
        onClick: () => { paused = !paused; drawControls(); if (!paused) runner.kick(); drawStatus(); },
      }, icon(paused ? 'play' : 'pause')) : null,
      isBots ? h('button', {
        type: 'button', class: 'btn btn-quiet btn-icon', 'aria-label': '推进一步', disabled: !paused,
        onClick: () => runner.stepOnce(),
      }, icon('step')) : null,
      h('button', {
        type: 'button', class: 'btn btn-quiet btn-icon', 'aria-pressed': muted ? 'true' : 'false',
        'aria-label': muted ? '开启音效' : '静音',
        title: muted ? '开启音效' : '静音',
        onClick: () => { toggleMute(); drawControls(); },
      }, icon(muted ? 'mute' : 'sound')),
      h('a', { class: 'btn btn-quiet btn-icon', href: `#/analysis/${encodeURIComponent(id)}`, 'aria-label': '复盘与分析' }, icon('chart')));
  }

  function makeCtx(s) {
    return {
      snapshot: s,
      view: s.view && typeof s.view === 'object' ? s.view : {},
      legal: s.outcome ? [] : Array.isArray(s.legal) ? s.legal.filter((a) => a && a.id != null) : [],
      mySeat: mySeatOf(s),
      game: gameId,
      meta: app.game(gameId),
      state: rstate,
      busy,
      interactive: true,
      matchId: id,
      token: rec.token,
      api: app.api,
      act: (actionId) => {
        if (busy) return;
        if (actionId === 'resign') { doResign('resign'); return; }
        actionSfx(actionId);
        runner.act(actionId);
      },
      actInput: (actionId, opts = { arrangement: true }) => {
        if (busy) return;
        actionSfx(actionId);
        return runner.act(actionId, opts);
      },
    };
  }

  function drawDock() {
    if (!ctx) return;
    const active = document.activeElement;
    const focusId = active && dock.contains(active) && active.dataset ? active.dataset.actionId : null;
    (renderer.dock || genericDock)(dock, ctx);
    if (focusId) {
      const again = [...dock.querySelectorAll('[data-action-id]')].find((b) => b.dataset.actionId === focusId);
      if (again && !again.disabled) again.focus({ preventScroll: true });
    }
  }

  function drawStatus() {
    let text = isHoldemTournament() && snapshot?.outcome ? '本手已结束' : turnText(snapshot);
    if (snapshot && !snapshot.outcome && snapshot.mode === 'bots' && paused) text = `已暂停 · ${text}`;
    statusEl.textContent = text;
    section.classList.toggle('my-turn', Boolean(ctx && ctx.legal.length));
  }

  function drawSeats(s) {
    const n = Math.max(seatCountOf(s), 1);
    const me = mySeatOf(s);
    const o = s.outcome ? outcomeSummary(s.outcome, s) : null;
    seatsBox.replaceChildren(...Array.from({ length: n }, (_, i) => {
      const stat = seatStat(s.view, i);
      const isTurn = !s.outcome && s.turn === i;
      const row = o ? o.rows[i] : null;
      return h('li', { class: ['seat-item', isTurn && 'is-turn', i === me && 'is-me'], style: { '--seat-color': `var(--seat-${i % 6})` } },
        h('span', { class: 'seat-badge', 'aria-hidden': 'true' }, String(displaySeat(s, i))),
        h('span', { class: 'seat-item-name' }, seatName(s, i)),
        h('span', { class: 'seat-item-stat' }, [
          isTurn ? '行动中' : null,
          stat,
          row && row.score != null ? `${isHoldemTournament() ? '手末' : '终局'} ${fmtNum(row.score)}` : null,
          row && row.winner ? '胜' : null,
        ].filter(Boolean).join(' · ')));
    }));
  }

  function drawLog(s) {
    const list = Array.isArray(s.history) ? s.history : [];
    const atBottom = logBox.scrollHeight - logBox.scrollTop - logBox.clientHeight < 24;
    const shown = list.slice(-120);
    logBox.replaceChildren(...(shown.length
      ? shown.map((e, i) => h('li', { class: 'log-item' }, h('span', { class: 'log-no' }, String(list.length - shown.length + i + 1)), describeEvent(e, s)))
      : [h('li', { class: 'log-empty' }, '暂无事件')]));
    if (atBottom || shown.length < 8) logBox.scrollTop = logBox.scrollHeight;
  }

  function drawFair(s) {
    const c = s.commitment;
    const rows = [h('p', { class: 'muted' }, `序号 ${s.sequence ?? 0} · 模式 ${s.mode === 'bots' ? '全 Bot' : '真人对 Bot'}`)];
    if (c == null) rows.push(h('p', { class: 'muted' }, '本局未公布随机承诺（确定性规则或服务端未提供）。'));
    else {
      const hash = typeof c === 'string' ? c : c.hash ?? c.commitment ?? c.digest ?? JSON.stringify(c);
      const algo = typeof c === 'object' ? c.algorithm ?? c.alg ?? null : null;
      rows.push(h('p', null, '开局承诺 ', h('code', { class: 'hash', title: String(hash) }, shortHash(hash, 16)),
        h('button', { type: 'button', class: 'btn btn-quiet btn-icon btn-sm', 'aria-label': '复制承诺值', onClick: () => copyText(String(hash)) }, icon('copy'))));
      if (algo) rows.push(h('p', { class: 'muted' }, `算法 ${algo}`));
      rows.push(h('p', { class: 'muted' }, '终局后可在复盘页按授权核验种子与承诺。'));
    }
    fairBox.replaceChildren(...rows);
  }

  let tourEl = null;
  function settleTournament(box) {
    const link = rec.tournament;
    if (!link || !link.id) return;
    const ttoken = tournamentToken(app.store, link.id);
    const href = `#/tournament?id=${encodeURIComponent(link.id)}`;
    const back = h('a', { class: isHoldemTournament() ? 'btn btn-quiet' : 'btn btn-primary', href }, icon('trophy'), '返回赛事');
    const note = h('p', { class: 'muted', role: 'status' }, ttoken ? '正在向赛事提交本场结果…' : '本机没有该赛事的凭据，无法结算。');
    box.append(tourEl = h('div', { class: 'tour-link' }, note, back));
    if (!ttoken || !Number.isSafeInteger(link.fixtureId)) return;
    app.api.settleFixture(link.id, ttoken, { fixtureId: link.fixtureId, matchId: id })
      .then((t) => {
        if (!alive) return;
        if (!isHoldemTournament()) { note.textContent = '赛事已按服务端权威终局登记本场结果。'; return; }
        const mine = t.players.find((p) => p.human);
        const myRow = mine && t.standings.find((r) => r.id === mine.id);
        const remaining = t.standings.filter((r) => !r.forfeited && r.stack > 0);
        const eliminated = myRow && (myRow.forfeited || myRow.stack === 0);
        const personal = myRow ? (eliminated
          ? `你已${myRow.forfeited ? '弃权' : '淘汰'}，排名第 ${myRow.rank}。`
          : `你目前有 ${fmtNum(myRow.stack)} 筹码。`) : '';
        if (t.status === 'finished') {
          const winner = t.standings.find((r) => r.rank === 1);
          note.textContent = `锦标赛已结束，共 ${t.completed} 手。${personal}`;
          if (winner) tourEl.prepend(h('p', { class: 'champion' }, icon('trophy'), `锦标赛冠军 · ${winner.name}`));
          back.textContent = '查看最终排名';
          return;
        }
        note.textContent = `锦标赛仍有 ${remaining.length} 人在场。${personal}`;
        if (t.completed > link.fixtureId) {
          note.textContent += `赛事已结算 ${t.completed} 手。`;
          back.textContent = '回到当前赛程';
          return;
        }
        const next = h('button', { type: 'button', class: 'btn btn-primary', onClick: async () => {
          if (next.disabled) return;
          next.disabled = true;
          try {
            const current = await app.api.nextFixture(link.id, ttoken);
            if (!alive) return;
            if (current.status === 'finished') { location.hash = href; return; }
            await enterTournamentHand(app, current, ttoken);
          } catch (err) {
            if (alive) { note.textContent = `下一手暂未打开：${err.message}，可以重试。`; next.disabled = false; }
          }
        } }, icon('play'), eliminated || !mine ? '观战下一手' : '发下一手');
        tourEl.replaceChildren(note, h('div', { class: 'panel-actions' }, next, back));
      })
      .catch((err) => { note.textContent = `赛事结算失败：${err.message}（可在赛事页重试）`; });
  }

  function drawOutcome(s, recordedOutcome) {
    if (!s.outcome) { outcomeBox.hidden = true; return; }
    const o = outcomeSummary(s.outcome, s);
    outcomeBox.hidden = false;
    outcomeBox.className = ['outcome', o.youWon && 'is-win', o.draw && 'is-draw'].filter(Boolean).join(' ');
    const practice = gameId === 'holdem' && !rec.tournament;
    const rematch = rec.tournament ? null : h('button', {
      type: 'button', class: practice ? 'btn btn-quiet' : 'btn btn-primary',
      onClick: async () => {
        if (!rec.config) { location.hash = `#/play/${encodeURIComponent(gameId)}`; return; }
        rematch.disabled = true;
        try { await startMatch(app, rec.config); } catch (err) { toast(err.message, 'error'); rematch.disabled = false; }
      },
    }, icon('replay'), practice ? '再练一手' : '再来一局');
    setChildren(outcomeBox,
      h('h2', { id: 'outcome-title', class: 'outcome-h', tabindex: -1 }, gameId === 'holdem' ? `本手结束 · ${o.headline}` : o.headline),
      o.reason ? h('p', { class: 'outcome-reason' }, o.reason) : null,
      h('ol', { class: 'outcome-rows' }, o.rows.map((r) => h('li', { class: r.winner ? 'is-winner' : null },
        h('span', { class: 'seat-badge', style: { '--seat-color': `var(--seat-${r.seat % 6})` }, 'aria-hidden': 'true' }, String(displaySeat(s, r.seat))),
        h('span', null, r.name),
        h('span', { class: 'outcome-score' }, r.score != null ? fmtNum(r.score) : '–'),
        r.winner ? h('span', { class: 'outcome-tag' }, '胜') : null))),
      h('div', { class: 'panel-actions' },
        practice ? h('a', { class: 'btn btn-primary', href: '#/play/holdem?format=freezeout' }, icon('trophy'), '参加淘汰锦标赛') : null, rematch,
        h('a', { class: 'btn btn-quiet', href: `#/analysis/${encodeURIComponent(id)}` }, icon('chart'), '复盘分析'),
        h('a', { class: 'btn btn-quiet', href: '#/' }, '回大厅')),
      tourEl);
    if (!outcomeShown) {
      outcomeShown = true;
      playSfx(o.youWon ? 'win' : 'lose');
      app.store.updateMatch(id, { finished: true, outcome: recordedOutcome });
      if (rec.tournament) settleTournament(outcomeBox);
      const hEl = outcomeBox.querySelector('#outcome-title');
      if (hEl && !app.capture) hEl.focus({ preventScroll: false });
    }
  }

  function scheduleHeld() {
    clearTimeout(heldTimer);
    if (!renderer.heldAction || !ctx || !ctx.legal.length) return;
    heldTimer = setTimeout(() => {
      if (!alive || busy || !ctx) return;
      const a = renderer.heldAction(ctx);
      if (a) runner.act(a.id);
    }, Math.max(90, SPEEDS[speed] / 2));
  }

  function draw(s) {
    if (!alive) return;
    const recordedOutcome = s.outcome;
    if (s.game && s.game !== gameId) {
      gameId = s.game;
      renderer = rendererFor(gameId);
      section.className = `match game-${gameId}`;
      titleEl.textContent = matchTitle();
    }
    if (isHoldemTournament() && Array.isArray(rec.tournament.names)) {
      const entries = rec.tournament.names.map((name, i) => ({ name, kind: i === s.humanSeat ? 'human' : 'bot' }));
      s = rankedSnapshot(s, entries);
      s.view.handNumber = rec.tournament.fixtureId;
    }
    snapshot = s;
    ctx = makeCtx(s);
    try {
      renderer.render(stage, ctx);
    } catch (err) {
      console.error(err);
      stage.replaceChildren(errorPanel(err, { title: '视图渲染失败，可在行动区继续' }));
    }
    drawDock();
    drawStatus();
    drawSeats(s);
    drawLog(s);
    drawFair(s);
    drawOutcome(s, recordedOutcome);
    const nextCtrlKey = `${s.mode}:${s.sequence > 0 ? 1 : 0}:${s.outcome ? 1 : 0}`;
    if (controlsMode !== nextCtrlKey) { controlsMode = nextCtrlKey; drawControls(); }
    scheduleHeld();
    document.body.dataset.captureReady = '1';
  }

  function onKeyDown(e) {
    if (!ctx || e.altKey || e.ctrlKey || e.metaKey || isTypingTarget(e.target)) return;
    if (renderer.onKey && renderer.onKey(e, ctx)) { e.preventDefault(); return; }
    if (/^[1-9]$/.test(e.key)) {
      const btn = dock.querySelector(`[data-hotkey="${e.key}"]`);
      if (btn && !btn.disabled) { e.preventDefault(); btn.click(); }
    }
  }
  function onKeyUp(e) {
    if (ctx && renderer.onKeyUp) renderer.onKeyUp(e, ctx);
  }
  document.addEventListener('keydown', onKeyDown);
  document.addEventListener('keyup', onKeyUp);

  function start() {
    statusEl.textContent = '正在连接对局…';
    runner.start().catch((err) => handleError(err));
  }
  drawControls();
  start();

  return () => {
    alive = false;
    runner.stop();
    clearTimeout(heldTimer);
    document.removeEventListener('keydown', onKeyDown);
    document.removeEventListener('keyup', onKeyUp);
    if (renderer.destroy) renderer.destroy(rstate);
  };
}
