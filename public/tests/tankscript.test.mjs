import test from 'node:test';
import assert from 'node:assert/strict';
import { compileTankScript, toStrategyRules, describeRule, SAMPLE_SCRIPTS, SCRIPT_LIMITS } from '../js/tankscript.mjs';

test('首个验收句：前方阻挡则转向，可见对手且路径通畅则发射，否则巡逻', () => {
  const res = compileTankScript('前方阻挡则转向，可见对手且路径通畅则发射，否则巡逻');
  assert.ok(res.ok, JSON.stringify(res.errors));
  const [r1, r2] = res.program.rules;
  assert.deepEqual(r1.when, [{ signal: 'blocked_ahead', negate: false }]);
  assert.equal(r1.action, 'turn');
  assert.deepEqual(r2.when.map((w) => w.signal), ['enemy_visible', 'path_clear']);
  assert.equal(r2.action, 'fire');
  assert.equal(res.program.fallback, 'patrol');
  assert.ok(r1.priority > r2.priority);
  assert.equal(describeRule(r2), '可见对手 且 路径通畅 → 开火');
});

test('两份示例脚本都能编译且行为不同', () => {
  const a = compileTankScript(SAMPLE_SCRIPTS.patrol);
  const b = compileTankScript(SAMPLE_SCRIPTS.flanker);
  assert.ok(a.ok && b.ok);
  assert.equal(b.program.rules.length, 4);
  assert.equal(b.program.fallback, 'forward');
  assert.notDeepEqual(a.program, b.program);
});

test('未知条件与动作逐行报错，兜底只能一条', () => {
  const res = compileTankScript('如果 看天气 则 开火\n否则 飞行\n# 注释\n否则 巡逻\n否则 待命');
  assert.equal(res.ok, false);
  assert.ok(res.errors.some((e) => e.line === 1 && /看天气/.test(e.message)));
  assert.ok(res.errors.some((e) => e.line === 2 && /飞行/.test(e.message)));
  assert.ok(res.errors.some((e) => e.line === 5 && /只能有一条/.test(e.message)));
  assert.equal(res.program, null);
});

test('否定条件、英文别名与无法解析的子句', () => {
  const neg = compileTankScript('非 可见对手 则 巡逻\nif enemy_visible and path_clear then fire');
  assert.ok(neg.ok, JSON.stringify(neg.errors));
  assert.equal(neg.program.rules[0].when[0].negate, true);
  assert.equal(neg.program.rules[1].action, 'fire');
  assert.equal(neg.program.fallback, 'stay');
  const bad = compileTankScript('随便走走');
  assert.equal(bad.ok, false);
  assert.match(bad.errors[0].message, /条件 则 动作/);
});

test('长度上限与空脚本', () => {
  assert.equal(compileTankScript('a'.repeat(SCRIPT_LIMITS.chars + 1)).ok, false);
  assert.match(compileTankScript('# 只有注释').errors[0].message, /为空/);
});

test('转为策略规则使用 == 1 / 0', () => {
  const res = compileTankScript('非 前方阻挡 且 可见对手 则 开火');
  const rules = toStrategyRules(res.program);
  assert.deepEqual(rules[0].when, [{ signal: 'blocked_ahead', op: '==', value: 0 }, { signal: 'enemy_visible', op: '==', value: 1 }]);
});
