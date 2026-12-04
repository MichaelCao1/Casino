import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { loadCatalog } from "../../src/server/catalog.mjs";
import { publicBotContract } from "../../src/server/bot-contract.mjs";
import { createArenaServer } from "../../src/server/index.mjs";
import { openRandom } from "../../src/server/random.mjs";
import { openStorage } from "../../src/server/storage.mjs";

// Temporary adapter exercises private state and replay without publishing a demo game.
function fixture() {
  return {
    id: "gomoku", minSeats: 2, maxSeats: 2, publicOptions: ["rounds"],
    botContract: { signals: ["points"], actions: ["advance", "wait"] },
    create({ seats, rng, options }) {
      return { tick: 0, scores: Array(seats).fill(0), secret: rng.shuffle(["A", "B", "C", "D", "E"]),
        target: options.rounds ?? 4 };
    },
    actors: s => [s.tick % 2],
    observe: (s, seat) => ({ tick: s.tick, scores: [...s.scores], hand: seat === null ? [] : [s.secret[seat]] }),
    legal: (s, seat) => s.tick % 2 === seat ?
      [{ id: "advance", label: "private-label-of-seat-" + seat }, { id: "wait", label: "等候" }] : [],
    apply(s, seat, action) {
      if (seat !== s.tick % 2 || !["advance", "wait"].includes(action)) throw new Error("invalid move");
      const scores = [...s.scores];
      if (action === "advance") scores[seat]++;
      return { ...s, tick: s.tick + 1, scores };
    },
    outcome: s => s.tick < s.target ? null : { winners: [0], scores: s.scores, reason: "结束", privateDebug: s.secret },
    bot: () => "advance", signals: v => ({ points: v.tick }),
  };
}

async function setup(t, modules = {}, game = "gomoku", overrides = "") {
  const base = mkdtempSync(join(tmpdir(), "arena-server-test-"));
  const games = join(base, "games");
  mkdirSync(join(games, game), { recursive: true });
  writeFileSync(join(games, game, "index.mjs"), "const a=(" + fixture.toString() + ")();a.id=" +
    JSON.stringify(game) + ";" + overrides + ";export default a;");
  const catalog = await loadCatalog(games);
  const publicDirectory = join(base, "public");
  mkdirSync(publicDirectory);
  writeFileSync(join(publicDirectory, "index.html"), "<main>demo</main>");
  let server, origin;
  const stop = async () => {
    if (!server?.listening) return;
    server.close();
    await once(server, "close");
  };
  async function start() {
    server = await createArenaServer({ directory: join(base, "data"), publicDirectory, catalog,
      auditToken: "local:test", eventsModule: null, botAuthoring: null, ...modules });
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    origin = "http://127.0.0.1:" + server.address().port;
  }
  async function call(path, data, token, headers = {}) {
    const response = await fetch(origin + path, { method: data === undefined ? "GET" : "POST",
      headers: { "content-type": "application/json", ...(token ? { authorization: "Bearer " + token } : {}), ...headers },
      body: data === undefined ? undefined : JSON.stringify(data) });
    return { status: response.status, data: await response.json() };
  }
  t.after(async () => { await stop(); rmSync(base, { recursive: true, force: true }); });
  await start();
  return { call, dataDirectory: join(base,"data"), restart: async () => { await stop(); await start(); } };
}

test("postgame developer views require both capabilities and show only the selected seat's private projection", async t => {
  const eventsModule = await import("../../src/events/index.mjs");
  const { call, dataDirectory } = await setup(t,{eventsModule},"gomoku",
    'a.evaluate=()=>({metric:"expectedScore",version:"fixture",samples:20,values:{advance:2,wait:1}})');
  const storage = openStorage(dataDirectory);
  const dev = { "x-arena-developer": storage.derive("developer","postgame-inspection-v1") };
  storage.close();
  const start = (await call("/api/matches",{game:"gomoku",seats:2,mode:"bots",options:{rounds:2}})).data;
  const uri = "/api/matches/" + start.id;
  const view = (type,seat,key=dev,owner=start.token) => call(uri + "/developer/" + type + "?seat=" + seat,undefined,owner,key);
  assert.equal((await view("replay",1)).status,409);
  for (let n=0; n<2; n++) {
    assert.equal((await call(uri+"/step",{sequence:n,key:"turn-"+n},start.token)).status,200);
  }
  for (const type of ["replay","analysis"]) {
    assert.equal((await view(type,1,{})).status,403);
    assert.equal((await view(type,1,dev,"other-match-token")).status,403);
    assert.equal((await view(type,-1)).status,400);
    assert.equal((await view(type,2)).status,400);
  }
  const first = (await view("replay",0)).data;
  const second = (await view("replay",1)).data;
  assert.notDeepEqual(first.initial.hand,second.initial.hand);
  assert.equal(second.events[0].action,undefined);
  assert.equal(second.events[1].action,"advance");
  const regular = (await call(uri+"/replay?seat=1",undefined,start.token,dev)).data;
  assert.deepEqual(regular.initial.hand,[]);
  assert(regular.events.every(e => e.action === undefined));
  const report = (await view("analysis",1)).data;
  assert.equal(report.decisions.length,1);
  assert.equal(report.decisions[0].alternatives.length,2);
  assert.equal(report.decisions[0].action,"advance");
  assert.equal(Object.hasOwn(second,"seedHex"),false);
  assert.equal((await call(uri+"/audit",undefined,dev["x-arena-developer"])).status,403);
});

test("catalog reflects imports; requests enforce server-selected options and real seat ranges", async t => {
  const { call } = await setup(t);
  const { games } = (await call("/api/catalog")).data;
  assert.equal(games.length, 15);
  assert.deepEqual(games.filter(g => g.ready).map(g => g.id), ["gomoku"]);
  const valid = { game: "gomoku", seats: 2, mode: "pve" };
  for (const [overrides, status] of [[{ game: "go" }, 409], [{ seats: 3 }, 400], [{ options: { seed: 1 } }, 400],
    [{ humanSeat: -1 }, 400], [{ profiles: { "0": {} } }, 400]]) {
    assert.equal((await call("/api/matches", { ...valid, ...overrides })).status, status);
  }
  assert.equal((await call("/api/matches", valid, null, { origin: "https://elsewhere.test" })).status, 403);
  assert.equal((await call("/.arena-local/arena.sqlite")).status, 404);
  assert.equal((await call("/api/bots/compile", { game: "gomoku", text: "等候" })).status, 503);
});

test("unregistered vocabulary is sampled from an independent opening; companion files affect the version", async t => {
  const root = mkdtempSync(join(tmpdir(), "arena-catalog-test-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, "gomoku"));
  writeFileSync(join(root, "gomoku", "index.mjs"), "const a=(" + fixture.toString() + ")();delete a.botContract;export default a;");
  const sample = (await loadCatalog(root)).get("gomoku").row;
  assert.equal(sample.botContract.source, "opening");
  assert.deepEqual(sample.botContract.actions, ["advance", "wait"]);
  assert.deepEqual(sample.botContract.signals, ["points"]);
  writeFileSync(join(root, "gomoku", "scorer.mjs"), "export const version = 2;");
  assert.notEqual((await loadCatalog(root)).get("gomoku").row.version, sample.version);
});

test("rich adapter vocabularies share IDs, labels and aliases across catalog, authoring, profile validation and play", async t => {
  const botAuthoring = await import("../../src/bot-authoring/index.mjs");
  const { call } = await setup(t, { botAuthoring }, "gomoku", `
    a.botContract={
      signals:[{id:"points",label:"分数",type:"number",aliases:["局分"]}],
      actions:[{id:"advance",label:"推进"},"wait"],
      signalDescriptions:{points:"当前得分",unknown:"private"},
      actionDescriptions:{advance:"向前一步",wait:"保持当前格"},
      actionDescriptors:[{id:"wait",label:"等候",description:"保持当前状态"}],
      actionAliases:{"等待":"wait", "坏别名":"missing"},
      fallback:"advance", sampleProfile:{name:"示例", seed:"PRIVATE"},
      get hooks(){throw Error("unrequested private getter")},
      get levels(){throw Error("metadata getter")},
      execute:()=>{throw Error("not a public field")}
    }`);
  const contract = (await call("/api/catalog")).data.games.find(g => g.id === "gomoku").botContract;
  assert.deepEqual(contract.signals, ["points"]);
  assert.deepEqual(contract.actions, ["advance", "wait"]);
  assert.deepEqual(contract.signalLabels, { points: "分数" });
  assert.deepEqual(contract.actionLabels, { advance: "推进", wait: "等候" });
  assert.deepEqual(contract.signalDescriptions, { points: "当前得分" });
  assert.deepEqual(contract.actionDescriptions, { advance: "向前一步", wait: "保持当前格" });
  assert.deepEqual(contract.actionAliases, { "等待": "wait" });
  assert.equal(contract.actionDescriptors[1].description, "保持当前状态");
  assert.equal(contract.signalDescriptors[0].type, "number");
  assert.deepEqual(contract.sampleProfile, { name: "示例" });
  assert.ok(!("execute" in contract) && !("levels" in contract));
  const draft = await call("/api/bots/compile", { game: "gomoku", text: "如果 局分 大于等于 0，则 等待。否则 推进。" });
  assert.equal(draft.status, 200);
  assert.equal(draft.data.ready, true);
  const { profile } = draft.data;
  assert.equal(profile.rules[0].action, "wait");
  assert.equal((await call("/api/bots/validate", { game: "gomoku", profile })).status, 200);
  const started = await call("/api/matches", { game: "gomoku", mode: "bots", seats: 2, profiles: { 0: profile } });
  assert.equal(started.status, 201);
  const moved = await call("/api/matches/" + started.data.id + "/step", { sequence: 0, key: "rich-step" }, started.data.token);
  assert.equal(moved.status, 200);
  assert.deepEqual(moved.data.view.scores, [0, 0]);
});

test("public descriptions copy only bounded own data strings for declared IDs", () => {
  let reads = 0;
  const observeRead = () => { reads++; return "private"; };
  const ids = ["valid", "hidden", "accessor", "long", "number", "nested", "empty", "seed"];
  const fields = Object.assign(Object.create(null), {
    valid:"合规", unknown:"private", seed:"private", long:"x".repeat(4097), number:7, nested:{}, empty:""
  });
  Object.defineProperties(fields, {
    accessor:{enumerable:true,get:observeRead}, hidden:{value:"private"},
    unexplored:{enumerable:true,get:observeRead}
  });
  const project = botContract => publicBotContract({id:"fixture", botContract:{actions:ids,signals:ids,...botContract}});
  const safe = project({signalDescriptions:fields,actionDescriptions:fields});
  for (const dictionary of [safe.signalDescriptions,safe.actionDescriptions]) {
    assert.deepEqual(dictionary,{valid:"合规"});
  }
  const source = {actions:ids,signals:ids,get signalDescriptions(){return observeRead();},
    actionDescriptions:new Proxy({}, {getOwnPropertyDescriptor:observeRead, getPrototypeOf:observeRead})};
  const skipped = publicBotContract({id:"fixture",botContract:source});
  assert.equal(skipped.signalDescriptions,undefined);
  assert.equal(skipped.actionDescriptions,undefined);
  assert.equal(reads,0);
  const many = Array.from({length:32},(_,i)=>"id"+i);
  const text = "界".repeat(2000);
  const bounded = project({signals:many,signalDescriptions:Object.fromEntries(many.map(id=>[id,text]))});
  const entries = Object.entries(bounded.signalDescriptions);
  assert.ok(entries.length > 0 && entries.length < many.length);
  assert.ok(entries.reduce((n,[id,value])=>n+Buffer.byteLength(id)+Buffer.byteLength(value),0) <= 65536);
});

test("public catalogue exposes static rules before play and filters fixed cards and dice", async t => {
  const extra = 'a.ruleSummary={region:"长沙",winning:["将牌限制"],options:{bird:true},wallSpec:["hidden"]};' +
    'a.publicOptions=["rounds","wallSpec","dice","seed"]';
  const { call } = await setup(t, {}, "gomoku", extra);
  const game = (await call("/api/catalog")).data.games.find(g => g.id === "gomoku");
  assert.deepEqual(game.ruleSummary, { region: "长沙", winning: ["将牌限制"], options: { bird: true } });
  assert.deepEqual(game.publicOptions, ["rounds"]);
  const response = await call("/api/matches", { game: "gomoku", mode: "pve", seats: 2, options: { wallSpec: [] } });
  assert.equal(response.status, 400);
});

test("PVE survives restart, repeated events return original replies and opponent actions remain private", async t => {
  const { call, restart } = await setup(t);
  const { data: start } = await call("/api/matches", { game: "gomoku", seats: 2, mode: "pve" });
  const { token } = start;
  const uri = "/api/matches/" + start.id;
  assert.equal(start.sequence, 0);
  assert.ok(start.commitment.commitment);
  assert.equal(start.view.hand.length, 1);
  assert.equal((await call(uri)).status, 401);
  assert.equal((await call(uri, undefined, "wrong")).status, 403);
  assert.deepEqual((await call(uri + "?seat=1", undefined, token)).data.view, start.view);
  assert.equal((await call(uri + "/audit", undefined, token)).status, 403);
  assert.equal((await call(uri + "/audit", undefined, "local:test")).status, 409);
  const first = { sequence: 0, key: "play-0", action: "advance" };
  assert.equal((await call(uri + "/step", { key: "wrong", sequence: 0 }, token)).status, 409);
  assert.equal((await call(uri + "/actions", { ...first, action: "invalid" }, token)).status, 400);
  const replies = await Promise.all([call(uri + "/actions", first, token), call(uri + "/actions", first, token)]);
  assert.deepEqual(replies[0], replies[1]);
  assert.equal(replies[0].data.sequence, 1);
  assert.deepEqual(replies[0].data.legal, []);
  assert.equal((await call(uri + "/actions", { ...first, action: "wait" }, token)).status, 409);
  assert.equal((await call(uri + "/actions", { ...first, key: "obsolete" }, token)).status, 409);
  const step = (await call(uri + "/step", { key: "bot-1", sequence: 1 }, token)).data;
  assert.equal(step.turn, 0);
  assert.doesNotMatch(JSON.stringify(step.history), /private-label-of-seat-1/);
  await restart();
  assert.deepEqual((await call(uri, undefined, token)).data, step);
  assert.deepEqual(await call(uri + "/actions", first, token), replies[0]);
  await call(uri + "/actions", { sequence: 2, key: "play-2", action: "wait" }, token);
  const final = (await call(uri + "/step", { sequence: 3, key: "bot-3" }, token)).data;
  assert.ok(final.outcome);
  assert.equal(final.turn, null);
  assert.equal(final.outcome.privateDebug, undefined);
  const page = (await call(uri + "/replay?from=2&limit=2", undefined, token)).data;
  assert.deepEqual(page.events.map(e => e.sequence), [2, 3]);
  assert.equal(page.nextSequence, 4);
  assert.equal(page.events[0].action, undefined);
  assert.deepEqual(page.events[1].view.hand, start.view.hand);
  const replay = (await call(uri + "/replay", undefined, token)).data;
  assert.equal(replay.seedHex, undefined);
  assert.deepEqual(replay.events.at(-1).view, final.view);
  assert.deepEqual(replay.events.at(-1).outcome, final.outcome);
  const audit = (await call(uri + "/audit", undefined, "local:test")).data;
  assert.ok(audit.verified);
  assert.deepEqual(openRandom(audit.seedHex, audit.context).receipt, start.commitment);
});

test("spectator actions, validated Bot profiles and idempotent tournament match creation", async t => {
  let children;
  const { call, restart } = await setup(t, { eventsModule: {
    createTournamentApi: cfg => { children = cfg; return () => null; },
    assessDecision: ({ view, seat, action, sequence }) => ({ ownSignal: view.tick, seat, action, sequence }),
    summarizeDecisions: decisions => ({ decisions: decisions.map(({ seat, sequence }) => ({ seat, sequence })) }),
  } });
  const profile = { version: 1, game: "gomoku", name: "安静", intelligence: 2, fallback: "wait", rules: [] };
  assert.ok((await call("/api/bots/validate", { game: "gomoku", profile })).data.hash);
  const input = { game: "gomoku", seats: 2, mode: "bots", profiles: { "0": profile }, options: { rounds: 2 } };
  const first = children.createMatch(input, { key: "event/fixture1" });
  assert.deepEqual(first.view.hand, []);
  const path = "/api/matches/" + first.id;
  assert.equal((await call(path + "/actions", { sequence: 0, key: "human", action: "advance" }, first.token)).status, 409);
  await call(path + "/step", { sequence: 0, key: "opening" }, first.token);
  await restart();
  assert.equal(children.createMatch(input, { key: "event/fixture1" }).token, first.token);
  assert.throws(() => children.createMatch({ ...input, mode: "pve" }, { key: "event/fixture1" }), /不同配置/);
  const final = (await call(path + "/step", { sequence: 1, key: "closing" }, first.token)).data;
  assert.deepEqual(final.outcome.scores, [0, 1]);
  const analysis = (await call(path + "/analysis", undefined, first.token)).data;
  assert.equal(analysis.decisions.length, 2);
  assert.equal(analysis.historical.length, 2);
  const replay = (await call(path + "/replay", undefined, first.token)).data;
  assert.ok(replay.events.every(e => e.action === undefined && e.view.hand.length === 0));
});

test("records immediate terminal deals once and keeps chance impacts separate from decisions", async t => {
  const eventsModule = {
    assessDecision: ({ seat, sequence }) => ({ seat, sequence, loss: 0 }),
    assessReveal: ({ beforeView, afterView, sequence }) => ({ sequence, delta: afterView.tick - beforeView.tick }),
    summarizeDecisions: (decisions, { chanceEvents }) => ({ decisions, chanceEvents }),
    empiricalStats: (records, { strategy, seat }) => ({ samples: records.filter(r => r.strategy === strategy && r.seat === seat).length }),
  };
  const { call } = await setup(t, { eventsModule }, "holdem");
  const config = { game: "holdem", seats: 2, mode: "pve" };
  const closed = (await call("/api/matches", { ...config, options: { rounds: 0 } })).data;
  assert.ok(closed.outcome);
  const summary = (await call("/api/matches/" + closed.id + "/analysis", undefined, closed.token)).data;
  assert.equal(summary.historical[0].samples, 1);
  const open = (await call("/api/matches", config)).data;
  const path = "/api/matches/" + open.id;
  const input = { sequence: 0, key: "reveal", action: "advance" };
  await call(path + "/actions", input, open.token);
  await call(path + "/actions", input, open.token);
  const reports = (await call(path + "/analysis", undefined, open.token)).data;
  assert.deepEqual(reports.decisions, [{ seat: 0, sequence: 1, loss: 0 }]);
  assert.deepEqual(reports.chanceEvents, [{ sequence: 1, delta: 1 }]);
});

test("v2 seating, simulation and strategy streams leave deals intact; legacy matches consume their original stream", () => {
  const seed = "ab".repeat(32), context = { id: "legacy" };
  const old = openRandom(seed, context, "arena-match-rng-v1");
  assert.equal(old.receipt.commitment, "4f4891477cc2a67ca726da79d42756c3ff7e4a0fa8725fe9142153dad7903a62");
  assert.equal(old.rng.int(7), 6);
  assert.deepEqual(old.rng.shuffle([..."abcdef"]), [..."fdbace"]);
  const cards = [..."abcdefghijkl"];
  const baseline = openRandom(seed, context).rng;
  const noisy = openRandom(seed, context).rng;
  noisy.int(7);
  for (const kind of ["bot", "simulation", "seats"]) noisy.forDomain(kind).shuffle(cards);
  assert.deepEqual(noisy.shuffle(cards), baseline.shuffle(cards));
  assert.deepEqual(noisy.forDomain("deal").shuffle(cards), baseline.shuffle(cards));
  assert.throws(() => noisy.forDomain("unknown"));
});

test("anonymous local history carries between compatible PVE games; banker outcomes distinguish two losses, wins and pushes", async t => {
  const eventsModule = {
    summarizeDecisions: () => ({}),
    empiricalStats(records, { strategy, seat, opponents }) {
      const rows = records.filter(r => r.strategy === strategy && r.seat === seat &&
        JSON.stringify(r.opponents) === JSON.stringify(opponents));
      return { results: rows.map(r => r.result) };
    },
  };
  const overrides = 'a.outcome=s=>s.tick>=s.target?{winners:[],scores:[-1,-1],reason:"庄赢"}:null';
  const { call } = await setup(t, { eventsModule }, "blackjack", overrides);
  const config = { game: "blackjack", seats: 2, mode: "pve" };
  const first = (await call("/api/matches", { ...config, options: { rounds: 0 } })).data;
  const second = (await call("/api/matches", config)).data;
  const reports = (await call("/api/matches/" + second.id + "/analysis", undefined, second.token)).data;
  assert.deepEqual(reports.historical.map(r => r.results), [["loss"], ["loss"]]);
  assert.ok(reports.historicalWindow.scope.includes("本机匿名"));
  assert.ok(!JSON.stringify(reports).includes(first.id));
  const another = await setup(t, { eventsModule }, "blackjack",
    'a.outcome=()=>({winners:[0,1],scores:[1,1],seatResults:["win","draw"],reason:"逐席"})');
  const closed = (await another.call("/api/matches", config)).data;
  const latest = (await another.call("/api/matches/" + closed.id + "/analysis", undefined, closed.token)).data;
  assert.deepEqual(latest.historical.map(r => r.results), [["win"], ["draw"]]);
});

test("blackjack accepts a numeric hand count and uses banker profit instead of positive ending balances", async t => {
  const eventsModule = { summarizeDecisions: () => ({}),
    empiricalStats: (records, q) => ({ results: records.filter(r => r.seat === q.seat).map(r => r.result) }) };
  const overrides = 'a.publicOptions=["hands","maxHands","wallSpec"];' +
    'a.outcome=()=>({scores:[94,108],winners:[1],netProfits:[-6,8],startingStacks:[100,100],reason:"结算"})';
  const { call } = await setup(t, { eventsModule }, "blackjack", overrides);
  const input = { game: "blackjack", mode: "pve", seats: 2 };
  const entry = (await call("/api/catalog")).data.games.find(row => row.id === "blackjack");
  assert.deepEqual(entry.publicOptions, ["hands", "maxHands"]);
  for (const hands of [["AH"], 0, "2", 1.5, { count: 2 }]) {
    assert.equal((await call("/api/matches", { ...input, options: { hands } })).status, 400);
  }
  const match = (await call("/api/matches", { ...input, options: { hands: 2 } })).data;
  assert.equal(match.outcome.scoreMode, "stacks");
  const analysis = (await call("/api/matches/" + match.id + "/analysis", undefined, match.token)).data;
  assert.deepEqual(analysis.historical.map(r => r.results), [["loss"], ["win"]]);
});

test("four-seat Mahjong settlements expose finite deltas and ending totals on snapshots and final replay frames", async t => {
  const game = "mj-riichi";
  const finish = async deltas => {
    const { call } = await setup(t, {}, game, `a.minSeats=a.maxSeats=4;
      a.outcome=s=>s.tick===0?null:{winners:[0],reason:"终局",scores:[33600,28800,28800,28800],deltas:${deltas}}`);
    const match = await call("/api/matches", { game, mode: "bots", seats: 4 });
    const url = "/api/matches/" + match.data.id;
    const final = await call(url + "/step", { sequence: 0, key: "mahjong-settlement" }, match.data.token);
    assert.equal(final.status, 200);
    const replay = await call(url + "/replay", undefined, match.data.token);
    assert.deepEqual(replay.data.events.at(-1).outcome, final.data.outcome);
    return final.data.outcome;
  };
  const valid = await finish("[3600,-1200,-1200,-1200]");
  assert.deepEqual(valid.scores, [33600,28800,28800,28800]);
  assert.deepEqual(valid.deltas, [3600,-1200,-1200,-1200]);
  for (const invalid of ["[1,2]", "[1,2,3,NaN]", "[1,2,3,'hidden']", "new Array(4)"]) {
    assert.equal((await finish(invalid)).deltas, undefined);
  }
});
