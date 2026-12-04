const finite = Number.isFinite;
const probabilityMetric = /^(winProbability|win_probability|win-probability|winRate|equity|probability|win-rate|hand-equity|win_probability_estimate)$/i;

// Game adapters provide an information-set sampler independent of the real deck.
// Every legal action sees the same random scenarios. A union bound over all K
// estimates keeps the interval valid even after selecting the largest estimate.
export function compareScenarios({view,legal,budget,sample,score,metric='winProbability',version,
  range=[0,1],calibrated=false,confidence=0.95}) {
  const [low,high]=range;
  if (!Array.isArray(legal) || !legal.length || !Number.isSafeInteger(budget) || budget<1 || budget>65536 ||
      !finite(low) || !finite(high) || low>=high || !(confidence>0 && confidence<1)) throw RangeError('估值输入无效');
  const sums=new Map(legal.map(a=>[a.id,0]));
  if (sums.size!==legal.length) throw RangeError('候选动作重复');
  for (let i=0;i<budget;i++) {
    const scenario=sample(structuredClone(view),i);
    for (const a of legal) {
      const result=score(structuredClone(scenario),a.id);
      if (!finite(result) || result<low || result>high) throw RangeError('模拟的结果超出量纲范围');
      sums.set(a.id,sums.get(a.id)+result);
    }
  }
  const values=Object.fromEntries([...sums].map(([id,total])=>[id,total/budget]));
  const error=(high-low)*Math.sqrt(Math.log(2*sums.size/(1-confidence))/(2*budget));
  return {metric,version,samples:budget,calibrated,confidence,simultaneousIntervals:true,values,
    intervals:Object.fromEntries(Object.entries(values).map(([id,q])=>[id,[Math.max(low,q-error),Math.min(high,q+error)]]))};
}

function interval(value) {
  return Array.isArray(value) && value.length === 2 && value.every(finite) && value[0] <= value[1] ? value : null;
}

// Wilson bounds are appropriate for Bernoulli observations, not heuristic search scores.
function wilson(wins, count) {
  if (!count) return null;
  const z = 1.96;
  const p = wins / count;
  const denominator = 1 + z * z / count;
  const center = (p + z * z / (2 * count)) / denominator;
  const half = z * Math.sqrt(p * (1 - p) / count + z * z / (4 * count * count)) / denominator;
  return [Math.max(0, center - half), Math.min(1, center + half)];
}

export function assessDecision({ adapter, view, legal, action, seat, sequence, matchId, level = 1, strategy = null, budget = 128, issue = null }) {
  const actionId = typeof action === 'string' ? action : action?.id;
  const record = { matchId, sequence, seat, strategy, level, action: actionId, issue,
    metric: null, estimator: null, samples: 0, calibrated: false, loss: null, lossInterval: null,
    risk: 'unknown', reason: '缺少同一局面的可比估值', alternatives: [] };
  if (!Array.isArray(legal) || !legal.some(a => a.id === actionId)) return { ...record, issue: 'illegal', reason: '动作不在合法候选中' };
  if (issue) return { ...record, reason:'系统代选，单列运行事件' };
  if (typeof adapter?.evaluate !== 'function') return record;
  let evaluation;
  try {
    evaluation = adapter.evaluate(structuredClone(view), structuredClone(legal), budget);
  } catch {
    return { ...record, reason: '估值器未完成本次计算' };
  }
  if (!evaluation || typeof evaluation.metric !== 'string') return record;
  const {metric, values} = evaluation;
  const isProbability = probabilityMetric.test(metric);
  const samples = Number.isSafeInteger(evaluation.samples) && evaluation.samples >= 0 ? evaluation.samples : 0;
  Object.assign(record, { metric, estimator: evaluation.evaluatorVersion ?? evaluation.version ?? adapter.evaluatorVersion ?? null,
    samples, calibrated: evaluation.calibrated === true, probability: isProbability });
  if (adapter.id === 'holdem') record.forecast = equityForecast(evaluation, record.estimator);
  if (!values || !legal.every(a => Object.hasOwn(values, a.id) && finite(values[a.id]) &&
      (!isProbability || (values[a.id] >= 0 && values[a.id] <= 1)))) return record;
  const alternatives = legal.map(a => {
    let bounds = interval(evaluation.intervals?.[a.id]);
    if (bounds && (bounds[0] > values[a.id] || bounds[1] < values[a.id] || (isProbability && (bounds[0] < 0 || bounds[1] > 1)))) bounds = null;
    return { id: a.id, label: String(a.label ?? a.id), value: values[a.id], interval: bounds };
  }).sort((a, b) => b.value - a.value);
  const best = alternatives[0], selected = alternatives.find(a => a.id === actionId);
  const loss = best.value - selected.value;
  Object.assign(record, {
    alternatives,
    best: best.id,
    actionLabel: selected.label,
    bestLabel: best.label,
    selectedValue: selected.value,
    bestValue: best.value,
    loss,
    reason: '同一信息集中的相对估值',
  });
  // For risk, require simultaneous decision-level intervals from the evaluator.
  // Pointwise candidate intervals alone do not account for picking a maximum.
  if (alternatives.length === 1) record.lossInterval = [0, 0];
  else if (evaluation.simultaneousIntervals === true && selected.interval && alternatives.every(x => x.interval)) {
    const others = alternatives.filter(x => x.id !== actionId);
    record.lossInterval = [
      Math.max(0, ...others.map(x => x.interval[0] - selected.interval[1])),
      Math.max(0, ...others.map(x => x.interval[1] - selected.interval[0]))];
  }
  if (samples < 32) record.reason = '样本量不足';
  else if (!record.calibrated) record.reason = '估值尚未校准';
  else if (!isProbability) record.reason = '按分值度量，不换算为胜率';
  else if (!record.lossInterval || record.lossInterval[1] - record.lossInterval[0] > 0.20) record.reason = '不确定区间过宽或缺失';
  else record.risk = record.lossInterval[0] >= 0.10 ? 'high' : record.lossInterval[0] >= 0.03 ? 'moderate' : 'low';
  return record;
}

export function chanceImpact({ before, after, seat, sequence, matchId, event }) {
  const usable = before && after && before.metric === after.metric && before.version === after.version &&
    finite(before.value) && finite(after.value);
  return { kind: 'chance', matchId, seat, sequence, event, metric: usable ? before.metric : null,
    delta: usable ? after.value - before.value : null, samples: usable ? Math.min(before.samples ?? 0, after.samples ?? 0) : 0,
    before: usable ? before.value : null, after: usable ? after.value : null,
    calibrated: Boolean(usable && before.calibrated === true && after.calibrated === true), decisionLoss: null };
}

function equityForecast(evaluation, version) {
  const p=evaluation?.handEquity;
  if (!finite(p) || p<0 || p>1 || !Number.isSafeInteger(evaluation.samples) || evaluation.samples<1) return null;
  return {metric:'showdown_share',version,value:p,samples:evaluation.samples,calibrated:evaluation.equityCalibrated===true,
    interval:interval(evaluation.equityInterval)};
}

// Use the same actor, seat, pot and opponent set before/after. Only public
// board cards enter the counterfactual view. Never pass the showdown view
// itself to the evaluator; it may expose players' revealed hole cards.
export function assessReveal({adapter,beforeView,afterView,decision,seat,sequence,matchId,budget=128}) {
  if (adapter.id!=='holdem' || typeof adapter.evaluate!=='function' || !decision?.forecast ||
      beforeView?.seat!==seat || afterView?.seat!==seat || decision.seat!==seat) return null;
  const from=beforeView.board, to=afterView.board;
  if (!Array.isArray(from) || !Array.isArray(to) || ![3,4,5].includes(to.length) ||
      from.length>=to.length || from.some((card,i)=>card!==to[i])) return null;
  if (afterView.table?.players?.find(p=>p.seat===seat)?.folded) return null;
  const counterfactual=structuredClone(beforeView);
  counterfactual.board=[...to];
  counterfactual.street=({3:'flop',4:'turn',5:'river'})[to.length];
  if (counterfactual.table) counterfactual.table.street=counterfactual.street;
  let evaluation;
  try { evaluation=adapter.evaluate(counterfactual,[],budget); } catch { return null; }
  const forecast=equityForecast(evaluation,evaluation?.evaluatorVersion ?? evaluation?.version ?? adapter.evaluatorVersion ?? null);
  if (!forecast || !decision.forecast.version || forecast.version!==decision.forecast.version) return null;
  return chanceImpact({before:decision.forecast,after:forecast,seat,sequence,matchId,event:'公共牌 '+from.length+' → '+to.length+' 张'});
}

export function summarizeDecisions(records, { seat, strategy, viewerSeat = null, finished = false, chanceEvents = [] } = {}) {
  const visible = row => (finished || viewerSeat === null || row.seat === viewerSeat) &&
    (seat === undefined || row.seat === seat) && (strategy === undefined || row.strategy === strategy);
  const decisions = records.filter(visible).map(stored => {
    const row = stored.issue ? {...stored,loss:null,lossInterval:null,risk:'unknown'} : stored;
    const {replaySubstep,...publicRow}=row;
    const projection = finished && viewerSeat===row.seat && Number.isSafeInteger(replaySubstep) && replaySubstep>=0 ? row : publicRow;
    if (viewerSeat === row.seat) return structuredClone(projection);
    if (!finished) return { matchId:row.matchId,sequence:row.sequence,seat:row.seat,issue:null,loss:null,
      risk:'unknown',reason:'该席估值在赛后开放',alternatives:[] };
    const { action, actionLabel, alternatives, best, bestLabel, ...summary } = projection;
    return { ...summary, alternatives: [] };
  });
  // Probabilities and engine-specific score scales must never share a ranking.
  const comparable = decisions.filter(row => !row.issue && finite(row.loss));
  const replayPoint = r => ({replaySequence:r.replaySequence ?? r.sequence-1,
    ...(r.replaySubstep===undefined ? {} : {replaySubstep:r.replaySubstep})});
  const groups = new Map();
  for (const row of comparable) {
    const key = JSON.stringify([row.metric, row.estimator, row.calibrated]);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(row);
  }
  const ranking = [...groups.values()].flatMap(rows => rows.sort((a, b) => b.loss - a.loss || a.sequence - b.sequence)
    .map((r, i) => ({ matchId: r.matchId, seat: r.seat, sequence: r.sequence, metric: r.metric, estimator: r.estimator, calibrated: r.calibrated,
      ...(r.actionLabel !== undefined ? { actionLabel: r.actionLabel, bestLabel: r.bestLabel } : {}),
      rank: i + 1, loss: r.loss, risk: r.risk, reason: r.reason, ...replayPoint(r) })));
  const curve = comparable.map(r => ({ seat: r.seat, sequence: r.sequence, metric: r.metric,
    selected: r.selectedValue, best: r.bestValue, calibrated: r.calibrated, ...replayPoint(r) }));
  return { decisions, ranking, curve, chanceEvents: chanceEvents.filter(r => visible(r) && (finished || viewerSeat === r.seat)).map(r => ({
    kind:'chance', seat:r.seat, sequence:r.sequence, matchId:r.matchId, metric:r.metric, delta:r.delta, calibrated:r.calibrated, samples:r.samples,
    before:r.before,after:r.after,decisionLoss:null
  })) };
}

export function empiricalStats(records, { game, rule, player, strategy, seat, from, to, opponents } = {}) {
  const groups = new Map(), seen = new Set();
  const opponentsKey = list => JSON.stringify([...(list ?? [])].sort());
  const lower = from == null ? -Infinity : Date.parse(from);
  const upper = to == null ? Infinity : Date.parse(to);
  if (Number.isNaN(lower) || Number.isNaN(upper) || lower > upper) throw RangeError('历史统计窗口无效');
  for (const r of records) {
    const at = Date.parse(r.at);
    if ((from != null || to != null) && (!finite(at) || at < lower || at > upper)) continue;
    if (!['win','draw','loss'].includes(r.result) || (game !== undefined && r.game !== game) ||
        (rule !== undefined && r.rule !== rule) || (player !== undefined && r.player !== player) ||
        (strategy !== undefined && r.strategy !== strategy) || (seat !== undefined && r.seat !== seat) ||
        (opponents && opponentsKey(opponents) !== opponentsKey(r.opponents))) continue;
    const id = JSON.stringify([r.matchId, r.seat]);
    if (seen.has(id)) continue;
    seen.add(id);
    const key = JSON.stringify([r.game,r.rule,r.player,r.strategy,r.seat,opponentsKey(r.opponents)]);
    if (!groups.has(key)) groups.set(key, { game:r.game, rule:r.rule, player:r.player, strategy:r.strategy, seat:r.seat,
      opponents:[...(r.opponents ?? [])].sort(), wins:0, draws:0, losses:0, ranks:{}, samples:0 });
    const group = groups.get(key);
    group[{win:'wins',draw:'draws',loss:'losses'}[r.result]]++;
    group.samples++;
    if (Number.isInteger(r.rank) && r.rank > 0) group.ranks[r.rank] = (group.ranks[r.rank] ?? 0) + 1;
  }
  return { from:from ?? null, to:to ?? null, groups:[...groups.values()].map(g => ({ ...g, winRate:g.wins / g.samples, interval:wilson(g.wins,g.samples) })) };
}
