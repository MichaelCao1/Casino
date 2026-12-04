// 轻量 DOM 工具：元素构造、图标、分段选择、提示、下载。
const SVG_NS = 'http://www.w3.org/2000/svg';

function setProp(el, k, v) {
  if (k === 'class') {
    el.className = Array.isArray(v) ? v.filter(Boolean).join(' ') : String(v);
  } else if (k === 'style') {
    if (typeof v === 'string') el.setAttribute('style', v);
    else {
      for (const [sk, sv] of Object.entries(v)) {
        if (sv == null) continue;
        if (sk.startsWith('--')) el.style.setProperty(sk, String(sv));
        else el.style[sk] = sv;
      }
    }
  } else if (k.startsWith('on') && typeof v === 'function') {
    el.addEventListener(k.slice(2).toLowerCase(), v);
  } else if (k === 'checked' || k === 'selected' || k === 'indeterminate') {
    el[k] = Boolean(v);
  } else if (k === 'text') {
    el.textContent = String(v);
  } else {
    el.setAttribute(k, v === true ? '' : String(v));
  }
}

function appendChildren(el, children) {
  for (const c of children.flat(Infinity)) {
    if (c == null || c === false || c === true) continue;
    el.append(c instanceof Node ? c : String(c));
  }
}

/** 安全替换元素子节点：自动过滤 null / undefined / boolean，避免渲染字面量 "null"。 */
export function setChildren(el, ...children) {
  if (!el) return;
  const nodes = [];
  for (const c of children.flat(Infinity)) {
    if (c == null || c === false || c === true) continue;
    nodes.push(typeof Node !== 'undefined' && c instanceof Node ? c : String(c));
  }
  el.replaceChildren(...nodes);
}

/** 创建 HTML 元素。value 在子元素之后赋值，保证 select 生效。 */
export function h(tag, props, ...children) {
  const el = document.createElement(tag);
  let value;
  if (props) {
    for (const [k, v] of Object.entries(props)) {
      if (v == null || v === false) continue;
      if (k === 'value') { value = v; continue; }
      setProp(el, k, v);
    }
  }
  appendChildren(el, children);
  if (value !== undefined) el.value = value;
  return el;
}

/** 创建 SVG 元素 */
export function s(tag, props, ...children) {
  const el = document.createElementNS(SVG_NS, tag);
  if (props) {
    for (const [k, v] of Object.entries(props)) {
      if (v == null || v === false) continue;
      if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2).toLowerCase(), v);
      else if (k === 'class') el.setAttribute('class', Array.isArray(v) ? v.filter(Boolean).join(' ') : String(v));
      else el.setAttribute(k, v === true ? '' : String(v));
    }
  }
  for (const c of children.flat(Infinity)) {
    if (c == null || c === false || c === true) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return el;
}

const ICONS = {
  back: 'M15 18l-6-6 6-6',
  next: 'M9 6l6 6-6 6',
  play: 'M7 5l12 7-12 7z',
  pause: 'M8 5v14M16 5v14',
  step: 'M6 5l9 7-9 7zM18 5v14',
  refresh: 'M20 11a8 8 0 1 0-2.3 5.7M20 4v7h-7',
  download: 'M12 4v11m0 0l-5-5m5 5l5-5M5 20h14',
  upload: 'M12 16V5m0 0L7 10m5-5l5 5M5 20h14',
  trophy: 'M8 4h8v5a4 4 0 0 1-8 0zM8 6H5a3 3 0 0 0 3 4M16 6h3a3 3 0 0 1-3 4M12 13v4M8 20h8',
  chart: 'M4 20V4M4 20h16M8 16l4-5 3 3 5-7',
  copy: 'M9 9h10v10H9zM5 15V5h10',
  plus: 'M12 5v14M5 12h14',
  trash: 'M5 7h14M10 11v6M14 11v6M7 7l1 13h8l1-13M9 7V4h6v3',
  user: 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4 21a8 8 0 0 1 16 0',
  bot: 'M6 9h12v10H6zM12 5v4M9.5 13.5h.01M14.5 13.5h.01M3 13v3M21 13v3',
  check: 'M5 12l5 5 9-10',
  close: 'M6 6l12 12M18 6L6 18',
  replay: 'M4 12a8 8 0 1 0 2.3-5.7M4 4v5h5',
  undo: 'M9 14L4 9l5-5M4 9h10.5a5.5 5.5 0 0 1 0 11H11',
  flag: 'M5 21V4M5 4h11l-2 4 2 4H5',
  sound: 'M11 5L6 9H2v6h4l5 4V5zM15.5 8.5a5 5 0 0 1 0 7M19 5a9.5 9.5 0 0 1 0 14',
  mute: 'M11 5L6 9H2v6h4l5 4V5zM22 9l-6 6M16 9l6 6',
  sidebar: 'M4 5h16a1 1 0 0 1 1 1v12a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1zM15 5v14',
  sun: 'M12 4V2M12 22v-2M4.93 4.93L3.51 3.51M20.49 20.49l-1.42-1.42M4 12H2M22 12h-2M4.93 19.07l-1.42 1.42M20.49 3.51l-1.42 1.42M12 16a4 4 0 1 0 0-8 4 4 0 0 0 0 8z',
  moon: 'M20.5 14.5A8.5 8.5 0 0 1 9.5 3.5a8.5 8.5 0 1 0 11 11z',
  sliders: 'M4 21v-7M4 10V3M12 21v-9M12 8V3M20 21v-5M20 12V3M1 14h6M9 8h6M17 16h6',
  info: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 11v5M12 8h.01',
  clock: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 7v5l3 2',
  more: 'M5 12h.01M12 12h.01M19 12h.01',
};

export function icon(name, label) {
  return s('svg', {
    class: 'icon', viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor',
    'stroke-width': '1.75', 'stroke-linecap': 'round', 'stroke-linejoin': 'round',
    'aria-hidden': label ? null : 'true', role: label ? 'img' : null, 'aria-label': label || null, focusable: 'false',
  }, s('path', { d: ICONS[name] || ICONS.next }));
}

let segCounter = 0;
/** 分段单选控件（真实 radio，键盘方向键可切换） */
export function segmented({ name, legend, options, value, onChange, hideLegend = false, compact = false }) {
  const group = name || `seg-${++segCounter}`;
  return h('fieldset', { class: ['seg', compact && 'seg-compact'] },
    h('legend', { class: hideLegend ? 'sr-only' : 'seg-legend' }, legend),
    h('div', { class: 'seg-track' }, options.map((o) => h('label', { class: ['seg-opt', o.disabled && 'is-disabled'] },
      h('input', {
        type: 'radio', name: group, value: String(o.value), checked: String(o.value) === String(value),
        disabled: Boolean(o.disabled), onChange: () => onChange(o.value),
      }),
      h('span', null, o.label)))));
}

export function toast(message, kind = 'info', { timeout, action } = {}) {
  const host = document.getElementById('toasts');
  if (!host) return;
  const ms = timeout === undefined ? (kind === 'error' ? 5600 : 4000) : timeout;
  const item = h('div', { class: `toast toast-${kind}`, role: kind === 'error' ? 'alert' : 'status' },
    h('span', { class: 'toast-msg' }, message),
    action ? h('button', { type: 'button', class: 'link-btn', onClick: () => { action.run(); item.remove(); } }, action.label) : null,
    h('button', { type: 'button', class: 'toast-x', 'aria-label': '关闭提示', onClick: () => item.remove() }, icon('close')));
  host.append(item);
  while (host.childElementCount > 4) host.firstElementChild.remove();
  if (ms) setTimeout(() => item.remove(), ms);
}

export function fmtNum(n) {
  return typeof n === 'number' && Number.isFinite(n) ? n.toLocaleString('zh-CN') : '–';
}

export function fmtTime(ts) {
  if (!ts) return '';
  try {
    return new Date(ts).toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });
  } catch {
    return String(ts);
  }
}

export function shortHash(text, n = 10) {
  if (text == null) return '';
  const t = String(text);
  return t.length > n + 2 ? `${t.slice(0, n)}…` : t;
}

export function download(filename, text, type = 'application/json') {
  const blob = new Blob([text], { type: `${type};charset=utf-8` });
  const url = URL.createObjectURL(blob);
  const a = h('a', { href: url, download: filename });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    toast('已复制到剪贴板');
  } catch {
    toast('浏览器不允许写入剪贴板，请手动选择复制', 'error');
  }
}

export function errorPanel(err, { title = '出了点问题', retry, action } = {}) {
  const status = err && typeof err.status === 'number' ? err.status : null;
  return h('section', { class: 'panel panel-error', role: 'alert' },
    h('h2', { class: 'panel-h' }, title),
    h('p', null, (err && err.message) || String(err)),
    status === 401 || status === 403
      ? h('p', { class: 'muted' }, '对局令牌只保存在创建对局的浏览器中。换浏览器或清除站点数据后无法继续该局。')
      : null,
    h('div', { class: 'panel-actions' },
      retry ? h('button', { type: 'button', class: 'btn btn-primary', onClick: retry }, icon('refresh'), '重试') : null,
      action ? (action.href
        ? h('a', { class: 'btn btn-quiet', href: action.href }, action.label)
        : h('button', { type: 'button', class: 'btn btn-quiet', onClick: action.run }, action.label)) : null));
}

export function emptyState(title, body, action, { iconName = 'info', compact = false } = {}) {
  let cta = null;
  if (action) {
    cta = action.href
      ? h('a', { class: 'btn btn-primary empty-cta', href: action.href }, action.label)
      : h('button', { type: 'button', class: 'btn btn-primary empty-cta', onClick: action.run }, action.label);
  }
  return h('section', { class: ['panel', 'panel-empty', compact && 'panel-empty-compact'] },
    h('span', { class: 'empty-glyph', 'aria-hidden': 'true' }, icon(iconName)),
    h('h2', { class: 'empty-title' }, title),
    body ? h('p', { class: 'empty-body' }, body) : null,
    cta);
}

export function debounce(fn, ms = 200) {
  let t = null;
  return (...args) => {
    clearTimeout(t);
    t = setTimeout(() => fn(...args), ms);
  };
}

export function prefersReducedMotion() {
  return typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
}

export function isTypingTarget(target) {
  return Boolean(
    target && target.closest
    && target.closest('input:not([type="radio"]):not([type="checkbox"]):not([type="range"]):not([type="button"]):not([type="submit"]), textarea, select, [contenteditable="true"]'),
  );
}

/** 轻量无障碍二次确认弹窗（原生 dialog，退化为 confirm）。 */
export function confirmDialog({
  title = '请确认操作',
  message = '',
  confirmLabel = '确认',
  cancelLabel = '取消',
  danger = false,
} = {}) {
  if (typeof document === 'undefined') return Promise.resolve(false);
  return new Promise((resolve) => {
    const dlg = h('dialog', { class: 'arena-dialog', 'aria-labelledby': 'arena-dlg-title' });
    let settled = false;
    const done = (val) => {
      if (settled) return;
      settled = true;
      try { if (dlg.open) dlg.close(); } catch { /* ignore */ }
      dlg.remove();
      resolve(val);
    };
    const cancelBtn = h('button', { type: 'button', class: 'btn btn-quiet', onClick: () => done(false) }, cancelLabel);
    const okBtn = h('button', { type: 'button', class: ['btn', danger ? 'btn-danger-solid' : 'btn-primary'], onClick: () => done(true) }, confirmLabel);
    dlg.append(
      h('h2', { id: 'arena-dlg-title', class: 'arena-dialog-h' }, title),
      message ? h('p', { class: 'arena-dialog-msg' }, message) : null,
      h('div', { class: 'arena-dialog-actions' }, cancelBtn, okBtn),
    );
    dlg.addEventListener('cancel', (e) => { e.preventDefault(); done(false); });
    dlg.addEventListener('click', (e) => { if (e.target === dlg) done(false); });
    document.body.append(dlg);
    if (typeof dlg.showModal === 'function') {
      dlg.showModal();
      cancelBtn.focus();
    } else {
      dlg.remove();
      resolve(typeof globalThis.confirm === 'function' ? Boolean(globalThis.confirm(`${title}\n${message}`)) : true);
    }
  });
}
