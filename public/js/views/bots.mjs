// Bot 工作台：服务端文字编译（POST /api/bots/compile）、策略文件本地预检 + 服务端校验（POST /api/bots/validate）、
// 手动审阅后保存版本、导入导出、规则拼装器，以及“策略 vs 默认 Bot”的真实对照预演。
import { h, icon, toast, download, shortHash, fmtTime, debounce, setChildren, emptyState } from '../dom.mjs';
import {
  contractInfo, templateFor, parseProfileText, sanitizeProfile, createLibrary, levelLabel, describeRule,
  lineOfPath, pathFromMessage, OP_TEXT, strategyExample, LIMITS,
} from '../strategy.mjs';
import { profileTrial } from '../runner.mjs';

const TABS = [
  { id: 'text', label: '文字' },
  { id: 'file', label: '策略文件' },
  { id: 'code', label: '代码' },
];

const TRACK_B_STARTER = `// Track B 沙盒有状态算法模板（可与官方 L10 冠军同台对抗，支持 60Hz 即时坦克）
export function createAgent(config = {}) {
  const seat = config.seat ?? 0;
  let steps = 0;

  return {
    act(obs, legal = []) {
      steps += 1;
      // 1. 60Hz 即时坦克 V2 连续控制
      if (obs && Array.isArray(obs.tanks) && obs.arena && !legal.length) {
        const me = obs.tanks.find((t) => t.seat === seat);
        if (!me || !me.alive) return { moveX: 0, moveY: 0, turretAngle: 0, fire: false, dash: false };
        const enemies = obs.tanks.filter((t) => t.seat !== seat && t.alive && !t.stealthed);
        if (enemies.length) {
          const target = enemies[0];
          const dx = target.x - me.x;
          const dy = target.y - me.y;
          const dist = Math.hypot(dx, dy) || 1;
          const lead = Math.min(0.8, dist / 570);
          const angle = Math.atan2((target.y + target.vy * lead) - me.y, (target.x + target.vx * lead) - me.x);
          const dir = (Math.floor(steps / 25) % 2 === 0) ? 1 : -1;
          return {
            moveX: (-dy / dist) * dir + (dx / dist) * (dist > 280 ? 0.6 : -0.4),
            moveY: (dx / dist) * dir + (dy / dist) * (dist > 280 ? 0.6 : -0.4),
            turretAngle: angle,
            fire: me.ammo > 0,
            dash: false,
          };
        }
        return { moveX: 0.4, moveY: 0.2, turretAngle: me.turretAngle || 0, fire: false, dash: false };
      }
      // 2. 回合制棋牌通用策略：优先进攻/居中
      if (!legal.length) return null;
      const ids = legal.map((a) => (typeof a === 'string' ? a : a.id));
      for (const pref of ['tsumo', 'ron', 'fire', 'hard_drop', 'call', 'check']) {
        const hit = ids.find((id) => id === pref || id.startsWith(pref + ':'));
        if (hit) return hit;
      }
      let best = ids[0];
      let bestScore = -1e9;
      for (const id of ids) {
        const m = /^(\\d+),(\\d+)$/.exec(id);
        const sc = m ? -(Math.abs(Number(m[1]) - 7) + Math.abs(Number(m[2]) - 7)) : 0;
        if (sc > bestScore) { bestScore = sc; best = id; }
      }
      return best;
    },
  };
}
`;

export function mount(root, app) {
  const lib = createLibrary(app.store);
  const prefs = app.store.get('bench', {}) || {};
  let game = prefs.game || 'gomoku';
  let tab = TABS.some((t) => t.id === prefs.tab) ? prefs.tab : 'file';
  let libFilter = 'all';
  let alive = true;
  /** 最近一次服务端校验通过的结果：仅当编辑器文本完全一致时允许保存 */
  let serverOk = null;
  let trialBusy = false;
  /** 编辑器内容仍是自动生成的模板（目录加载完成后可按真实合约重建） */
  let autoTemplate = false;

  const gameSelect = h('select', { class: 'input', id: 'bench-game', onChange: (e) => { game = e.target.value; persist(); onGameChange(true); } });
  const tabButtons = TABS.map((t) => h('button', {
    type: 'button', role: 'tab', id: `tab-${t.id}`, class: 'tab', 'aria-controls': `panel-${t.id}`,
    onClick: () => selectTab(t.id),
    onKeydown: (e) => {
      if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
      e.preventDefault();
      const i = TABS.findIndex((x) => x.id === t.id);
      const n = TABS[(i + (e.key === 'ArrowRight' ? 1 : TABS.length - 1)) % TABS.length];
      selectTab(n.id);
      document.getElementById(`tab-${n.id}`).focus();
    },
  }, t.label));

  const contractBox = h('section', { class: 'contract', 'aria-label': '策略合约' });

  // 文字编译
  const descArea = h('textarea', { class: 'input', rows: 5, 'aria-label': '用一段中文描述 Bot 的打法' });
  const compileNotes = h('div', { class: 'editor-status', role: 'status', 'aria-live': 'polite' });
  const compileBtn = h('button', { type: 'button', class: 'btn btn-primary', onClick: () => compileText() }, '编译为策略草稿');
  const panelText = h('section', { class: 'tab-panel', role: 'tabpanel', id: 'panel-text', 'aria-labelledby': 'tab-text' },
    h('p', { class: 'muted' }, '描述由本地服务编译成结构化策略。编译结果会放进“策略文件”，审阅并通过服务端校验后才能保存。'),
    descArea,
    h('div', { class: 'form-actions' }, compileBtn,
      h('button', { type: 'button', class: 'btn btn-quiet', onClick: () => { descArea.value = strategyExample(currentGame()); descArea.focus(); } }, '填入示例')),
    compileNotes);

  // 策略文件
  const editor = h('textarea', { class: 'input code editor', rows: 18, spellcheck: 'false', 'aria-label': '策略 JSON', 'aria-describedby': 'editor-status' });
  const status = h('div', { class: 'editor-status', id: 'editor-status', role: 'status', 'aria-live': 'polite' });
  const serverStatus = h('div', { class: 'editor-status', role: 'status', 'aria-live': 'polite' });
  const preview = h('div', { class: 'preview' });
  const builder = h('div', { class: 'rule-builder' });
  const fileInput = h('input', { type: 'file', accept: '.json,application/json', class: 'sr-only', id: 'strategy-file', tabindex: -1, 'aria-hidden': 'true', onChange: (e) => importFile(e.target.files && e.target.files[0]) });
  const validateBtn = h('button', { type: 'button', class: 'btn btn-quiet', onClick: () => serverValidate() }, icon('check'), '服务端校验');
  const saveBtn = h('button', { type: 'button', class: 'btn btn-primary', disabled: true, onClick: () => save() }, '保存为新版本');
  const trialBtn = h('button', { type: 'button', class: 'btn btn-quiet', onClick: () => runTrial() }, icon('play'), '对照预演');
  const trialBox = h('section', { class: 'trial', 'aria-live': 'polite', hidden: true });
  const panelFile = h('section', { class: 'tab-panel', role: 'tabpanel', id: 'panel-file', 'aria-labelledby': 'tab-file' },
    h('div', { class: 'toolbar' },
      h('button', { type: 'button', class: 'btn btn-quiet', onClick: () => setText(pretty(templateFor(app.game(game)))) }, '载入模板'),
      h('button', { type: 'button', class: 'btn btn-quiet', onClick: () => download(`profile-template-${game}.json`, pretty(templateFor(app.game(game)))) }, icon('download'), '下载模板'),
      h('button', { type: 'button', class: 'btn btn-quiet', onClick: () => fileInput.click() }, icon('upload'), '导入文件'),
      fileInput,
      h('button', { type: 'button', class: 'btn btn-quiet', onClick: () => formatText() }, '格式化'),
      h('button', { type: 'button', class: 'btn btn-quiet', onClick: () => exportCurrent() }, icon('download'), '导出当前')),
    builder,
    editor,
    status,
    serverStatus,
    preview,
    h('div', { class: 'form-actions' }, validateBtn, saveBtn, trialBtn),
    h('p', { class: 'muted' }, '字段只允许 version、name、game、intelligence（1 到 10）、fallback、rules。复合条件写成 {"all":[条件, …]}。'),
    trialBox);

  // Track B 算法代码沙盒
  const codeName = h('input', { class: 'input', value: '我的 Track-B 算法', maxLength: 64, 'aria-label': '算法名称' });
  const codeOpp = h('select', { class: 'input', 'aria-label': '测试对手' },
    h('option', { value: '10' }, '官方冠军 (L10)'),
    h('option', { value: '5' }, '中级 Bot (L5)'),
    h('option', { value: '2' }, '初级 Bot (L2)'));
  const codeRealtime = h('input', { type: 'checkbox', checked: true });
  const codeArea = h('textarea', { class: 'input code editor', rows: 16, spellcheck: 'false', 'aria-label': 'Track B JavaScript 算法源码' });
  codeArea.value = TRACK_B_STARTER;
  const codeStatus = h('div', { class: 'editor-status', role: 'status', 'aria-live': 'polite' });
  const codeResult = h('div', { class: 'trial', hidden: true });
  let codeBusy = false;

  async function runTrackB(mode) {
    if (codeBusy) return;
    codeBusy = true;
    codeStatus.textContent = mode === 'register' ? '正在 JS Worker 沙盒中执行安全自检…' : '正在运行 Track B 算法 vs 对手真实对抗赛（含开局库/复式发牌与 Glicko-2/OpenSkill 评级）…';
    try {
      if (mode === 'register') {
        const reg = await app.api.registerAgent({ name: codeName.value.trim() || '我的算法', kind: 'js-worker', game, code: codeArea.value });
        if (!alive) return;
        codeStatus.textContent = `沙盒验证通过 · 已注册 Verified 算法（指纹 ${reg.hash} · 运行时 ${reg.kind}）`;
        toast('Track B 算法沙盒自检通过', 'info');
      } else {
        const useRt = (game === 'tanks' || game === 'tetris') && codeRealtime.checked;
        const rep = await app.api.runArenaMatch({
          game,
          name: codeName.value.trim() || '我的算法',
          code: codeArea.value,
          opponentLevel: Number(codeOpp.value) || 5,
          matches: useRt ? 2 : 2,
          realtime: useRt,
          openingBook: true,
          duplicate: true,
        });
        if (!alive) return;
        codeStatus.textContent = `对抗赛完成 · 共 ${rep.matchesPlayed} 场（${rep.openingBookUsed ? '启用平衡开局库' : rep.duplicateUsed ? '启用复式轮座' : '标准赛'}）`;
        codeResult.hidden = false;
        setChildren(codeResult,
          h('h3', { class: 'section-h' }, `${game} · Track B 实测战报（已验证运行）`),
          h('div', { class: 'table-scroll tight' }, h('table', { class: 'data' },
            h('thead', null, h('tr', null, ['参赛者', '来源', '胜/和/负', '评级', '均值延迟', '超时'].map((x) => h('th', { scope: 'col' }, x)))),
            h('tbody', null, (rep.standings || []).map((s) => h('tr', null,
              h('th', { scope: 'row' }, s.name),
              h('td', null, s.verifiedRuntime ? '已验证运行' : s.kind),
              h('td', null, `${s.wins}/${s.draws}/${s.losses}`),
              h('td', null, `${s.rating} ± ${s.rd} (${s.ratingSystem})`),
              h('td', null, `${s.avgMs} ms`),
              h('td', null, String(s.timeouts))))))),
          h('p', { class: 'muted' }, '除浏览器 JS Worker 沙盒外，本机亦支持 WASM 模块与 Python/C++/Rust 的 stdio JSON-Lines 算法（见 examples/agents/python_agent.py）。'));
      }
    } catch (err) {
      if (alive) codeStatus.textContent = `失败：${err.message}`;
    } finally {
      codeBusy = false;
    }
  }

  const panelCode = h('section', { class: 'tab-panel', role: 'tabpanel', id: 'panel-code', 'aria-labelledby': 'tab-code' },
    h('p', { class: 'muted' }, 'Track B 支持提交有状态真实算法代码（MCTS / Alpha-Beta / 势场避弹 / 提前量预判），在独立 Worker 线程与内存/时间预算沙盒中与内置 L10 冠军同台公平竞技。'),
    h('div', { class: 'form-grid' },
      h('label', { class: 'field' }, h('span', { class: 'field-label' }, '算法名称'), codeName),
      h('label', { class: 'field' }, h('span', { class: 'field-label' }, '对手强度'), codeOpp),
      h('label', { class: 'switch' }, codeRealtime, h('span', null, '坦克/方块使用 60Hz 即时内核'))),
    h('div', { class: 'toolbar' },
      h('button', { type: 'button', class: 'btn btn-quiet', onClick: () => { codeArea.value = TRACK_B_STARTER; } }, '重置示例模板')),
    codeArea,
    codeStatus,
    h('div', { class: 'form-actions' },
      h('button', { type: 'button', class: 'btn btn-quiet', onClick: () => runTrackB('register') }, icon('check'), '沙盒自检并注册'),
      h('button', { type: 'button', class: 'btn btn-primary', onClick: () => runTrackB('match') }, icon('play'), '实机对抗官方冠军')),
    codeResult);

  const panels = { text: panelText, file: panelFile, code: panelCode };
  const libList = h('ul', { class: 'lib-list', role: 'list' });
  const libSelect = h('select', { class: 'input', 'aria-label': '按游戏筛选策略', onChange: (e) => { libFilter = e.target.value; drawLib(); } });
  const legacyNote = h('div');

  root.append(h('section', { class: 'bench' },
    h('header', { class: 'page-head' },
      h('h1', { class: 'display-sm' }, 'Bot 工作台'),
      h('p', { class: 'lede' }, '写战术、过校验、存版本，再在开局或赛事里按座位选用。')),
    h('div', { class: 'bench-grid' },
      h('div', { class: 'editor-col' },
        h('label', { class: 'field field-inline', for: 'bench-game' }, h('span', { class: 'field-label' }, '适用游戏'), gameSelect),
        contractBox,
        h('div', { class: 'tabs', role: 'tablist', 'aria-label': '编写方式' }, tabButtons),
        panelText, panelFile, panelCode),
      h('aside', { class: 'lib' },
        h('div', { class: 'lib-head' }, h('h2', { class: 'section-h' }, '我的策略'), libSelect),
        legacyNote,
        libList))));

  const pretty = (doc) => JSON.stringify(doc, null, 2);
  function persist() { app.store.set('bench', { game, tab }); }
  const currentGame = () => app.game(game);

  function fillGames() {
    gameSelect.replaceChildren(...app.catalog.map((g) => h('option', { value: g.id }, `${g.title}${(!app.demoMode && !g.botContract) ? '（未公布策略合约）' : ''}`)));
    if (!app.catalog.some((g) => g.id === game)) game = app.catalog[0].id;
    gameSelect.value = game;
    libSelect.replaceChildren(h('option', { value: 'all' }, '全部游戏'), ...app.catalog.map((g) => h('option', { value: g.id }, g.title)));
    libSelect.value = libFilter;
  }

  function selectTab(id) {
    tab = id;
    persist();
    for (const b of tabButtons) {
      const on = b.id === `tab-${id}`;
      b.setAttribute('aria-selected', on ? 'true' : 'false');
      b.tabIndex = on ? 0 : -1;
    }
    for (const [k, p] of Object.entries(panels)) p.hidden = k !== id;
  }

  function drawContract() {
    if (app.demoMode) {
      contractBox.replaceChildren(h('p', { class: 'demo-banner' },
        icon('info'),
        '静态预览未连接编译与校验服务，可自由浏览策略格式与模板；完整编译与实机对抗请在本地运行 npm start。'));
      return;
    }
    const g = currentGame();
    const info = contractInfo(g);
    if (!info.available) {
      contractBox.replaceChildren(h('p', { class: 'muted' },
        app.catalogState === 'online'
          ? `${g ? g.title : game} 的引擎尚未在目录中公布 botContract。服务端会拒绝为它编译或校验策略（409）。`
          : '本地服务未连接，无法读取策略合约。'));
      return;
    }
    const sigRows = info.signals.map((s) => h('tr', null,
      h('th', { scope: 'row' }, h('code', null, s.name)),
      h('td', null, s.description || s.label || '–'),
      h('td', null, s.range ? `${s.range[0] ?? '−∞'} 至 ${s.range[1] ?? '+∞'}` : '–')));
    const actionItems = info.actions.map((a) => h('li', null, h('code', null, a.id), a.label && a.label !== a.id ? ` ${a.label}` : ''));
    setChildren(contractBox,
      h('h2', { class: 'section-h' }, '可用信号与动作'),
      info.notes ? h('p', { class: 'muted' }, info.notes) : null,
      info.signals.length
        ? h('div', { class: 'table-scroll tight' }, h('table', { class: 'data' },
          h('thead', null, h('tr', null, h('th', { scope: 'col' }, '信号'), h('th', { scope: 'col' }, '含义'), h('th', { scope: 'col' }, '取值'))),
          h('tbody', null, sigRows)))
        : h('p', { class: 'muted' }, '合约未列出信号。'),
      h('p', { class: 'muted' }, `比较符：${info.ops.map((o) => `${o}（${OP_TEXT[o] || o}）`).join('，')}`),
      h('details', { class: 'versions' },
        h('summary', null, `合法动作 ID（${info.actions.length}）`),
        h('ul', { class: 'action-ids' }, actionItems)));
  }

  function drawBuilder() {
    const info = contractInfo(currentGame());
    if (!info.available || !info.signals.length || !info.actions.length) { builder.replaceChildren(); return; }
    const sig = h('select', { class: 'input', 'aria-label': '信号' }, info.signals.map((s) => h('option', { value: s.name }, s.name)));
    const op = h('select', { class: 'input', 'aria-label': '比较符' }, info.ops.map((o) => h('option', { value: o }, `${o} ${OP_TEXT[o] || ''}`)));
    const val = h('input', { class: 'input', type: 'number', step: 'any', value: '1', 'aria-label': '比较值' });
    const listId = `actions-${game}`;
    const act = h('input', { class: 'input', list: listId, value: info.actions[0].id, 'aria-label': '动作 ID', autocomplete: 'off' });
    const dl = h('datalist', { id: listId }, info.actions.slice(0, 500).map((a) => h('option', { value: a.id }, a.label)));
    builder.replaceChildren(h('details', { class: 'adv' },
      h('summary', null, '拼装一条规则'),
      h('div', { class: 'builder-row' }, sig, op, val, act, dl,
        h('button', {
          type: 'button', class: 'btn btn-quiet',
          onClick: () => {
            let doc;
            try { doc = JSON.parse(editor.value); } catch { toast('先修正 JSON 语法再追加规则', 'error'); return; }
            const value = Number(val.value);
            if (!Number.isFinite(value)) { toast('比较值必须是数字', 'error'); val.focus(); return; }
            if (!info.actions.some((a) => a.id === act.value)) { toast(`动作“${act.value}”不在合法动作清单中`, 'error'); act.focus(); return; }
            if (!Array.isArray(doc.rules)) doc.rules = [];
            doc.rules.push({ when: { signal: sig.value, op: op.value, value }, action: act.value });
            setText(pretty(doc));
          },
        }, icon('plus'), '追加'))));
  }

  function onGameChange(userChanged) {
    drawContract();
    drawBuilder();
    let keep = false;
    try { const cur = JSON.parse(editor.value || 'null'); keep = Boolean(cur && cur.game === game); } catch { keep = !userChanged && editor.value.trim() !== ''; }
    if (!keep) setText(pretty(templateFor(currentGame())), true);
    else localCheck();
    if (!descArea.value) descArea.placeholder = strategyExample(currentGame()) || '请选择已提供策略合约的游戏。';
  }

  function setText(text, auto = false) {
    editor.value = text;
    autoTemplate = auto;
    localCheck();
  }

  function gotoLine(line) {
    const lines = editor.value.split('\n');
    let start = 0;
    for (let i = 0; i < line - 1 && i < lines.length; i++) start += lines[i].length + 1;
    const end = start + (lines[line - 1] || '').length;
    editor.focus();
    editor.setSelectionRange(start, end);
  }

  function errorItems(errors) {
    return h('ul', { class: 'error-list' }, errors.slice(0, 20).map((e) => h('li', null,
      e.line ? h('button', { type: 'button', class: 'link-btn', onClick: () => gotoLine(e.line) }, `第 ${e.line} 行`) : null,
      e.line ? ' ' : null,
      e.path ? h('code', null, e.path) : null,
      e.path ? '：' : null,
      e.message)));
  }

  function syncSave() {
    saveBtn.disabled = !(serverOk && serverOk.text === editor.value);
  }

  function localCheck() {
    const res = parseProfileText(editor.value, currentGame());
    if (serverOk && serverOk.text !== editor.value) {
      serverStatus.className = 'editor-status';
      serverStatus.replaceChildren(h('p', { class: 'muted' }, '内容已修改，保存前需重新通过服务端校验。'));
    }
    syncSave();
    if (!res.ok) {
      status.className = 'editor-status is-error';
      status.replaceChildren(h('p', null, `本地预检发现 ${res.errors.length} 处问题`), errorItems(res.errors));
      preview.replaceChildren();
      return res;
    }
    status.className = 'editor-status is-ok';
    status.replaceChildren(h('p', null, '本地预检通过。点“服务端校验”获取权威结果与内容哈希。'));
    drawPreview(res.value, serverOk && serverOk.text === editor.value ? serverOk.hash : null);
    return res;
  }

  function drawPreview(doc, hash) {
    const g = app.game(doc.game);
    const existing = lib.find(`${doc.game}:${doc.name}`);
    preview.replaceChildren(h('dl', { class: 'kv' },
      h('dt', null, '名称'), h('dd', null, doc.name),
      h('dt', null, '适用游戏'), h('dd', null, g ? g.title : doc.game),
      h('dt', null, '智能等级'), h('dd', null, `${doc.intelligence} · ${levelLabel(doc.intelligence)}（未命中规则时由内置 Bot 按此等级决策）`),
      h('dt', null, '规则'), h('dd', null, doc.rules.length
        ? h('ol', { class: 'rule-list' }, doc.rules.map((r) => h('li', null, describeRule(r))))
        : '无，全部交给兜底与内置 Bot'),
      h('dt', null, '兜底动作'), h('dd', null, h('code', null, doc.fallback)),
      h('dt', null, '内容哈希'), h('dd', null, hash ? h('code', { class: 'hash', title: hash }, shortHash(hash, 22)) : '待服务端校验'),
      h('dt', null, '版本'), h('dd', null, existing ? `已有 v${existing.versions.map((v) => v.version).join('、v')}，保存后递增` : '首次保存为 v1')));
  }

  function serverErrorBox(err) {
    const msg = (err && err.message) || String(err);
    const path = pathFromMessage(err && err.body && err.body.error);
    const line = path ? lineOfPath(editor.value, path) : null;
    let hint = null;
    if (err && err.status === 409) hint = '该引擎没有公布独立的策略合约，暂不能为它编写策略。';
    else if (err && err.status === 503) hint = '对应组件未加载，请确认服务端已集成 bot-authoring / platform 模块。';
    else if (err && err.status === 0) hint = '本地服务未连接。';
    return [h('p', null, `服务端拒绝：${msg}`),
      line ? h('p', null, h('button', { type: 'button', class: 'link-btn', onClick: () => gotoLine(line) }, `跳到第 ${line} 行（${path}）`)) : null,
      hint ? h('p', { class: 'muted' }, hint) : null];
  }

  async function serverValidate({ quiet = false } = {}) {
    const local = localCheck();
    const text = editor.value;
    let profile;
    try { profile = JSON.parse(text); } catch { return null; }
    if (!local.ok && !quiet) toast('本地预检有问题，仍提交服务端以获取权威结论', 'info', { timeout: 2600 });
    validateBtn.disabled = true;
    serverStatus.className = 'editor-status';
    serverStatus.replaceChildren(h('p', { class: 'muted' }, '正在请求服务端校验…'));
    try {
      const res = await app.api.botValidate({ game, profile });
      if (!alive) return null;
      if (editor.value !== text) return null;
      const normalized = res && res.profile && typeof res.profile === 'object' ? res.profile : profile;
      serverOk = { text, profile: normalized, hash: res && res.hash ? String(res.hash) : null };
      serverStatus.className = 'editor-status is-ok';
      serverStatus.replaceChildren(h('p', null, `服务端校验通过${serverOk.hash ? ` · 哈希 ${shortHash(serverOk.hash, 16)}` : ''}。确认无误后可保存。`));
      if (local.ok) drawPreview(local.value, serverOk.hash);
      return serverOk;
    } catch (err) {
      if (!alive) return null;
      serverOk = null;
      serverStatus.className = 'editor-status is-error';
      setChildren(serverStatus, ...serverErrorBox(err));
      return null;
    } finally {
      validateBtn.disabled = false;
      syncSave();
    }
  }

  async function compileText() {
    const text = descArea.value.trim();
    if (!text) { toast('先写一段描述', 'info'); descArea.focus(); return; }
    compileBtn.disabled = true;
    compileNotes.className = 'editor-status';
    setChildren(compileNotes, h('p', { class: 'muted' }, '正在编译…'));
    try {
      const res = await app.api.botCompile({ game, text });
      if (!alive) return;
      if (!res?.ready || !res.profile) {
        compileNotes.className = 'editor-status is-error';
        const diagnostics = Array.isArray(res?.diagnostics) ? res.diagnostics : [];
        setChildren(compileNotes, h('p', null, '策略未通过编译，请修改下列内容。'),
          h('ul', { class: 'notes' }, diagnostics.map(d => h('li', null,
            (d.line > 0 ? '第 ' + d.line + ' 行 · ' : '') + d.message))));
        return;
      }
      const doc = sanitizeProfile(res.profile);
      const notes = [res && res.notes, res && res.warnings, res && res.explanation, res && res.unmatched]
        .flat().filter((x) => typeof x === 'string' && x);
      compileNotes.className = 'editor-status is-ok';
      setChildren(compileNotes, h('p', null, `已生成 ${Array.isArray(doc.rules) ? doc.rules.length : 0} 条规则的草稿，请在“策略文件”审阅。`),
        notes.length ? h('ul', { class: 'notes' }, notes.map((n) => h('li', null, n))) : null);
      setText(pretty(doc));
      selectTab('file');
      await serverValidate({ quiet: true });
    } catch (err) {
      compileNotes.className = 'editor-status is-error';
      setChildren(compileNotes, h('p', null, `编译失败：${err.message}`),
        err.status === 503 ? h('p', { class: 'muted' }, '文本策略编译器尚未加载，可直接在“策略文件”中编辑模板。') : null,
        err.status === 409 ? h('p', { class: 'muted' }, '该游戏没有公布策略合约。') : null);
    } finally {
      compileBtn.disabled = false;
    }
  }

  async function save() {
    if (!(serverOk && serverOk.text === editor.value)) { await serverValidate(); }
    if (!(serverOk && serverOk.text === editor.value)) return;
    const out = await lib.save(serverOk.profile, serverOk.hash);
    if (out.duplicate) toast(`内容与 v${out.version.version} 相同，已设为当前版本`);
    else toast(`已保存 ${out.entry.name} v${out.version.version}`);
    drawLib();
    localCheck();
  }

  function formatText() {
    try { setText(pretty(JSON.parse(editor.value))); } catch { localCheck(); toast('JSON 语法有误，无法格式化', 'error'); }
  }

  async function importFile(file) {
    if (!file) return;
    if (file.size > LIMITS.bytes) {
      toast(`文件超过 ${LIMITS.bytes / 1024} KiB 上限`, 'error');
      fileInput.value = '';
      return;
    }
    const text = await file.text();
    fileInput.value = '';
    selectTab('file');
    try {
      const doc = JSON.parse(text);
      if (doc && typeof doc.game === 'string' && doc.game !== game && app.game(doc.game)) {
        game = doc.game;
        gameSelect.value = game;
        persist();
        drawContract();
        drawBuilder();
      }
    } catch { /* 语法错误交给预检定位 */ }
    setText(text);
    const ok = await serverValidate({ quiet: true });
    toast(ok ? `已导入 ${file.name}，服务端校验通过` : `${file.name} 未通过校验，请按提示修改`, ok ? 'info' : 'error');
  }

  function exportCurrent() {
    let name = 'profile';
    try { const d = JSON.parse(editor.value); name = `${d.game || 'game'}-${d.name || 'profile'}`; } catch { /* 原样导出 */ }
    download(`${name.replace(/[\\/:*?"<>|\s]+/g, '_')}.json`, editor.value);
  }

  function trialSeats(g) {
    return Math.max(g.minSeats, Math.min(g.maxSeats, 2));
  }

  async function runTrial() {
    if (trialBusy) return;
    const g = currentGame();
    if (!g || !g.ready) { toast('这款游戏的引擎尚未就绪', 'error'); return; }
    const seats = trialSeats(g);
    if (!seats || seats < 2) { toast('对照预演需要至少一个 Bot 座位与一个对手座位', 'info'); return; }
    const ok = await serverValidate({ quiet: true });
    if (!ok) { toast('先让策略通过服务端校验', 'error'); return; }
    trialBusy = true;
    trialBtn.disabled = true;
    trialBox.hidden = false;
    trialBox.replaceChildren(h('p', { class: 'muted' }, '正在开两局对照：1 号位分别使用此策略与默认 Bot，末位由程序固定选择第一个合法动作…'));
    try {
      const res = await profileTrial(app.api, {
        game: g.id, seats, profile: ok.profile, botSeat: 0, humanSeat: seats - 1, level: ok.profile.intelligence, botMoves: 3,
      });
      if (!alive) return;
      for (const [run, label] of [[res.withProfile, '策略对照'], [res.baseline, '默认对照']]) {
        app.store.rememberMatch({ id: run.id, token: run.token, game: g.id, mode: 'pve', seats, createdAt: Date.now(), config: run.body, trial: label, finished: Boolean(run.outcome) });
      }
      const col = (run, title) => h('div', { class: 'trial-col' },
        h('h3', { class: 'mini-h' }, title),
        run.moves.length ? h('ol', { class: 'trial-moves' }, run.moves.map((m, i) => h('li', { class: i === res.firstDiff ? 'is-diff' : null },
          h('span', { class: 'muted' }, `序号 ${m.sequence}：`),
          m.actionLabel ? h('strong', null, `${m.actionLabel} `) : null,
          m.change.items.length ? m.change.items.join('；') : (m.actionLabel ? '' : '公开视图无变化'),
          m.change.total > m.change.items.length ? ` 等 ${m.change.total} 处` : ''))) : h('p', { class: 'muted' }, '1 号位在预演步数内没有行动。'),
        h('a', { href: `#/replay/${encodeURIComponent(run.id)}` }, '查看这局回放'));
      const random = /holdem|blackjack|chinese-poker|mj-|tetris/.test(g.id);
      setChildren(trialBox,
        h('h2', { class: 'section-h' }, res.changed ? '两局的可见变化出现差异' : '两局记录的可见变化相同'),
        h('p', { class: res.changed ? 'trial-verdict is-changed' : 'muted' }, res.changed
          ? `从第 ${res.firstDiff + 1} 次 Bot 行动起，两个回放记录的局面变化有所不同。`
          : `已对照两个回放中前 ${res.compared} 次 Bot 行动的可见变化。`),
        random ? h('p', { class: 'muted' }, '这款游戏含随机发牌或出块，两局各自生成新种子，差异可能部分来自局面不同。') : null,
        h('div', { class: 'trial-grid' }, col(res.withProfile, `使用“${ok.profile.name}”`), col(res.baseline, `默认 Bot（等级 ${ok.profile.intelligence}）`)));
    } catch (err) {
      setChildren(trialBox, h('p', { class: 'form-error' }, `预演失败：${err.message}`));
    } finally {
      trialBusy = false;
      trialBtn.disabled = false;
    }
  }

  function drawLib() {
    const legacy = lib.legacyCount();
    setChildren(legacyNote, legacy ? h('p', { class: 'muted' }, `有 ${legacy} 条旧格式策略与服务端格式不兼容，已不再提交。`,
      h('button', { type: 'button', class: 'link-btn', onClick: () => { lib.clearLegacy(); drawLib(); } }, '清除旧格式')) : null);
    const list = lib.list(libFilter === 'all' ? null : libFilter);
    if (!list.length) {
      libList.replaceChildren(h('li', null, emptyState('还没有保存的策略', '通过校验并保存后，策略版本会归档在这里。', null, { iconName: 'bot', compact: true })));
      return;
    }
    libList.replaceChildren(...list.map((entry) => {
      const act = entry.versions.find((v) => v.version === entry.active) || entry.versions[entry.versions.length - 1];
      const g = app.game(entry.game);
      return h('li', { class: 'lib-item' },
        h('h3', { class: 'lib-name' }, entry.name),
        h('p', { class: 'muted' }, `${g ? g.title : entry.game} · 当前 v${entry.active} · 等级 ${act ? act.doc.intelligence : '–'} · ${act ? act.doc.rules.length : 0} 条规则`),
        act ? h('p', { class: 'muted' }, h('code', { class: 'hash', title: act.hash }, shortHash(act.hash, 18)), ` · ${fmtTime(act.savedAt)}`) : null,
        h('div', { class: 'lib-actions' },
          h('button', { type: 'button', class: 'btn btn-quiet btn-sm', onClick: () => { game = entry.game; gameSelect.value = game; persist(); drawContract(); drawBuilder(); setText(pretty(act.doc)); selectTab('file'); } }, '载入编辑'),
          h('button', { type: 'button', class: 'btn btn-quiet btn-sm', onClick: () => download(`${entry.game}-${entry.name}-v${act.version}.json`.replace(/[\\/:*?"<>|\s]+/g, '_'), pretty(act.doc)) }, '导出'),
          h('button', {
            type: 'button', class: 'btn btn-quiet btn-sm btn-danger',
            onClick: () => { if (confirm(`删除策略“${entry.name}”的全部版本？`)) { lib.remove(entry.id); drawLib(); } },
          }, '删除')),
        entry.versions.length > 1 ? h('details', { class: 'versions' },
          h('summary', null, `版本历史（${entry.versions.length}）`),
          h('ol', null, entry.versions.slice().reverse().map((v) => h('li', { class: v.version === entry.active ? 'is-active' : null },
            h('span', null, `v${v.version} · ${fmtTime(v.savedAt)} · `, h('code', { class: 'hash', title: v.hash }, shortHash(v.hash, 14))),
            v.version === entry.active ? h('span', { class: 'muted' }, ' 当前') : h('button', {
              type: 'button', class: 'link-btn',
              onClick: () => { lib.restore(entry.id, v.version); toast(`已恢复 ${entry.name} v${v.version} 为当前版本`); drawLib(); },
            }, '恢复此版'))))) : null);
    }));
  }

  editor.addEventListener('input', () => { autoTemplate = false; });
  editor.addEventListener('input', debounce(localCheck, 250));

  fillGames();
  selectTab(tab);
  onGameChange(false);
  drawLib();
  const off = app.onCatalog(() => {
    fillGames();
    drawContract();
    drawBuilder();
    if (autoTemplate) setText(pretty(templateFor(currentGame())), true);
    else localCheck();
    drawLib();
  });
  return () => { alive = false; off(); };
}
