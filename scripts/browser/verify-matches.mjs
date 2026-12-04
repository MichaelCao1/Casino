import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { join } from "node:path";
import { chooseBotAction, parseBotProfile } from "../../src/platform/bot.mjs";
import { openRandom } from "../../src/server/random.mjs";
import { appRoot, readJson, root, startHost, writeJson } from "./host.mjs";

const auditToken = randomBytes(32).toString("hex");
const host = await startHost({ auditToken });
const output = join(root, "reviews", "browser", "match-flows.json");
const reports = readJson(output, { games: {} });
const serverCommit = execFileSync("git", ["-C", appRoot, "rev-parse", "HEAD"], { encoding: "utf8" }).trim();
const games = process.argv.slice(2);
const samples = history => history?.groups?.reduce((sum, g) => sum + g.samples, 0) ?? 0;

async function testMode(entry, mode) {
  const { row, adapter } = entry;
  const seats = row.minSeats;
  const contract = { ...row.botContract, game: row.id };
  const preferred = { go: ["play"], holdem: ["call", "check"], tanks: ["fire"], blackjack: ["stand", "hit"],
    "chinese-poker": ["middle_heavy", "front_heavy"], tetris: ["hard_drop", "drop"] };
  const fallback = (preferred[row.id] ?? []).find(id => contract.actions.includes(id)) ?? contract.actions.at(-1);
  assert.ok(fallback, "the game needs an importable action");
  const rules = row.id === "go" ? [
    { when: { signal: "phase_scoring", op: "eq", value: 1 }, action: "agree_score" },
    { when: { signal: "move_count", op: "gte", value: 18 }, action: "pass" },
  ] : [];
  const file = JSON.stringify({ version: 1, name: "验收策略", game: row.id, intelligence: 3, fallback, rules });
  const validation = await host.request("/api/bots/validate", { data: { game: row.id, profile: file } });
  assert.ok(validation.hash);
  const profile = parseBotProfile(file, contract);
  const profiles = Object.fromEntries(Array.from({ length: seats }, (_, i) => [i, file]).filter(([i]) => mode === "bots" || i !== 0));
  let s = await host.request("/api/matches", { data: { game: row.id, seats, mode, level: 2, profiles } });
  const { token } = s, url = "/api/matches/" + s.id;
  const before = await host.request(url + "/analysis", { token });
  await host.request(url, { status: 401 });
  await host.request(url + "/analysis", { token: "unrelated-viewer", status: 403 });
  await host.request(url + "/audit", { token, status: 403 });
  let humans = 0, bots = 0;
  while (!s.outcome && s.sequence < 2400) {
    const data = { sequence: s.sequence, key: "qa-" + s.sequence };
    if (s.legal.length) {
      const scoring = row.id === "go" && s.sequence >= 18 ? s.legal.find(a => ["agree_score", "pass"].includes(a.id)) : null;
      data.action = scoring?.id ?? adapter.bot(s.view, s.legal, 2);
      if (!s.legal.some(a => a.id === data.action)) data.action = s.legal[0].id;
      humans++;
    } else bots++;
    const path = url + (s.legal.length ? "/actions" : "/step");
    s = await host.request(path, { data, token });
    if (s.sequence === 1) assert.deepEqual(await host.request(path, { data, token }), s);
  }
  assert.ok(s.outcome, "did not reach an authoritative outcome within the step limit");
  const analysis = await host.request(url + "/analysis", { token });
  assert.equal(analysis.decisions.length, s.sequence);
  assert.ok(samples(analysis.historical[0]) >= Math.max(1, samples(before.historical[0]) + (s.sequence === 0 ? 0 : 1)),
    "finished seat not counted in the authorized history cohort");
  let pageFrom = 1, finalView = null, events = 0;
  do {
    const page = await host.request(url + "/replay?from=" + pageFrom + "&limit=256", { token });
    for (const event of page.events) {
      assert.equal(event.sequence, ++events);
      if (mode === "bots" || event.seat !== s.humanSeat) assert.equal(event.action, undefined);
      finalView = event.view;
    }
    pageFrom = page.nextSequence;
  } while (pageFrom !== null);
  assert.equal(events, s.sequence);
  if (events) assert.deepEqual(finalView, s.view);
  // The local test has a separate audit credential. Neither seed nor moves
  // acquired with it are written into evidence, screenshots or the console.
  const audit = await host.request(url + "/audit", { token: auditToken });
  assert.ok(audit.verified);
  const { rng, receipt } = openRandom(audit.seedHex, audit.context, audit.receipt.protocol);
  assert.deepEqual(receipt, s.commitment);
  let state = adapter.create({ seats, rng, options: audit.context.options }), evaluated = 0, different = 0;
  for (const ev of audit.events) {
    if (Object.hasOwn(profiles, ev.seat)) {
      const legal = adapter.legal(state, ev.seat), view = adapter.observe(state, ev.seat);
      const wanted = chooseBotAction(profile, adapter.signals?.(view, legal) ?? {}, legal);
      assert.equal(ev.action, wanted, "saved profile was ignored");
      if (wanted !== adapter.bot(view, legal, 2)) different++;
      evaluated++;
    }
    state = adapter.apply(state, ev.seat, ev.action);
  }
  return { passed: true, mode, replayId: s.id, seats, version: row.version, serverCommit, humanActions: humans, botActions: bots,
    replayed: events, decisionRecords: analysis.decisions.length, rankingEntries: analysis.ranking.length,
    checkedProfileChoices: evaluated, distinctFromDefault: different, cohortSamples: samples(analysis.historical[0]) };
}

try {
  for (const id of (games.length ? games : host.catalog.games.filter(row => row.ready).map(row => row.id))) {
    try {
      const entry = host.catalog.get(id);
      assert.ok(entry, "game is unavailable");
      const pve = await testMode(entry, "pve");
      const runs = [pve];
      // Independent random hands can sometimes give a custom profile and the
      // built-in policy the same move. Require at least one observed difference.
      for (let extra = 0; !runs.some(r => r.distinctFromDefault > 0) && extra < 4; extra++) {
        runs.push(await testMode(entry, "bots"));
      }
      assert.ok(runs.some(r => r.checkedProfileChoices > 0), "no Bot file was exercised");
      assert.ok(runs.some(r => r.distinctFromDefault > 0), "no observed action differed from the built-in policy");
      reports.games[id] = { passed: true, runs };
      console.log(id, "passed", runs.map(r => r.replayed).join("/"), "moves");
    } catch (error) {
      const message = error.message.split(/\r?\n/)[0];
      reports.games[id] = { passed: false, error: message };
      console.error(id, message);
      process.exitCode = 1;
    }
    writeJson(output, reports);
  }
} finally { await host.stop(); }
