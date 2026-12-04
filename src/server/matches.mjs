import { randomUUID } from "node:crypto";
import { chooseBotAction, parseBotProfile } from "../platform/bot.mjs";
import { digest, newSeed, openRandom } from "./random.mjs";
import { check, equalTokens, HttpError } from "./storage.mjs";

const obj = v => v !== null && typeof v === "object" && !Array.isArray(v);
const legalId = a => typeof a === "string" ? a : a?.id;
const now = () => new Date().toISOString();
const resultValues = new Set(["win", "draw", "loss"]);
const localHuman = "local-human";
const publicActor = actor => actor === "human" || actor.startsWith("human/") ? localHuman : actor;
function safeOutcome(result, game) {
  if (!result) return null;
  const summary = { winners: result.winners, scores: result.scores, reason: result.reason };
  if (game.startsWith("mj-") && result.scores.length === 4 && Array.isArray(result.deltas) &&
      result.deltas.length === 4 && Array.from(result.deltas).every(Number.isFinite)) summary.deltas = [...result.deltas];
  for (const key of ["netProfits", "startingStacks"]) {
    const values = result[key];
    if (Array.isArray(values) && values.length === result.scores.length && values.every(Number.isFinite)) summary[key] = values;
  }
  if (["delta", "stacks"].includes(result.scoreMode)) summary.scoreMode = result.scoreMode;
  else if (summary.netProfits && summary.startingStacks &&
    result.scores.every((value, i) => value - summary.startingStacks[i] === summary.netProfits[i])) summary.scoreMode = "stacks";
  const statuses = result.seatResults ?? result.results;
  if (Array.isArray(statuses) && statuses.length === result.scores.length) {
    const outcomes = statuses.map(item => item?.result ?? item);
    if (outcomes.every(item => resultValues.has(item))) summary.seatResults = outcomes;
  }
  return summary;
}
const viewer = doc => doc.mode === "pve" ? doc.humanSeat : null;
const privateWindow = (doc, state) => doc.game.startsWith("mj-") && ["claim_window", "rob_kong_window"].includes(state.phase);
function currentTurn(doc, adapter, state) {
  if (adapter.outcome(state)) return null;
  const actors = adapter.actors(state);
  // A human eligible for a simultaneous claim need not observe any earlier
  // private passes before they can respond.
  const own = viewer(doc);
  return privateWindow(doc, state) && actors.includes(own) ? own : actors[0] ?? null;
}
const profileOf = (doc, seat) => doc.profiles[seat];
const levelOf = (doc, seat) => doc.seatLevels?.[seat] ?? doc.level;
const strategyOf = (doc, seat) => seat === viewer(doc) ? localHuman :
  profileOf(doc, seat)?.hash ?? `builtin/${doc.game}/${doc.version}/${levelOf(doc,seat)}`;
const contextOf = ({ id, game, seats, version, options }) => ({ id, game, seats, version, options });

function hiddenFrom(doc, event, seat) {
  // Matches from before claims were classified do not publish another seat's
  // identity. New public Mahjong moves explicitly record privateResponse=false.
  return doc.game.startsWith("mj-") && event.privateResponse !== false && event.seat !== seat;
}

function compactEvent(doc, event, seat) {
  if (hiddenFrom(doc, event, seat)) {
    return { sequence: event.sequence, seat: null, kind: "response", label: "响应阶段已处理" };
  }
  const own = seat !== null && event.seat === seat;
  const fallbackLabel = event.publicLabel || ("座位 " + (event.seat + 1) + " 已行动");
  return {
    sequence: event.sequence, seat: event.seat, kind: event.kind,
    label: own ? event.label : fallbackLabel,
    ...(own ? { action: event.action } : {}),
  };
}

function prepareProfile(source, contract) {
  try {
    return parseBotProfile(typeof source === "string" ? source : JSON.stringify(source), contract);
  } catch (error) {
    throw new HttpError(400, error.message);
  }
}

function makeInitial(adapter, doc) {
  const { rng, receipt } = openRandom(doc.seed, contextOf(doc), doc.receipt?.protocol);
  const state = adapter.create({ seats: doc.seats, rng, options: structuredClone(doc.options) });
  return { state, receipt };
}

function getSchema(entry, state, seat = 0) {
  if (entry.row.botContract) return { ...entry.row.botContract, game: entry.row.id };
  check(state !== undefined, 409, "这个引擎尚未公布独立的策略文件格式");
  const { adapter } = entry;
  const view = adapter.observe(state, seat);
  const legal = adapter.legal(state, seat);
  return { game: entry.row.id, actions: legal.map(legalId), signals: Object.keys(adapter.signals?.(view, legal) ?? {}) };
}

export function createMatchService({ catalog, store, eventsModule, botAuthoring, auditToken }) {
  const entryFor = (id, version) => {
    const entry = catalog.get(id, version);
    check(entry, 409, "该游戏的权威引擎尚未就绪");
    return entry;
  };
  const tokenFor = id => store.derive("owner", id);
  function access(id, token) {
    check(typeof token === "string" && token, 401, "需要对局凭据");
    check(equalTokens(token, tokenFor(id)), 403, "对局凭据无效");
    const doc = store.read(id);
    check(doc, 404, "对局不存在");
    return doc;
  }
  function activeEngine(doc) {
    const entry = entryFor(doc.game, doc.version);
    check(doc.version === entry.row.version, 409, "需使用创建该局的规则版本恢复");
    return entry.adapter;
  }
  function observationSeat(doc, adapter, inspection) {
    if (!inspection) return viewer(doc);
    check(equalTokens(inspection.key, store.derive("developer", "postgame-inspection-v1")), 403, "需要本机开发者密钥");
    check(adapter.outcome(doc.state), 409, "完局后才能切换复盘视角");
    check(Number.isInteger(inspection.seat) && inspection.seat >= 0 && inspection.seat < doc.seats, 400, "请选择有效的复盘席位");
    return inspection.seat;
  }
  function recordResults(doc, outcome) {
    if (!outcome) return;
    const players = Array.from({ length: doc.seats }, (_, i) => strategyOf(doc, i));
    const at = now();
    for (let i = 0; i < doc.seats; i++) {
      const explicit = (outcome.seatResults ?? outcome.results)?.[i];
      let result = explicit?.result ?? explicit;
      if (!resultValues.has(result)) {
        if (doc.game === "blackjack") {
          const explicitNet = [outcome.netProfits?.[i], outcome.netChips?.[i], outcome.netScores?.[i]].find(Number.isFinite);
          const opening = outcome.startingStacks?.[i] ?? doc.options.stacks?.[i] ?? doc.options.startingStacks?.[i];
          const stackScores = outcome.scoreMode === "stacks" || outcome.scoreMode !== "delta" && outcome.startingStacks;
          const net = explicitNet ?? (stackScores ? outcome.scores[i] - (opening ?? NaN) : outcome.scores[i]);
          result = Number.isFinite(net) ? (net > 0 ? "win" : net < 0 ? "loss" : "draw") : "unknown";
        } else {
          const won = outcome.winners.includes(i);
          const tiedBoard = ["go", "gomoku", "chess", "xiangqi"].includes(doc.game) && won && outcome.winners.length > 1;
          result = !outcome.winners.length || tiedBoard ? "draw" : won ? "win" : "loss";
        }
      }
      store.result({
        matchId: doc.id, game: doc.game, rule: doc.version, seat: i, player: players[i], strategy: players[i],
        opponents: players.filter((_, s) => s !== i), at, result,
        score: outcome.scores[i], rank: 1 + outcome.scores.filter(s => s > outcome.scores[i]).length,
      });
    }
  }
  function snapshot(doc, adapter, state = doc.state, sequence = doc.sequence, seat = viewer(doc), withHistory = true) {
    const resignedOutcome = doc.resignedOutcome ? safeOutcome(doc.resignedOutcome, doc.game) : null;
    const outcome = resignedOutcome ?? safeOutcome(adapter.outcome(state), doc.game);
    const acting = outcome ? null : currentTurn(doc, adapter, state);
    const turn = privateWindow(doc, state) && acting !== seat ? null : acting;
    return {
      id: doc.id, game: doc.game, seats: doc.seats, mode: doc.mode, humanSeat: seat,
      sequence, version: doc.version, view: adapter.observe(state, seat),
      legal: !outcome && seat !== null && seat === turn ? adapter.legal(state, seat) : [],
      turn, outcome, commitment: doc.receipt,
      history: withHistory?store.events(doc.id, Math.max(1, sequence - 31), sequence).map(event => compactEvent(doc, event, seat)):[],
    };
  }
  function createMatch(input, internal = {}) {
    check(obj(input), 400, "需要对局配置");
    const { game, seats, mode, options = {}, level = 5, profiles = {}, humanSeat = 0 } = input;
    const entry = entryFor(game, internal.version);
    if (internal.version) check(entry.row.version === internal.version, 409, "排名局需要冻结的规则版本");
    check(mode === "pve" || mode === "bots", 400, "请选择 PVE 或 Bot 对战");
    check(Number.isInteger(seats) && seats >= entry.row.minSeats && seats <= entry.row.maxSeats, 400, "席位数超出规则范围");
    check(Number.isInteger(level) && level >= 1 && level <= 10, 400, "智能等级范围为 1 到 10");
    check(Number.isInteger(humanSeat) && humanSeat >= 0 && humanSeat < seats, 400, "真人席位无效");
    check(obj(options) && obj(profiles), 400, "options 和 profiles 必须是对象");
    if (game === "blackjack") {
      for (const key of ["hands", "maxHands"]) if (Object.hasOwn(options, key)) {
        check(Number.isSafeInteger(options[key]) && options[key] >= 1, 400, "二十一点手数必须是正整数");
      }
    }
    if (!internal.key) {
      const allowed = entry.row.publicOptions ?? [];
      check(Object.keys(options).every(key => allowed.includes(key)), 400, "该桌规不能由客户端配置");
    }
    const id = internal.key ? store.derive("tournament-match", String(internal.key)).slice(0, 32) : randomUUID();
    const seatLevels = internal.seatLevels;
    if (seatLevels) check(Array.isArray(seatLevels) && seatLevels.length === seats &&
      seatLevels.every(n => Number.isInteger(n) && n >= 1 && n <= 10), 400, "排名局座位等级不合法");
    const requestHash = digest(seatLevels ? [input,seatLevels,internal.version] : input);
    return store.transaction(() => {
      const prior = store.read(id);
      if (prior) {
        check(prior.requestHash === requestHash, 409, "赛事子局键已绑定到不同配置");
        return { ...snapshot(prior, activeEngine(prior)), token: tokenFor(id) };
      }
      const doc = {
        id, game, seats, mode, level, humanSeat, options, profiles: {}, version: entry.row.version,
        seed: newSeed(), requestHash, sequence: 0, createdAt: now(), ...(seatLevels ? {seatLevels} : {}),
      };
      let initial;
      try { initial = makeInitial(entry.adapter, doc); }
      catch { throw new HttpError(400, "引擎拒绝开局配置"); }
      doc.state = initial.state;
      doc.receipt = initial.receipt;
      for (const [key, source] of Object.entries(profiles)) {
        const seat = Number(key);
        check(Number.isInteger(seat) && String(seat) === key && seat >= 0 && seat < seats && seat !== viewer(doc),
          400, "策略必须绑定有效的 Bot 座位");
        const profile = prepareProfile(source, getSchema(entry, doc.state, seat));
        doc.profiles[seat] = { profile, hash: digest(profile) };
      }
      store.insert(doc);
      recordResults(doc, entry.adapter.outcome(doc.state));
      return { ...snapshot(doc, entry.adapter), token: tokenFor(id) };
    });
  }
  function* verifiedFrames(doc, adapter, upTo, inspectStep) {
    const initial = makeInitial(adapter, doc);
    check(initial.receipt.commitment === doc.receipt.commitment, 409, "开局承诺核验失败");
    let state = initial.state;
    yield {state,item:null};
    for(let start=1;start<=Math.min(upTo,doc.sequence);start+=32)for (const item of store.events(doc.id,start,Math.min(upTo,start+31))) {
      const batch = [item, ...(item.privateSteps ?? [])];
      for (const [substep, step] of batch.entries()) {
        inspectStep?.("before", state, step, item.sequence, substep);
        state = adapter.apply(state, step.seat, step.action);
        const expected = substep === 0 ? item.primaryStateHash ?? item.stateHash : step.stateHash;
        check(digest(state) === expected, 409, "规则版本或回放状态与记录不一致");
        inspectStep?.("after", state, step, item.sequence, substep);
      }
      if (batch.length > 1) check(digest(state) === item.stateHash, 409, "合并响应终态摘要不符");
      yield {state,item};
    }
  }
  function replayState(doc, adapter, upTo, emit, inspectStep) {
    let state;
    for(const point of verifiedFrames(doc,adapter,upTo,inspectStep)){
      state=point.state;
      if(point.item)emit?.(state,point.item);
    }
    return state;
  }
  function* publicFrames(id,token){
    const doc=access(id,token),adapter=activeEngine(doc);
    for(const {state,item} of verifiedFrames(doc,adapter,doc.sequence)){
      yield {sequence:item?.sequence??0,view:adapter.observe(state,null),outcome:safeOutcome(adapter.outcome(state),doc.game)};
    }
  }
  function applyOne(doc, adapter, state, seat, kind, input, sequence, prepared) {
    const privateResponse = privateWindow(doc, state);
    const legal = adapter.legal(state, seat);
    const view = adapter.observe(state, seat);
    const profile = profileOf(doc, seat)?.profile;
    let action = input;
    let issue;
    if (kind === "step") {
      try {
        if(!prepared&&!profile&&levelOf(doc,seat)===10&&typeof adapter.chooseChampionDetailed==='function') {
          prepared=normalizeChoice(adapter.chooseChampionDetailed(view,legal,10),legal);
        }
        action = prepared ? prepared.action : profile ? chooseBotAction(profile, adapter.signals?.(view, legal) ?? {}, legal) :
          adapter.bot(view, legal, levelOf(doc,seat));
        if (prepared && ['invalid','timeout','error','busy','empty'].includes(prepared.source)) issue="bot-fallback";
      } catch { issue = "bot-fallback"; }
      if (!legal.some(item => legalId(item) === action)) {
        issue = "bot-fallback";
        action = legalId(legal[0]);
      }
    }
    let selected = legal.find(item => legalId(item) === action);
    if (!selected && kind === "actions" && adapter.resolveAction) {
      try { selected = adapter.resolveAction(state, seat, action); }
      catch { throw new HttpError(400, "动作参数不符合规则"); }
    }
    check(selected && typeof legalId(selected) === "string", 400, "当前没有这项合法动作");
    action = legalId(selected);
    let decision;
    const compareReveal = doc.game === "holdem" && eventsModule?.assessReveal;
    const beforeView = compareReveal ? structuredClone(view) : null;
    if (eventsModule?.assessDecision) {
      decision = eventsModule.assessDecision({
        adapter, view, legal: legal.some(item => legalId(item) === action) ? legal : [...legal, selected],
        action, seat, sequence, matchId: doc.id, level: profile?.intelligence ?? levelOf(doc,seat),
        strategy: strategyOf(doc, seat), issue,
      });
    }
    let next;
    try { next = adapter.apply(state, seat, action); }
    catch { throw new HttpError(400, "规则引擎拒绝该动作"); }
    const chance = compareReveal && eventsModule.assessReveal({ adapter, beforeView, afterView: adapter.observe(next, seat),
      decision, seat, sequence, matchId: doc.id });
    const isPublicMove = doc.game !== "chinese-poker"
      && !(doc.game.startsWith("mj-") && (privateResponse || state.phase === "setup"))
      && (typeof selected.publicLabel === "string" || Boolean(adapter.version || adapter.rulesVersion || adapter.ruleSummary));
    const publicLabel = isPublicMove ? (selected.publicLabel ?? selected.label ?? undefined) : undefined;
    const step = { sequence, seat, kind, action, label: selected.label ?? action,
      ...(publicLabel ? { publicLabel } : {}), decision,
      chance: chance || undefined, issue, stateHash: digest(next) };
    if (kind==='step') step.botRuntime=prepared ? {source:prepared.source,elapsedMs:prepared.elapsedMs,budgetMs:prepared.budgetMs} :
      {source:profile?'strategy':issue?'error':'engine-sync'};
    if (doc.game.startsWith("mj-")) step.privateResponse = privateResponse;
    return { next, step };
  }
  function act(id, token, kind, body, prepared, withHistory=true) {
    check(obj(body) && Number.isSafeInteger(body.sequence) && body.sequence >= 0 &&
      typeof body.key === "string" && body.key.trim() && body.key.length <= 128, 400, "需要 sequence 与有效幂等键");
    check(kind === "step" || (typeof body.action === "string" || obj(body.action)), 400, "需要合法动作标识");
    const inputHash = digest([kind, body.sequence, body.action ?? null]);
    return store.transaction(() => {
      const doc = access(id, token);
      const adapter = activeEngine(doc);
      const previous = store.byKey(id, body.key);
      if (previous) {
        check(previous.inputHash === inputHash, 409, "幂等键已用于其他输入");
        const state = previous.sequence === doc.sequence ? doc.state : replayState(doc, adapter, previous.sequence);
        return snapshot(doc, adapter, state, previous.sequence, viewer(doc),withHistory);
      }
      check(doc.sequence === body.sequence, 409, "序号已变化，请刷新对局");
      check(!doc.resignedOutcome, 409, "对局已结束");
      const seat = currentTurn(doc, adapter, doc.state);
      check(seat !== null, 409, "对局已结束");
      check(kind === "step" ? seat !== viewer(doc) : seat === viewer(doc), 409, "当前行动席与请求不符");
      const sequence = doc.sequence + 1;
      const first = applyOne(doc, adapter, doc.state, seat, kind, body.action, sequence, prepared);
      let next = first.next;
      const event = { ...first.step, key: body.key, inputHash };
      // All private Bot replies to this public move are committed atomically.
      // Their count, seat order and individual passes never advance a live
      // client's sequence or reveal which opponents had a legal claim.
      while (privateWindow(doc, next)) {
        const responder = currentTurn(doc, adapter, next);
        if (responder === null || responder === viewer(doc)) break;
        event.privateSteps ??= [];
        check(event.privateSteps.length < doc.seats * 4, 500, "响应阶段未能收敛");
        const response = applyOne(doc, adapter, next, responder, "step", undefined, sequence);
        event.privateSteps.push(response.step);
        next = response.next;
      }
      if (event.privateSteps?.length) {
        event.primaryStateHash = event.stateHash;
        event.stateHash = digest(next);
      }
      doc.sequence = sequence;
      doc.state = next;
      store.append(id, event);
      store.update(doc);
      recordResults(doc, adapter.outcome(next));
      return snapshot(doc, adapter,doc.state,doc.sequence,viewer(doc),withHistory);
    });
  }
  // No SQLite write transaction is open while the isolated model thinks.
  // act() rechecks the authoritative sequence and handles a repeated key.
  function normalizeChoice(result,legal) {
    const allowed=new Set(['champion','baseline','invalid','timeout','error','busy','empty']);
    const valid=legal.some(a=>legalId(a)===result?.action);
    return {action:valid?result.action:legalId(legal[0]),source:!result?'error':!valid?'invalid':allowed.has(result.source)?result.source:'error',
      elapsedMs:Number.isFinite(result?.elapsedMs)?Math.max(0,result.elapsedMs):null,budgetMs:Number.isFinite(result?.budgetMs)?Math.max(0,result.budgetMs):null};
  }
  async function advanceBot(id,token,body,canCommit=()=>true,withHistory=true) {
    const doc=access(id,token), adapter=activeEngine(doc), seat=currentTurn(doc,adapter,doc.state);
    if (!obj(body) || typeof body.key!=='string' || body.key.length>128 || !body.key.trim() ||
        doc.sequence!==body.sequence || store.byKey(id,body.key) || seat===null || viewer(doc)===seat ||
        profileOf(doc,seat) || levelOf(doc,seat)!==10 || typeof adapter.chooseChampionAsync!=='function') {
      return act(id,token,'step',body,undefined,withHistory);
    }
    const legal=adapter.legal(doc.state,seat);
    let result;
    try { result=await adapter.chooseChampionAsync(adapter.observe(doc.state,seat),legal,10); } catch {}
    check(canCommit(),409,'后台服务已停止，本手将在重启后继续');
    return act(id,token,'step',body,normalizeChoice(result,legal),withHistory);
  }
  function replay(id, token, { from = 1, limit = 128 } = {}, inspection, spectator = false) {
    check(Number.isSafeInteger(from) && from >= 1 && Number.isInteger(limit) && limit >= 1 && limit <= 256,
      400, "回放页范围无效");
    const doc = access(id, token);
    const adapter = activeEngine(doc);
    const seat = spectator ? null : observationSeat(doc, adapter, inspection);
    const end = Math.min(doc.sequence, from + limit - 1);
    const events = [];
    let privateResponses = [];
    const inspect = inspection ? (phase, state, step, sequence, substep) => {
      if (sequence < from || step.seat !== seat || !step.privateResponse) return;
      const view = structuredClone(adapter.observe(state, seat));
      if (phase === "before") privateResponses.push({ sequence, substep, seat, action: step.action, label: step.label, before: view });
      else privateResponses.at(-1).view = view;
    } : undefined;
    replayState(doc, adapter, end, (state, event) => {
      if (event.sequence >= from) {
        const frame = { ...compactEvent(doc, event, seat), view: adapter.observe(state, seat), outcome: safeOutcome(adapter.outcome(state), doc.game) };
        if (privateResponses.length) frame.privateResponses = privateResponses;
        events.push(frame);
      }
      privateResponses = [];
    }, inspect);
    return { id, game: doc.game, version: doc.version, sequence: doc.sequence, commitment: doc.receipt,
      initial: from === 1 ? adapter.observe(makeInitial(adapter, doc).state, seat) : undefined,
      events, nextSequence: end < doc.sequence ? end + 1 : null };
  }
  function analysis(id, token, filters = {}, inspection, spectator = false, leagueOnly = false) {
    const doc = access(id, token);
    const adapter = activeEngine(doc);
    check(eventsModule?.summarizeDecisions, 503, "决策分析组件尚未加载");
    const seat = spectator ? null : observationSeat(doc, adapter, inspection);
    const finished = Boolean(adapter.outcome(doc.state));
    const events = store.events(id);
    const decisions = [];
    for (const event of events) {
      const batch = [event, ...(inspection ? event.privateSteps ?? [] : [])];
      for (const [substep, step] of batch.entries()) {
        if (!step.decision || hiddenFrom(doc, step, seat)) continue;
        if (inspection && step.privateResponse && step.seat === seat) {
          decisions.push({ ...step.decision, replaySequence: event.sequence, replaySubstep: substep });
        } else decisions.push(step.decision);
      }
    }
    const chanceEvents = events.map(item => item.chance).filter(Boolean);
    const summary = eventsModule.summarizeDecisions(decisions, { ...filters, viewerSeat: seat, finished, chanceEvents });
    if (leagueOnly) {
      const runtime={};
      if (finished) for (const e of events) for (const step of [e,...(inspection ? e.privateSteps??[] : [])]) {
        if (!step.botRuntime || hiddenFrom(doc,step,seat) || filters.seat!==undefined && filters.seat!==step.seat) continue;
        const key=step.botRuntime.source;
        runtime[key]=(runtime[key]??0)+1;
      }
      return {...summary,runtime};
    }
    const since = new Date(Date.now() - 30 * 86400000).toISOString();
    const records = store.resultWindow(doc.game, since).filter(record => record.rule === doc.version).map(record => ({
      ...record, player: publicActor(record.player), strategy: publicActor(record.strategy), opponents: record.opponents.map(publicActor),
    }));
    const players = Array.from({ length: doc.seats }, (_, i) => strategyOf(doc, i));
    const historical = Array.from({ length: doc.seats }, (_, i) => {
      const strategy = strategyOf(doc, i);
      const opponents = players.filter((_, s) => s !== i);
      const stats = eventsModule.empiricalStats?.(records, { game: doc.game, seat: i, strategy, opponents, from: since });
      return { seat: i, strategy, ...(stats ?? { available: false }) };
    });
    return { ...summary, historical, historicalWindow: { from: since, maxSeatResults: 7000,
      scope: "本机匿名同席位统计，限相同规则、策略和对手组合" } };
  }
  function audit(id, token) {
    check(auditToken && equalTokens(auditToken, token), 403, "需要服务端配置的审计凭据");
    const doc = store.read(id);
    check(doc, 404, "对局不存在");
    const adapter = activeEngine(doc);
    check(adapter.outcome(doc.state), 409, "对局结束后才能核验随机种子");
    const state = replayState(doc, adapter, doc.sequence);
    check(digest(state) === digest(doc.state), 409, "终态摘要不符");
    return { receipt: doc.receipt, seedHex: doc.seed, context: contextOf(doc),
      events: store.events(id).flatMap(event => [event, ...(event.privateSteps ?? [])].map((step, substep) => ({
        sequence: event.sequence, substep, seat: step.seat, action: step.action,
        stateHash: substep === 0 ? event.primaryStateHash ?? event.stateHash : step.stateHash,
      }))),
      stateHash: digest(state), verified: true };
  }
  function botDraft(kind, body) {
    check(obj(body), 400, "需要策略参数");
    const schema = getSchema(entryFor(body.game));
    if (kind === "validate") {
      const profile = prepareProfile(body.profile, schema);
      return { profile, hash: digest(profile) };
    }
    check(botAuthoring?.compileStrategy, 503, "文本策略编译器尚未加载");
    return botAuthoring.compileStrategy(body, schema);
  }
  function undo(id, token, body) {
    check(obj(body) && Number.isSafeInteger(body.sequence) && body.sequence >= 0, 400, "需要有效的序号");
    return store.transaction(() => {
      const doc = access(id, token);
      const adapter = activeEngine(doc);
      check(doc.mode === "pve" && !doc.resignedOutcome && !adapter.outcome(doc.state), 409, "仅限进行中的 PVE 练习局悔棋");
      check(doc.sequence === body.sequence, 409, "序号已变化，请刷新对局");
      const own = viewer(doc);
      const allEvents = store.events(id, 1, doc.sequence);
      let targetSeq = -1;
      for (let i = allEvents.length - 1; i >= 0; i--) {
        if (allEvents[i].seat === own) {
          targetSeq = allEvents[i].sequence - 1;
          break;
        }
      }
      check(targetSeq >= 0, 409, "还没有可悔棋的历史步骤");
      const restored = targetSeq === 0 ? makeInitial(adapter, doc).state : replayState(doc, adapter, targetSeq);
      store.truncateEvents(id, targetSeq);
      doc.sequence = targetSeq;
      doc.state = restored;
      store.update(doc);
      return snapshot(doc, adapter);
    });
  }
  function resign(id, token, body) {
    check(obj(body) && Number.isSafeInteger(body.sequence) && body.sequence >= 0, 400, "需要有效的序号");
    return store.transaction(() => {
      const doc = access(id, token);
      const adapter = activeEngine(doc);
      check(doc.mode === "pve", 409, "仅限 PVE 对局认输");
      if (doc.resignedOutcome || adapter.outcome(doc.state)) return snapshot(doc, adapter);
      check(doc.sequence === body.sequence, 409, "序号已变化，请刷新对局");
      const own = viewer(doc);
      const winners = Array.from({ length: doc.seats }, (_, i) => i).filter(i => i !== own);
      const scores = Array.from({ length: doc.seats }, (_, i) => (i === own ? 0 : 1));
      doc.resignedOutcome = { winners, scores, reason: "玩家认输" };
      store.update(doc);
      recordResults(doc, doc.resignedOutcome);
      return snapshot(doc, adapter);
    });
  }
  function preview(id, token, body) {
    check(obj(body) && body.action !== undefined, 400, "需要预览动作参数");
    const doc = access(id, token);
    const adapter = activeEngine(doc);
    const seat = viewer(doc);
    check(seat !== null && !doc.resignedOutcome && !adapter.outcome(doc.state), 409, "当前不可预览");
    if (typeof adapter.resolveAction === "function") {
      try {
        const resolved = adapter.resolveAction(doc.state, seat, body.action);
        return { ok: true, resolved };
      } catch (error) {
        return { ok: false, error: error.message || "动作不符合规则" };
      }
    }
    const legal = adapter.legal(doc.state, seat) || [];
    const matched = legal.find(a => legalId(a) === String(body.action));
    return matched ? { ok: true, resolved: matched } : { ok: false, error: "当前没有这项合法动作" };
  }
  const readMatch = (id, token, spectator = false,withHistory=true) => {
    const doc = access(id, token);
    return snapshot(doc, activeEngine(doc), doc.state, doc.sequence, spectator ? null : viewer(doc),withHistory);
  };
  return { createMatch, readMatch, act, advanceBot, undo, resign, preview, replay, publicFrames, analysis, audit, botDraft };
}
