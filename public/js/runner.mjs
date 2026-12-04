// 对局推进器（纯逻辑，可注入 api/sleep 以便测试）。
// PVE：非真人行动时自动 POST step，直到轮到玩家（legal 非空）或终局。
// 每个意图只生成一次幂等 key，网络失败时用同一 key 重试；409 时重新拉取快照。
import { newKey } from './api.mjs';

const defaultSleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export function createRunner(opts) {
  const {
    api, id, token,
    onSnapshot = () => {},
    onError = () => {},
    onBusy = () => {},
    delay = () => 300,
    sleep = defaultSleep,
    autoplay = () => true,
    keyFn = newKey,
    maxSteps = Infinity,
    initial = null,
  } = opts;

  let snap = initial && typeof initial === 'object' && 'sequence' in initial ? initial : null;
  let alive = true;
  let loopPromise = null;
  let pending = false;
  let steps = 0;

  const humanCanAct = (s) => Boolean(s && !s.outcome && Array.isArray(s.legal) && s.legal.length > 0);

  function accept(next) {
    if (next && typeof next === 'object' && 'sequence' in next) {
      snap = next;
      if (alive) onSnapshot(snap);
      return true;
    }
    return false;
  }

  async function refresh() {
    const next = await api.getMatch(id, token);
    if (!accept(next)) throw new Error('服务返回的对局快照格式不正确');
    return snap;
  }

  async function send(kind, payload) {
    for (let attempt = 0; ; attempt++) {
      try {
        return kind === 'act' ? await api.act(id, token, payload) : await api.step(id, token, payload);
      } catch (err) {
        if (err && err.status === 0 && attempt < 2 && alive) {
          await sleep(300 * (attempt + 1));
          continue;
        }
        throw err;
      }
    }
  }

  async function recover(err) {
    if (err && err.status === 409) {
      try { await refresh(); } catch (e2) { onError(e2); return; }
    }
    onError(err);
  }

  async function stepInternal(showBusy) {
    if (!snap || snap.outcome || humanCanAct(snap) || pending) return { ok: false, skip: true };
    pending = true;
    if (showBusy) onBusy(true);
    let next = null;
    try {
      next = await send('step', { sequence: snap.sequence, key: keyFn() });
      steps++;
    } catch (err) {
      pending = false;
      if (showBusy) onBusy(false);
      await recover(err);
      return { ok: false, err };
    }
    pending = false;
    if (showBusy) onBusy(false);
    if (!accept(next)) await refresh();
    return { ok: true };
  }

  async function loop() {
    let failures = 0;
    while (alive) {
      if (!snap) await refresh();
      if (snap.outcome || humanCanAct(snap) || !autoplay(snap) || steps >= maxSteps) return;
      await sleep(Math.max(0, delay(snap) || 0));
      if (!alive || pending || !autoplay(snap) || humanCanAct(snap) || snap.outcome) return;
      const r = await stepInternal(false);
      if (r.ok) { failures = 0; continue; }
      if (r.skip) return;
      if (!(r.err && r.err.status === 409)) return;
      failures++;
      if (failures >= 4) return;
      await sleep(Math.min(1500, 150 * failures));
    }
  }

  function kick() {
    if (!alive) return Promise.resolve();
    if (!loopPromise) {
      loopPromise = loop()
        .catch((err) => onError(err))
        .finally(() => { loopPromise = null; });
    }
    return loopPromise;
  }

  async function act(actionId, { arrangement = false, customAction = false } = {}) {
    if (!snap || pending || !humanCanAct(snap)) return false;
    // The table editor submits a canonical 3/5/5 arrangement. The authority
    // validates card ownership, uniqueness, lane sizes, phase and seat.
    const custom = (arrangement && snap.game === 'chinese-poker'
      && typeof actionId === 'string' && actionId.length <= 64 && actionId.startsWith('set:'))
      || (customAction && typeof actionId === 'string' && actionId.length > 0 && actionId.length <= 128);
    if (!custom && !snap.legal.some((a) => a && a.id === actionId)) {
      onError(new Error('该动作当前不合法，已忽略'));
      return false;
    }
    pending = true;
    onBusy(true);
    let next = null;
    try {
      next = await send('act', { action: actionId, sequence: snap.sequence, key: keyFn() });
    } catch (err) {
      pending = false;
      onBusy(false);
      await recover(err);
      kick();
      return false;
    }
    // 必须在 accept(next) 之前解除 busy，避免连续轮到真人时把舞台交互按钮渲染成 disabled 死锁。
    pending = false;
    onBusy(false);
    if (!accept(next)) await refresh();
    kick();
    return true;
  }

  async function undo() {
    if (!snap || pending || !api.undoMatch) return false;
    pending = true;
    onBusy(true);
    let next = null;
    try {
      next = await api.undoMatch(id, token, { sequence: snap.sequence, key: keyFn() });
    } catch (err) {
      pending = false;
      onBusy(false);
      await recover(err);
      return false;
    }
    pending = false;
    onBusy(false);
    if (!accept(next)) await refresh();
    kick();
    return true;
  }

  return {
    async start() {
      if (snap) onSnapshot(snap);
      else await refresh();
      return kick();
    },
    kick,
    act,
    undo,
    stepOnce: () => stepInternal(true),
    refresh,
    stop() { alive = false; },
    get snapshot() { return snap; },
    get busy() { return pending; },
    get steps() { return steps; },
  };
}

function flatten(v, path, out, depth) {
  if (depth > 7 || out.size > 4000) return;
  if (Array.isArray(v)) {
    v.forEach((x, i) => flatten(x, `${path}[${i}]`, out, depth + 1));
    if (!v.length) out.set(path, '[]');
  } else if (v && typeof v === 'object') {
    const keys = Object.keys(v);
    for (const k of keys) flatten(v[k], path ? `${path}.${k}` : k, out, depth + 1);
    if (!keys.length) out.set(path, '{}');
  } else {
    out.set(path, v === undefined ? 'undefined' : JSON.stringify(v));
  }
}

/** 两个公开视图的字段级差异（用于说明一次 Bot 行动改变了什么）。 */
export function viewDiff(before, after, limit = 6) {
  const a = new Map();
  const b = new Map();
  flatten(before, '', a, 0);
  flatten(after, '', b, 0);
  const changes = [];
  for (const [k, v] of b) if (a.get(k) !== v) changes.push(`${k}: ${a.has(k) ? a.get(k) : '–'} → ${v}`);
  for (const k of a.keys()) if (!b.has(k)) changes.push(`${k}: ${a.get(k)} → –`);
  return { total: changes.length, items: changes.slice(0, limit) };
}

/**
 * 策略对照预演：同一游戏、同一座位配置开两局 PVE（真人席自动选第一个合法动作），
 * 一局在 botSeat 绑定 profile，另一局使用默认 Bot；记录 botSeat 前 botMoves 次行动对公开视图的改变。
 * 确定性规则下两局初始局面相同，差异只能来自策略。
 */
export async function profileTrial(api, {
  game, seats, profile, botSeat = 0, humanSeat, level = 5, botMoves = 3, maxIterations = 80, keyFn = newKey, onProgress = () => {},
}) {
  const human = Number.isInteger(humanSeat) ? humanSeat : seats - 1;
  async function run(withProfile) {
    const body = { game, seats, mode: 'pve', humanSeat: human, level };
    if (withProfile) body.profiles = { [String(botSeat)]: profile };
    let s = await api.createMatch(body);
    const { id, token } = s;
    if (!id || !token) throw new Error('服务端未返回对局凭据');
    const moves = [];
    for (let i = 0; i < maxIterations && !s.outcome && moves.length < botMoves; i++) {
      if (Array.isArray(s.legal) && s.legal.length) {
        const first = s.legal[0];
        s = await api.act(id, token, { action: typeof first === 'string' ? first : first.id, sequence: s.sequence, key: keyFn() });
      } else if (Number.isInteger(s.turn)) {
        const turn = s.turn;
        const before = s.view;
        s = await api.step(id, token, { sequence: s.sequence, key: keyFn() });
        if (turn === botSeat) {
          const lastEv = Array.isArray(s.history) && s.history.length ? s.history[s.history.length - 1] : null;
          const rawLbl = lastEv && typeof lastEv.label === 'string' ? lastEv.label : null;
          const actionLabel = rawLbl && !/^座位 \d+ 已行动$/.test(rawLbl)
            ? rawLbl
            : (lastEv && typeof lastEv.action === 'string' ? lastEv.action : null);
          moves.push({ sequence: s.sequence, actionLabel, change: viewDiff(before, s.view) });
        }
      } else break;
      onProgress({ withProfile, sequence: s.sequence });
    }
    return { id, token, body, moves, outcome: s.outcome || null };
  }
  const withProfile = await run(true);
  const baseline = await run(false);
  const n = Math.min(withProfile.moves.length, baseline.moves.length);
  let firstDiff = -1;
  for (let i = 0; i < n; i++) {
    if (JSON.stringify(withProfile.moves[i].change.items) !== JSON.stringify(baseline.moves[i].change.items)) { firstDiff = i; break; }
  }
  return { withProfile, baseline, compared: n, firstDiff, changed: firstDiff >= 0 };
}

/** 全 Bot 对局一路推进到终局，用于赛事。返回 outcome；被要求停止时返回 null。 */
export async function playToEnd(api, id, token, { shouldStop = () => false, onSnapshot = () => {}, maxSteps = 20000, sleep } = {}) {
  let lastErr = null;
  const runner = createRunner({
    api, id, token,
    delay: () => 0,
    sleep: sleep || ((ms) => new Promise((r) => setTimeout(r, ms))),
    autoplay: () => !shouldStop(),
    onSnapshot,
    onError: (e) => { lastErr = e; },
    maxSteps,
  });
  await runner.start();
  const s = runner.snapshot;
  if (s && s.outcome) return s.outcome;
  if (shouldStop()) return null;
  if (s && Array.isArray(s.legal) && s.legal.length) throw new Error('该对局在等待真人输入，无法自动推进');
  if (runner.steps >= maxSteps) throw new Error(`已推进 ${maxSteps} 步仍未终局`);
  throw lastErr || new Error('对局未能推进到终局');
}
