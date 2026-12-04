import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeDecisions, normalizeRanking, sortByLoss, formatLoss, riskLabel, normalizeEvents, eventIndexFor, seriesBySeat, historicalRows } from '../js/models/analysis.mjs';

test('历史统计按席位下的实际同组样本显示，零胜率和无样本彼此独立', () => {
  const history = historicalRows({ historical: [
    { seat: 0, strategy: 'human', groups: [
      { samples: 4, wins: 1, draws: 2, losses: 1, winRate: 0.25, interval: [0.04, 0.71] },
      { samples: 3, wins: 0, draws: 1, losses: 2, winRate: 0, interval: [0, 0.56] }] },
    { seat: 1, groups: [] }] });
  assert.deepEqual(history.map(h => [h.seat, h.available, h.samples, h.winRate]), [
    [0, true, 4, 0.25], [0, true, 3, 0], [1, false, null, null]]);
  assert.deepEqual(history[0].wilson, [0.04, 0.71]);
});

test('已知夹具：62% 与 48% 选后者，损失 14 个百分点', () => {
  const [d] = normalizeDecisions({
    decisions: [{ seat: 0, sequence: 5, action: 'b', values: { a: 0.62, b: 0.48 }, metric: 'win_prob', samples: 400, lossInterval: [0.11, 0.17], calibrated: true }],
  });
  assert.equal(d.best, 'a');
  assert.equal(d.lossPoints, 14);
  assert.equal(d.unit, '个百分点');
  assert.equal(formatLoss(d), '14.0 个百分点');
  assert.equal(d.uncertain, false);
  assert.equal(riskLabel(d), '高风险');
  assert.equal(d.value, 0.48);
});

test('样本不足、未校准或区间过宽时标记不确定且不评级', () => {
  const list = normalizeDecisions({
    decisions: [
      { seat: 0, action: 'b', values: { a: 0.62, b: 0.48 }, metric: 'win_prob', samples: 10, calibrated: true },
      { seat: 1, action: 'b', values: { a: 0.62, b: 0.48 }, metric: 'win_prob', samples: 500, calibrated: false },
      { seat: 1, action: 'b', values: { a: 0.62, b: 0.48 }, metric: 'win_prob', samples: 500, calibrated: true, interval: [0.2, 0.7] },
    ],
  });
  assert.equal(list[0].lowSample, true);
  assert.ok(list.every((d) => d.uncertain));
  assert.deepEqual(list.map(riskLabel), ['样本不足，不评级', '未校准，不评级', '区间过宽，不评级']);
});

test('发牌冲击单列，不计入决策损失；非胜率指标不换算', () => {
  const [d, e] = normalizeDecisions({
    calibrated: true,
    decisions: [
      { seat: 0, action: 'call', values: [{ id: 'call', label: '跟注', value: 0.55 }, { id: 'fold', label: '弃牌', value: 0.5 }], metric: 'equity', samples: 200, chance: -0.3 },
      { seat: 1, action: 'x', best: 'y', loss: 2.5, metric: 'score', samples: 200 },
    ],
  });
  assert.equal(d.loss, 0);
  assert.equal(d.chance, -0.3);
  assert.equal(d.chosenLabel, '跟注');
  assert.equal(e.prob, false);
  assert.equal(e.lossPoints, 2.5);
  assert.equal(riskLabel(e), '非概率量纲，不评级');
});

test('损失榜排序与回放定位', () => {
  const list = normalizeDecisions({
    decisions: [
      { seat: 0, sequence: 1, action: 'a', values: { a: 0.5, b: 0.55 }, metric: 'win', samples: 99, calibrated: true },
      { seat: 0, sequence: 3, action: 'a', values: { a: 0.3, b: 0.6 }, metric: 'win', samples: 99, calibrated: true },
      { seat: 1, sequence: 9, action: 'a', values: { a: 0.7 }, metric: 'win', samples: 99, calibrated: true },
    ],
  });
  const ranked = sortByLoss(list);
  assert.deepEqual(ranked.map((d) => d.sequence), [3, 1, 9]);
  const events = normalizeEvents({ initial: { board: [] }, events: [{ sequence: 1, text: '下注' }, { sequence: 2, text: '跟注前' }, { sequence: 3, seat: 0, action: 'call', view: { board: [1] } }, 'raw'] }, { mode: 'pve', humanSeat: 0, seats: 2 });
  assert.equal(events.length, 5);
  assert.deepEqual(events[0].view, { board: [] });
  assert.match(events[3].label, /call/);
  assert.deepEqual(events[3].view, { board: [1] });
  assert.equal(events[4].label, 'raw');
  assert.equal(eventIndexFor(ranked[0], events), 2);
  assert.equal(eventIndexFor(ranked[0], events, { after: true }), 3);
  assert.equal(eventIndexFor(ranked[2], events), -1);
  const series = seriesBySeat(list);
  assert.equal(series.get(0).length, 2);
});

test('授权响应可按子步 0 定位行动前后，公共榜单由公开帧定位', () => {
  const row = { seat: 2, sequence: 1, replaySequence: 1, replaySubstep: 0, action: 'pass', alternatives: [
    { id: 'pass', value: 0.48 }, { id: 'pon', value: 0.62 }
  ], metric: 'win_prob', calibrated: true, samples: 128, lossInterval: [0.12, 0.16] };
  const response = { decisions: [row], ranking: [{ seat: 2, sequence: 1, replaySequence: 1, replaySubstep: 0, loss: 0.14 }] };
  const [ranked] = normalizeRanking(response, normalizeDecisions(response));
  assert.equal(ranked.chosenLabel, 'pass');
  assert.equal(ranked.samples, 128);
  assert.equal(riskLabel(ranked), '高风险');
  const event = { sequence: 1, view: { public: true }, privateResponses: [
    { sequence: 1, seat: 2, substep: 0, label: '过', before: { before: true }, view: { after: true } }] };
  const frames = normalizeEvents({ initial: {}, events: [event] }, {});
  assert.deepEqual(frames[eventIndexFor(ranked, frames)].view, { before: true });
  assert.deepEqual(frames[eventIndexFor(ranked, frames, { after: true })].view, { after: true });
  assert.deepEqual(frames[eventIndexFor({ replaySequence: 1 }, frames)].view, { public: true });
  assert.equal(eventIndexFor(ranked, normalizeEvents({ events: [{ sequence: 1, view: {} }] }, {})), -1);
});
