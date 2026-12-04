// 对局记录：本浏览器创建过的对局（令牌只存本地），可继续、复盘或移除记录。
import { h, icon, fmtTime, emptyState } from '../dom.mjs';

export function mount(root, app) {
  const host = h('div', { class: 'matches' });
  root.append(host);

  function draw() {
    const list = app.store.listMatches();
    if (!list.length) {
      host.replaceChildren(
        h('header', { class: 'page-head' }, h('h1', { class: 'display-sm' }, '对局记录')),
        emptyState('还没有对局', '在大厅选一款游戏开局，对局记录与复盘入口会出现在这里。', { label: '去大厅', href: '#/' }, { iconName: 'clock' }));
      return;
    }
    host.replaceChildren(
      h('header', { class: 'page-head' },
        h('h1', { class: 'display-sm' }, '对局记录'),
        h('p', { class: 'lede' }, '对局令牌只保存在这个浏览器里，用它继续对局或读取授权的回放与分析。')),
      h('ul', { class: 'match-list', role: 'list' }, list.map((m) => {
        const g = app.game(m.game);
        const title = g ? g.title : m.game;
        return h('li', { class: 'match-row' },
          h('div', { class: 'match-row-main' },
            h('h2', { class: 'match-row-title' }, title),
            h('p', { class: 'muted' }, [
              fmtTime(m.createdAt || m.savedAt),
              m.mode === 'bots' ? '全 Bot' : '真人对 Bot',
              m.seats ? `${m.seats} 人` : null,
              m.tournament ? '赛事对局' : null,
              m.finished ? '已结束' : '进行中或未知',
            ].filter(Boolean).join(' · ')),
            h('p', { class: 'muted small-id' }, `对局 ID ${m.id}`)),
          h('div', { class: 'match-row-actions' },
            h('a', { class: 'btn btn-quiet', href: `#/match/${encodeURIComponent(m.id)}` }, icon('play'), m.finished ? '查看终局' : '继续'),
            h('a', { class: 'btn btn-quiet', href: `#/analysis/${encodeURIComponent(m.id)}` }, icon('chart'), '复盘'),
            h('button', {
              type: 'button', class: 'btn btn-quiet btn-icon', 'aria-label': `移除 ${title} 的本地记录`,
              onClick: () => {
                if (confirm('移除后本浏览器将无法再访问该对局，确定吗？')) { app.store.forgetMatch(m.id); draw(); }
              },
            }, icon('trash'))));
      })));
  }

  const off = app.onCatalog(draw);
  draw();
  return () => off();
}
