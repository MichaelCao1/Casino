// 快照通用字段的读取（纯函数）：席位、观察者、事件、终局摘要。

export function num(v) {
  const n = typeof v === 'string' && v.trim() !== '' ? Number(v) : v;
  return typeof n === 'number' && Number.isFinite(n) ? n : null;
}

export function seatCountOf(snapshot) {
  const s = snapshot && snapshot.seats;
  if (Array.isArray(s)) return s.length;
  if (Number.isInteger(s)) return s;
  const p = snapshot && snapshot.view && snapshot.view.players;
  return Array.isArray(p) ? p.length : 0;
}

export function seatInfo(snapshot, i) {
  const s = snapshot && snapshot.seats;
  return Array.isArray(s) && s[i] && typeof s[i] === 'object' ? s[i] : null;
}

export function displaySeat(snapshot, index) {
  return snapshot?.seatNumberBase === 1 ? index + 1 : index;
}

/** 服务端决定观察席位；前端只读快照中的字段，PVE 缺省按合同视为 0 号位。 */
export function mySeatOf(snapshot) {
  if (!snapshot) return null;
  if (snapshot.developerSeat != null && Number.isInteger(snapshot.developerSeat)) return snapshot.developerSeat;
  if ('humanSeat' in snapshot) return Number.isInteger(snapshot.humanSeat) ? snapshot.humanSeat : null;
  for (const k of ['seat', 'you', 'viewer', 'mySeat']) {
    if (Number.isInteger(snapshot[k])) return snapshot[k];
  }
  if (snapshot.view && Number.isInteger(snapshot.view.seat)) return snapshot.view.seat;
  return snapshot.mode === 'pve' ? 0 : null;
}

export function seatName(snapshot, i, engineName, viewer = mySeatOf(snapshot)) {
  if (!Number.isInteger(i)) return '旁观';
  const info = seatInfo(snapshot, i);
  if (snapshot?.seatNumberBase !== 1 && engineName) return engineName;
  if (info && typeof info.name === 'string' && info.name) return info.name;
  if (engineName) return engineName;
  if (i === viewer) return '你';
  const kind = info && (info.kind ?? info.type);
  if (kind === 'human') return `玩家 ${i} 号`;
  if (snapshot && (snapshot.mode === 'pve' || snapshot.mode === 'bots' || kind === 'bot')) return `Bot ${i} 号`;
  return `${i} 号位`;
}

export function describeEvent(e, snapshot) {
  if (e == null) return '';
  if (typeof e === 'string') return e;
  if (typeof e !== 'object') return String(e);
  const text = e.text ?? e.summary ?? e.message ?? e.description;
  if (typeof text === 'string' && text) return text;
  const who = Number.isInteger(e.seat) ? seatName(snapshot, e.seat) : null;
  const what = e.label ?? e.actionLabel ?? e.action ?? e.type ?? e.kind ?? '';
  const extra = e.detail ?? e.amount ?? '';
  return [who, what, extra === '' ? '' : String(extra)].filter(Boolean).join(' · ') || JSON.stringify(e).slice(0, 80);
}

export function outcomeSummary(outcome, snapshot) {
  if (!outcome) return null;
  const winners = Array.isArray(outcome.winners) ? outcome.winners : [];
  const scores = Array.isArray(outcome.scores) ? outcome.scores : [];
  const me = mySeatOf(snapshot);
  const n = Math.max(seatCountOf(snapshot), scores.length, winners.length ? Math.max(...winners) + 1 : 0);
  const rows = [];
  for (let i = 0; i < n; i++) {
    rows.push({ seat: i, name: seatName(snapshot, i), score: num(scores[i]), winner: winners.includes(i) });
  }
  const draw = winners.length === 0;
  const youWon = me != null && winners.includes(me);
  let headline;
  if (draw) headline = '平局';
  else if (youWon) headline = winners.length > 1 ? '你与对手并列获胜' : '你赢了';
  else headline = `${winners.map((w) => seatName(snapshot, w)).join('、')} 获胜`;
  return { headline, reason: typeof outcome.reason === 'string' ? outcome.reason : '', rows, draw, youWon };
}

export function turnText(snapshot) {
  if (!snapshot) return '正在连接对局…';
  if (snapshot.outcome) {
    const o = outcomeSummary(snapshot.outcome, snapshot);
    return `对局结束：${o.headline}${o.reason ? `（${o.reason}）` : ''}`;
  }
  if (Array.isArray(snapshot.legal) && snapshot.legal.length) return `轮到你行动 · 共 ${snapshot.legal.length} 个合法动作`;
  if (Number.isInteger(snapshot.turn)) return `等待 ${seatName(snapshot, snapshot.turn)} 行动`;
  return '等待对局推进';
}
