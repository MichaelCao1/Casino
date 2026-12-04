import test from 'node:test';
import assert from 'node:assert/strict';
import { templateFor, parseProfileText, validateProfile, canonicalJSON, contentHash, createLibrary, locateJsonError, lineOfPath, LIMITS } from '../js/strategy.mjs';
import { createStore, memoryStorage } from '../js/store.mjs';
import { createApi } from '../js/api.mjs';

const game = { id: 'gomoku', title: '五子棋', botContract: {
  game: 'gomoku', signals: ['centerDistance', 'nearStone'], actions: ['center', 'block', 'attack']
} };

test('目录合同中的动作与信号生成可验证的普通和复合模板', () => {
  const doc = templateFor(game);
  const imported = parseProfileText('\uFEFF' + JSON.stringify(doc), game);
  assert.ok(imported.ok, JSON.stringify(imported.errors));
  assert.equal(imported.value.game, game.id);
  assert.ok(doc.rules.some(r => r.when.all?.length === 2));
  assert.ok(doc.rules.every(r => game.botContract.actions.includes(r.action)));
});

test('JSON 错误给出行列，字段错误定位到对应输入行', () => {
  const broken = parseProfileText('{\n  "name":\n}', game);
  assert.equal(broken.ok, false);
  assert.equal(broken.errors[0].line, 3);
  assert.equal(broken.errors[0].column, 1);
  assert.equal(locateJsonError('{"a":[1,2,]}'), 10);
  const doc = templateFor(game);
  doc.eval = 'ignored';
  doc.rules[0].when.op = '=~';
  doc.rules[1].action = 'unknown';
  const source = JSON.stringify(doc, null, 2);
  const invalid = parseProfileText(source, game);
  const paths = invalid.errors.map(e => e.path);
  for (const path of ['eval', 'rules[0].when.op', 'rules[1].action']) assert.ok(paths.includes(path));
  assert.equal(invalid.errors.find(e => e.path === 'eval').line, source.split('\n').findIndex(x => x.includes('"eval"')) + 1);
  assert.equal(lineOfPath(source, 'name'), source.split('\n').findIndex(x => x.includes('"name"')) + 1);
});

test('不兼容的旧版棋类模板回退到当前动作和信号词表', () => {
  const chess = { id: 'chess', botContract: { game: 'chess', signals: ['inCheck'], actions: ['evade', 'tactical'],
    template: { rules: [{ when: [{ signal: 'inCheck', op: '>=', value: 1 }], action: 'evade' }], level: 3 } } };
  const current = templateFor(chess);
  assert.deepEqual(validateProfile(current, chess), []);
  assert.equal(current.rules[0].when.signal, 'inCheck');
});

test('浏览器对齐权威文件大小、格式、姓名、规则与复合条件边界', () => {
  const doc = templateFor(game);
  assert.equal(LIMITS.bytes, 32768);
  assert.equal(parseProfileText(' '.repeat(LIMITS.bytes + 1), game).ok, false);
  const invalid = (patch, path) => assert.ok(validateProfile({ ...doc, ...patch }, game).some(e => e.path === path), path);
  invalid({ game: 'chess' }, 'game');
  invalid({ version: 2 }, 'version');
  invalid({ name: '棋'.repeat(65) }, 'name');
  invalid({ intelligence: 11 }, 'intelligence');
  invalid({ script: 'unspecified' }, 'script');
  invalid({ rules: Array(65).fill(doc.rules[0]) }, 'rules');
  invalid({ rules: [{ when: { all: Array(5).fill(doc.rules[0].when) }, action: 'center' }] }, 'rules[0].when.all');
});

test('文字编译和验证分别走真实客户端的公开 POST 契约', async () => {
  const calls = [];
  const api = createApi({ fetchImpl: async (url, options) => {
    calls.push({ url, method: options.method, body: JSON.parse(options.body) });
    return new Response(JSON.stringify({ ok: true }), { status: 200 });
  }});
  const doc = templateFor(game);
  const source = { game: game.id, name: '居中', text: '否则 居中' };
  await api.botCompile(source);
  await api.botValidate({ game: game.id, profile: doc });
  assert.deepEqual(calls.map(x => [x.url, x.method]), [['/api/bots/compile', 'POST'], ['/api/bots/validate', 'POST']]);
  assert.deepEqual(calls[0].body, source);
  assert.deepEqual(calls[1].body.profile, doc);
});

test('内容哈希与键顺序无关，策略库在刷新后可恢复旧版与导出', async () => {
  assert.equal(await contentHash({ a: 1, b: [2] }), await contentHash({ b: [2], a: 1 }));
  assert.equal(canonicalJSON({ b: 1, a: undefined, c: { z: 1, y: 2 } }), '{"b":1,"c":{"y":2,"z":1}}');
  const store = createStore(memoryStorage());
  const lib = createLibrary(store);
  const doc = { ...templateFor(game), name: '居中', intelligence: 3 };
  const id = 'gomoku:居中';
  assert.equal((await lib.save(doc)).version.version, 1);
  assert.equal((await lib.save({ ...doc })).duplicate, true);
  assert.equal((await lib.save({ ...doc, intelligence: 8 })).version.version, 2);
  const restored = createLibrary(store);
  assert.equal(restored.activeDoc(id).intelligence, 8);
  assert.equal(restored.restore(id, 1), true);
  assert.deepEqual(restored.profile(id), doc);
  assert.equal(restored.restore(id, 9), false);
  restored.remove(id);
  assert.equal(restored.find(id), null);
});
