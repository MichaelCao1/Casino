// 合法动作的展示分类（纯函数）：下注类、棋盘坐标、走子、坦克方向、手牌对应动作。
// 只解析服务端给出的 legal 列表，不判断规则；无法识别的动作仍会出现在通用动作区。

export function labelOf(a) {
  if (!a) return '';
  return String(a.label ?? a.name ?? a.id ?? '');
}

export function actionReason(a) {
  if (!a) return '';
  const r = a.reason ?? a.hint ?? a.desc ?? a.description ?? a.note ?? '';
  return typeof r === 'string' ? r : '';
}

export function betKind(a) {
  const explicit = String(a?.type ?? a?.kind ?? a?.verb ?? '').toLowerCase();
  const text = `${explicit} ${a?.id ?? ''} ${a?.label ?? ''}`;
  if (/all[\s_-]?in|全下|全押|梭哈/i.test(text)) return 'allin';
  if (/\bfold\b|^fold|弃牌/i.test(text)) return 'fold';
  if (/check|过牌|让牌/i.test(text)) return 'check';
  if (/call|跟注/i.test(text)) return 'call';
  if (/raise|加注/i.test(text)) return 'raise';
  if (/\bbet\b|^bet|下注/i.test(text)) return 'bet';
  return 'other';
}

function finite(v) {
  const n = typeof v === 'string' && v.trim() !== '' ? Number(v) : v;
  return typeof n === 'number' && Number.isFinite(n) ? n : null;
}

export function actionAmount(a) {
  if (!a) return null;
  for (const k of ['amount', 'to', 'total', 'raiseTo', 'size', 'chips', 'value']) {
    const v = finite(a[k]);
    if (v != null) return v;
  }
  const m = String(a.id ?? '').match(/(\d+(?:\.\d+)?)(?!.*\d)/);
  return m ? Number(m[1]) : null;
}

export function classifyBetActions(legal) {
  const out = { fold: null, check: null, call: null, allin: null, raises: [], other: [] };
  for (const a of Array.isArray(legal) ? legal : []) {
    const k = betKind(a);
    if ((k === 'fold' || k === 'check' || k === 'call' || k === 'allin') && !out[k]) out[k] = a;
    else if (k === 'raise' || k === 'bet') out.raises.push({ action: a, amount: actionAmount(a) });
    else out.other.push(a);
  }
  out.raises.sort((x, y) => (x.amount ?? 0) - (y.amount ?? 0));
  return out;
}

export function actionTone(a) {
  const k = betKind(a);
  if (k === 'fold') return 'tone-fold';
  if (k === 'raise' || k === 'bet' || k === 'allin') return 'tone-raise';
  if (k === 'check' || k === 'call') return 'tone-call';
  return '';
}

/** 解析坐标文本："7,7" / "7-7" 为 行,列；"h8" 为 列字母 + 自下而上的行号；纯数字为行优先下标。 */
export function parseCellText(text, rows, cols, { skipI = false } = {}) {
  let t = String(text).trim().toLowerCase();
  t = t.replace(/^(place|play|move|put|stone|drop|落子|下)[:@/\s_-]*/, '');
  const inRange = (r, c) => (Number.isInteger(r) && Number.isInteger(c) && r >= 0 && c >= 0 && r < rows && c < cols ? { r, c } : null);
  let m = t.match(/^(\d{1,2})\s*[,_:x\-\s]\s*(\d{1,2})$/);
  if (m) return inRange(Number(m[1]), Number(m[2]));
  m = t.match(/^([a-z])(\d{1,2})$/);
  if (m) {
    let c = m[1].charCodeAt(0) - 97;
    if (skipI) {
      if (m[1] === 'i') return null;
      if (c > 8) c -= 1;
    }
    return inRange(rows - Number(m[2]), c);
  }
  m = t.match(/^(\d{1,3})$/);
  if (m) {
    const i = Number(m[1]);
    if (i < rows * cols) return { r: Math.floor(i / cols), c: i % cols };
  }
  return null;
}

export function actionCell(a, rows, cols, opts = {}) {
  if (!a || typeof a !== 'object') return null;
  const ok = (r, c) => (Number.isInteger(r) && Number.isInteger(c) && r >= 0 && c >= 0 && r < rows && c < cols ? { r, c } : null);
  if (Number.isInteger(a.row) && Number.isInteger(a.col)) return ok(a.row, a.col);
  if (Number.isInteger(a.r) && Number.isInteger(a.c)) return ok(a.r, a.c);
  if (Number.isInteger(a.x) && Number.isInteger(a.y)) return ok(a.y, a.x);
  for (const key of ['point', 'cell', 'pos', 'position', 'coord', 'at']) {
    const v = a[key];
    if (Array.isArray(v) && v.length === 2 && v.every(Number.isInteger)) return ok(v[0], v[1]);
    if (v && typeof v === 'object' && !Array.isArray(v)) {
      const inner = actionCell(v, rows, cols, opts);
      if (inner) return inner;
    }
    if (typeof v === 'string') {
      const p = parseCellText(v, rows, cols, opts);
      if (p) return p;
    }
  }
  if (a.from != null || a.to != null) return null;
  if (typeof a.id === 'string' || typeof a.id === 'number') return parseCellText(String(a.id), rows, cols, opts);
  return null;
}

export function mapCellActions(legal, rows, cols, opts = {}) {
  const cells = new Map();
  const rest = [];
  for (const a of Array.isArray(legal) ? legal : []) {
    const p = actionCell(a, rows, cols, opts);
    if (p && !cells.has(`${p.r},${p.c}`)) cells.set(`${p.r},${p.c}`, a);
    else rest.push(a);
  }
  return { cells, rest };
}

function squareOf(v, rows, cols) {
  const ok = (r, c) => (Number.isInteger(r) && Number.isInteger(c) && r >= 0 && c >= 0 && r < rows && c < cols ? { r, c } : null);
  if (v == null) return null;
  if (Array.isArray(v) && v.length === 2 && v.every(Number.isInteger)) return ok(v[0], v[1]);
  if (typeof v === 'object') {
    if (Number.isInteger(v.row) && Number.isInteger(v.col)) return ok(v.row, v.col);
    if (Number.isInteger(v.r) && Number.isInteger(v.c)) return ok(v.r, v.c);
    if (Number.isInteger(v.x) && Number.isInteger(v.y)) return ok(v.y, v.x);
    return null;
  }
  const m = String(v).trim().toLowerCase().match(/^([a-z])(\d{1,2})$/);
  if (!m) return null;
  const c = m[1].charCodeAt(0) - 97;
  const rank = Number(m[2]);
  const r = rows === 10 ? rows - 1 - rank : rows - rank; // 象棋 ICCS 行号 0–9，国际象棋 1–8
  return ok(r, c);
}

/** 走子类动作的起止格：支持 from/to 字段、UCI（e2e4、e7e8q）与象棋 ICCS（h2e2）。 */
export function moveSquares(a, rows, cols) {
  if (!a || typeof a !== 'object') return null;
  const from = squareOf(a.from ?? a.src ?? a.source, rows, cols);
  const to = squareOf(a.to ?? a.dst ?? a.dest ?? a.target, rows, cols);
  if (from && to) return { from, to, promo: a.promotion ?? a.promo ?? null };
  const id = String(a.uci ?? a.id ?? '').trim().toLowerCase();
  let m = id.match(/^([a-z]\d{1,2})[-x:]?([a-z]\d{1,2})([qrbn])?$/);
  if (m) {
    const f = squareOf(m[1], rows, cols);
    const t = squareOf(m[2], rows, cols);
    if (f && t) return { from: f, to: t, promo: m[3] ?? null };
  }
  m = id.match(/^(\d{1,2})[,:](\d{1,2})\s*(?:->|-|>|\s)\s*(\d{1,2})[,:](\d{1,2})$/);
  if (m) {
    const f = squareOf([Number(m[1]), Number(m[2])], rows, cols);
    const t = squareOf([Number(m[3]), Number(m[4])], rows, cols);
    if (f && t) return { from: f, to: t, promo: null };
  }
  return null;
}

/** 坦克动作标签：up/down/left/right/fire/stay/turn-left/turn-right/forward/back */
export function tankTags(a) {
  const tags = new Set();
  if (!a) return tags;
  const parts = [a.id, a.label, a.move, a.dir, a.direction, a.type, a.kind]
    .filter((v) => typeof v === 'string').join(' ').toLowerCase();
  const words = new Set(parts.split(/[^a-z]+/).filter(Boolean));
  const has = (...ws) => ws.some((w) => words.has(w));
  const zh = (...cs) => cs.some((c) => parts.includes(c));
  if (a.fire === true || a.shoot === true) tags.add('fire');
  if (has('fire', 'shoot', 'attack') || zh('开火', '射击', '发射', '开炮')) tags.add('fire');
  const turn = has('turn', 'rotate') || zh('转向');
  if (zh('左转') || (turn && has('left', 'ccw'))) tags.add('turn-left');
  else if (zh('右转') || (turn && has('right', 'cw'))) tags.add('turn-right');
  else {
    if (has('up', 'north') || zh('向上', '上移', '北') || /(^|[^a-z])上($|[^a-z])/.test(parts)) tags.add('up');
    if (has('down', 'south') || zh('向下', '下移', '南') || /(^|[^a-z])下($|[^a-z])/.test(parts)) tags.add('down');
    if (has('left', 'west') || zh('向左', '左移', '西') || /(^|[^a-z])左($|[^a-z])/.test(parts)) tags.add('left');
    if (has('right', 'east') || zh('向右', '右移', '东') || /(^|[^a-z])右($|[^a-z])/.test(parts)) tags.add('right');
  }
  if (has('forward', 'advance', 'ahead') || zh('前进')) tags.add('forward');
  if (has('back', 'backward', 'reverse') || zh('后退')) tags.add('back');
  if (has('stay', 'wait', 'idle', 'noop', 'hold', 'none', 'pass', 'still') || zh('待命', '不动', '等待', '原地', '停止')) tags.add('stay');
  return tags;
}

export function pickTankAction(legal, want) {
  const wanted = [...want];
  let best = null;
  let bestExtra = Infinity;
  for (const a of Array.isArray(legal) ? legal : []) {
    const t = tankTags(a);
    if (!wanted.every((w) => t.has(w))) continue;
    const extra = t.size - wanted.length;
    if (extra < bestExtra) { best = a; bestExtra = extra; }
  }
  return best;
}

export function stayAction(legal) {
  return pickTankAction(legal, new Set(['stay']));
}

/** 手牌元素对应的动作（如打出某张牌）：匹配 tile/card/target 字段或 ID 后缀。 */
export function itemAction(legal, raw) {
  let key = null;
  if (typeof raw === 'string' || typeof raw === 'number') key = String(raw);
  else if (raw && typeof raw === 'object') key = raw.code ?? raw.id ?? null;
  if (key == null) return null;
  const k = String(key).toLowerCase();
  const cands = (Array.isArray(legal) ? legal : []).filter((a) => {
    const t = a.tile ?? a.card ?? a.target ?? a.item;
    if (t != null) {
      const tv = typeof t === 'object' ? (t.code ?? t.id) : t;
      if (String(tv).toLowerCase() === k) return true;
    }
    const id = String(a.id).toLowerCase();
    return id === k || id.endsWith(`:${k}`) || id.endsWith(`-${k}`) || id.endsWith(`_${k}`);
  });
  if (!cands.length) return null;
  return cands.find((a) => /discard|play|打|出/.test(`${a.id} ${a.label ?? ''} ${a.type ?? ''}`)) ?? cands[0];
}
