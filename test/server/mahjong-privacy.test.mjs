import assert from "node:assert/strict";
import { once } from "node:events";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import test from "node:test";
import { createArenaServer } from "../../src/server/index.mjs";
import { openStorage } from "../../src/server/storage.mjs";

async function host(t, plugin) {
  const directory = mkdtempSync(join(tmpdir(), "arena-claim-test-"));
  const setup = openStorage(directory), key = setup.derive("developer", "postgame-inspection-v1");
  setup.close();
  const row = { id: "mj-riichi", minSeats: 4, maxSeats: 4, version: "claim-test-v1" };
  const catalog = { games: [row], get: id => id === row.id ? { adapter: plugin, row } : undefined };
  const server = await createArenaServer({ directory, catalog, auditToken: "local-audit-test" });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(async () => { server.close(); await once(server, "close"); rmSync(directory, { recursive: true, force: true }); });
  const base = "http://127.0.0.1:" + server.address().port;
  return async (path, body, token, dev, status) => {
    const res = await fetch(base + path, { method: body ? "POST" : "GET",
      headers: { "content-type": "application/json", ...(token ? { authorization: "Bearer " + token } : {}),
        ...(dev ? { "x-arena-developer": key } : {}) }, body: body ? JSON.stringify(body) : undefined });
    const value = await res.json();
    assert.equal(res.status, status ?? (path === "/api/matches" ? 201 : 200), value.error);
    return value;
  };
}

function controlled(eligible, opening = "discard") {
  const isWindow = s => ["claim_window","rob_kong_window"].includes(s.phase);
  return {
    id: "mj-riichi", minSeats: 4, maxSeats: 4,
    create: () => ({ phase: opening, pending: [...eligible] }),
    actors: s => isWindow(s) ? s.pending : s.phase === "end" ? [] : [0],
    observe: (s, seat) => ({ phase: s.phase, seat, canClaim: isWindow(s) && s.pending.includes(seat) }),
    legal(s, seat) {
      if (isWindow(s)) return s.pending.includes(seat) ? [{ id: "pass", label: "过" }, { id: "pon", label: "碰" }] : [];
      return s.phase !== "end" && seat === 0 ? [{ id: s.phase, label: s.phase }] : [];
    },
    apply(s, seat, action) {
      if (!this.legal(s, seat).some(a => a.id === action)) throw Error("unexpected action");
      if (s.phase === "discard") return { ...s, phase: "claim_window" };
      if (isWindow(s)) {
        const pending = s.pending.filter(n => n !== seat);
        return { phase: pending.length ? s.phase : "finish", pending };
      }
      return { ...s, phase: "end" };
    },
    bot: (_, legal) => legal[0].id,
    evaluate: (_, legal) => ({ metric: "expected_score", version: "claim-test-v1", samples: 2,
      values: Object.fromEntries(legal.map((a, i) => [a.id, i])) }),
    outcome: s => s.phase === "end" ? { winners: [], scores: [0,0,0,0], reason: "流局" } : null,
  };
}

const step = n => ({ sequence: n, key: "k" + n });
const publicParts = s => ({ sequence: s.sequence, turn: s.turn, view: s.view, legal: s.legal, history: s.history, outcome: s.outcome });
test("one and two private responders have identical ordinary steps, histories and replays", async t => {
  const ordinary = [];
  for (const eligible of [[1,3], [2]]) {
    const api = await host(t, controlled(eligible));
    const start = await api("/api/matches", { game: "mj-riichi", seats: 4, mode: "bots" });
    const path = "/api/matches/" + start.id;
    const result = await api(path + "/step", step(0), start.token);
    assert.equal(result.sequence, 1);
    assert.equal(result.view.phase, "finish");
    assert.deepEqual(await api(path + "/step", step(0), start.token), result);
    const replay = await api(path + "/replay", null, start.token);
    const analysis = await api(path + "/analysis", null, start.token);
    ordinary.push({ snapshot: publicParts(result), replay: replay.events, seats: analysis.decisions.map(d => d.seat) });
    assert.deepEqual(analysis.decisions.map(d => d.seat), [0]);
    await api(path + "/developer/replay?seat=1", null, start.token, true, 409);
    await api(path + "/step", step(1), start.token);
    await api(path + "/developer/replay?seat=1", null, start.token, false, 403);
    const dev = await api(path + "/developer/replay?seat=1", null, start.token, true);
    const inspected = await api(path + "/developer/analysis?seat=1", null, start.token, true);
    const privateFrames = dev.events.flatMap(e => e.privateResponses ?? []);
    assert.equal(privateFrames.length, eligible.includes(1) ? 1 : 0);
    if (privateFrames.length) {
      const f = privateFrames[0];
      assert.ok(f.before.canClaim);
      assert.ok(!f.view.canClaim);
      assert.equal(f.action, "pass");
      for (const series of [inspected.decisions, inspected.ranking, inspected.curve]) {
        assert.ok(series.some(d => d.replaySequence === f.sequence && d.replaySubstep === f.substep));
      }
    }
    const full = await api(path + "/audit", null, "local-audit-test");
    assert.deepEqual(full.events.filter(e => e.substep > 0).map(e => e.seat), eligible);
  }
  assert.deepEqual(ordinary[0], ordinary[1]);
});

test("a private opening reveals only a human's own legal claims, regardless of responder order", async t => {
  const api = await host(t, controlled([1,3], "rob_kong_window"));
  const other = await api("/api/matches", { game: "mj-riichi", seats: 4, mode: "pve", humanSeat: 0 });
  assert.equal(other.turn, null);
  assert.deepEqual(other.legal, []);
  const path = "/api/matches/" + other.id;
  const next = await api(path + "/step", step(0), other.token);
  assert.equal(next.history[0].seat, null);
  assert.ok(!JSON.stringify(next.history).includes("pass"));
  assert.deepEqual((await api(path + "/analysis", null, other.token)).decisions, []);
  assert.equal((await api(path + "/replay", null, other.token)).events[0].seat, null);
  const own = await api("/api/matches", { game: "mj-riichi", seats: 4, mode: "pve", humanSeat: 3 });
  assert.equal(own.turn, 3);
  assert.ok(own.legal.some(a => a.id === "pass"));
  await api("/api/matches/" + own.id + "/step", step(0), own.token, false, 409);
  const accepted = await api("/api/matches/" + own.id + "/actions", { ...step(0), action: "pass" }, own.token);
  assert.equal(accepted.history[0].action, "pass");
  assert.equal(accepted.history[0].seat, 3);
});

// Runs automatically after the shared Mahjong fixtures have been integrated.
// A candidate checkout may supply its exact core directory for isolated review.
const core = resolve(process.env.ARENA_MAHJONG_CORE ?? "src/games/mahjong-core");
const fixturesPath = join(core, "test", "fixtures.mjs");
test("real riichi walls with the same public discard and different claimants cannot be distinguished via HTTP",
  { skip: !existsSync(fixturesPath) && !process.env.ARENA_MAHJONG_CORE }, async t => {
    const f = await import(pathToFileURL(fixturesPath));
    const plugin = f.createRiichiHookHarness();
    const firstHands = f.SCENARIO_CLAIM_PRIORITY.hands;
    function deal(hands) {
      const wallSpec = f.buildRiggedWallSpec({ ...f.SCENARIO_CLAIM_PRIORITY, hands, tileSet: "136_aka3", deadWallSize: 14 });
      const initial = plugin.create({ seats: 4, options: { wallSpec, dice: [2,4] } });
      const discard = plugin.legal(initial,0).find(a => a.type === "discard" && a.tile?.code === "5m");
      const claim = plugin.apply(initial, 0, discard.id);
      return { initial, claim, id: discard.id };
    }
    const base = deal(firstHands);
    let other, serial = 711;
    for (let attempt = 0; attempt < 400 && !other; attempt++) {
      const tiles = firstHands.slice(1).flat();
      for (let i = tiles.length - 1; i >= 1; i--) {
        serial = (Math.imul(1664525, serial) + 1013904223) >>> 0;
        const j = Math.floor(serial / 2 ** 32 * (i+1));
        [tiles[i], tiles[j]] = [tiles[j], tiles[i]];
      }
      const d = deal([firstHands[0], tiles.slice(0,13), tiles.slice(13,26), tiles.slice(26)]);
      if (d.claim.phase === base.claim.phase && plugin.actors(d.claim)[0] !== plugin.actors(base.claim)[0] &&
        JSON.stringify(plugin.observe(d.claim,null)) === JSON.stringify(plugin.observe(base.claim,null))) other = d;
    }
    assert.ok(other, "failed to construct the paired private walls");
    const projections = [];
    for (const d of [base, other]) {
      const api = await host(t, { ...plugin, create: () => structuredClone(d.initial),
        bot: (_, legal) => (legal.find(a => a.id === d.id) ?? legal.find(a => a.type === "pass" || a.id === "pass") ?? legal[0]).id });
      const start = await api("/api/matches", { game: "mj-riichi", seats: 4, mode: "bots" });
      const path = "/api/matches/" + start.id;
      const after = await api(path + "/step", step(0), start.token);
      const replay = await api(path + "/replay", null, start.token);
      assert.ok(!["claim_window","rob_kong_window"].includes(after.view.phase));
      projections.push({ snapshot: publicParts(after), replay: replay.events, decisions:
        (await api(path + "/analysis", null, start.token)).decisions.map(row => row.seat) });
    }
    assert.deepEqual(projections[0], projections[1]);
  });
