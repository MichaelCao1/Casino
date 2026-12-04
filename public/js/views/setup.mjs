// 开局配置：Apple 设置风格分组列表（Inset Grouped List），吸底毛玻璃操作条，开发者信息收进折叠区。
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
    { key: 'komi', label: '贴目', type: 'select', default: 7.5, options: [{ value: 7.5, label: '黑贴 7.5 目' }, { value: 6.5, label: '黑贴 6.5 目' }, { value: 0, label: '不贴目（0 目）' }] },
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
    { key: 'maxTicks', label: '最大刻数', type: 'number', default: 80, min: 20, max: 300, step: 10 },
  ],
};

function seatRoleLabel(gameId, seatIndex) {
  if (gameId === 'go' || gameId === 'gomoku') return seatIndex === 0 ? '执黑（先手）' : '执白（后手）';
  if (gameId === 'xiangqi') return seatIndex === 0 ? '红方（先手）' : '黑方（后手）';
  if (gameId === 'chess') return seatIndex === 0 ? '执白（先手）' : '执黑（后手）';
  return `${seatIndex + 1} 号位`;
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
  return h('details', { class: 'ios-disclosure', open },
    h('summary', { class: 'ios-row ios-disclosure-sum' },
      h('span', { class: 'ios-label' }, '本局规则'),
      h('span', { class: 'ios-val-chevron' },
        h('span', { class: 'ios-value' }, lines.length ? `${lines.length} 条` : '查看'),
        icon('next'))),
    h('div', { class: 'ios-disclosure-body' },
      lines.length
        ? h('ul', { class: 'rules-list' }, lines.map((l) => h('li', null, l.label ? h('strong', null, `${l.label}：`) : null, l.text)))
        : h('p', { class: 'muted' }, g.listed ? g.blurb : '连接本地服务后显示该版本的规则摘要。')));
}

function iosGroup(title, rows, footnote = null) {
  const validRows = rows.filter(Boolean);
  if (!validRows.length) return null;
  return h('section', { class: 'ios-section' },
    title ? h('h2', { class: 'ios-section-h' }, title) : null,
    h('div', { class: 'ios-group' }, validRows),
    footnote ? h('p', { class: 'ios-footnote' }, footnote) : null);
}

function iosRow(label, control, { sub = null, stack = false, tag = 'div' } = {}) {
  return h(tag, { class: ['ios-row', stack && 'is-stack'] },
    h('div', { class: 'ios-row-label' },
      h('span', { class: 'ios-label' }, label),
      sub ? h('span', { class: 'ios-sub' }, sub) : null),
    h('div', { class: 'ios-row-ctrl' }, control));
}

export function mount(root, app, { game: gameId, query }) {
  const lib = createLibrary(app.store);
  const prefs = app.store.get(`setup.${gameId}`, {}) || {};
  const isRealtimeEligible = !app.demoMode && (gameId === 'tanks' || gameId === 'tetris');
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
    const seatGroupHost = h('div', { class: 'seat-config' });
    const levelOut = h('output', { class: 'level-out' }, `${effectiveLevel} · ${levelLabel(effectiveLevel)}`);
    // 单人局：唯一座位就是玩家本人（如单人二十一点、单人方块），不存在可配置的对手。
    const isSolo = () => state.mode === 'pve' && state.seats <= 1;

    const drawSeats = () => {
      if (isSolo()) {
        seatGroupHost.hidden = true;
        seatGroupHost.replaceChildren();
        return;
      }
      seatGroupHost.hidden = false;
      const seatRows = Array.from({ length: state.seats }, (_, i) => {
        const human = state.mode === 'pve' && i === state.humanSeat;
        return h('div', { class: 'ios-row seat-ios-row', style: { '--seat-color': `var(--seat-${i % 6})` } },
          h('div', { class: 'seat-ios-who' },
            h('span', { class: 'seat-dot', 'aria-hidden': 'true' }),
            h('span', { class: 'ios-label' }, human ? `你 · ${seatRoleLabel(g.id, i)}` : `${seatRoleLabel(g.id, i)} · Bot`)),
          h('div', { class: 'ios-row-ctrl' },
            human
              ? h('span', { class: 'ios-value' }, '由你操作')
              : h('label', { class: 'seat-pick' },
                h('span', { class: 'sr-only' }, `${i + 1} 号位策略`),
                h('select', {
                  class: 'ios-select',
                  value: state.profiles[i] || '',
                  onChange: (e) => { state.profiles[i] = e.target.value; },
                },
                h('option', { value: '' }, `内置 Bot · 等级 ${fixedLevel ? 5 : state.level}`),
                strategies.map((sx) => h('option', { value: sx.id }, `${sx.name} v${sx.active}`))))));
      });
      const foot = strategies.length ? null : (
        info.available
          ? h('p', { class: 'ios-footnote' }, '暂无这款游戏的自定义策略，', h('a', { href: '#/bots' }, '去工作台编写'))
          : h('p', { class: 'ios-footnote' }, '本游戏使用内置 Bot 对弈。')
      );
      setChildren(seatGroupHost,
        h('section', { class: 'ios-section' },
          h('h2', { class: 'ios-section-h' }, '座位与策略'),
          h('div', { class: 'ios-group' }, seatRows),
          foot));
    };

    const seatRow = g.minSeats === g.maxSeats
      ? iosRow('人数', h('span', { class: 'ios-value' }, `${g.minSeats} 人`))
      : iosRow('人数',
        h('select', {
          class: 'ios-select', 'aria-label': '人数', value: String(state.seats),
          onChange: (e) => { state.seats = Number(e.target.value); if (state.humanSeat >= state.seats) state.humanSeat = 0; drawHuman(); drawSeats(); syncSolo(); },
        }, seatRange(g).map((n) => h('option', { value: String(n) }, `${n} 人`))),
        { tag: 'label' });

    const humanSlot = h('div', { class: 'ios-row-slot' });
    const drawHuman = () => {
      if (state.mode !== 'pve' || state.seats <= 1) {
        humanSlot.hidden = true;
        humanSlot.replaceChildren();
        return;
      }
      humanSlot.hidden = false;
      setChildren(humanSlot, iosRow('你的座位',
        h('select', {
          class: 'ios-select', 'aria-label': '你的座位', value: String(state.humanSeat),
          onChange: (e) => { state.humanSeat = Number(e.target.value); drawSeats(); },
        }, Array.from({ length: state.seats }, (_, i) => h('option', { value: String(i) }, seatRoleLabel(g.id, i)))),
        { tag: 'label' }));
    };

    const modeControl = segmented({
      name: 'setup-mode', legend: '模式', hideLegend: true, compact: true,
      options: [
        { value: 'pve', label: '真人对 Bot' },
        { value: 'bots', label: '全 Bot 观战' },
      ],
      value: state.mode,
      onChange: (v) => { state.mode = v; drawHuman(); drawSeats(); syncSolo(); submitLabel.textContent = actionLabel(); },
    });

    const levelSlider = h('input', {
      type: 'range', min: 1, max: 10, step: 1, value: effectiveLevel, disabled: fixedLevel, class: 'range ios-range',
      'aria-label': '内置 Bot 智能等级',
      'aria-valuetext': `${effectiveLevel} 级，${levelLabel(effectiveLevel)}`,
      onInput: (e) => {
        state.level = Number(e.target.value);
        levelOut.textContent = `${state.level} · ${levelLabel(state.level)}`;
        e.target.setAttribute('aria-valuetext', `${state.level} 级，${levelLabel(state.level)}`);
        for (const opt of seatGroupHost.querySelectorAll('option[value=""]')) opt.textContent = `内置 Bot · 等级 ${state.level}`;
      },
    });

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

    const visualOptionRows = optSpecs.map((spec) => {
      const cur = Object.hasOwn(parsedOpts, spec.key) ? parsedOpts[spec.key] : spec.default;
      if (spec.type === 'boolean') {
        return iosRow(spec.label,
          h('label', { class: 'ios-switch' },
            h('input', {
              type: 'checkbox', checked: Boolean(cur), 'aria-label': spec.label,
              onChange: (e) => {
                if (e.target.checked === Boolean(spec.default)) delete parsedOpts[spec.key];
                else parsedOpts[spec.key] = e.target.checked;
                syncOptionsText();
              },
            }),
            h('span', { class: 'ios-switch-track', 'aria-hidden': 'true' })),
          { sub: spec.description || null });
      }
      if (spec.type === 'select' && Array.isArray(spec.options)) {
        return iosRow(spec.label,
          h('select', {
            class: 'ios-select', value: String(cur),
            onChange: (e) => {
              const matched = spec.options.find((o) => String(o.value) === e.target.value);
              const v = matched ? matched.value : e.target.value;
              if (v === spec.default) delete parsedOpts[spec.key];
              else parsedOpts[spec.key] = v;
              syncOptionsText();
            },
          }, spec.options.map((o) => h('option', { value: String(o.value) }, o.label))),
          { sub: spec.description || null, tag: 'label' });
      }
      const stepVal = spec.step ?? 1;
      const stepOk = stepVal > 0 && Number.isFinite(Number(cur)) && ((Number(cur) - (spec.min ?? 0)) % stepVal === 0);
      return iosRow(spec.label,
        h('input', {
          class: 'ios-num', type: 'number', value: cur ?? '', min: spec.min ?? null, max: spec.max ?? null, step: stepOk ? stepVal : 1,
          onInput: (e) => {
            const v = e.target.valueAsNumber;
            if (!Number.isFinite(v) || v === spec.default) delete parsedOpts[spec.key];
            else parsedOpts[spec.key] = v;
            syncOptionsText();
          },
        }),
        { sub: spec.description || null, tag: 'label' });
    });

    const canStart = g.ready;
    const isTournament = state.format === 'freezeout';
    const isRealtime = isRealtimeEligible && state.format === 'realtime';
    const recent = isTournament ? savedTournaments(app.store).find((t) => t.game === 'holdem') : null;
    const actionLabel = () => isTournament
      ? (state.mode === 'pve' ? '入座锦标赛' : '观看锦标赛')
      : isRealtime
        ? (state.mode === 'pve' ? '开始实时对战' : '观看 AI 对决')
        : (state.mode === 'pve' ? '开始对局' : '开始观战');
    const submitLabel = h('span', null, actionLabel());
    const submit = h('button', { type: 'submit', class: 'btn btn-primary btn-lg setup-submit', disabled: !canStart },
      icon(isTournament ? 'trophy' : 'play'), submitLabel);

    const formatRow = g.id === 'holdem'
      ? iosRow('赛制', segmented({
        name: 'poker-format', legend: '赛制', hideLegend: true, compact: true, value: state.format,
        options: [{ value: 'freezeout', label: '淘汰锦标赛' }, { value: 'single', label: '单手练习' }],
        onChange: (format) => { state.format = format; draw(); },
      }))
      : isRealtimeEligible
        ? iosRow('模式内核', segmented({
          name: 'rt-format', legend: '模式内核', hideLegend: true, compact: true, value: state.format,
          options: [
            { value: 'realtime', label: '即时模式' },
            { value: 'single', label: '经典回合' },
          ],
          onChange: (format) => { state.format = format; draw(); },
        }))
        : null;

    const matchFootnote = g.id === 'holdem'
      ? (isTournament
        ? '每手结算后保留筹码继续，筹码归零即淘汰；小盲 / 大盲从 5 / 10 起每级翻倍。'
        : '单手练习从发底牌打到摊牌，结束后单独结算。')
      : isRealtime && g.id === 'tanks'
        ? 'WASD 全向移动，鼠标 360° 瞄准，支持钢墙跳弹与草丛隐身。'
        : isRealtime && g.id === 'tetris'
          ? '实时重力下落、锁地延迟、Hold 暂存与 SRS 踢墙，支持 DAS 连按。'
          : null;

    const matchRows = [
      formatRow,
      isRealtime && g.id === 'tanks' ? iosRow('战区地图',
        h('select', { class: 'ios-select', value: state.rtMap, onChange: (e) => { state.rtMap = e.target.value; } },
          h('option', { value: 'bastion' }, '堡垒要塞'),
          h('option', { value: 'crossroads' }, '十字路口'),
          h('option', { value: 'mist' }, '迷雾林地'),
          h('option', { value: 'ricochet' }, '跳弹回廊')),
        { tag: 'label' }) : null,
      isRealtime && g.id === 'tetris' ? iosRow('玩法',
        h('select', { class: 'ios-select', value: state.rtTetrisMode, onChange: (e) => { state.rtTetrisMode = e.target.value; syncSolo(); } },
          h('option', { value: 'vs' }, '双人垃圾行对战'),
          h('option', { value: 'sprint' }, '40 行竞速'),
          h('option', { value: 'marathon' }, '经典马拉松')),
        { tag: 'label' }) : null,
      seatRow,
      iosRow('对弈方式', modeControl),
      isRealtime ? null : humanSlot,
      isTournament ? iosRow('初始筹码',
        h('input', {
          class: 'ios-num', type: 'number', min: 100, max: 1000000, required: true, value: state.startingStack,
          onInput: (e) => { state.startingStack = e.target.valueAsNumber; },
        }),
        { tag: 'label' }) : null,
      isTournament ? iosRow('升盲手数',
        h('input', {
          class: 'ios-num', type: 'number', min: 1, max: 100, required: true, value: state.handsPerLevel,
          onInput: (e) => { state.handsPerLevel = e.target.valueAsNumber; },
        }),
        { tag: 'label' }) : null,
    ];

    const difficultySection = iosGroup('对手难度', [
      h('div', { class: 'ios-row ios-slider-row' },
        h('div', { class: 'ios-slider-head' },
          h('span', { class: 'ios-label' }, fixedLevel ? '内置 Bot 等级（锦标赛固定）' : '内置 Bot 智能等级'),
          levelOut),
        levelSlider),
    ]);
    // 没有对手时（单人座位、实时方块竞速 / 马拉松）隐藏“对手难度”。
    const syncSolo = () => {
      const soloRealtime = isRealtime && g.id === 'tetris' && state.rtTetrisMode !== 'vs';
      difficultySection.hidden = isSolo() || soloRealtime;
    };

    const optionsSection = !isTournament && !isRealtime && visualOptionRows.length
      ? iosGroup('桌规设置', visualOptionRows)
      : null;

    const shortVer = g.version != null ? String(g.version).split('@')[0] : null;
    const verText = !shortVer ? null : /^\d/.test(shortVer) ? `v${shortVer}` : (shortVer === 'demo' ? '演示版' : shortVer);
    const detailsRows = [
      rulesBlock(g),
      !isTournament && !isRealtime && allowed.length ? h('details', { class: 'ios-disclosure' },
        h('summary', { class: 'ios-row ios-disclosure-sum' },
          h('span', { class: 'ios-label' }, '高级 JSON 桌规'),
          h('span', { class: 'ios-val-chevron' }, h('span', { class: 'ios-value' }, '可选'), icon('next'))),
        h('div', { class: 'ios-disclosure-body' },
          h('p', { class: 'muted', id: 'opt-help' }, `可配置的键：${allowed.join('、')}。`),
          optionsArea)) : null,
      h('details', { class: 'ios-disclosure' },
        h('summary', { class: 'ios-row ios-disclosure-sum' },
          h('span', { class: 'ios-label' }, '详细信息与开发者入口'),
          h('span', { class: 'ios-val-chevron' }, icon('next'))),
        h('div', { class: 'ios-disclosure-body' },
          h('dl', { class: 'kv' },
            h('dt', null, '类别'), h('dd', null, categoryLabel(g.category)),
            h('dt', null, '人数'), h('dd', null, seatsLabel(g)),
            h('dt', null, '界面'), h('dd', null, rendererName(g.id)),
            h('dt', null, '策略合约'), h('dd', null, info.available ? `${info.signals.length} 个信号 · ${info.actions.length} 个动作` : '仅内置 Bot'),
            verText ? [h('dt', null, '规则版本'), h('dd', null, verText)] : null,
            h('dt', null, '状态'), h('dd', null, g.ready ? '已就绪' : '未就绪')),
          h('p', { class: 'dev-link-wrap' },
            h('a', { class: 'dev-link', href: '#/league?game=' + encodeURIComponent(g.id) }, '查看排名联赛胜率榜', icon('next'))))),
    ];

    // 麻将地方规则快捷切换条
    const mjVariants = g.category === 'mahjong' ? app.catalog.filter((x) => x.category === 'mahjong') : [];
    const variantSwitcher = mjVariants.length > 1
      ? h('nav', { class: 'variant-pills', 'aria-label': '切换麻将地方规则' }, mjVariants.map((m) =>
        h('a', {
          class: ['variant-pill', m.id === g.id && 'is-active'],
          href: `#/play/${encodeURIComponent(m.id)}`,
          'aria-current': m.id === g.id ? 'page' : null,
        }, m.title.replace(/麻将$/, '') || m.title)))
      : null;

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
          submitLabel.textContent = '正在启动房间…';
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
            submitLabel.textContent = actionLabel();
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
        app.store.set(`setup.${gameId}`, {
          seats: state.seats, mode: state.mode, level: state.level, options: state.options, humanSeat: state.humanSeat,
          ...(g.id === 'holdem' ? { startingStack: state.startingStack, handsPerLevel: state.handsPerLevel } : {}),
        });
        busy = true;
        submit.disabled = true;
        submitLabel.textContent = '正在创建对局…';
        try {
          if (isTournament) await startPokerTournament(app, body, state.startingStack, state.handsPerLevel);
          else await startMatch(app, body);
        } catch (err) {
          errorBox.textContent = err.message;
          busy = false;
          submit.disabled = false;
          submitLabel.textContent = actionLabel();
        }
      },
    },
    iosGroup('对局设置', matchRows, matchFootnote),
    difficultySection,
    isRealtime ? null : seatGroupHost,
    optionsSection,
    iosGroup('更多信息', detailsRows),
    errorBox,
    h('div', { class: 'setup-cta-bar' },
      h('div', { class: 'setup-cta-inner' },
        submit,
        recent ? h('a', { class: 'setup-secondary-link', href: '#/tournament?id=' + encodeURIComponent(recent.id) }, '继续最近的锦标赛', icon('next')) : null,
        canStart ? null : h('p', { class: 'setup-offline-note' },
          app.catalogState === 'offline' ? '服务未连接，暂时无法开局。' : app.catalogState === 'loading' ? '正在检查服务…' : '当前游戏暂未就绪。',
          ' ', h('button', { type: 'button', class: 'link-btn', onClick: () => app.loadCatalog() }, '重新检查')))));

    drawHuman();
    drawSeats();
    syncSolo();
    const shell = h('div', { class: 'setup-shell' },
      h('a', { class: 'back-link', href: '#/' }, icon('back'), '大厅'),
      h('header', { class: 'setup-hero' },
        h('div', { class: 'setup-icon', 'aria-hidden': 'true' }, emblem(g.id)),
        h('div', { class: 'setup-hero-text' },
          h('h1', { class: 'display-sm' }, g.title),
          h('p', { class: 'lede' }, g.blurb))),
      variantSwitcher,
      form);
    host.replaceChildren(shell);
    // 吸底操作条高度可能因换行变化：实时同步为 --setup-cta-h，保证最后一组内容不被遮挡。
    if (ctaObserver) ctaObserver.disconnect();
    ctaObserver = null;
    const bar = form.querySelector('.setup-cta-bar');
    if (bar && typeof ResizeObserver === 'function') {
      ctaObserver = new ResizeObserver(() => {
        shell.style.setProperty('--setup-cta-h', `${Math.ceil(bar.getBoundingClientRect().height)}px`);
      });
      ctaObserver.observe(bar);
    }
  }

  let ctaObserver = null;
  const off = app.onCatalog(draw);
  draw();
  return () => { off(); if (ctaObserver) ctaObserver.disconnect(); };
}
