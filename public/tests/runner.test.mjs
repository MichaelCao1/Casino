import test from 'node:test';
import assert from 'node:assert/strict';
import { createRunner, playToEnd } from '../js/runner.mjs';
import { ApiError } from '../js/api.mjs';

const noSleep = async () => {};

function scripted(snaps, start = 0) {
  let cur = start;
  const calls = [];
  const api = {
    getMatch: async () => { calls.push(['get']); return snaps[cur]; },
    step: async (id, token, p) => { calls.push(['step', p]); assert.equal(p.sequence, snaps[cur].sequence); cur++; return snaps[cur]; },
    act: async (id, token, p) => { calls.push(['act', p]); cur++; return snaps[cur]; },
  };
  return { api, calls, get cur() { return cur; } };
}

const S = (sequence, extra = {}) => ({ id: 'm', game: 'holdem', mode: 'pve', seats: 3, sequence, legal: [], turn: 1, outcome: null, history: [], view: {}, ...extra });

test('自定义摆墩经真人十三水入口提交，其他牌桌保留原合法动作约束', async () => {
  const action = 'set:AS,KH,QD|JC,TS,9H,8D,7C|6S,5H,4D,3C,2S';
  for (const game of ['holdem', 'chinese-poker']) {
    const initial = S(2, { game, turn: 0, legal: [{ id: 'preset' }] });
    const sc = scripted([initial, S(3, { game, outcome: { winners: [0] } })]);
    const runner = createRunner({ initial, api: sc.api, id: 'm', token: 't', sleep: noSleep });
    assert.equal(await runner.act(action), false);
    assert.equal(await runner.act(action, { arrangement: true }), game === 'chinese-poker');
    assert.equal(sc.calls.filter(([kind]) => kind === 'act').length, game === 'chinese-poker' ? 1 : 0);
  }
});

test('PVE 自动推进 Bot 回合直到轮到真人，再提交动作到终局', async () => {
  const snaps = [
    S(0, { turn: 1 }),
    S(1, { turn: 2 }),
    S(2, { turn: 0, legal: [{ id: 'fold', label: '弃牌' }, { id: 'call', label: '跟注' }] }),
    S(3, { turn: null, outcome: { winners: [0], scores: [10, -5, -5], reason: '摊牌' } }),
  ];
  const sc = scripted(snaps);
  const seen = [];
  const r = createRunner({ api: sc.api, id: 'm', token: 't', delay: () => 0, sleep: noSleep, onSnapshot: (s) => seen.push(s.sequence) });
  await r.start();
  assert.equal(r.snapshot.sequence, 2, '停在真人回合');
  assert.equal(sc.calls.filter((c) => c[0] === 'step').length, 2);
  assert.equal(await r.act('nope'), false, '非法动作不提交');
  assert.equal(await r.act('call'), true);
  await r.kick();
  assert.ok(r.snapshot.outcome);
  const actCall = sc.calls.find((c) => c[0] === 'act');
  assert.equal(actCall[1].action, 'call');
  assert.equal(actCall[1].sequence, 2);
  assert.ok(actCall[1].key);
  assert.deepEqual(seen, [0, 1, 2, 3]);
});

test('网络失败时用同一幂等 key 重试动作', async () => {
  const keys = [];
  let first = true;
  const api = {
    getMatch: async () => S(5, { turn: 0, legal: [{ id: 'check' }] }),
    act: async (id, token, p) => {
      keys.push(p.key);
      if (first) { first = false; throw new ApiError(0, 'offline', null); }
      return S(6, { outcome: { winners: [], scores: [0, 0, 0], reason: '平局' } });
    },
    step: async () => { throw new Error('不应调用'); },
  };
  let n = 0;
  const r = createRunner({ api, id: 'm', token: 't', sleep: noSleep, delay: () => 0, keyFn: () => `key-${++n}` });
  await r.start();
  assert.equal(await r.act('check'), true);
  assert.deepEqual(keys, ['key-1', 'key-1']);
  assert.equal(r.snapshot.sequence, 6);
});

test('409 冲突时重新拉取快照并通知', async () => {
  let gets = 0;
  const errors = [];
  const api = {
    getMatch: async () => { gets++; return gets === 1 ? S(0) : S(4, { turn: 0, legal: [{ id: 'a' }] }); },
    step: async () => { throw new ApiError(409, 'conflict', null); },
    act: async () => S(5),
  };
  const r = createRunner({ api, id: 'm', token: 't', sleep: noSleep, delay: () => 0, onError: (e) => errors.push(e.status) });
  await r.start();
  assert.equal(r.snapshot.sequence, 4);
  assert.deepEqual(errors, [409]);
  assert.equal(gets, 2);
});

test('非 409 错误停止自动推进且不死循环', async () => {
  let steps = 0;
  const errors = [];
  const api = {
    getMatch: async () => S(0),
    step: async () => { steps++; throw new ApiError(401, 'no', null); },
    act: async () => S(1),
  };
  const r = createRunner({ api, id: 'm', token: 't', sleep: noSleep, delay: () => 0, onError: (e) => errors.push(e.status) });
  await r.start();
  assert.equal(steps, 1);
  assert.deepEqual(errors, [401]);
});

test('暂停时不自动推进，stepOnce 单步', async () => {
  const snaps = [S(0, { mode: 'bots' }), S(1, { mode: 'bots' }), S(2, { mode: 'bots' })];
  const sc = scripted(snaps);
  const r = createRunner({ api: sc.api, id: 'm', token: 't', sleep: noSleep, delay: () => 0, autoplay: () => false });
  await r.start();
  assert.equal(r.snapshot.sequence, 0);
  await r.stepOnce();
  assert.equal(r.snapshot.sequence, 1);
});

test('initial 快照可直接使用，不额外请求', async () => {
  const sc = scripted([S(0, { legal: [{ id: 'x' }], turn: 0 })]);
  const r = createRunner({ api: sc.api, id: 'm', token: 't', sleep: noSleep, initial: S(0, { legal: [{ id: 'x' }], turn: 0 }) });
  await r.start();
  assert.equal(sc.calls.length, 0);
});

test('playToEnd 推进全 Bot 对局并返回 outcome；等待真人时报错', async () => {
  const snaps = [S(0, { mode: 'bots' }), S(1, { mode: 'bots' }), S(2, { mode: 'bots', outcome: { winners: [1], scores: [0, 1], reason: '五连' } })];
  const sc = scripted(snaps);
  const out = await playToEnd(sc.api, 'm', 't', { sleep: noSleep });
  assert.deepEqual(out.winners, [1]);

  const stuck = scripted([S(0, { legal: [{ id: 'a' }], turn: 0 })]);
  await assert.rejects(playToEnd(stuck.api, 'm', 't', { sleep: noSleep }), /真人/);
});
