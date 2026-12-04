// 百局会所前端入口：hash 路由、目录加载、共享上下文。
import { createApi } from './api.mjs';
import { createStore } from './store.mjs';
import { mergeCatalog } from './catalog.mjs';
import { loadOptionalRenderers } from './render/index.mjs';
import { h, toast, errorPanel } from './dom.mjs';
import * as lobby from './views/lobby.mjs';
import * as setup from './views/setup.mjs';
import * as match from './views/match.mjs';
import * as analysis from './views/analysis.mjs';
import * as bots from './views/bots.mjs';
import * as tournament from './views/tournament.mjs';
import * as matches from './views/matches.mjs';
import * as league from './views/league.mjs';
import * as realtime from './views/realtime.mjs';

const search = new URLSearchParams(location.search);
const capture = search.has('capture');
if (capture) document.documentElement.classList.add('capture');

function safeStorage() {
  try {
    const probe = '__arena_probe__';
    localStorage.setItem(probe, '1');
    localStorage.removeItem(probe);
    return localStorage;
  } catch {
    return null;
  }
}

const listeners = new Set();

const app = {
  api: createApi({}),
  store: createStore(safeStorage()),
  capture,
  catalog: mergeCatalog(null),
  catalogState: 'loading',
  catalogError: null,
  /** 创建对局时缓存首个快照，进入对局页可立即绘制 */
  snapshots: new Map(),
  game(id) {
    return this.catalog.find((g) => g.id === id) || null;
  },
  onCatalog(fn) {
    listeners.add(fn);
    return () => listeners.delete(fn);
  },
  async loadCatalog() {
    this.catalogState = 'loading';
    notify();
    try {
      const data = await this.api.catalog();
      this.tournamentEntrants = data?.tournamentEntrants === true;
      this.catalog = mergeCatalog(data && data.games);
      this.catalogState = 'online';
      this.catalogError = null;
    } catch (err) {
      this.catalog = mergeCatalog(null);
      this.catalogState = 'offline';
      this.catalogError = err;
    }
    notify();
  },
};

function notify() {
  paintConn();
  for (const fn of listeners) {
    try { fn(); } catch (err) { console.error(err); }
  }
}

function paintConn() {
  const el = document.getElementById('conn');
  if (!el) return;
  el.dataset.state = app.catalogState;
  el.replaceChildren();
  if (app.catalogState === 'loading') {
    el.append('正在连接本地服务…');
  } else if (app.catalogState === 'online') {
    const ready = app.catalog.filter((g) => g.ready).length;
    el.append(`本地服务在线 · ${ready}/${app.catalog.length} 引擎就绪`);
  } else {
    el.append('本地服务未连接 ', h('button', { type: 'button', class: 'link-btn', onClick: () => app.loadCatalog() }, '重试'));
  }
}

const routes = [
  { re: /^\/?$/, nav: 'lobby', view: lobby, keys: [] },
  { re: /^\/play\/([^/]+)$/, nav: 'lobby', view: setup, keys: ['game'] },
  { re: /^\/match\/([^/]+)$/, nav: 'lobby', view: match, keys: ['id'] },
  { re: /^\/realtime\/([^/]+)$/, nav: 'lobby', view: realtime, keys: ['id'] },
  { re: /^\/analysis\/([^/]+)(?:\/(\d+))?$/, nav: 'matches', view: analysis, keys: ['id', 'step'] },
  { re: /^\/replay\/([^/]+)(?:\/(\d+))?$/, nav: 'matches', view: analysis, keys: ['id', 'step'] },
  { re: /^\/bots$/, nav: 'bots', view: bots, keys: [] },
  { re: /^\/tournament$/, nav: 'tournament', view: tournament, keys: [] },
  { re: /^\/matches$/, nav: 'matches', view: matches, keys: [] },
  { re: /^\/league(?:\/([a-f\d-]{36}))?$/, nav:'league', view:league, keys:['id'] },
];

function parseHash() {
  const raw = location.hash.replace(/^#/, '');
  const q = raw.indexOf('?');
  const path = (q >= 0 ? raw.slice(0, q) : raw) || '/';
  const query = new URLSearchParams(q >= 0 ? raw.slice(q + 1) : '');
  return { path, query };
}

let cleanup = null;
let lastPath = null;

function route() {
  const { path, query } = parseHash();
  const main = document.getElementById('main');
  if (cleanup) {
    try { cleanup(); } catch (err) { console.error(err); }
    cleanup = null;
  }
  main.replaceChildren();
  document.body.dataset.captureReady = '0';
  const found = routes.find((r) => r.re.test(path));
  for (const a of document.querySelectorAll('[data-nav]')) {
    if (found && a.dataset.nav === found.nav) a.setAttribute('aria-current', 'page');
    else a.removeAttribute('aria-current');
  }
  if (!found) {
    main.append(errorPanel(new Error('找不到这个页面'), { title: '页面不存在', action: { label: '回到大厅', href: '#/' } }));
    return;
  }
  const m = path.match(found.re);
  const params = { query };
  found.keys.forEach((k, i) => {
    if (m[i + 1] !== undefined) params[k] = decodeURIComponent(m[i + 1]);
  });
  params.replayOnly = path.startsWith('/replay/');
  try {
    const c = found.view.mount(main, app, params);
    cleanup = typeof c === 'function' ? c : null;
  } catch (err) {
    console.error(err);
    main.append(errorPanel(err, { title: '页面加载失败', action: { label: '回到大厅', href: '#/' } }));
  }
  const base = path.split('/').slice(0, 2).join('/');
  if (lastPath !== null && lastPath !== base) {
    window.scrollTo({ top: 0 });
    main.focus({ preventScroll: true });
  }
  lastPath = base;
}

await loadOptionalRenderers();
window.addEventListener('hashchange', route);
window.addEventListener('unhandledrejection', (e) => {
  const reason = e.reason;
  if (reason && reason.name === 'AbortError') return;
  console.error(reason);
  toast((reason && reason.message) || '发生未处理的错误', 'error');
});

paintConn();
app.loadCatalog();
route();

export { app };
