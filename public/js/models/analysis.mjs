// 赛后分析与回放数据归一化（纯函数）。
// 决策损失 = 同一时刻、同一行动者视角、同一预算下最佳合法动作的 Q 减去实选动作的 Q。
// 只有“概率量纲且已校准”时才换算为百分点；其余一律按引擎单位原样显示，不做强风险评级。
// 回放帧：第 0 帧是 replay.initial（开局），第 k 帧是应用第 k 个事件之后的局面。
// 榜单 replaySequence 指向“应用该动作之前”的帧（= sequence - 1），sequence 指向动作之后的帧。
import { num, describeEvent } from './common.mjs';

const PROB_WORDS = /prob|win|equity|胜率|概率|赢率|share|份额/i;
export const RISK_RULES = Object.freeze({ minSamples: 32, maxWidth: 0.2, high: 0.1, medium: 0.03 });
export const UNIT_TEXT = Object.freeze({
  hand: '手牌估值单位',
  hands: '手牌估值单位',
  counterfactual: '反事实估值单位',
  chips: '筹码',
  points: '分',
  score: '分',
  engine: '引擎单位',
  heuristic: '搜索启发分',
});

function round1(x) {
  return Math.round(x * 10) / 10;
}

export function isProbabilityMetric(metric, unit) {
  const m = typeof metric === 'string' ? metric : '';
  const u = typeof unit === 'string' ? unit : '';
  if (/counterfactual|hand|chip|score|point|heuristic/i.test(u)) return false;
  return PROB_WORDS.test(m) || /prob|percent|百分/i.test(u);
}

function normValues(raw) {
  if (!raw) return [];
  if (Array.isArray(raw)) {
    return raw.filter((x) => x && typeof x === 'object').map((x) => ({
      id: x.id ?? x.action,
      label: x.label ?? x.id ?? x.action,
      value: num(x.value ?? x.q ?? x.Q ?? x.score ?? x.estimate ?? x.mean),
      lower: num(x.lower ?? x.low ?? (Array.isArray(x.interval) ? x.interval[0] : null)),
      upper: num(x.upper ?? x.high ?? (Array.isArray(x.interval) ? x.interval[1] : null)),
    })).filter((x) => x.id != null && x.value != null);
  }
  if (typeof raw === 'object') {
    return Object.entries(raw).map(([id, v]) => (v && typeof v === 'object'
      ? { id, label: v.label ?? id, value: num(v.value ?? v.q ?? v.estimate ?? v.mean), lower: num(v.lower), upper: num(v.upper) }
      : { id, label: id, value: num(v), lower: null, upper: null })).filter((x) => x.value != null);
  }
  return [];
}

function labelFor(values, id) {
  if (id == null) return '';
  const v = values.find((x) => x.id === id);
  return v ? String(v.label) : String(id);
}

function intervalOf(d, lossRaw) {
  const cands = [d.lossInterval, d.interval, d.ci, lossRaw && typeof lossRaw === 'object' ? lossRaw.interval : null];
  for (const c of cands) {
    if (Array.isArray(c) && c.length === 2 && num(c[0]) != null && num(c[1]) != null) return [num(c[0]), num(c[1])];
    if (c && typeof c === 'object' && num(c.lower ?? c.low) != null && num(c.upper ?? c.high) != null) return [num(c.lower ?? c.low), num(c.upper ?? c.high)];
  }
  if (lossRaw && typeof lossRaw === 'object') {
    const lo = num(lossRaw.lower ?? lossRaw.low ?? lossRaw.min);
    const hi = num(lossRaw.upper ?? lossRaw.high ?? lossRaw.max);
    if (lo != null && hi != null) return [lo, hi];
  }
  const lo = num(d.lossLower ?? d.lower);
  const hi = num(d.lossUpper ?? d.upper);
  return lo != null && hi != null ? [lo, hi] : null;
}

export function unitText(d) {
  if (d.prob) return '个百分点';
  const u = typeof d.unitRaw === 'string' && d.unitRaw ? d.unitRaw : null;
  const base = u ? (UNIT_TEXT[u] || u) : '引擎单位';
  return base;
}

export function normalizeDecision(d, i, a = {}) {
  const values = normValues(d.values ?? d.q ?? d.Q ?? d.candidates ?? d.alternatives ?? d.estimates);
  const chosen = d.action ?? d.chosen ?? d.actual ?? null;
  let best = d.best ?? d.bestAction ?? null;
  if (best && typeof best === 'object') best = best.id ?? best.action ?? null;
  if (best == null && values.length) best = values.reduce((x, y) => (y.value > x.value ? y : x)).id;
  const vChosen = values.find((x) => x.id === chosen)?.value ?? num(d.selectedValue ?? d.chosenValue ?? d.value);
  const vBest = values.find((x) => x.id === best)?.value ?? num(d.bestValue);
  const lossRaw = d.loss;
  let loss = typeof lossRaw === 'object' && lossRaw ? num(lossRaw.estimate ?? lossRaw.value ?? lossRaw.mean ?? lossRaw.point) : num(lossRaw);
  if (loss == null && vBest != null && vChosen != null) loss = vBest - vChosen;
  const metric = typeof (d.metric ?? a.metric) === 'string' ? (d.metric ?? a.metric) : '';
  const unitRaw = d.unit ?? d.scale ?? (lossRaw && typeof lossRaw === 'object' ? lossRaw.unit : null) ?? a.unit ?? null;
  const calibrated = d.calibrated === true || (d.calibrated == null && a.calibrated === true);
  const probMetric = isProbabilityMetric(metric, unitRaw);
  const prob = probMetric && calibrated;
  const samples = num(d.samples ?? d.n ?? d.sampleCount);
  const interval = intervalOf(d, lossRaw);
  const width = interval ? Math.abs(interval[1] - interval[0]) : null;
  const lowSample = d.lowSample === true || d.sufficient === false || (samples != null && samples < RISK_RULES.minSamples);
  const wide = width != null && probMetric && width > RISK_RULES.maxWidth;
  const sequence = Number.isInteger(d.sequence) ? d.sequence : Number.isInteger(d.seq) ? d.seq : null;
  const replaySequence = Number.isInteger(d.replaySequence) ? d.replaySequence : sequence != null ? sequence - 1 : null;
  const issue = typeof d.issue === 'string' ? d.issue : null;
  const out = {
    index: i,
    seat: Number.isInteger(d.seat) ? d.seat : null,
    sequence,
    replaySequence,
    replaySubstep: Number.isSafeInteger(d.replaySubstep) && d.replaySubstep >= 0 ? d.replaySubstep : null,
    strategy: typeof d.strategy === 'string' ? d.strategy : null,
    chosen,
    chosenLabel: String(d.actionLabel ?? d.label ?? d.chosenLabel ?? labelFor(values, chosen)),
    best,
    bestLabel: String(d.bestLabel ?? labelFor(values, best)),
    loss,
    lossPoints: loss == null ? null : round1(prob ? loss * 100 : loss),
    metric,
    unitRaw,
    prob,
    probMetric,
    samples,
    calibrated,
    lowSample,
    interval,
    uncertain: !calibrated || lowSample || wide || (probMetric && (!interval || samples == null)) || loss == null,
    risk: typeof d.risk === 'string' ? d.risk : d.risk && typeof d.risk === 'object' ? (d.risk.level ?? null) : null,
    riskNote: d.risk && typeof d.risk === 'object' && typeof d.risk.reason === 'string' ? d.risk.reason : null,
    target: d.target ?? d.objective ?? a.target ?? null,
    estimator: d.estimator ?? d.evaluator ?? d.estimatorVersion ?? null,
    chance: num(d.chance ?? d.chanceImpact ?? d.dealImpact),
    value: vChosen,
    values,
    illegal: Boolean(d.illegal) || issue === 'illegal',
    timeout: Boolean(d.timeout) || issue === 'timeout',
    fallback: issue === 'bot-fallback',
    issue,
    note: typeof (d.note ?? d.reason) === 'string' ? (d.note ?? d.reason) : null,
    observation: d.observation ?? d.view ?? null,
  };
  out.unit = unitText(out);
  return out;
}

export function normalizeDecisions(analysis) {
  const a = analysis && typeof analysis === 'object' ? analysis : {};
  const list = Array.isArray(a.decisions) ? a.decisions : [];
  return list.filter((d) => d && typeof d === 'object').map((d, i) => normalizeDecision(d, i, a));
}

function isLossEntry(x) {
  return x && typeof x === 'object' && (x.loss !== undefined || x.replaySequence !== undefined || x.sequence !== undefined || x.values !== undefined);
}

/** 服务端返回的损失榜（ranking）优先；与 decisions 按 sequence+seat 对齐补全字段。缺失时按损失本地排序。 */
export function normalizeRanking(analysis, decisions) {
  const a = analysis && typeof analysis === 'object' ? analysis : {};
  const raw = Array.isArray(a.ranking) ? a.ranking : null;
  if (!raw || !raw.length || !raw.every(isLossEntry)) return sortByLoss(decisions);
  return raw.map((r, i) => {
    const own = normalizeDecision(r, i, a);
    const match = decisions.find((d) => d.sequence != null && d.sequence === own.sequence &&
      d.replaySubstep === own.replaySubstep && (own.seat == null || d.seat === own.seat));
    if (!match) return own;
    // The authority projects fewer fields in ranking than in decisions. Only
    // fields actually present in the ranking may override the detailed row.
    const detail = a.decisions?.find(d => d && d.sequence === match.sequence && d.seat === match.seat &&
      (d.replaySubstep ?? null) === match.replaySubstep);
    return detail ? normalizeDecision({ ...detail, ...r }, match.index, a) : own;
  });
}

/** 服务端名次（非损失榜）：[{seat, rank, score}] 或座位数组。 */
export function placementRanking(analysis) {
  const a = analysis && typeof analysis === 'object' ? analysis : {};
  const raw = a.placements ?? a.standings ?? (Array.isArray(a.ranking) && !a.ranking.every(isLossEntry) ? a.ranking : null);
  return Array.isArray(raw) ? raw : [];
}

export function sortByLoss(decisions) {
  return decisions.filter((d) => d.loss != null).slice().sort((a, b) => (b.loss - a.loss) || (a.index - b.index));
}

export function formatValue(v, d) {
  if (v == null) return '–';
  if (d && d.prob) return `${(v * 100).toFixed(1)}%`;
  return (Math.round(v * 1000) / 1000).toLocaleString('zh-CN');
}

export function formatLoss(d) {
  if (!d || d.lossPoints == null) return '–';
  return `${d.lossPoints.toFixed(d.prob ? 1 : Math.abs(d.lossPoints) < 10 ? 2 : 1)} ${d.unit}`;
}

const RISK_TEXT = { high: '高风险', moderate: '中风险', medium: '中风险', low: '低风险', none: '未评级', unknown: '未评级' };

/** 风险评级：显示约定见 events/README（概率量纲、已校准、≥32 样本、区间宽 ≤20 个百分点；下界 ≥10 高、≥3 中）。 */
export function riskLabel(d) {
  if (!d || d.loss == null) return '无估值';
  if (d.risk) return RISK_TEXT[d.risk] || String(d.risk);
  if (!d.probMetric) return '非概率量纲，不评级';
  if (!d.calibrated) return '未校准，不评级';
  if (d.samples == null || d.samples < RISK_RULES.minSamples) return '样本不足，不评级';
  if (!d.interval || Math.abs(d.interval[1] - d.interval[0]) > RISK_RULES.maxWidth) return '区间过宽，不评级';
  const lower = Math.min(d.interval[0], d.interval[1]);
  if (lower >= RISK_RULES.high) return '高风险';
  if (lower >= RISK_RULES.medium) return '中风险';
  return '低风险';
}

export function seriesBySeat(decisions) {
  const map = new Map();
  for (const d of decisions) {
    if (d.value == null) continue;
    const key = d.seat ?? -1;
    if (!map.has(key)) map.set(key, []);
    map.get(key).push({ x: d.sequence ?? d.index, y: d.value, d });
  }
  return map;
}

/** 发牌冲击等可单独归因的随机转移，单列展示，不计入决策损失。 */
export function normalizeChance(analysis) {
  const a = analysis && typeof analysis === 'object' ? analysis : {};
  const raw = a.chance ?? a.chanceEvents ?? a.chanceImpacts ?? a.reveals ?? [];
  return (Array.isArray(raw) ? raw : []).filter((x) => x && typeof x === 'object').map((x, i) => {
    const unitRaw = x.unit ?? null;
    const calibrated = x.calibrated === true;
    const prob = isProbabilityMetric(x.metric, unitRaw) && calibrated;
    const delta = num(x.delta ?? x.impact ?? x.change ?? x.value);
    return {
      index: i,
      sequence: Number.isInteger(x.sequence) ? x.sequence : null,
      seat: Number.isInteger(x.seat) ? x.seat : null,
      delta,
      prob,
      unit: prob ? '个百分点' : (unitRaw ? (UNIT_TEXT[unitRaw] || unitRaw) : '引擎单位'),
      label: typeof x.label === 'string' ? x.label : typeof x.street === 'string' ? x.street : '公共牌揭示',
      samples: num(x.samples),
    };
  });
}

export function formatChance(c) {
  if (c.delta == null) return '未知';
  const v = c.prob ? (c.delta * 100).toFixed(1) : (Math.round(c.delta * 1000) / 1000).toString();
  return `${c.delta > 0 ? '+' : ''}${v} ${c.unit}`;
}

/** 把一次或多次 /replay 的结果归一为帧：第 0 帧为开局，之后每个事件一帧。 */
export function normalizeEvents(replay, snapshot) {
  const r = replay && typeof replay === 'object' && !Array.isArray(replay) ? replay : { events: Array.isArray(replay) ? replay : [] };
  const list = Array.isArray(r.events) ? r.events : [];
  const frames = [{
    index: 0,
    sequence: 0,
    seat: null,
    initial: true,
    label: '开局',
    view: r.initial && typeof r.initial === 'object' ? r.initial : null,
    raw: null,
  }];
  list.forEach((e, i) => {
    const o = e && typeof e === 'object' ? e : { text: String(e) };
    const sequence = Number.isInteger(o.sequence) ? o.sequence : i + 1;
    // Only a post-match, seat-authorized server response contains these frames.
    for (const step of o.privateResponses ?? []) {
      if (step.sequence !== sequence || !Number.isSafeInteger(step.substep) || step.substep < 0) continue;
      for (const [phase, view] of [['before', step.before], ['after', step.view]]) {
        if (!view) continue;
        frames.push({ index: frames.length, sequence, substep: step.substep, phase, seat: step.seat,
          label: (step.label ?? step.action) + (phase === 'before' ? ' · 行动前' : ' · 行动后'),
          action: step.action, view, initial: false, raw: null });
      }
    }
    frames.push({
      index: frames.length,
      sequence: Number.isInteger(o.sequence) ? o.sequence : i + 1,
      seat: Number.isInteger(o.seat) ? o.seat : null,
      initial: false,
      label: describeEvent(o, snapshot),
      action: o.action ?? null,
      view: o.view ?? (o.snapshot && o.snapshot.view) ?? o.observation ?? null,
      outcome: o.outcome ?? null,
      raw: o,
    });
  });
  return frames;
}

/** 损失榜条目跳转到“行动前”的帧（replaySequence）；after=true 时跳到行动后的帧（sequence）。 */
export function eventIndexFor(d, frames, { after = false } = {}) {
  if (!d || !frames.length) return -1;
  if (Number.isSafeInteger(d.replaySubstep)) {
    return frames.findIndex(f => f.sequence === d.replaySequence && f.substep === d.replaySubstep &&
      f.phase === (after ? 'after' : 'before'));
  }
  const target = after ? d.sequence : d.replaySequence;
  if (target != null) {
    const i = frames.findIndex((f) => f.sequence === target && f.substep == null);
    if (i >= 0) return i;
  }
  return -1;
}

/** 历史实绩：服务端 empiricalStats 的每席结果。 */
export function historicalRows(analysis) {
  const a = analysis && typeof analysis === 'object' ? analysis : {};
  const list = Array.isArray(a.historical) ? a.historical : [];
  const records = list.filter(x => x && typeof x === 'object').flatMap(seat => {
    if (!Array.isArray(seat.groups)) return [seat];
    return seat.groups.length ? seat.groups.map(group => ({ ...seat, ...group })) : [{ ...seat, available: false }];
  });
  return records.map((x) => {
    const n = num(x.samples ?? x.n ?? x.count ?? x.games);
    const wins = num(x.wins ?? x.win);
    const draws = num(x.draws ?? x.draw);
    const losses = num(x.losses ?? x.loss);
    const wilson = Array.isArray(x.wilson) ? x.wilson : Array.isArray(x.interval) ? x.interval : x.wilson && typeof x.wilson === 'object' ? [x.wilson.lower, x.wilson.upper] : null;
    return {
      seat: Number.isInteger(x.seat) ? x.seat : null,
      strategy: typeof x.strategy === 'string' ? x.strategy : null,
      available: x.available !== false && n != null && n > 0,
      samples: n, wins, draws, losses,
      winRate: num(x.winRate) ?? (n > 0 && wins != null ? wins / n : null),
      opponents: Array.isArray(x.opponents) ? x.opponents : [],
      ranks: x.ranks ?? x.rankDistribution ?? null,
      wilson: wilson && wilson.length === 2 && num(wilson[0]) != null ? [num(wilson[0]), num(wilson[1])] : null,
    };
  });
}

export function windowText(analysis) {
  const a = analysis && typeof analysis === 'object' ? analysis : {};
  const parts = [];
  const w = a.window ?? a.observation?.window ?? null;
  if (w && typeof w === 'object') {
    const from = w.from ?? w.start ?? w.since;
    const to = w.to ?? w.end ?? w.until;
    if (from != null || to != null) parts.push(`决策窗口 ${from ?? '开局'} 至 ${to ?? '当前'}`);
    if (w.unit) parts.push(`单位 ${UNIT_TEXT[w.unit] || w.unit}`);
    if (w.size != null) parts.push(`${w.size} 步`);
  } else if (typeof w === 'string') parts.push(w);
  const obs = a.observation;
  if (obs && typeof obs === 'object') {
    if (Number.isInteger(obs.seat)) parts.push(`观测席位 ${obs.seat} 号`);
    if (typeof obs.scope === 'string') parts.push(obs.scope);
    if (obs.finished === false) parts.push('对局进行中');
  } else if (typeof obs === 'string') parts.push(obs);
  const hw = a.historicalWindow;
  if (hw && typeof hw === 'object') {
    parts.push(`历史统计自 ${String(hw.from ?? '').slice(0, 10)}${hw.scope ? ` · ${hw.scope}` : ''}`);
  }
  return parts;
}
