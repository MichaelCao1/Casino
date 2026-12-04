// 大厅：15 张游戏卡，按 棋类 / 麻将 / 纸牌 / 街机 浏览。封面只使用 covers/manifest.json 中登记的实机截图。
import { h, segmented } from '../dom.mjs';
import { CATEGORIES, categoryLabel, seatsLabel, modesLabel } from '../catalog.mjs';
import { emblem } from '../render/emblems.mjs';

/** 只接受已截取的封面条目（有文件名、回放 ID 且状态为 captured）。 */
export function capturedCovers(manifest) {
  const out = {};
  const covers = manifest && typeof manifest === 'object' ? manifest.covers : null;
  if (!covers || typeof covers !== 'object') return out;
  for (const [id, c] of Object.entries(covers)) {
    if (c && c.status === 'captured' && typeof c.file === 'string' && /^[\w.-]+\.(png|webp|jpg|jpeg)$/i.test(c.file) && c.replayId) out[id] = c;
  }
  return out;
}

export function mount(root, app, params) {
  let filter = CATEGORIES.some((c) => c.id === params.query.get('cat')) ? params.query.get('cat') : 'all';
  let covers = {};
  let alive = true;

  const grid = h('ul', { class: 'lobby-grid', role: 'list' });
  const count = h('p', { class: 'lobby-count', 'aria-live': 'polite' });
  const filters = segmented({
    name: 'lobby-cat',
    legend: '按类别浏览',
    hideLegend: true,
    options: CATEGORIES.map((c) => ({ value: c.id, label: c.label })),
    value: filter,
    onChange: (v) => {
      filter = v;
      history.replaceState(null, '', v === 'all' ? '#/' : `#/?cat=${v}`);
      draw();
    },
  });

  root.append(h('section', { class: 'lobby' },
    h('div', { class: 'lobby-head' },
      h('h1', { class: 'display' }, '游戏大厅'),
      h('p', { class: 'lede' }, '选择游戏即可入座。可以直接挑战默认 Bot，也可以在工作台导入自己的策略。')),
    h('div', { class: 'lobby-tools' }, filters, count),
    grid));

  function statusOf(g) {
    if (app.catalogState === 'loading') return { text: '正在检查引擎', cls: 'wait' };
    if (app.catalogState === 'offline') return { text: '本地服务未连接', cls: 'idle' };
    if (g.ready) return { text: '可开局', cls: 'ok' };
    return { text: g.listed ? '引擎未就绪' : '服务端未登记', cls: 'idle' };
  }

  function card(g) {
    const cover = covers[g.id];
    const st = statusOf(g);
    return h('li', null,
      h('a', {
        class: ['game-card', `cat-${g.category}`, !g.ready && 'is-idle'],
        href: `#/play/${encodeURIComponent(g.id)}`,
        'aria-label': `${g.title}，${categoryLabel(g.category)}，${seatsLabel(g)}，${st.text}`,
      },
      h('div', { class: 'cover' },
        cover
          ? h('img', { src: `covers/${cover.file}`, alt: '', loading: 'lazy', width: cover.width || 640, height: cover.height || 400 })
          : [emblem(g.id), h('span', { class: 'cover-note' }, '实机封面待截取')]),
      h('div', { class: 'card-body' },
        h('h2', { class: 'card-title' }, g.title),
        h('p', { class: 'card-blurb' }, g.blurb),
        h('p', { class: 'card-meta' }, `${categoryLabel(g.category)} · ${seatsLabel(g)} · ${modesLabel(g)}`),
        h('p', { class: `card-status st-${st.cls}` }, h('span', { class: 'dot', 'aria-hidden': 'true' }), st.text))));
  }

  function draw() {
    if (!alive) return;
    const games = app.catalog.filter((g) => filter === 'all' || g.category === filter);
    grid.replaceChildren(...games.map(card));
    const ready = games.filter((g) => g.ready).length;
    count.textContent = app.catalogState === 'online'
      ? `${games.length} 款 · ${ready} 款可开局`
      : `${games.length} 款`;
    document.body.dataset.captureReady = '1';
  }

  fetch('covers/manifest.json', { cache: 'no-store' })
    .then((r) => (r.ok ? r.json() : null))
    .then((m) => { covers = capturedCovers(m); draw(); })
    .catch(() => {});

  const off = app.onCatalog(draw);
  draw();
  return () => { alive = false; off(); };
}
