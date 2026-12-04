// 复盘与分析：第 0 帧为开局的逐帧回放（长对局分页读取）、服务端损失榜直达“行动前”局面、
// 逐步估值曲线（未校准按引擎单位）、发牌冲击单列、历史实绩，以及终局后的开发者座位视图（口令仅存内存）。
import { h, s, icon, fmtNum, errorPanel, isTypingTarget, toast, setChildren } from '../dom.mjs';
import { rendererFor } from '../render/index.mjs';
import { seatName, mySeatOf, outcomeSummary, seatCountOf } from '../models/common.mjs';
import {
  normalizeDecisions, normalizeRanking, placementRanking, seriesBySeat, normalizeEvents, eventIndexFor, formatLoss,
  formatValue, riskLabel, normalizeChance, formatChance, historicalRows, windowText,
} from '../models/analysis.mjs';
import { SEAT_COLORS } from '../render/tanks.mjs';

const ISSUE_TEXT = { 'bot-fallback': 'Bot 兜底', timeout: '超时', illegal: '非法动作' };

export function developerErrorText(err) {
  const st = err && err.status;
  if (st === 401) return '未认证：需要本局凭据与开发者口令。请先在终端运行 npm run developer-key 获取口令。';
  if (st === 403) return '口令无效，或无权查看该座位。口令只在本次页面内存中使用，不会保存。';
  if (st === 409) return '对局尚未结束：开发者座位视图只在终局后开放。';
  if (st === 404) return '服务端没有开发者视图接口，或对局不存在。';
  if (st === 400) return `参数不合法：${err.message}`;
  return (err && err.message) || String(err);
}

export function mount(root, app, params) {
  const { id } = params;
  const rec = app.store.match(id);
  const token = rec && rec.token;
  if (!token) {
    root.append(errorPanel(new Error('这个浏览器里没有该对局的访问令牌，无法读取回放与分析。'), { title: '无法复盘', action: { label: '查看对局记录', href: '#/matches' } }));
    return () => {};
  }
  let alive = true;
  let snap = null;
  let frames = [];
  let decisions = [];
  let ranking = [];
  let analysisData = null;
  let idx = 0;
  let seatFilter = 'all';
  let playTimer = null;
  let activeDecision = null;
  let jumpAfter = false;
  // 开发者视图：口令只在此闭包变量中，退出即清空
  let devPassword = null;
  let dev = null; // { seat, frames, decisions, ranking, analysis }
  let original = null;
  const rstate = {};
  const gameId = rec.game;
  const renderer = rendererFor(gameId);
  const replayOnly = params.replayOnly || app.capture;

  const stage = h('div', { class: 'stage replay-stage' });
  const evLabel = h('p', { class: 'replay-label', 'aria-live': 'polite' }, '正在载入回放…');
  const range = h('input', { type: 'range', min: 0, max: 0, value: 0, class: 'scrub', 'aria-label': '回放进度', disabled: true });
  const prevBtn = h('button', { type: 'button', class: 'btn btn-quiet btn-icon', 'aria-label': '上一步', onClick: () => show(idx - 1) }, icon('back'));
  const nextBtn = h('button', { type: 'button', class: 'btn btn-quiet btn-icon', 'aria-label': '下一步', onClick: () => show(idx + 1) }, icon('next'));
  const playBtn = h('button', { type: 'button', class: 'btn btn-quiet btn-icon', 'aria-label': '自动播放', 'aria-pressed': 'false', onClick: () => togglePlay() }, icon('play'));
  const evList = h('ol', { class: 'event-list' });
  const replayState = h('div', { class: 'an-state' });
  const lossList = h('ol', { class: 'loss-list' });
  const curveBox = h('div', { class: 'curve' });
  const summaryBox = h('div', { class: 'an-summary' });
  const chanceBox = h('div', { class: 'an-chance' });
  const histBox = h('div', { class: 'an-hist' });
  const placeBox = h('div', { class: 'ranking' });
  const anState = h('div', { class: 'an-state' });
  const devBox = h('section', { class: 'dev-panel', 'aria-label': '开发者座位视图' });
  const devBanner = h('div', { class: 'dev-banner', hidden: true, role: 'status' });
  const seatSelect = h('select', { class: 'input', 'aria-label': '按座位筛选', onChange: (e) => { seatFilter = e.target.value; drawAnalysis(); } });
  const afterToggle = h('label', { class: 'switch' },
    h('input', { type: 'checkbox', onChange: (e) => { jumpAfter = e.target.checked; } }),
    '跳到行动后的局面');
  range.addEventListener('input', () => show(Number(range.value)));

  const backHref = rec.tournament && rec.tournament.id ? `#/tournament?id=${encodeURIComponent(rec.tournament.id)}` : `#/match/${encodeURIComponent(id)}`;
  root.append(h('section', { class: ['analysis', replayOnly && 'is-replay-only'] },
    h('header', { class: 'page-head an-head' },
      h('a', { class: 'back-link', href: backHref }, icon('back'), rec.tournament ? '回到赛事' : '回到对局'),
      h('h1', { class: 'display-sm' }, `${(app.game(gameId) && app.game(gameId).title) || gameId} · 复盘`),
      h('p', { class: 'lede' }, '损失按同一时刻、同一行动者视角与预算估计。未校准或样本不足时只给引擎单位的数值，不做风险评级。')),
    devBanner,
    h('div', { class: 'an-grid' },
      h('section', { class: 'replay', 'aria-label': '回放' },
        stage,
        h('div', { class: 'scrubber' }, prevBtn, playBtn, nextBtn, range),
        evLabel,
        replayState,
        h('details', { class: 'event-box', open: true }, h('summary', null, '事件列表'), evList)),
      h('section', { class: 'an-side', 'aria-label': '分析' },
        h('div', { class: 'an-tools' }, h('h2', { class: 'section-h' }, '决策损失榜'), seatSelect, afterToggle),
        anState,
        summaryBox,
        curveBox,
        lossList,
        chanceBox,
        histBox,
        placeBox,
        devBox))));

  function viewSnapshot(view) {
    const base = { ...(snap || {}), view, legal: [], outcome: null };
    if (dev) base.developerSeat = dev.seat;
    return base;
  }

  function renderView(view, label) {
    if (view && typeof view === 'object') {
      const s2 = viewSnapshot(view);
      try {
        renderer.render(stage, {
          snapshot: s2, view, legal: [], mySeat: mySeatOf(s2), game: gameId, meta: app.game(gameId),
          state: rstate, busy: false, interactive: false, act: () => {},
        });
        return;
      } catch (err) {
        console.error(err);
      }
    }
    stage.replaceChildren(h('div', { class: 'replay-card' },
      h('p', { class: 'replay-card-h' }, label || '该帧没有附带视图'),
      h('p', { class: 'muted' }, '服务端只给出了事件摘要；带视图的帧会在此直接绘制牌桌或棋盘。')));
  }

  function show(i, { fromDecision = null } = {}) {
    if (!frames.length) return;
    idx = Math.max(0, Math.min(frames.length - 1, i));
    const f = frames[idx];
    const last = frames.length - 1;
    range.value = String(idx);
    range.setAttribute('aria-valuetext', `第 ${idx} / ${last} 帧：${f.label}`);
    evLabel.textContent = `第 ${idx} / ${last} 帧 · ${f.label}`;
    prevBtn.disabled = idx === 0;
    nextBtn.disabled = idx === last;
    renderView(f.view, f.label);
    for (const li of evList.children) li.classList.toggle('is-current', Number(li.dataset.idx) === idx);
    const cur = evList.querySelector('.is-current');
    if (cur && !replayOnly) cur.scrollIntoView({ block: 'nearest' });
    activeDecision = fromDecision;
    for (const li of lossList.children) li.classList.toggle('is-current', fromDecision != null && Number(li.dataset.idx) === fromDecision);
    const base = params.replayOnly ? 'replay' : 'analysis';
    history.replaceState(null, '', `#/${base}/${encodeURIComponent(id)}/${idx}`);
    document.body.dataset.captureReady = '1';
  }

  function togglePlay() {
    if (playTimer) {
      clearInterval(playTimer);
      playTimer = null;
    } else {
      if (idx >= frames.length - 1) show(0);
      playTimer = setInterval(() => {
        if (idx >= frames.length - 1) { togglePlay(); return; }
        show(idx + 1);
      }, 800);
    }
    playBtn.replaceChildren(icon(playTimer ? 'pause' : 'play'));
    playBtn.setAttribute('aria-pressed', playTimer ? 'true' : 'false');
    playBtn.setAttribute('aria-label', playTimer ? '暂停播放' : '自动播放');
  }

  function drawEvents() {
    evList.replaceChildren(...frames.map((f) => h('li', { 'data-idx': f.index },
      h('button', { type: 'button', class: 'event-btn', onClick: () => show(f.index) },
        h('span', { class: 'log-no' }, String(f.index)), f.label))));
    range.max = String(Math.max(0, frames.length - 1));
    range.disabled = frames.length < 2;
  }

  function curve(list) {
    const series = seriesBySeat(list);
    if (!series.size) return null;
    const W = 600;
    const H = 180;
    const P = 30;
    const all = list.filter((d) => d.value != null);
    const prob = all.every((d) => d.prob);
    const ys = all.map((d) => d.value);
    const min = prob ? 0 : Math.min(...ys);
    const max = prob ? 1 : Math.max(...ys, min + 1e-9);
    const xs = all.map((d) => d.sequence ?? d.index);
    const minX = Math.min(...xs);
    const maxX = Math.max(minX + 1, ...xs);
    const X = (x) => P + ((x - minX) / (maxX - minX)) * (W - 2 * P);
    const Y = (y) => H - P - ((y - min) / (max - min || 1)) * (H - 2 * P);
    const unit = all[0] ? all[0].unit : '';
    const parts = [
      s('line', { x1: P, y1: Y(min), x2: W - P, y2: Y(min), class: 'axis' }),
      s('line', { x1: P, y1: Y(max), x2: W - P, y2: Y(max), class: 'axis faint' }),
      s('text', { x: 4, y: Y(max) + 4, class: 'axis-label' }, prob ? '100%' : formatValue(max, null)),
      s('text', { x: 4, y: Y(min) + 4, class: 'axis-label' }, prob ? '0%' : formatValue(min, null)),
    ];
    if (prob) parts.push(s('line', { x1: P, y1: Y(0.5), x2: W - P, y2: Y(0.5), class: 'axis faint dashed' }));
    const legend = [];
    for (const [seat, pts] of series) {
      const color = SEAT_COLORS[((seat % 6) + 6) % 6] || '#fff';
      parts.push(s('polyline', { points: pts.map((p) => `${X(p.x)},${Y(p.y)}`).join(' '), fill: 'none', stroke: color, 'stroke-width': 2, class: 'series' }));
      for (const p of pts) {
        const risky = /高风险|中风险/.test(riskLabel(p.d));
        parts.push(s('circle', {
          cx: X(p.x), cy: Y(p.y), r: risky ? 4.5 : 2.6, fill: risky ? '#ff6b5a' : color, class: 'pt',
          tabindex: 0, role: 'button', 'aria-label': `${seatName(snap, seat)} 序号 ${p.d.sequence ?? '?'}，实选估值 ${formatValue(p.y, p.d)}${p.d.prob ? '' : ` ${p.d.unit}`}`,
          onClick: () => jumpTo(p.d),
          onKeydown: (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); jumpTo(p.d); } },
        }, s('title', null, `${p.d.chosenLabel} · ${formatValue(p.y, p.d)}`)));
      }
      legend.push(h('li', null, h('span', { class: 'legend-swatch', style: { background: color }, 'aria-hidden': 'true' }), seat >= 0 ? `${seat} 号 ${seatName(snap, seat)}` : '全部'));
    }
    return h('figure', { class: 'curve-fig' },
      s('svg', { viewBox: `0 0 ${W} ${H}`, class: 'curve-svg', role: 'img', 'aria-label': '逐步估值曲线' }, ...parts),
      h('figcaption', null, h('ul', { class: 'legend' }, legend), h('span', { class: 'muted' }, prob
        ? '纵轴为实选动作的已校准胜率估计；红点为可评级的中、高风险决策。'
        : `纵轴为实选动作的估值（${unit}，未换算为胜率）。`)));
  }

  function jumpTo(d) {
    const i = eventIndexFor(d, frames, { after: jumpAfter });
    if (i >= 0) show(i, { fromDecision: d.index });
    else if (d.observation) {
      renderView(d.observation, `决策（序号 ${d.sequence ?? '?'}）时的观测`);
      activeDecision = d.index;
      for (const li of lossList.children) li.classList.toggle('is-current', Number(li.dataset.idx) === d.index);
    } else toast('回放中找不到该决策对应的帧', 'info');
  }

  function decisionItem(d) {
    const alts = d.values.slice().sort((a, b) => b.value - a.value);
    return h('li', { 'data-idx': d.index, class: [d.uncertain && 'is-uncertain', activeDecision === d.index && 'is-current'] },
      h('button', { type: 'button', class: 'loss-btn', onClick: () => jumpTo(d) },
        h('span', { class: 'loss-main' },
          h('span', { class: 'seat-badge', style: { '--seat-color': `var(--seat-${((d.seat ?? 0) % 6 + 6) % 6})` }, 'aria-hidden': 'true' }, d.seat != null ? String(d.seat) : '?'),
          h('span', { class: 'loss-what' }, (d.chosenLabel || d.bestLabel)
            ? `实选 ${d.chosenLabel || '–'} · 最佳 ${d.bestLabel || '–'}`
            : '隐藏席位决策（可用开发者视图查看动作详情）'),
          h('strong', { class: 'loss-val' }, formatLoss(d))),
        h('span', { class: 'loss-meta' }, [
          d.sequence != null ? `序号 ${d.sequence}（行动前第 ${d.replaySequence} 帧）` : null,
          d.seat != null ? seatName(snap, d.seat) : null,
          riskLabel(d),
          d.samples != null ? `样本 ${fmtNum(d.samples)}${d.lowSample ? '（不足）' : ''}` : '样本数未知',
          d.calibrated ? '已校准' : '未校准',
          d.interval ? `区间 ${formatValue(d.interval[0], d)} 至 ${formatValue(d.interval[1], d)}${d.prob ? '' : ` ${d.unit}`}` : null,
          d.target ? `目标 ${d.target}` : null,
          d.issue ? ISSUE_TEXT[d.issue] || d.issue : null,
        ].filter(Boolean).join(' · ')),
        alts.length > 1 ? h('span', { class: 'loss-alts' }, `合法替代：${alts.slice(0, 5).map((v) => `${v.label} ${formatValue(v.value, d)}`).join('，')}${alts.length > 5 ? ` 等 ${alts.length} 项` : ''}`) : null,
        d.riskNote || d.note ? h('span', { class: 'loss-alts' }, d.riskNote || d.note) : null));
  }

  function drawAnalysis() {
    const keep = (d) => seatFilter === 'all' || String(d.seat) === seatFilter;
    const list = decisions.filter(keep);
    const ranked = ranking.filter(keep);
    const uncertain = list.filter((d) => d.uncertain).length;
    const issues = list.filter((d) => d.issue).length;
    const units = [...new Set(list.map((d) => d.unit))];
    setChildren(summaryBox,
      snap && snap.outcome ? (() => { const o = outcomeSummary(snap.outcome, snap); return h('p', { class: 'an-outcome' }, `${o.headline}${o.reason ? ` · ${o.reason}` : ''}`); })() : null,
      h('dl', { class: 'kv kv-row' },
        h('dt', null, '决策数'), h('dd', null, String(list.length)),
        h('dt', null, '不确定'), h('dd', null, String(uncertain)),
        h('dt', null, '运行事件'), h('dd', null, issues ? `${issues} 处（兜底/超时/非法）` : '无'),
        h('dt', null, '量纲'), h('dd', null, units.length ? units.join('、') : '–')),
      ...windowText(analysisData).map((t) => h('p', { class: 'muted' }, t)));
    setChildren(curveBox, curve(list) || h('p', { class: 'muted' }, '分析数据中没有逐步估值，暂无曲线。'));
    setChildren(lossList, ...(ranked.length ? ranked.slice(0, 80).map(decisionItem) : [h('li', { class: 'muted' }, list.length ? '没有可排序的决策损失（估值未知）。' : '这个视角下没有可见的决策。')]));
  }

  function drawExtras() {
    const chance = normalizeChance(analysisData);
    setChildren(chanceBox, chance.length ? h('section', null,
      h('h2', { class: 'section-h' }, '发牌冲击（不计入决策损失）'),
      h('ol', { class: 'plain-list' }, chance.map((c) => h('li', null,
        c.sequence != null ? h('button', { type: 'button', class: 'link-btn', onClick: () => { const i = frames.findIndex((f) => f.sequence === c.sequence); if (i >= 0) show(i); } }, `序号 ${c.sequence}`) : null,
        ` ${c.seat != null ? `${seatName(snap, c.seat)} · ` : ''}${c.label}：${formatChance(c)}${c.samples != null ? ` · 样本 ${fmtNum(c.samples)}` : ''}`)))) : null);
    const hist = historicalRows(analysisData);
    setChildren(histBox, hist.length ? h('section', null,
      h('h2', { class: 'section-h' }, '历史实绩'),
      h('div', { class: 'table-scroll tight' }, h('table', { class: 'data' },
        h('thead', null, h('tr', null, ['座位', '局数', '胜/和/负', '历史胜率', 'Wilson 区间'].map((x) => h('th', { scope: 'col' }, x)))),
        h('tbody', null, hist.map((r) => h('tr', null,
          h('th', { scope: 'row' }, r.seat != null ? `${r.seat} 号 ${seatName(snap, r.seat)}` : '–'),
          h('td', null, r.available ? fmtNum(r.samples) : '无样本'),
          h('td', null, r.available ? `${r.wins ?? '–'} / ${r.draws ?? '–'} / ${r.losses ?? '–'}` : '–'),
          h('td', null, r.available && r.winRate != null ? (100 * r.winRate).toFixed(1) + '%' : '–'),
          h('td', null, r.wilson ? `${(r.wilson[0] * 100).toFixed(1)}% 至 ${(r.wilson[1] * 100).toFixed(1)}%` : '–'))))))) : null);
    const places = placementRanking(analysisData);
    setChildren(placeBox, places.length ? h('section', null, h('h2', { class: 'section-h' }, '名次'),
      h('ol', { class: 'ranking-list' }, places.map((x, i) => {
        if (x && typeof x === 'object') {
          const seat = Number.isInteger(x.seat) ? x.seat : null;
          return h('li', null, `${x.rank ?? i + 1}. ${seat != null ? seatName(snap, seat) : x.name ?? ''}${x.score != null ? ` · ${fmtNum(x.score)}` : ''}`);
        }
        return h('li', null, `${i + 1}. ${Number.isInteger(x) ? seatName(snap, x) : String(x)}`);
      }))) : null);
  }

  function applyAnalysis(data) {
    analysisData = data;
    decisions = normalizeDecisions(data);
    ranking = normalizeRanking(data, decisions);
    const seats = [...new Set(decisions.map((d) => d.seat).filter((x) => x != null))].sort((a, b) => a - b);
    setChildren(seatSelect, h('option', { value: 'all' }, '全部座位'), ...seats.map((x) => h('option', { value: String(x) }, `${x} 号 ${seatName(snap, x)}`)));
    seatFilter = 'all';
    setChildren(anState, snap && !snap.outcome ? h('p', { class: 'muted' }, '对局尚未结束，分析为当前进度的快照，只含你自己的决策。') : null);
    drawAnalysis();
    drawExtras();
  }

  function applyFrames(replay, keepIdx = null) {
    frames = normalizeEvents(replay, snap);
    drawEvents();
    replayState.replaceChildren();
    if (frames.length > 1 || frames[0].view) show(keepIdx != null ? keepIdx : frames.length - 1);
    else {
      replayState.replaceChildren(h('p', { class: 'muted' }, '回放中暂无事件。'));
      if (snap) renderView(snap.view, '当前局面');
    }
  }

  // ---------- 开发者座位视图 ----------
  function drawDev() {
    if (!snap || !snap.outcome) {
      devBox.replaceChildren(h('details', { class: 'dev-details' },
        h('summary', null, '开发者座位视图'),
        h('p', { class: 'muted' }, '终局后可用开发者口令查看任一座位视角的动作与候选。公开对局不需要口令。')));
      return;
    }
    const n = Math.max(seatCountOf(snap), 1);
    const pass = h('input', { class: 'input', type: 'password', autocomplete: 'off', spellcheck: 'false', 'aria-label': '开发者口令', placeholder: 'npm run developer-key 输出的口令' });
    const seatSel = h('select', { class: 'input', 'aria-label': '查看座位' }, Array.from({ length: n }, (_, i) => h('option', { value: String(i) }, `${i} 号位`)));
    if (dev) seatSel.value = String(dev.seat);
    const msg = h('p', { class: 'form-error', role: 'alert' });
    const go = h('button', { type: 'submit', class: 'btn btn-primary' }, '读取座位视角');
    const form = h('form', {
      class: 'dev-form',
      onSubmit: async (e) => {
        e.preventDefault();
        const pw = pass.value || devPassword;
        if (!pw) { msg.textContent = '请输入口令'; pass.focus(); return; }
        const seat = Number(seatSel.value);
        go.disabled = true;
        msg.textContent = '';
        try {
          const [rep, ana] = await Promise.all([
            app.api.developerReplayAll(id, token, pw, seat),
            app.api.developerAnalysis(id, token, pw, seat),
          ]);
          if (!alive) return;
          devPassword = pw;
          pass.value = '';
          if (!original) original = { analysis: analysisData, replay: lastReplay };
          dev = { seat };
          applyFrames(rep);
          applyAnalysis(ana);
          devBanner.hidden = false;
          devBanner.replaceChildren(
            h('p', null, h('strong', null, `开发者视图 · ${seat} 号位视角`), '：事件中该座位的动作与候选按其可见信息显示，其他座位仍脱敏。'),
            h('button', { type: 'button', class: 'btn btn-quiet btn-sm', onClick: exitDev }, '退出并清除口令'));
          drawDev();
        } catch (err) {
          msg.textContent = developerErrorText(err);
          if (err && (err.status === 401 || err.status === 403)) { devPassword = null; pass.value = ''; }
        } finally {
          go.disabled = false;
        }
      },
    },
    h('div', { class: 'dev-row' },
      h('label', { class: 'field' }, h('span', { class: 'field-label' }, '口令（只保存在本页内存）'), pass),
      h('label', { class: 'field' }, h('span', { class: 'field-label' }, '座位'), seatSel)),
    msg,
    h('div', { class: 'form-actions' }, go, dev ? h('button', { type: 'button', class: 'btn btn-quiet', onClick: exitDev }, '退出开发者视图') : null));
    devBox.replaceChildren(h('details', { class: 'dev-details', open: Boolean(dev) },
      h('summary', null, dev ? `开发者座位视图（${dev.seat} 号位）` : '开发者座位视图'),
      h('p', { class: 'muted' }, '需要本局凭据和本机口令，两者同时提交；口令不写入地址栏或本地存储。'),
      form));
  }

  function exitDev() {
    devPassword = null;
    dev = null;
    devBanner.hidden = true;
    devBanner.replaceChildren();
    if (original) {
      applyFrames(original.replay);
      applyAnalysis(original.analysis);
      original = null;
    }
    drawDev();
    toast('已回到原始视角，口令已清除');
  }

  let lastReplay = null;
  async function load() {
    const [sRes, rRes, aRes] = await Promise.allSettled([
      app.api.getMatch(id, token),
      app.api.replayAll(id, token),
      app.api.analysis(id, token),
    ]);
    if (!alive) return;
    if (sRes.status === 'fulfilled') snap = sRes.value;
    if (rRes.status === 'fulfilled') {
      lastReplay = rRes.value;
      frames = normalizeEvents(lastReplay, snap);
      drawEvents();
      replayState.replaceChildren();
      const step = params.step != null ? Number(params.step) : frames.length - 1;
      if (frames.length > 1 || frames[0].view) show(step);
      else {
        replayState.replaceChildren(h('p', { class: 'muted' }, '回放中暂无事件。'));
        if (snap) renderView(snap.view, '当前局面');
      }
    } else {
      evLabel.textContent = '';
      replayState.replaceChildren(errorPanel(rRes.reason, { title: '回放不可用', retry: () => { replayState.replaceChildren(); load(); } }));
      if (snap) renderView(snap.view, '当前局面');
    }
    if (aRes.status === 'fulfilled') applyAnalysis(aRes.value);
    else anState.replaceChildren(errorPanel(aRes.reason, { title: '分析不可用', retry: () => { anState.replaceChildren(); load(); } }));
    drawDev();
  }

  function onKey(e) {
    if (isTypingTarget(e.target) || e.altKey || e.ctrlKey || e.metaKey) return;
    if (e.target && e.target.closest && e.target.closest('.grid, .goban')) return;
    if (e.key === 'ArrowLeft') { e.preventDefault(); show(idx - 1); }
    else if (e.key === 'ArrowRight') { e.preventDefault(); show(idx + 1); }
    else if (e.key === 'Home') { e.preventDefault(); show(0); }
    else if (e.key === 'End') { e.preventDefault(); show(frames.length - 1); }
  }
  document.addEventListener('keydown', onKey);
  load();

  return () => {
    alive = false;
    devPassword = null;
    if (playTimer) clearInterval(playTimer);
    document.removeEventListener('keydown', onKey);
    if (renderer.destroy) renderer.destroy(rstate);
  };
}
