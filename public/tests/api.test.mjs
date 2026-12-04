import test from 'node:test';
import assert from 'node:assert/strict';
import { createApi, ApiError, newKey } from '../js/api.mjs';

function fakeFetch(responses) {
  const calls = [];
  const fn = async (url, init) => {
    calls.push({ url, init });
    const r = responses.shift();
    if (r instanceof Error) throw r;
    return { ok: r.status < 400, status: r.status, text: async () => (r.body === undefined ? '' : typeof r.body === 'string' ? r.body : JSON.stringify(r.body)) };
  };
  fn.calls = calls;
  return fn;
}

test('createMatch 以 JSON 提交合同字段且不带令牌', async () => {
  const f = fakeFetch([{ status: 200, body: { id: 'm1', token: 't1', sequence: 0 } }]);
  const api = createApi({ fetchImpl: f });
  const body = { game: 'holdem', seats: 6, mode: 'pve', level: 3, profiles: { 1: '{"format":"arena-strategy"}' } };
  const res = await api.createMatch(body);
  assert.equal(res.id, 'm1');
  const { url, init } = f.calls[0];
  assert.equal(url, '/api/matches');
  assert.equal(init.method, 'POST');
  assert.equal(init.headers['Content-Type'], 'application/json');
  assert.equal(init.headers.Authorization, undefined);
  assert.deepEqual(JSON.parse(init.body), body);
});

test('act / step 携带 Bearer 令牌、sequence 与幂等 key，ID 做 URL 编码', async () => {
  const f = fakeFetch([{ status: 200, body: { sequence: 2 } }, { status: 200, body: { sequence: 3 } }]);
  const api = createApi({ fetchImpl: f });
  await api.act('m/1', 'tok', { action: 'call', sequence: 1, key: 'k1' });
  await api.step('m/1', 'tok', { sequence: 2, key: 'k2' });
  assert.equal(f.calls[0].url, '/api/matches/m%2F1/actions');
  assert.equal(f.calls[0].init.headers.Authorization, 'Bearer tok');
  assert.deepEqual(JSON.parse(f.calls[0].init.body), { action: 'call', sequence: 1, key: 'k1' });
  assert.equal(f.calls[1].url, '/api/matches/m%2F1/step');
  assert.deepEqual(JSON.parse(f.calls[1].init.body), { sequence: 2, key: 'k2' });
});

test('analysis 与 replay 使用 GET 并带令牌', async () => {
  const f = fakeFetch([{ status: 200, body: { decisions: [] } }, { status: 200, body: { events: [] } }]);
  const api = createApi({ fetchImpl: f });
  await api.analysis('m1', 'tok');
  await api.replay('m1', 'tok');
  assert.equal(f.calls[0].url, '/api/matches/m1/analysis');
  assert.equal(f.calls[0].init.method, 'GET');
  assert.equal(f.calls[1].url, '/api/matches/m1/replay');
  assert.equal(f.calls[1].init.headers.Authorization, 'Bearer tok');
});

test('HTTP 错误映射为 ApiError，保留状态码与服务端说明', async () => {
  const f = fakeFetch([{ status: 409, body: { error: 'stale sequence' } }, { status: 403, body: { error: { message: 'seat mismatch' } } }, { status: 400, body: 'oops' }]);
  const api = createApi({ fetchImpl: f });
  await assert.rejects(api.getMatch('m1', 't'), (e) => e instanceof ApiError && e.status === 409 && /状态冲突/.test(e.message) && /stale sequence/.test(e.message));
  await assert.rejects(api.getMatch('m1', 't'), (e) => e.status === 403 && /seat mismatch/.test(e.message));
  await assert.rejects(api.getMatch('m1', 't'), (e) => e.status === 400 && e.body.raw === 'oops');
});

test('网络失败映射为状态 0', async () => {
  const api = createApi({ fetchImpl: fakeFetch([new TypeError('fetch failed')]) });
  await assert.rejects(api.catalog(), (e) => e instanceof ApiError && e.status === 0 && /npm start/.test(e.message));
});

test('newKey 每次不同', () => {
  const keys = new Set(Array.from({ length: 50 }, () => newKey()));
  assert.equal(keys.size, 50);
});
