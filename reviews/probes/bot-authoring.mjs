import assert from "node:assert/strict";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import test from "node:test";

const root = resolve(process.argv[2] ?? ".");
const moduleURL = name => pathToFileURL(resolve(root, "src", name)).href;
const { compileStrategy } = await import(moduleURL("bot-authoring/index.mjs"));
const { chooseBotAction, parseBotProfile } = await import(moduleURL("platform/bot.mjs"));
const catalog = {
  game: "tanks",
  signals: ["blocked", "targetClear"],
  signalLabels: { blocked: "前方阻挡", targetClear: "可见对手且路径通畅" },
  actions: ["turn", "fire", "patrol"],
  actionLabels: { turn: "转向", fire: "发射", patrol: "巡逻" },
};
const text = "如果前方阻挡，则转向；如果可见对手且路径通畅，则发射；否则巡逻";
const compile = (game, source = text) => compileStrategy({ game, text: source }, catalog);

test("confirmed draft survives JSON transfer and retains three tactic branches", () => {
  const draft = compile("tanks");
  assert.equal(draft.ready, true);
  const imported = parseBotProfile(JSON.stringify(draft.profile), catalog);
  const legal = catalog.actions.map(id => ({ id, label: catalog.actionLabels[id] }));
  const observations = [{ blocked: 1, targetClear: 1 }, { blocked: 0, targetClear: 1 }, { blocked: 0, targetClear: 0 }];
  assert.deepEqual(observations.map(view => chooseBotAction(imported, view, legal)), ["turn", "fire", "patrol"]);
});

test("authoring under an explicitly bound game rejects a mismatched draft", () => {
  const draft = compile("chess");
  assert.equal(draft.ready, false);
  assert.equal(draft.profile, null);
  assert.ok(draft.diagnostics.length > 0);
});

test("unavailable signals are diagnosed on their physical source line", () => {
  const draft = compile("tanks", "否则巡逻\n如果私牌则发射");
  assert.equal(draft.ready, false);
  assert.equal(draft.profile, null);
  assert.equal(draft.diagnostics[0].line, 2);
});
