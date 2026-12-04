// 开局配置：开局前公示该版本规则（ruleSummary）、席位数、模式、真人座位、Bot 智能等级（1–10）、
// 按座位选用已校验的策略，以及服务端允许客户端配置的桌规（publicOptions）。
import { h, icon, segmented, setChildren } from '../dom.mjs';
import { seatRange, seatsLabel, categoryLabel, ruleLines } from '../catalog.mjs';
import { createLibrary, levelLabel, contractInfo } from '../strategy.mjs';
import { rendererName } from '../render/index.mjs';
import { emblem } from '../render/emblems.mjs';
import { savedTournaments, startPokerTournament } from './tournament.mjs';

const DEV_RULE_KEYS = new Set([
  'id', 'ruleId', 'rulesVersion', 'ruleVersion', 'provenance', 'sourceUrl', 'sources',
  'sourceReference', 'distinctFromChangsha', 'publicOptions', 'defaults', 'optionNotes',
  'primarySource', 'fanTable', 'setupPhases', 'variant', 'title',
]);

const RULE_KEY_CN = {
  seats: '席位',
  boardSize: '棋盘路数',
  scoring: '计分方式',
  komi: '贴目',
  komiText: '贴目说明',
  suicide: '禁自杀',
  repetition: '重复局面',
  endgame: '终局与点目',
  draw: '和棋规则',
  seating: '先后手',
  summary: '规则概览',
  standard: '规则依据',
  specialMoves: '特殊着法',
  drawClaims: '和棋申诉',
  automaticDraws: '自动和棋',
  chowRule: '吃牌规则',
  winRule: '胡牌规则',
  highlights: '玩法亮点',
  penaltiesAndKnownDifferences: '规则差异',
  region: '适用地区',
  winning: '胡牌条件',
  options: '桌规项',
};

const KNOWN_OPTION_SCHEMAS = {
  go: [
    { key: 'boardSize', label: '棋盘路数', type: 'select', default: 19, options: [{ value: 9, label: '9 路（快速）' }, { value: 13, label: '13 路（中盘）' }, { value: 19, label: '19 路（标准）' }] },
    { key: 'komi', label: '贴目', type: 'select', default: 7.5, options: [{ value: 7.5, label: '黑贴 7.5 目（中国标准）' }, { value: 6.5, label: '黑贴 6.5 目' }, { value: 0, label: '不贴目（0 目）' }] },
    { key: 'randomFirst', label: '随机抽签执黑先手', type: 'boolean', default: false },
  ],
  gomoku: [
    { key: 'randomizeFirst', label: '随机抽签先手', type: 'boolean', default: false },
  ],
  xiangqi: [
    { key: 'randomFirst', label: '随机抽签执红先手', type: 'boolean', default: false },
    { key: 'noCaptureLimit', label: '无吃子判和回合数（半步）', type: 'number', default: 120, min: 40, max: 240, step: 20 },
  ],
  chess: [
    { key: 'randomFirst', label: '随机抽签执白先手', type: 'boolean', default: false },
  ],
  blackjack: [
    { key: 'hands', label: '每局手数', type: 'number', default: 10, min: 1, max: 100, step: 1 },
    { key: 'startingChips', label: '初始筹码', type: 'number', default: 1000, min: 100, max: 100000, step: 1 },
    { key: 'minBet', label: '最低下注', type: 'number', default: 10, min: 1, max: 1000, step: 1 },
    { key: 'maxBet', label: '最高下注', type: 'number', default: 200, min: 10, max: 10000, step: 1 },
    { key: 'decks', label: '牌靴副数', type: 'number', default: 6, min: 1, max: 8, step: 1 },
  ],
  'chinese-poker': [
    { key: 'allowNaturals', label: '启用特殊牌型报道', type: 'boolean', default: true },
    { key: 'royalties', label: '启用墩位额外加分', type: 'boolean', default: true },
    { key: 'scoopBonus', label: '启用打枪 ×2 与全垒打 ×4', type: 'boolean', default: true },
  ],
  'mj-riichi': [
    { key: 'akaDora', label: '赤宝牌配置', type: 'select', default: 'aka3', options: [{ value: 'none', label: '无赤牌' }, { value: 'aka3', label: '赤 3 张（默认）' }, { value: 'aka4', label: '赤 4 张' }] },
    { key: 'kuitan', label: '允许食断（副露断幺九）', type: 'boolean', default: true },
    { key: 'kiriageMangan', label: '切上满贯', type: 'boolean', default: false },
    { key: 'abortiveDraws', label: '启用途中流局', type: 'boolean', default: true },
  ],
  'mj-sichuan': [
    { key: 'swapThree', label: '启用换三张', type: 'boolean', default: true },
    { key: 'forceDiscardVoidFirst', label: '强制先打缺门牌', type: 'boolean', default: false },
    { key: 'maxFan', label: '封顶番数', type: 'number', default: 4, min: 2, max: 8, step: 1 },
    { key: 'basePoints', label: '底分', type: 'number', default: 1, min: 1, max: 10, step: 1 },
  ],
  'mj-guangdong': [
    { key: 'minFan', label: '起胡番数', type: 'number', default: 1, min: 0, max: 3, step: 1 },
    { key: 'maxFan', label: '封顶番数', type: 'number', default: 3, min: 1, max: 8, step: 1 },
    { key: 'allowSevenPairs', label: '允许七对', type: 'boolean', default: true },
    { key: 'kongScoreEnabled', label: '启用杠牌计分', type: 'boolean', default: true },
  ],
  'mj-tuidaohu': [
    { key: 'withWindTiles', label: '带风牌（136 张）', type: 'boolean', default: true },
    { key: 'dealerDouble', label: '庄家加倍', type: 'boolean', default: true },
    { key: 'allowRobKong', label: '允许抢杠胡', type: 'boolean', default: true },
    { key: 'kongRefundOnDraw', label: '荒庄退杠', type: 'boolean', default: true },
  ],
  'mj-hunan': [
    { key: 'enableRedDragonWild', label: '启用红中癞子', type: 'boolean', default: true },
    { key: 'allowDianPao', label: '允许点炮胡', type: 'boolean', default: false },
    { key: 'allowSevenPairs', label: '允许七对', type: 'boolean', default: true },
    { key: 'birdCount', label: '抓鸟张数', type: 'number', default: 4, min: 0, max: 8, step: 2 },
  ],
  'mj-changsha': [
    { key: 'enableOpeningHu', label: '启用起手胡', type: 'boolean', default: true },
    { key: 'birdCount', label: '扎鸟张数', type: 'number', default: 2, min: 0, max: 6, step: 1 },
    { key: 'enableHaiDi', label: '启用海底捞月', type: 'boolean', default: true },
    { key: 'enablePassWinLock', label: '启用过水锁胡', type: 'boolean', default: true },
  ],
  tanks: [
    { key: 'mapId', label: '对战地图', type: 'select', default: 'bastion', options: [{ value: 'bastion', label: '堡垒街区' }, { value: 'crossroads', label: '十字要冲' }, { value: 'mist', label: '迷雾沼泽' }, { value: 'ricochet', label: '跳弹回廊' }] },
    { key: 'maxTicks', label: '最大刻数（回合制兼容）', type: 'number', default: 80, min: 20, max: 300, step: 10 },
  ],
};

function seatRoleLabel(gameId, seatIndex) {
  if (gameId === 'go' || gameId === 'gomoku') return seatIndex === 0 ? '执黑（先手）' : '执白（后手）';
  if (gameId === 'xiangqi') return seatIndex === 0 ? '红方（先手）' : '黑方（后手）';
  if (gameId === 'chess') return seatIndex === 0 ? '执白（先手）' : '执黑（后手）';
  return `${seatIndex + 1} 号位${seatIndex === 0 ? '（默认）' : ''}`;
}

function optionSpecsFor(g) {
  const allowed = Array.isArray(g.publicOptions) ? g.publicOptions : [];
  if (!allowed.length) return [];
  if (Array.isArray(g.publicOptionDetails) && g.publicOptionDetails.length) {
    return g.publicOptionDetails.filter((d) => d && allowed.includes(d.key));
  }
  const fallback = KNOWN_OPTION_SCHEMAS[g.id] || [];
  return fallback.filter((d) => allowed.includes(d.key));
}

export function buildMatchRequest({ game, seats, mode, level, profiles, optionsText, humanSeat, publicOptions }) {
  const body = { game, seats, mode, level };
  if (mode === 'pve' && Number.isInteger(humanSeat) && humanSeat > 0) body.humanSeat = humanSeat;
  const prof = {};
  for (const [seat, p] of Object.entries(profiles || {})) {
    if (!p) continue;
    if (mode === 'pve' && Number(seat) === (humanSeat || 0)) continue;
    prof[String(seat)] = typeof p === 'string' ? JSON.parse(p) : p;
  }
  if (Object.keys(prof).length) body.profiles = prof;
  const t = String(optionsText || '').trim();
  if (t) {
    let opts;
    try { opts = JSON.parse(t); } catch (e) { throw new Error(`桌规选项不是合法 JSON：${e.message}`); }
    if (!opts || typeof opts !== 'object' || Array.isArray(opts)) throw new Error('桌规选项必须是 JSON 对象');
    if (Array.isArray(publicOptions)) {
      const bad = Object.keys(opts).filter((k) => !publicOptions.includes(k));
      if (bad.length) {
        throw new Error(publicOptions.length
          ? `这些桌规不能由客户端配置：${bad.join('、')}；允许的键：${publicOptions.join('、')}`
          : `该游戏桌规固定，不接受客户端选项（收到 ${bad.join('、')}）`);
      }
    }
    if (Object.keys(opts).length) body.options = opts;
  }
  return body;
}

export async function startMatch(app, body, extra = {}) {
  const snap = await app.api.createMatch(body);
  if (!snap || !snap.id || !snap.token) throw new Error('服务端未返回对局 ID 或令牌');
  app.store.rememberMatch({ id: snap.id, token: snap.token, game: body.game, mode: body.mode, seats: body.seats, createdAt: Date.now(), config: body, ...extra });
  const { token, ...rest } = snap;
  void token;
  app.snapshots.set(snap.id, rest);
  location.hash = `#/match/${encodeURIComponent(snap.id)}`;
  return snap;
}

export function rulesBlock(g, { open = false } = {}) {
  const raw = ruleLines(g.ruleSummary);
  const lines = raw
    .filter((l) => !l.label || !DEV_RULE_KEYS.has(l.label))
    .filter((l) => !(typeof l.text === 'string' && /^[\[{]/.test(l.text.trim()) && l.text.length > 80))
    .map((l) => ({
      label: l.label ? (RULE_KEY_CN[l.label] || l.label) : null,
      text: l.text,
    }));
  const shortVer = g.version != null ? String(g.version).split('@')[0] : null;
  return h('section', { class: 'rules-card', 'aria-label': `${g.title} 规则` },
    h('h2', { class: 'section-h' }, '本局规则'),
    shortVer ? h('p', { class: 'muted' }, `规则版本 ${shortVer}`) : null,
    lines.length
      ? h('details', { class: 'rules-details', open },
        h('summary', null, `规则要点（${lines.length}）`),
        h('ul', { class: 'rules-list' }, lines.map((l) => h('li', null, l.label ? h('strong', null, `${l.label}：`) : null, l.text))))
      : h('p', { class: 'muted' }, g.listed ? g.blurb : '连接本地服务后显示该版本的规则摘要。'));
}

export function mount(root, app, { game: gameId, query }) {
  const lib = createLibrary(app.store);
  const prefs = app.store.get(`setup.${gameId}`, {}) || {};
  const isRealtimeEligible = gameId === 'tanks' || gameId === 'tetris';
  const state = {
    format: gameId === 'holdem' && query?.get('format') !== 'single'
      ? 'freezeout'
      : isRealtimeEligible && query?.get('format') !== 'classic'
        ? 'realtime'
        : 'single',
    startingStack: prefs.startingStack ?? 1000,
    handsPerLevel: prefs.handsPerLevel ?? 5,
    rtMap: prefs.rtMap || 'bastion',
    rtTetrisMode: prefs.rtTetrisMode || 'vs',
    seats: prefs.seats,
    mode: prefs.mode === 'bots' ? 'bots' : 'pve',
    level: Number.isInteger(prefs.level) && prefs.level >= 1 && prefs.level <= 10 ? prefs.level : 5,
    humanSeat: Number.isInteger(prefs.humanSeat) ? prefs.humanSeat : 0,
    profiles: {},
    options: typeof prefs.options === 'string' ? prefs.options : '',
  };
  let busy = false;
  const host = h('div', { class: 'setup' });
  root.append(host);

  function draw() {
    const g = app.game(gameId);
    if (!g) {
      host.replaceChildren(h('section', { class: 'panel panel-error' },
        h('h1', { class: 'panel-h' }, '没有这款游戏'),
        h('p', null, `目录中找不到 “${gameId}”。`),
        h('a', { class: 'btn btn-primary', href: '#/' }, '回到大厅')));
      return;
    }
    if (!Number.isInteger(state.seats) || state.seats < g.minSeats || state.seats > g.maxSeats) state.seats = g.defaultSeats;
    if (state.humanSeat >= state.seats) state.humanSeat = 0;
    const strategies = lib.list(g.id).filter((e) => lib.profile(e.id));
    const info = contractInfo(g);
    const fixedLevel = state.format === 'freezeout' && !app.tournamentEntrants;
    const effectiveLevel = fixedLevel ? 5 : state.level;

    const errorBox = h('p', { class: 'form-error', role: 'alert' });
    const seatTable = h('div', { class: 'seat-config' });
    const levelOut = h('output', { class: 'level-out' }, `${effectiveLevel} · ${levelLabel(effectiveLevel)}`);

    const drawSeats = () => {
      setChildren(seatTable, h('h2', { class: 'section-h' }, '座位与策略'),
        h('ol', { class: 'seat-rows' }, Array.from({ length: state.seats }, (_, i) => {
          const human = state.mode === 'pve' && i === state.humanSeat;
          return h('li', { class: 'seat-row', style: { '--seat-color': `var(--seat-${i % 6})` } },
            h('span', { class: 'seat-badge', 'aria-hidden': 'true' }, String(i + 1)),
            h('span', { class: 'seat-who' }, human ? `你（${seatRoleLabel(g.id, i)}）` : `${seatRoleLabel(g.id, i)} · Bot`),
            human
              ? h('span', { class: 'muted' }, '由你亲自操作')
              : h('label', { class: 'seat-pick' },
                h('span', { class: 'sr-only' }, `${i + 1} 号位策略`),
                h('select', {
                  class: 'input',
                  value: state.profiles[i] || '',
                  onChange: (e) => { state.profiles[i] = e.target.value; },
                },
                h('option', { value: '' }, `内置 Bot（等级 ${fixedLevel ? 5 : state.level}）`),
                strategies.map((sx) => h('option', { value: sx.id }, `${sx.name} v${sx.active}`)))));
        })),
        strategies.length ? null : h('p', { class: 'muted' },
          info.available ? '还没有这款游戏的已校验策略。' : '这款游戏未公布策略合约，只能使用内置 Bot。',
          info.available ? h('a', { href: '#/bots' }, '去 Bot 工作台编写') : null));
    };

    const seatControl = g.minSeats === g.maxSeats
      ? h('p', { class: 'field-static' }, h('span', { class: 'field-label' }, '人数'), `固定 ${g.minSeats} 人`)
      : h('label', { class: 'field' }, h('span', { class: 'field-label' }, '人数'),
        h('select', {
          class: 'input', value: String(state.seats),
          onChange: (e) => { state.seats = Number(e.target.value); if (state.humanSeat >= state.seats) state.humanSeat = 0; drawHuman(); drawSeats(); },
        }, seatRange(g).map((n) => h('option', { value: String(n) }, `${n} 人`))));

    const humanBox = h('div');
    const drawHuman = () => {
      setChildren(humanBox, state.mode === 'pve' ? h('label', { class: 'field' }, h('span', { class: 'field-label' }, '你的座位'),
        h('select', {
          class: 'input', value: String(state.humanSeat),
          onChange: (e) => { state.humanSeat = Number(e.target.value); drawSeats(); },
        }, Array.from({ length: state.seats }, (_, i) => h('option', { value: String(i) }, seatRoleLabel(g.id, i))))) : null);
    };

    const modeControl = segmented({
      name: 'setup-mode', legend: '模式',
      options: [
        { value: 'pve', label: '真人对 Bot' },
        { value: 'bots', label: '全 Bot 观战' },
      ],
      value: state.mode,
      onChange: (v) => { state.mode = v; drawHuman(); drawSeats(); submit.lastChild.textContent = actionLabel(); },
    });

    const levelControl = h('label', { class: 'field' },
      h('span', { class: 'field-label' }, fixedLevel ? '本桌内置 Bot 等级（固定）' : '内置 Bot 智能等级'),
      h('input', {
        type: 'range', min: 1, max: 10, step: 1, value: effectiveLevel, disabled: fixedLevel, class: 'range',
        'aria-valuetext': `${effectiveLevel} 级，${levelLabel(effectiveLevel)}`,
        onInput: (e) => {
          state.level = Number(e.target.value);
          levelOut.textContent = `${state.level} · ${levelLabel(state.level)}`;
          e.target.setAttribute('aria-valuetext', `${state.level} 级，${levelLabel(state.level)}`);
          for (const opt of seatTable.querySelectorAll('option[value=""]')) opt.textContent = `内置 Bot（等级 ${state.level}）`;
        },
      }),
      levelOut);

    const allowed = Array.isArray(g.publicOptions) ? g.publicOptions : [];
    const optSpecs = optionSpecsFor(g);
    let parsedOpts = {};
    try {
      const tmp = state.options.trim() ? JSON.parse(state.options) : {};
      if (tmp && typeof tmp === 'object' && !Array.isArray(tmp)) parsedOpts = { ...tmp };
    } catch { parsedOpts = {}; }
    const syncOptionsText = () => {
      state.options = Object.keys(parsedOpts).length ? JSON.stringify(parsedOpts, null, 2) : '';
      optionsArea.value = state.options;
    };
    const optionsArea = h('textarea', {
      class: 'input code', rows: 4, spellcheck: 'false', placeholder: allowed.length ? `{ "${allowed[0]}": … }` : '{ }',
      'aria-describedby': 'opt-help',
      onInput: (e) => { state.options = e.target.value; },
    });
    optionsArea.value = state.options;

    const visualOptionFields = optSpecs.map((spec) => {
      const cur = Object.hasOwn(parsedOpts, spec.key) ? parsedOpts[spec.key] : spec.default;
      if (spec.type === 'boolean') {
        return h('label', { class: 'switch' },
          h('input', {
            type: 'checkbox', checked: Boolean(cur),
            onChange: (e) => {
              if (e.target.checked === Boolean(spec.default)) delete parsedOpts[spec.key];
              else parsedOpts[spec.key] = e.target.checked;
              syncOptionsText();
            },
          }),
          h('span', null, spec.label));
      }
      if (spec.type === 'select' && Array.isArray(spec.options)) {
        return h('label', { class: 'field' },
          h('span', { class: 'field-label' }, spec.label),
          h('select', {
            class: 'input', value: String(cur),
            onChange: (e) => {
              const matched = spec.options.find((o) => String(o.value) === e.target.value);
              const v = matched ? matched.value : e.target.value;
              if (v === spec.default) delete parsedOpts[spec.key];
              else parsedOpts[spec.key] = v;
              syncOptionsText();
            },
          }, spec.options.map((o) => h('option', { value: String(o.value) }, o.label))),
          spec.description ? h('span', { class: 'opt-desc' }, spec.description) : null);
      }
      return h('label', { class: 'field' },
        h('span', { class: 'field-label' }, spec.label),
        h('input', {
          class: 'input', type: 'number', value: cur ?? '', min: spec.min ?? null, max: spec.max ?? null, step: spec.step ?? 1,
          onInput: (e) => {
            const v = e.target.valueAsNumber;
            if (!Number.isFinite(v) || v === spec.default) delete parsedOpts[spec.key];
            else parsedOpts[spec.key] = v;
            syncOptionsText();
          },
        }),
        spec.description ? h('span', { class: 'opt-desc' }, spec.description) : null);
    });

    const canStart = g.ready;
    const isTournament = state.format === 'freezeout';
    const isRealtime = isRealtimeEligible && state.format === 'realtime';
    const recent = isTournament ? savedTournaments(app.store).find(t => t.game === 'holdem') : null;
    const actionLabel = () => isTournament
      ? (state.mode === 'pve' ? '入座锦标赛' : '观看锦标赛')
      : isRealtime
        ? (state.mode === 'pve' ? '进入 60Hz 即时竞技' : '观看 60Hz AI 实时对决')
        : (state.mode === 'pve' ? '入座开局' : '开始观战');
    const submit = h('button', { type: 'submit', class: 'btn btn-primary btn-lg', disabled: !canStart }, icon(isTournament ? 'trophy' : 'play'), actionLabel());
    const formatControl = g.id === 'holdem' ? segmented({
      name: 'poker-format', legend: '赛制', value: state.format,
      options: [{ value: 'freezeout', label: '单桌淘汰锦标赛' }, { value: 'single', label: '单手练习' }],
      onChange: (format) => { state.format = format; draw(); },
    }) : isRealtimeEligible ? segmented({
      name: 'rt-format', legend: '竞技内核', value: state.format,
      options: [
        { value: 'realtime', label: g.id === 'tanks' ? '60Hz 即时全向 V2（推荐）' : '60Hz 即时下落 V2（推荐）' },
        { value: 'single', label: g.id === 'tanks' ? '经典回合制' : '经典步进模式' },
      ],
      onChange: (format) => { state.format = format; draw(); },
    }) : null;

    const form = h('form', {
      class: 'setup-form',
      onSubmit: async (e) => {
        e.preventDefault();
        if (busy) return;
        errorBox.textContent = '';
        if (isRealtime) {
          app.store.set(`setup.${gameId}`, { seats: state.seats, mode: state.mode, level: state.level, rtMap: state.rtMap, rtTetrisMode: state.rtTetrisMode });
          busy = true;
          submit.disabled = true;
          submit.lastChild.textContent = '正在启动 60Hz 实时房间…';
          try {
            const rtOpts = g.id === 'tanks'
              ? { map: state.rtMap }
              : { tetrisMode: state.rtTetrisMode };
            const rtSeats = g.id === 'tetris' ? (state.rtTetrisMode === 'vs' ? 2 : 1) : state.seats;
            const rtMode = g.id === 'tetris' && state.rtTetrisMode !== 'vs' ? 'solo' : state.mode;
            const created = await app.api.createRealtimeRoom({
              game: g.id,
              mode: rtMode,
              seats: rtSeats,
              botLevel: state.level,
              options: rtOpts,
            });
            app.store.set(`rt:${created.id}`, { ...created, options: rtOpts, botLevel: state.level });
            location.hash = `#/realtime/${encodeURIComponent(created.id)}`;
            return;
          } catch (err) {
            errorBox.textContent = err.message;
            busy = false;
            submit.disabled = false;
            submit.lastChild.textContent = actionLabel();
            return;
          }
        }
        let body;
        try {
          const profiles = {};
          for (let i = 0; i < state.seats; i++) {
            if (state.mode === 'pve' && i === state.humanSeat) continue;
            const id = state.profiles[i];
            if (id) {
              const p = lib.profile(id);
              if (p) profiles[i] = p;
            }
          }
          body = buildMatchRequest({
            game: g.id, seats: state.seats, mode: state.mode, level: fixedLevel ? 5 : state.level, profiles,
            optionsText: !isTournament && allowed.length ? state.options : '', humanSeat: state.humanSeat, publicOptions: allowed,
          });
        } catch (err) {
          errorBox.textContent = err.message;
          optionsArea.focus();
          return;
        }
        app.store.set(`setup.${gameId}`, { seats: state.seats, mode: state.mode, level: state.level, options: state.options, humanSeat: state.humanSeat,
          ...(g.id === 'holdem' ? { startingStack: state.startingStack, handsPerLevel: state.handsPerLevel } : {}) });
        busy = true;
        submit.disabled = true;
        submit.lastChild.textContent = '正在创建对局…';
        try {
          if (isTournament) await startPokerTournament(app, body, state.startingStack, state.handsPerLevel);
          else await startMatch(app, body);
        } catch (err) {
          errorBox.textContent = err.message;
          busy = false;
          submit.disabled = false;
          submit.lastChild.textContent = actionLabel();
        }
      },
    },
    formatControl,
    g.id === 'holdem' ? h('p', { class: 'muted' }, isTournament
      ? '每手结算后带着剩余筹码继续。筹码归零即淘汰，最后留在桌上的玩家夺冠。'
      : '练习一手，从发底牌打到弃牌或摊牌。这一手结束后单独结算。') : null,
    isRealtime && g.id === 'tanks' ? h('div', { class: 'form-grid' },
      h('label', { class: 'field' }, h('span', { class: 'field-label' }, '战区地图'),
        h('select', { class: 'input', value: state.rtMap, onChange: (e) => { state.rtMap = e.target.value; } },
          h('option', { value: 'bastion' }, '堡垒要塞（攻防掩体 + 跳弹）'),
          h('option', { value: 'crossroads' }, '十字路口（四向交锋）'),
          h('option', { value: 'mist' }, '迷雾林地（大面积草丛隐身）'),
          h('option', { value: 'ricochet' }, '跳弹回廊（钢墙二次折射）'))),
      h('p', { class: 'muted' }, '60Hz 连续二维坐标 · WASD 全向自由移动 + 鼠标 360° 独立炮塔 + 钢墙跳弹 + 草丛视野隐身 + 非阻塞实时 AI 竞算。')) : null,
    isRealtime && g.id === 'tetris' ? h('div', { class: 'form-grid' },
      h('label', { class: 'field' }, h('span', { class: 'field-label' }, '即时玩法'),
        h('select', { class: 'input', value: state.rtTetrisMode, onChange: (e) => { state.rtTetrisMode = e.target.value; } },
          h('option', { value: 'vs' }, '双人实时垃圾行 VS（同屏对战实时 AI）'),
          h('option', { value: 'sprint' }, '40 行极速竞速'),
          h('option', { value: 'marathon' }, '经典重力马拉松'))),
      h('p', { class: 'muted' }, '60Hz 真实重力下落 · 锁地延迟 · Hold 暂存 · SRS 踢墙与 T-Spin 判定 · 支持 DAS/ARR 极速连按。')) : null,
    h('div', { class: 'form-grid' }, seatControl, modeControl, isRealtime ? null : humanBox, levelControl),
    isTournament ? h('div', { class: 'form-grid' },
      h('label', { class: 'field' }, h('span', { class: 'field-label' }, '每人初始筹码'),
        h('input', { class: 'input', type: 'number', min: 100, max: 1000000, required: true, value: state.startingStack,
          onInput: e => { state.startingStack = e.target.valueAsNumber; } })),
      h('label', { class: 'field' }, h('span', { class: 'field-label' }, '每级盲注手数'),
        h('input', { class: 'input', type: 'number', min: 1, max: 100, required: true, value: state.handsPerLevel,
          onInput: e => { state.handsPerLevel = e.target.valueAsNumber; } })),
      h('p', { class: 'muted' }, '小盲 / 大盲从 5 / 10 起，每升一级翻倍。')) : null,
    isRealtime ? null : seatTable,
    isTournament || isRealtime ? null : visualOptionFields.length ? h('section', { class: 'adv' },
      h('h2', { class: 'section-h' }, '桌规设置'),
      h('div', { class: 'opt-form' }, visualOptionFields),
      h('details', { class: 'adv' },
        h('summary', null, '高级 JSON 覆写'),
        h('p', { class: 'muted', id: 'opt-help' }, `可配置的键：${allowed.join('、')}。`),
        optionsArea)) : allowed.length ? h('details', { class: 'adv' },
      h('summary', null, '桌规选项'),
      h('p', { class: 'muted', id: 'opt-help' }, `可配置的键：${allowed.join('、')}。以 JSON 对象提交，由引擎校验；留空使用默认桌规。`),
      optionsArea) : h('p', { class: 'muted' }, g.listed ? '该版本桌规固定。' : ''),
    errorBox,
    h('div', { class: 'form-actions' }, submit,
      recent ? h('a', { class: 'btn btn-quiet', href: '#/tournament?id=' + encodeURIComponent(recent.id) }, '打开最近的锦标赛') : null,
      canStart ? null : h('p', { class: 'muted' },
        app.catalogState === 'offline' ? '本地服务未连接，暂时无法开局。' : app.catalogState === 'loading' ? '正在检查引擎状态…' : '这款游戏的引擎尚未在服务端就绪。',
        ' ', h('button', { type: 'button', class: 'link-btn', onClick: () => app.loadCatalog() }, '重新检查'))));

    drawHuman();
    drawSeats();
    host.replaceChildren(
      h('a', { class: 'back-link', href: '#/' }, icon('back'), '大厅'),
      h('div', { class: 'setup-grid' },
        h('aside', { class: `setup-intro cat-${g.category}` },
          h('div', { class: 'setup-emblem' }, emblem(g.id)),
          h('h1', { class: 'display-sm' }, g.title),
          h('p', { class: 'lede' }, g.blurb),
          h('a',{class:'back-link',href:'#/league?game='+encodeURIComponent(g.id)},'开发者视图 · 胜率榜'),
          h('dl', { class: 'kv' },
            h('dt', null, '类别'), h('dd', null, categoryLabel(g.category)),
            h('dt', null, '人数'), h('dd', null, seatsLabel(g)),
            h('dt', null, '界面'), h('dd', null, rendererName(g.id)),
            h('dt', null, '策略'), h('dd', null, info.available ? `${info.signals.length} 个信号 · ${info.actions.length} 个动作` : '仅内置 Bot'),
            h('dt', null, '引擎'), h('dd', null, g.ready ? '已就绪' : '未就绪')),
          rulesBlock(g)),
        h('section', { class: 'setup-main' }, h('h2', { class: 'sr-only' }, '开局设置'), form)));
  }

  const off = app.onCatalog(draw);
  draw();
  return () => off();
}
