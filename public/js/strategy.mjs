// Bot 策略文件（权威格式，由服务端 POST /api/bots/validate 最终判定）：
//   { version, name, game, intelligence(1..10), fallback, rules:[{ when:{signal,op,value} | {all:[{signal,op,value},...]}, action }] }
// 本模块只做：读取目录里的 botContract、生成模板、本地预检（给出行号）、内容哈希与本地版本库。

export const PROFILE_KEYS = Object.freeze(['version', 'name', 'game', 'intelligence', 'fallback', 'rules']);
export const RULE_KEYS = Object.freeze(['when', 'action']);
export const CONDITION_KEYS = Object.freeze(['signal', 'op', 'value']);
export const DEFAULT_OPS = Object.freeze(['eq', 'lt', 'lte', 'gt', 'gte']);
export const OP_TEXT = Object.freeze({ eq: '等于', ne: '不等于', lt: '小于', lte: '不大于', gt: '大于', gte: '不小于' });
export const LIMITS = Object.freeze({ bytes: 32 * 1024, name: 64, rules: 64, conditions: 4 });
export const LEVELS = Object.freeze(Array.from({ length: 10 }, (_, i) => ({ level: i + 1, label: levelLabel(i + 1) })));

export function levelLabel(level) {
  const n = Number(level);
  if (!Number.isInteger(n) || n < 1 || n > 10) return String(level);
  return ['入门', '入门', '普通', '普通', '进阶', '进阶', '困难', '困难', '大师', '大师'][n - 1];
}

/** 项目自带的已知有效样例（.arena-local/ref/backend/gomoku-center.json）。仅在合约包含相应信号与动作时作为模板。 */
export const KNOWN_SAMPLES = Object.freeze({
  gomoku: Object.freeze({
    version: 1,
    name: '五子棋 · 占中开局',
    game: 'gomoku',
    intelligence: 5,
    fallback: 'r7c8',
    rules: [{ when: { signal: 'centerEmpty', op: 'eq', value: 1 }, action: 'r7c7' }],
  }),
});

/** 文字编译示例：服务端 /api/bots/compile 负责把中文描述转成结构化策略。 */
export function strategyExample(game) {
  if (!game?.botContract) return '';
  const profile = templateFor(game);
  const contract = game.botContract;
  if (!profile.fallback) return '';
  if (game.id === 'tanks' && contract.signalAliases?.['前方阻挡'] && contract.actionAliases?.['巡逻']) {
    return '前方阻挡则转向，可见对手且路径通畅则发射，否则巡逻';
  }
  function term(id, labels = {}) {
    const label = labels[id];
    if (typeof label !== 'string' || /[,，;；。\n]|且|则|就/.test(label)) return id;
    return Object.values(labels).filter(s => s === label).length === 1 ? label : id;
  }
  const symbols = { eq: '=', lt: '<', lte: '<=', gt: '>', gte: '>=' };
  const condition = c => term(c.signal, contract.signalLabels) + ' ' + symbols[c.op] + ' ' + c.value;
  const rules = profile.rules.slice(0, 2).map(r => {
    const when = (r.when.all || [r.when]).map(condition).join(' 且 ');
    return '如果 ' + when + '，则 ' + term(r.action, contract.actionLabels);
  });
  return [...rules, '否则 ' + term(profile.fallback, contract.actionLabels)].join('\n');
}

function asList(v) {
  if (Array.isArray(v)) return v;
  if (v && typeof v === 'object') return Object.entries(v).map(([k, x]) => (x && typeof x === 'object' ? { id: k, ...x } : { id: k, description: x }));
  return [];
}

/** 把目录中的 botContract 归一化：信号、动作、比较符及说明。 */
export function contractInfo(game) {
  const g = game && typeof game === 'object' ? game : null;
  const c = g && g.botContract && typeof g.botContract === 'object' ? g.botContract : null;
  if (!c) return { available: false, game: g ? g.id : null, signals: [], actions: [], ops: DEFAULT_OPS.slice(), raw: null };
  const signalDetails = new Map(asList(c.signalDescriptors).map(s => [s.id ?? s.name, s]));
  const actionDetails = new Map(asList(c.actionDescriptors).map(a => [a.id ?? a.name, a]));
  const signals = asList(c.signals).map((entry) => {
    const s = typeof entry === 'string' ? { ...signalDetails.get(entry), id: entry } : entry;
    const name = s.name ?? s.id ?? s.signal ?? s.key;
    const range = Array.isArray(s.range) ? s.range : (s.min != null || s.max != null) ? [s.min ?? null, s.max ?? null] : null;
    return {
      name: String(name),
      label: String(c.signalLabels?.[name] ?? s.label ?? s.title ?? name),
      description: String(s.description ?? s.text ?? s.help ?? ''),
      range,
      type: s.type ?? null,
    };
  }).filter((s) => s.name && s.name !== 'undefined');
  const actions = asList(c.actions).map((entry) => {
    const a = typeof entry === 'string' ? { ...actionDetails.get(entry), id: entry } : entry;
    const id = a.id ?? a.action ?? a.name;
    return { id: String(id), label: String(c.actionLabels?.[id] ?? a.label ?? a.title ?? id), description: String(a.description ?? '') };
  }).filter((a) => a.id && a.id !== 'undefined');
  const opsRaw = Array.isArray(c.ops) ? c.ops : Array.isArray(c.operators) ? c.operators : null;
  const ops = opsRaw ? opsRaw.map((o) => (typeof o === 'string' ? o : o && (o.id ?? o.op))).filter(Boolean) : DEFAULT_OPS.slice();
  return {
    available: true,
    game: c.game ?? (g && g.id),
    signals,
    actions,
    ops,
    maxRules: Number.isInteger(c.maxRules) ? c.maxRules : Number.isInteger(c.limits?.rules) ? c.limits.rules : null,
    example: c.sampleProfile ?? c.example ?? c.template ?? c.sample ?? null,
    notes: typeof c.description === 'string' ? c.description : typeof c.notes === 'string' ? c.notes : '',
    raw: c,
  };
}

function midpoint(sig) {
  if (sig && Array.isArray(sig.range) && sig.range.length === 2) {
    const [a, b] = sig.range.map(Number);
    if (Number.isFinite(a) && Number.isFinite(b)) {
      if (a === 0 && b === 1) return 1;
      return Math.round(((a + b) / 2) * 100) / 100;
    }
  }
  return 1;
}

/** 依据合约生成可直接校验的模板。优先使用合约自带示例，其次是项目样例，最后按信号与动作构造。 */
export function templateFor(game) {
  const info = contractInfo(game);
  const id = (game && game.id) || info.game || 'game';
  const title = (game && game.title) || id;
  const hasSignal = (n) => !info.signals.length || info.signals.some((s) => s.name === n);
  const hasAction = (a) => !info.actions.length || info.actions.some((x) => x.id === a);
  const ex = info.example;
  if (ex && typeof ex === 'object' && Array.isArray(ex.rules)) {
    const candidate = sanitizeProfile({ version: 1, name: `${title} · 我的策略`, intelligence: 5, ...ex, game: id });
    if (!validateProfile(candidate, game).length) return candidate;
  }
  const known = KNOWN_SAMPLES[id];
  if (known && known.rules.every((r) => hasSignal(r.when.signal) && hasAction(r.action)) && hasAction(known.fallback)) {
    return JSON.parse(JSON.stringify(known));
  }
  const actions = info.actions;
  const fallback = actions.length ? actions[0].id : '';
  const rules = [];
  info.signals.slice(0, 2).forEach((sig, i) => {
    const act = actions[(i + 1) % Math.max(1, actions.length)];
    if (!act) return;
    rules.push({ when: { signal: sig.name, op: info.ops.includes('gte') ? 'gte' : info.ops[0], value: midpoint(sig) }, action: act.id });
  });
  if (info.signals.length >= 2 && actions.length >= 1 && info.ops.length) {
    // 一条复合条件示例：服务端支持 {all:[...]}
    const [a, b] = info.signals;
    rules.push({
      when: { all: [
        { signal: a.name, op: info.ops.includes('gt') ? 'gt' : info.ops[0], value: 0 },
        { signal: b.name, op: info.ops.includes('gt') ? 'gt' : info.ops[0], value: 0 },
      ] },
      action: actions[Math.min(actions.length - 1, 2)].id,
    });
  }
  return { version: 1, name: `${title} · 我的策略`, game: id, intelligence: 5, fallback, rules };
}

/** 去掉权威格式之外的字段（导入旧文件或合约示例时使用）。 */
export function sanitizeProfile(doc) {
  const out = {};
  for (const k of PROFILE_KEYS) if (doc && doc[k] !== undefined) out[k] = doc[k];
  if (Array.isArray(out.rules)) {
    out.rules = out.rules.map((r) => {
      const rule = {};
      if (r && r.when !== undefined) rule.when = r.when;
      if (r && r.action !== undefined) rule.action = r.action;
      return rule;
    });
  }
  return out;
}

// ---------- JSON 定位 ----------

function posToLineCol(text, pos) {
  let line = 1;
  let col = 1;
  for (let i = 0; i < pos && i < text.length; i++) {
    if (text[i] === '\n') { line++; col = 1; } else col++;
  }
  return { line, column: col };
}

export function jsonErrorLocation(message, text) {
  let m = /line (\d+) column (\d+)/i.exec(message);
  if (m) return { line: Number(m[1]), column: Number(m[2]) };
  m = /position (\d+)/i.exec(message);
  if (m) return posToLineCol(text, Number(m[1]));
  return { line: 1, column: 1 };
}

/** 不依赖引擎错误文案，自行定位第一个非法 JSON 字符的偏移；合法时返回 null。 */
export function locateJsonError(text) {
  let i = 0;
  const n = text.length;
  const ws = () => { while (i < n && ' \t\n\r'.includes(text[i])) i++; };
  const fail = () => { throw i; };
  function str() {
    i++;
    while (i < n) {
      const c = text[i];
      if (c === '"') { i++; return; }
      if (c === '\\') { i += 2; continue; }
      if (c < ' ') fail();
      i++;
    }
    fail();
  }
  function numb() {
    const m = /^-?(0|[1-9]\d*)(\.\d+)?([eE][+-]?\d+)?/.exec(text.slice(i, i + 64));
    if (!m) fail();
    i += m[0].length;
  }
  function value(depth) {
    if (depth > 200) fail();
    ws();
    const ch = text[i];
    if (ch === '{') {
      i++; ws();
      if (text[i] === '}') { i++; return; }
      for (;;) {
        ws();
        if (text[i] !== '"') fail();
        str(); ws();
        if (text[i] !== ':') fail();
        i++;
        value(depth + 1); ws();
        if (text[i] === ',') { i++; continue; }
        if (text[i] === '}') { i++; return; }
        fail();
      }
    }
    if (ch === '[') {
      i++; ws();
      if (text[i] === ']') { i++; return; }
      for (;;) {
        value(depth + 1); ws();
        if (text[i] === ',') { i++; continue; }
        if (text[i] === ']') { i++; return; }
        fail();
      }
    }
    if (ch === '"') { str(); return; }
    if (ch === '-' || (ch >= '0' && ch <= '9')) { numb(); return; }
    for (const lit of ['true', 'false', 'null']) {
      if (text.startsWith(lit, i)) { i += lit.length; return; }
    }
    fail();
  }
  try {
    value(0); ws();
    if (i < n) fail();
    return null;
  } catch (pos) {
    if (typeof pos === 'number') return Math.min(pos, n);
    throw pos;
  }
}

export function errorLineCol(text, message) {
  const pos = locateJsonError(text);
  return pos != null ? posToLineCol(text, pos) : jsonErrorLocation(message, text);
}

function byteLength(text) {
  return typeof TextEncoder !== 'undefined' ? new TextEncoder().encode(text).length : text.length * 3;
}

/** 在原文中定位字段所在行（近似：rules[i].x 取 rules 之后第 i+1 个 "x"）。 */
export function lineOfPath(text, path) {
  if (!text || !path) return null;
  const parts = String(path).split(/[.[\]]+/).filter(Boolean);
  let from = 0;
  for (let i = 0; i < parts.length; i++) {
    const p = parts[i];
    if (/^\d+$/.test(p)) {
      const next = parts[i + 1];
      if (!next || /^\d+$/.test(next)) continue;
      let idx = from;
      for (let k = 0; k <= Number(p); k++) {
        idx = text.indexOf(`"${next}"`, idx + 1);
        if (idx < 0) return null;
      }
      from = idx;
      i++;
      continue;
    }
    const idx = text.indexOf(`"${p}"`, from);
    if (idx < 0) return null;
    from = idx;
  }
  return posToLineCol(text, from).line;
}

/** 从服务端错误文本中尽量抽取字段路径（如 rules[0].when.signal），用于跳到对应行。 */
export function pathFromMessage(message) {
  const m = /(rules\[\d+\](?:\.[A-Za-z]+(?:\[\d+\])?)*|intelligence|fallback|version|name|game|rules)/.exec(String(message || ''));
  return m ? m[1] : null;
}

// ---------- 本地预检 ----------

function checkCondition(c, path, info, err) {
  if (!c || typeof c !== 'object' || Array.isArray(c)) { err(path, '条件必须是对象 {signal, op, value} 或 {all:[...]}'); return; }
  if (c.all !== undefined) {
    const extra = Object.keys(c).filter((k) => k !== 'all');
    if (extra.length) err(path, `复合条件只允许 all 字段，多出：${extra.join('、')}`);
    if (!Array.isArray(c.all) || !c.all.length || c.all.length > LIMITS.conditions) { err(`${path}.all`, 'all 需包含 1 到 4 个条件'); return; }
    c.all.forEach((x, j) => {
      if (x && typeof x === 'object' && x.all !== undefined) err(`${path}.all[${j}]`, 'all 内不可再嵌套 all');
      else checkCondition(x, `${path}.all[${j}]`, info, err);
    });
    return;
  }
  for (const k of Object.keys(c)) if (!CONDITION_KEYS.includes(k)) err(`${path}.${k}`, `条件不支持字段“${k}”，只允许 signal、op、value`);
  if (typeof c.signal !== 'string' || !c.signal) err(`${path}.signal`, 'signal 必须是信号名');
  else if (info.signals.length && !info.signals.some((s) => s.name === c.signal)) {
    err(`${path}.signal`, `未知信号“${c.signal}”，可用：${info.signals.map((s) => s.name).slice(0, 12).join('、')}${info.signals.length > 12 ? '…' : ''}`);
  }
  if (!info.ops.includes(c.op)) err(`${path}.op`, `op 只能是 ${info.ops.join(' / ')}`);
  if (typeof c.value !== 'number' || !Number.isFinite(c.value)) err(`${path}.value`, 'value 必须是有限数字（布尔请写 1 或 0）');
}

export function validateProfile(v, game) {
  const info = contractInfo(game);
  const errors = [];
  const err = (path, message) => errors.push({ path, message });
  if (!v || typeof v !== 'object' || Array.isArray(v)) { err('', '策略文件顶层必须是 JSON 对象'); return errors; }
  for (const k of Object.keys(v)) if (!PROFILE_KEYS.includes(k)) err(k, `不支持的字段“${k}”，只允许 ${PROFILE_KEYS.join('、')}`);
  for (const k of PROFILE_KEYS) if (v[k] === undefined) err(k, `缺少必填字段 ${k}`);
  if (v.version !== undefined && v.version !== 1) err('version', '当前支持的策略文件格式版本为 1');
  if (v.name !== undefined && (typeof v.name !== 'string' || !v.name.trim())) err('name', 'name 不能为空');
  else if (typeof v.name === 'string' && v.name.length > LIMITS.name) err('name', `name 最长 ${LIMITS.name} 个字符`);
  if (v.game !== undefined) {
    if (typeof v.game !== 'string' || !v.game) err('game', 'game 必须是游戏 ID');
    else if (game && game.id && v.game !== game.id) err('game', `game 应为“${game.id}”，与所选游戏一致`);
  }
  if (v.intelligence !== undefined && (!Number.isInteger(v.intelligence) || v.intelligence < 1 || v.intelligence > 10)) {
    err('intelligence', 'intelligence 必须是 1 到 10 的整数');
  }
  const actionOk = (a) => !info.actions.length || info.actions.some((x) => x.id === a);
  if (v.fallback !== undefined) {
    if (typeof v.fallback !== 'string' || !v.fallback) err('fallback', 'fallback 必须是动作 ID');
    else if (!actionOk(v.fallback)) err('fallback', `fallback“${v.fallback}”不在该游戏的动作清单中`);
  }
  if (v.rules !== undefined) {
    if (!Array.isArray(v.rules)) err('rules', 'rules 必须是数组');
    else {
      const limit = Math.min(info.maxRules ?? LIMITS.rules, LIMITS.rules);
      if (v.rules.length > limit) err('rules', `rules 最多 ${limit} 条`);
      v.rules.forEach((r, i) => {
        const p = `rules[${i}]`;
        if (!r || typeof r !== 'object' || Array.isArray(r)) { err(p, '规则必须是对象 {when, action}'); return; }
        for (const k of Object.keys(r)) if (!RULE_KEYS.includes(k)) err(`${p}.${k}`, `规则不支持字段“${k}”，只允许 when、action`);
        checkCondition(r.when, `${p}.when`, info, err);
        if (typeof r.action !== 'string' || !r.action) err(`${p}.action`, 'action 必须是动作 ID');
        else if (!actionOk(r.action)) err(`${p}.action`, `动作“${r.action}”不在该游戏的动作清单中`);
      });
    }
  }
  return errors;
}

export function parseProfileText(text, game) {
  const src = String(text ?? '');
  if (byteLength(src) > LIMITS.bytes) {
    return { ok: false, value: null, errors: [{ path: '', line: 1, message: `文件超过 ${LIMITS.bytes / 1024} KiB 上限` }] };
  }
  let value;
  try {
    value = JSON.parse(src.charCodeAt(0) === 0xfeff ? src.slice(1) : src);
  } catch (e) {
    const loc = errorLineCol(src, String(e && e.message));
    return { ok: false, value: null, errors: [{ path: '', line: loc.line, column: loc.column, message: `JSON 语法错误：${e.message}` }] };
  }
  const errors = validateProfile(value, game).map((e) => ({ ...e, line: lineOfPath(src, e.path) }));
  return { ok: errors.length === 0, value, errors };
}

export function describeCondition(c) {
  if (!c || typeof c !== 'object') return '?';
  if (Array.isArray(c.all)) return c.all.map(describeCondition).join(' 且 ');
  return `${c.signal} ${OP_TEXT[c.op] || c.op} ${c.value}`;
}

export function describeRule(r) {
  return `若 ${describeCondition(r && r.when)} 则 ${r && r.action}`;
}

export function canonicalJSON(v) {
  const norm = (x) => {
    if (Array.isArray(x)) return x.map(norm);
    if (x && typeof x === 'object') {
      const out = {};
      for (const k of Object.keys(x).sort()) if (x[k] !== undefined) out[k] = norm(x[k]);
      return out;
    }
    return x;
  };
  return JSON.stringify(norm(v));
}

function fnv1a(text) {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, '0');
}

export async function contentHash(v) {
  const text = canonicalJSON(v);
  const subtle = globalThis.crypto && globalThis.crypto.subtle;
  if (subtle && typeof TextEncoder !== 'undefined') {
    const buf = await subtle.digest('SHA-256', new TextEncoder().encode(text));
    return `sha256:${[...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('')}`;
  }
  return `fnv1a:${fnv1a(text)}`;
}

export function isProfileDoc(d) {
  return Boolean(d && typeof d === 'object' && typeof d.game === 'string' && Number.isInteger(d.intelligence) && Array.isArray(d.rules));
}

/** 本地策略库：同名同游戏多版本，可恢复旧版。仅保存经服务端校验通过的 profile 及服务端哈希。 */
export function createLibrary(store) {
  const KEY = 'profiles.v2';
  const all = () => {
    const list = store.get(KEY, []);
    return Array.isArray(list) ? list.filter((e) => e && Array.isArray(e.versions)) : [];
  };
  const write = (list) => store.set(KEY, list);
  const activeOf = (entry) => entry.versions.find((x) => x.version === entry.active) || entry.versions[entry.versions.length - 1] || null;
  return {
    list(game) {
      return all().filter((x) => !game || x.game === game);
    },
    find(id) {
      return all().find((x) => x.id === id) || null;
    },
    active(id) {
      const e = this.find(id);
      return e ? activeOf(e) : null;
    },
    activeDoc(id) {
      const v = this.active(id);
      return v ? v.doc : null;
    },
    /** 旧版客户端格式（format:"arena-strategy"）的条目数，供界面提示迁移。 */
    legacyCount() {
      const old = store.get('strategies', []);
      return Array.isArray(old) ? old.length : 0;
    },
    clearLegacy() { store.remove('strategies'); },
    async save(doc, serverHash = null) {
      const list = all();
      const id = `${doc.game}:${doc.name}`;
      let entry = list.find((x) => x.id === id);
      if (!entry) {
        entry = { id, name: doc.name, game: doc.game, versions: [], active: 0 };
        list.push(entry);
      }
      const localHash = await contentHash(doc);
      const dup = entry.versions.find((x) => x.localHash === localHash);
      if (dup) {
        entry.active = dup.version;
        write(list);
        return { entry, version: dup, duplicate: true };
      }
      const version = (entry.versions.length ? entry.versions[entry.versions.length - 1].version : 0) + 1;
      const rec = { version, hash: serverHash || localHash, serverHash, localHash, savedAt: Date.now(), doc };
      entry.versions.push(rec);
      entry.active = version;
      write(list);
      return { entry, version: rec, duplicate: false };
    },
    restore(id, version) {
      const list = all();
      const e = list.find((x) => x.id === id);
      if (!e || !e.versions.some((x) => x.version === version)) return false;
      e.active = version;
      write(list);
      return true;
    },
    remove(id) {
      write(all().filter((x) => x.id !== id));
    },
    profile(id) {
      const d = this.activeDoc(id);
      return isProfileDoc(d) ? d : null;
    },
    profileJSON(id) {
      const d = this.profile(id);
      return d ? JSON.stringify(d) : null;
    },
  };
}
