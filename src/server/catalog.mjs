import { createHash, randomUUID } from "node:crypto";
import { existsSync, readFileSync, readdirSync, statSync, mkdirSync, writeFileSync, renameSync, unlinkSync } from "node:fs";
import { basename, dirname, join, relative, resolve, sep } from "node:path";
import { pathToFileURL } from "node:url";
import { openRandom } from "./random.mjs";
import { publicBotContract } from "./bot-contract.mjs";
import { championAdapter } from "../platform/champion.mjs";

const listings = [
  ["go", "围棋", "棋类", 2, 2], ["gomoku", "五子棋", "棋类", 2, 2],
  ["mj-riichi", "日本立直麻将", "麻将", 4, 4], ["mj-sichuan", "四川麻将", "麻将", 4, 4],
  ["mj-guangdong", "广东麻将", "麻将", 4, 4], ["mj-tuidaohu", "推倒胡", "麻将", 4, 4],
  ["mj-hunan", "湖南麻将", "麻将", 4, 4], ["mj-changsha", "长沙麻将", "麻将", 4, 4],
  ["tanks", "坦克大战", "街机", 4, 6], ["xiangqi", "中国象棋", "棋类", 2, 2],
  ["chess", "国际象棋", "棋类", 2, 2], ["holdem", "德州扑克", "纸牌", 2, 7],
  ["blackjack", "二十一点", "纸牌", 1, 7], ["chinese-poker", "十三水", "纸牌", 2, 4],
  ["tetris", "俄罗斯方块", "街机", 1, 2],
];
const required = ["create", "observe", "actors", "legal", "apply", "outcome", "bot"];
const privateFields = new Set(["__proto__", "constructor", "prototype", "token", "seed", "seedhex", "rng", "deck",
  "deckorder", "fixeddeck", "shoe", "fixedshoe", "wall", "wallspec", "fixedwall", "dice", "diceroll", "diceresult",
  "hand", "hands", "state", "initialstate", "privatestate"]);

// Copy only bounded, static rule metadata. Getters, hooks and match contents
// must never execute or be serialized through the public catalogue.
function ruleSummary(adapter) {
  const source = Object.getOwnPropertyDescriptor(adapter, "ruleSummary")?.value;
  if (source == null) return undefined;
  let nodes = 0;
  function copy(value, depth) {
    if (++nodes > 256 || depth > 5) throw new Error("规则摘要过长");
    if (value === null || typeof value === "boolean" || Number.isFinite(value)) return value;
    if (typeof value === "string" && value.length <= 2048) return value;
    if (Array.isArray(value) && value.length <= 64) {
      return Array.from({ length: value.length }, (_, i) => copy(Object.getOwnPropertyDescriptor(value, i)?.value, depth + 1));
    }
    if (!value || typeof value !== "object" || Object.getPrototypeOf(value) !== Object.prototype) {
      throw new Error("规则摘要不是静态 JSON");
    }
    const fields = Object.entries(Object.getOwnPropertyDescriptors(value));
    if (fields.length > 64) throw new Error("规则摘要字段过多");
    return Object.fromEntries(fields.filter(([key, d]) => d.enumerable && !privateFields.has(key.toLowerCase()))
      .map(([key, d]) => [key, copy(d.value, depth + 1)]));
  }
  try {
    const summary = copy(source, 0);
    if (Buffer.byteLength(JSON.stringify(summary)) <= 16384) return summary;
  } catch { /* An incomplete rule card does not make a healthy game unavailable. */ }
  return undefined;
}

function codeVersion(root, id) {
  const hash = createHash("sha256");
  function add(path) {
    for (const entry of readdirSync(path, { withFileTypes: true }).sort((a, b) => a.name < b.name ? -1 : 1)) {
      const file = join(path, entry.name);
      // These two companion files version the official strategy rather than
      // the game rules. Existing archives retain the exact previous rule hash.
      if (path === join(root,id) && ["champion.mjs", "champion.json"].includes(entry.name)) continue;
      if (["test", "tests", "__tests__"].includes(entry.name) || /\.(test|spec)\.[cm]?js$/.test(entry.name)) continue;
      if (entry.isDirectory()) add(file);
      if (!entry.isFile() || !/\.(?:m?js|cjs|json|wasm)$/i.test(entry.name)) continue;
      hash.update(relative(root, file).split(sep).join("/")).update("\0");
      const bytes = readFileSync(file);
      hash.update(entry.name.endsWith(".wasm") ? bytes : bytes.toString("utf8").replaceAll("\r\n", "\n")).update("\0");
    }
  }
  add(join(root, id));
  if (id.startsWith("mj-") && existsSync(join(root, "mahjong-core"))) add(join(root, "mahjong-core"));
  return hash.digest("hex");
}

function inspectChampion(directory,id) {
  const manifestPath=join(directory,"champion.json"), modulePath=join(directory,"champion.mjs");
  if (statSync(manifestPath).size>32768 || statSync(modulePath).size>2*1024*1024) throw Error("冠军文件过大");
  const manifest=readFileSync(manifestPath,"utf8").replace(/^\uFEFF/,"").replaceAll("\r\n","\n");
  const code=readFileSync(modulePath,"utf8").replaceAll("\r\n","\n");
  const m=JSON.parse(manifest);
  const string=(s,limit=2048)=>typeof s==="string" && s.trim().length>0 && s.length<=limit;
  if (m.game!==id || !string(m.id,96) || !/^[a-z0-9][a-z0-9._-]*$/.test(m.id) ||
      !string(m.name,100) || m.author!=="Gemini 4 Neon X High" ||
      !string(m.version,64) || !/^[0-9]+\.[0-9]+\.[0-9]+(?:[-+][a-zA-Z0-9.-]+)?$/.test(m.version) ||
      !string(m.algorithm) || !string(m.objective)) throw Error("冠军清单元数据无效");
  const fields={};
  for (const key of ["abilities","budget"]) {
    if (!m[key] || typeof m[key]!=="object" || Array.isArray(m[key])) throw Error("冠军能力或预算缺失");
    fields[key]=ruleSummary({ruleSummary:m[key]});
    if (!fields[key] || !Object.keys(fields[key]).length) throw Error("冠军能力或预算无效");
  }
  if (!Array.isArray(m.limitations) || !m.limitations.length || m.limitations.length>32 ||
      !m.limitations.every(v=>string(v)) || !Array.isArray(m.sources) || m.sources.length>32) throw Error("冠军说明无效");
  const sources=m.sources.filter(v=>{
    if (!string(v)) return false;
    try { const u=new URL(v); return ["https:","http:"].includes(u.protocol) && !u.username && !u.password; }
    catch { return false; }
  });
  const fingerprint=createHash("sha256").update("arena-champion/1\0").update(code).update("\0").update(manifest).digest("hex");
  const url=pathToFileURL(modulePath);
  url.searchParams.set("revision",fingerprint);
  return {url:url.href,code,manifest,card:{id:m.id,game:id,name:m.name,author:m.author,version:m.version,algorithm:m.algorithm,
    ...fields,objective:m.objective,sources,limitations:m.limitations,fingerprint}};
}

function archiveChampion(champion, folder) {
  mkdirSync(folder,{recursive:true});
  for (const [name,data] of [["champion.mjs",champion.code],["champion.json",champion.manifest]]) {
    const target=join(folder,name);
    if (existsSync(target) && readFileSync(target,"utf8")===data) continue;
    const temp=target+"."+randomUUID()+".tmp";
    try {
      writeFileSync(temp,data,{flag:"wx",mode:0o600});
      renameSync(temp,target);
    } finally { if (existsSync(temp)) unlinkSync(temp); }
  }
}

// An isolated example round permits older adapters to expose a usable opening
// vocabulary. A declared table takes precedence and can include later actions.
function openingContract(adapter) {
  const { rng } = openRandom("00".repeat(32), { purpose: "public-schema", game: adapter.id });
  const state = adapter.create({ seats: adapter.minSeats, rng, options: {} });
  const actions = new Map();
  const signals = new Set();
  for (const seat of adapter.actors(state)) {
    const legal = adapter.legal(state, seat);
    const observation = adapter.observe(state, seat);
    for (const action of legal) if (typeof action.id === "string") actions.set(action.id, action.label ?? action.id);
    for (const [key, value] of Object.entries(adapter.signals?.(observation, legal) ?? {})) {
      if (Number.isFinite(value)) signals.add(key);
    }
  }
  return { source: "opening", game: adapter.id, signals: [...signals], actions: [...actions.keys()],
    actionLabels: Object.fromEntries(actions) };
}

export async function loadCatalog(gamesDirectory,{archiveDirectory}={}) {
  gamesDirectory=resolve(gamesDirectory);
  const project=basename(gamesDirectory)==="games" && basename(dirname(gamesDirectory))==="src"
    ? resolve(gamesDirectory,"../..") : gamesDirectory;
  const archiveRoot=resolve(archiveDirectory ?? join(process.env.ARENA_DATA_DIRECTORY ?? join(project,".arena-local"),"champion-archive"));
  const games = [];
  const engines = new Map();
  const baselines = new Map();
  const history = new Map();
  for (const [id, title, category, minSeats, maxSeats] of listings) {
    const row = { id, title, category, minSeats, maxSeats, ready: false };
    const entry = join(gamesDirectory, id, "index.mjs");
    if (existsSync(entry)) try {
      const adapter = (await import(pathToFileURL(entry))).default;
      if (adapter?.id !== id || !required.every(key => typeof adapter[key] === "function") ||
          !Number.isInteger(adapter.minSeats) || !Number.isInteger(adapter.maxSeats) ||
          adapter.minSeats < minSeats || adapter.maxSeats > maxSeats || adapter.maxSeats < adapter.minSeats) {
        throw new Error("游戏适配器未满足接口合同：" + id);
      }
      const code = codeVersion(gamesDirectory, id);
      const version = String(adapter.version ?? adapter.rulesVersion ?? "v1") + "@" + code;
      Object.assign(row, { ready: true, minSeats: adapter.minSeats, maxSeats: adapter.maxSeats, version, rulesVersion:version });
      row.botContract = publicBotContract(adapter) ?? openingContract(adapter);
      if (Array.isArray(adapter.publicOptions)) {
        row.publicOptions = adapter.publicOptions.filter(k => typeof k === "string" &&
          (!privateFields.has(k.toLowerCase()) || id === "blackjack" && k === "hands"));
      }
      if (Array.isArray(adapter.publicOptionDetails)) {
        const details = ruleSummary({ ruleSummary: adapter.publicOptionDetails });
        if (Array.isArray(details)) row.publicOptionDetails = details;
      }
      const rules = ruleSummary(adapter);
      if (rules !== undefined) row.ruleSummary = rules;
      const baseline={adapter,row:{...row}};
      baselines.set(id,baseline);
      let current=adapter;
      try {
        const gameDirectory=join(gamesDirectory,id);
        if (existsSync(join(gameDirectory,"champion.json")) || existsSync(join(gameDirectory,"champion.mjs"))) {
          const champion=inspectChampion(gameDirectory,id);
          if (typeof (await import(champion.url)).chooseChampion!=="function") throw Error("缺少 chooseChampion");
          const folder=join(archiveRoot,id,code,champion.card.fingerprint);
          archiveChampion(champion,folder);
          row.champion=champion.card;
          row.version=version+"+champion."+champion.card.fingerprint;
          current=championAdapter(adapter,pathToFileURL(join(folder,"champion.mjs")).href,pathToFileURL(entry).href);
        }
      } catch { row.championStatus="unavailable"; }
      engines.set(id, { adapter:current, row });
    } catch {
      row.ready = false;
      row.unavailableReason = "插件未通过加载检查";
      console.warn("跳过未能加载的游戏插件", id);
    }
    games.push(row);
  }
  return { games, get(id,version) {
    const current=engines.get(id);
    if (version===undefined || current?.row.version===version) return current;
    const baseline=baselines.get(id);
    if (baseline?.row.version===version) return baseline;
    if (!baseline || typeof version!=="string" || !version.startsWith(baseline.row.rulesVersion+"+champion.")) return;
    const digest=version.slice((baseline.row.rulesVersion+"+champion.").length);
    if (!/^[a-f0-9]{64}$/.test(digest)) return;
    const key=id+"/"+version;
    if (history.has(key)) return history.get(key);
    try {
      const ruleHash=baseline.row.rulesVersion.slice(-64);
      const saved=inspectChampion(join(archiveRoot,id,ruleHash,digest),id);
      if (saved.card.fingerprint!==digest) return;
      const adapter=championAdapter(baseline.adapter,saved.url,pathToFileURL(join(gamesDirectory,id,"index.mjs")).href);
      const archived={adapter,row:{...baseline.row,version,champion:saved.card}};
      history.set(key,archived);
      return archived;
    } catch { return; }
  }};
}
