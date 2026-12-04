// 大厅：Apple Arcade 风格极简布局。精选焦点卡 + 统一徽记网格，全部视图将六款麻将收敛为单一入口（支持弹窗直选规则）。
import { h, icon, segmented } from '../dom.mjs';
import { CATEGORIES, categoryLabel, seatsLabel } from '../catalog.mjs';
import { emblem } from '../render/emblems.mjs';

const FEATURED_IDS = ['holdem', 'go'];

const SHORT_BLURB = {
  go: '19 路经典手谈，数子计分',
  gomoku: '15 路连珠，先连五子者胜',
  xiangqi: '楚河汉界，马腿炮架与飞将',
  chess: '标准国际象棋，易位与升变',
  holdem: '无限注德州，单桌淘汰赛或单手练习',
  blackjack: '经典 21 点，分牌、加倍与软 17',
  'chinese-poker': '十三张分摆三墩，实时牌型提示',
  tanks: '实时全向机动，跳弹与草丛隐身',
  tetris: '实时重力对战，Hold 与 SRS 踢墙',
  'mj-riichi': '立直、役种与赤宝牌计分',
  'mj-sichuan': '血战到底，换三张与定缺',
  'mj-guangdong': '起胡番数、杠牌与封顶赔付',
  'mj-tuidaohu': '禁吃可碰杠，明快易上手',
  'mj-hunan': '红中癞子、乱将与抓鸟结算',
  'mj-changsha': '二五八将、起手胡与扎鸟',
};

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
  let alive = true;
  let activeSheet = null;

  const featuredWrap = h('section', { class: 'lobby-featured-wrap', 'aria-label': '精选推荐' });
  const sectionLabel = h('h2', { class: 'lobby-section-h' });
  const grid = h('ul', { class: 'lobby-grid', role: 'list' });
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
      h('h1', { class: 'display' }, '选一局，开始。'),
      h('p', { class: 'lede' }, '十五款经典棋牌与实时街机，即刻与内置 Bot 对弈，或在工作台验证你的策略。')),
    h('div', { class: 'lobby-tools' }, filters),
    featuredWrap,
    sectionLabel,
    grid));

  function unavailableBadge(g) {
    if (app.catalogState === 'offline') return '离线';
    if (app.catalogState === 'online' && !g.ready) return '暂未就绪';
    return null;
  }

  function closeSheet() {
    if (!activeSheet) return;
    try { if (activeSheet.open) activeSheet.close(); } catch { /* ignore */ }
    activeSheet.remove();
    activeSheet = null;
  }

  function openMahjongSheet(mahjongGames) {
    closeSheet();
    const dlg = h('dialog', { class: 'arena-dialog sheet-dialog', 'aria-labelledby': 'mj-sheet-title' },
      h('div', { class: 'sheet-head' },
        h('div', null,
          h('h2', { id: 'mj-sheet-title', class: 'sheet-title' }, '选择麻将规则'),
          h('p', { class: 'sheet-sub' }, '六种地方玩法，均支持四人桌与内置 Bot')),
        h('button', { type: 'button', class: 'icon-pill', 'aria-label': '关闭', onClick: closeSheet }, icon('close'))),
      h('ul', { class: 'sheet-list', role: 'list' }, mahjongGames.map((g) => {
        const badge = unavailableBadge(g);
        return h('li', null,
          h('a', {
            class: ['sheet-row', badge && 'is-idle'],
            href: `#/play/${encodeURIComponent(g.id)}`,
            onClick: closeSheet,
          },
          h('span', { class: 'sheet-thumb', 'aria-hidden': 'true' }, emblem(g.id)),
          h('span', { class: 'sheet-row-text' },
            h('strong', { class: 'sheet-row-title' }, g.title),
            h('span', { class: 'sheet-row-desc' }, SHORT_BLURB[g.id] || g.blurb)),
          badge ? h('span', { class: 'card-badge' }, badge) : icon('next')));
      })));
    dlg.addEventListener('cancel', (e) => { e.preventDefault(); closeSheet(); });
    dlg.addEventListener('click', (e) => { if (e.target === dlg) closeSheet(); });
    document.body.append(dlg);
    activeSheet = dlg;
    if (typeof dlg.showModal === 'function') dlg.showModal();
  }

  function featuredCard(g) {
    const badge = unavailableBadge(g);
    return h('a', {
      class: ['featured-card', badge && 'is-idle'],
      href: `#/play/${encodeURIComponent(g.id)}`,
      'aria-label': `${g.title}，${categoryLabel(g.category)}，${seatsLabel(g)}`,
    },
    h('div', { class: 'featured-art' }, emblem(g.id)),
    h('div', { class: 'featured-body' },
      h('span', { class: 'featured-kicker' }, `${categoryLabel(g.category)} · ${seatsLabel(g)}`),
      h('h3', { class: 'featured-title' }, g.title),
      h('p', { class: 'featured-blurb' }, SHORT_BLURB[g.id] || g.blurb),
      h('span', { class: 'featured-cta' }, badge || '开始对局', badge ? null : icon('next'))));
  }

  function gameCard(g) {
    const badge = unavailableBadge(g);
    return h('li', null,
      h('a', {
        class: ['game-card', badge && 'is-idle'],
        href: `#/play/${encodeURIComponent(g.id)}`,
        'aria-label': `${g.title}，${categoryLabel(g.category)}，${seatsLabel(g)}${badge ? `，${badge}` : ''}`,
      },
      h('div', { class: 'cover' }, emblem(g.id)),
      h('div', { class: 'card-body' },
        h('div', { class: 'card-top' },
          h('h3', { class: 'card-title' }, g.title),
          badge ? h('span', { class: 'card-badge' }, badge) : null),
        h('p', { class: 'card-blurb' }, SHORT_BLURB[g.id] || g.blurb),
        h('p', { class: 'card-meta' }, `${seatsLabel(g)} · ${categoryLabel(g.category)}`))));
  }

  function mahjongHubCard(mahjongGames) {
    const anyReady = mahjongGames.some((g) => g.ready);
    const badge = app.catalogState === 'offline' ? '离线' : (app.catalogState === 'online' && !anyReady ? '暂未就绪' : null);
    return h('li', null,
      h('button', {
        type: 'button',
        class: ['game-card', 'game-card-btn', badge && 'is-idle'],
        'aria-haspopup': 'dialog',
        'aria-label': `麻将，${mahjongGames.length} 种地方规则`,
        onClick: () => openMahjongSheet(mahjongGames),
      },
      h('div', { class: 'cover' }, emblem('mahjong-hub')),
      h('div', { class: 'card-body' },
        h('div', { class: 'card-top' },
          h('h3', { class: 'card-title' }, '麻将'),
          badge ? h('span', { class: 'card-badge' }, badge) : h('span', { class: 'card-pill' }, `${mahjongGames.length} 种规则`)),
        h('p', { class: 'card-blurb' }, '立直、四川血战、广东、推倒胡、湖南、长沙'),
        h('p', { class: 'card-meta' }, '4 人 · 麻将'))));
  }

  function draw() {
    if (!alive) return;
    if (filter === 'all') {
      const featured = FEATURED_IDS.map((id) => app.game(id)).filter(Boolean);
      featuredWrap.hidden = !featured.length;
      featuredWrap.replaceChildren(...featured.map(featuredCard));

      const mahjongGames = app.catalog.filter((g) => g.category === 'mahjong');
      const ordered = [];
      let mjInserted = false;
      for (const g of app.catalog) {
        if (FEATURED_IDS.includes(g.id)) continue;
        if (g.category === 'mahjong') {
          if (!mjInserted && mahjongGames.length) {
            ordered.push(mahjongHubCard(mahjongGames));
            mjInserted = true;
          }
          continue;
        }
        ordered.push(gameCard(g));
      }
      sectionLabel.hidden = false;
      sectionLabel.textContent = '更多玩法';
      grid.className = 'lobby-grid';
      grid.replaceChildren(...ordered);
    } else {
      featuredWrap.hidden = true;
      featuredWrap.replaceChildren();
      sectionLabel.hidden = true;
      const games = app.catalog.filter((g) => g.category === filter);
      grid.className = ['lobby-grid', games.length <= 3 && `cols-${games.length}`].filter(Boolean).join(' ');
      grid.replaceChildren(...games.map(gameCard));
    }
    document.body.dataset.captureReady = '1';
  }

  const off = app.onCatalog(draw);
  draw();
  return () => { alive = false; closeSheet(); off(); };
}
