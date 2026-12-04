import assert from "node:assert/strict";
import test from "node:test";
import { chooseBotAction, parseBotProfile } from "../../src/platform/bot.mjs";

const contract = { game: "fixture", signals: ["visible.score"], actions: ["advance", "wait"] };
const condition = { signal: "visible.score", op: "gte", value: 3 };
const base = {
  version: 1, name: " 示例 ", game: "fixture", intelligence: 5, fallback: "wait",
  rules: [{ when: condition, action: "advance" }],
};
const parse = (overrides = {}) => parseBotProfile(JSON.stringify({ ...base, ...overrides }), contract);

test("resolves declared tactics to currently legal IDs with exact-ID precedence", () => {
  const profile = parse();
  const choices = [
    { id:"layout/0", type:"wait" },
    { id:"layout/1", tags:["advance", "wait"] },
    { id:"layout/2", tag:"advance" },
  ];
  assert.equal(chooseBotAction(profile,{"visible.score":4},choices),"layout/1");
  assert.equal(chooseBotAction(profile,{},choices),"layout/0");
  assert.equal(chooseBotAction(profile,{"visible.score":4},[...choices,{id:"advance"}]),"advance");
  assert.equal(chooseBotAction(profile,{},[{id:"first"},{id:"p/7/7",action:"wait"}]),"p/7/7");
  assert.equal(chooseBotAction(profile,{"visible.score":4},[{id:"first"},{id:"second",tags:["other"]}]),"first");
});

test("loads UTF-8 bytes, evaluates thresholds and respects adapter legality", () => {
  const profile = parseBotProfile(Buffer.from(JSON.stringify(base)), contract);
  assert.equal(profile.name, "示例");
  assert.deepEqual(parseBotProfile("\uFEFF" + JSON.stringify(base), contract), profile);
  assert.ok(Object.isFrozen(profile.rules[0].when));
  assert.equal(chooseBotAction(profile, { "visible.score": 3 }, ["wait", "advance"]), "advance");
  assert.equal(chooseBotAction(profile, { "visible.score": 2 }, ["advance", "wait"]), "wait");
  assert.equal(chooseBotAction(profile, { "visible.score": 3 }, ["wait"]), "wait");
  assert.equal(chooseBotAction(profile, {}, ["advance"]), "advance");
  assert.equal(chooseBotAction(profile, {}, []), null);
});

test("accepts plugin action records and returns IDs for selected and fallback moves", () => {
  const legal = [{ id: "wait", label: "等候" }, { id: "advance", label: "前进" }];
  assert.equal(chooseBotAction(parse(), { "visible.score": 3 }, legal), "advance");
  assert.equal(chooseBotAction(parse(), {}, legal), "wait");
  assert.equal(chooseBotAction(parse(), {}, legal.slice(1)), "advance");
  assert.throws(() => chooseBotAction(parse(), {}, [{ label: "missing ID" }]));
});

test("only finite own observation values qualify; intelligence bounds the number of checks", () => {
  const rules = [
    ...Array(8).fill({ when: { ...condition, value: 100 }, action: "advance" }),
    { when: condition, action: "advance" },
  ];
  const actions = ["advance", "wait"];
  const observations = { "visible.score": 3 };
  assert.equal(chooseBotAction(parse({ intelligence: 1, rules }), observations, actions), "wait");
  assert.equal(chooseBotAction(parse({ intelligence: 2, rules }), observations, actions), "advance");
  assert.equal(chooseBotAction(parse(), Object.create(observations), actions), "wait");
  assert.equal(chooseBotAction(parse(), { "visible.score": Infinity }, actions), "wait");
});

test("rejects oversize, malformed or incompatible strategy files before execution", () => {
  assert.throws(() => parseBotProfile(Buffer.alloc(32769), contract), RangeError);
  assert.throws(() => parseBotProfile("牌".repeat(12000), contract), RangeError);
  assert.throws(() => parseBotProfile(Buffer.from([0xff]), contract));
  assert.throws(() => parseBotProfile("{", contract));
  assert.throws(() => parseBotProfile('{"__proto__":{"polluted":1}}', contract));
  for (const invalid of [
    { version: 2 }, { name: "" }, { game: "other" }, { intelligence: 1.2 }, { intelligence: 11 },
    { fallback: "undefined-action" }, { code: "ignored" }, { rules: Array(65).fill(base.rules[0]) },
    { rules: [{ when: { ...condition, signal: "opponent.hidden" }, action: "advance" }] },
    { rules: [{ when: { ...condition, op: "evaluate" }, action: "advance" }] },
    { rules: [{ when: { ...condition, value: null }, action: "advance" }] },
    { rules: [{ when: condition, action: "undefined-action" }] },
  ]) assert.throws(() => parse(invalid));
});
