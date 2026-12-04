import { existsSync } from "node:fs";
import { resolve, join } from "node:path";
import { fileURLToPath } from "node:url";
import { setTimeout as delay } from "node:timers/promises";
import { openStorage } from "../../src/server/storage.mjs";

const args = process.argv.slice(2);
if (args.length < 2 || args.length > 4)
  throw Error(
    "用法：node scripts/strength-report/open-season.mjs <本机HTTP地址> <赛季幂等标识> [游戏或all] [每款局数或qualify]",
  );
const [address, season, pick = "all", hands = "qualify"] = args;
const origin = new URL(address);
if (
  !["localhost", "127.0.0.1", "[::1]"].includes(origin.hostname) ||
  origin.protocol !== "http:" ||
  origin.username ||
  origin.password
)
  throw Error("揭幕赛管理只连接本机服务");
if (
  !/^[A-Za-z0-9_-]{1,45}$/.test(season) ||
  (hands !== "qualify" && (!/^\d+$/.test(hands) || +hands < 1 || +hands > 1000))
)
  throw Error("无效的赛季标识或手数");
const directory = resolve(
  process.env.ARENA_DATA_DIRECTORY ??
    fileURLToPath(new URL("../../.arena-local/", import.meta.url)),
);
if (!existsSync(join(directory, "arena.sqlite")))
  throw Error("请指定已在运行的服务数据目录");
const store = openStorage(directory);
const key = store.derive("developer", "postgame-inspection-v1");
store.close();
async function api(path, body) {
  const result = await fetch(new URL(path, origin), {
    method: body ? "POST" : "GET",
    headers: body
      ? { "Content-Type": "application/json", "X-Arena-Developer": key }
      : {},
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await result.json();
  if (!result.ok) throw Error(result.status + " " + data.error);
  return data;
}
const { games } = await api("/api/league/games");
const roster = games.filter((g) => pick === "all" || g.id === pick);
if (!roster.length || roster.some((g) => !g.ready || !g.champion))
  throw Error("揭幕赛需要所有选中游戏有已加载的签名强档");
const pending = [];
const counts = new Map(
  roster.map((game) => [
    game.id,
    hands === "qualify" ? game.minSamples : Number(hands),
  ]),
);
if (
  [...counts.values()].some(
    (n) => !Number.isSafeInteger(n) || n < 1 || n > 1000,
  )
)
  throw Error("无效的发布赛门槛");
for (let round = 0; round < Math.max(...counts.values()); round++)
  for (const game of roster) {
    if (round >= counts.get(game.id)) continue;
    const id =
      season + "-" + game.id + "-" + String(round + 1).padStart(4, "0");
    pending.push({ game: game.id, key: id, version:game.version });
  }
const active = new Map(),
  scores = new Map();
while (pending.length || active.size) {
  while (pending.length && active.size < 6) {
    const job = pending.shift();
    const t = await api("/api/league/exhibitions", job);
    active.set(t.id, { game: job.game, started: Date.now() });
  }
  for (const [id, e] of active) {
    const t = await api("/api/league/tables/" + id);
    if (t.status === "blocked")
      throw Error("服务等待恢复 " + id + " " + (t.issue ?? ""));
    if (t.status === "finished") {
      active.delete(id);
      scores.set(e.game, (scores.get(e.game) ?? 0) + 1);
      console.log(e.game, scores.get(e.game), id);
    } else if (Date.now() - e.started > 30 * 60 * 1000)
      throw Error("桌仍在运行，可用相同赛季标识继续 " + id);
  }
  if (active.size) await delay(500);
}
console.log(JSON.stringify(Object.fromEntries(scores)));
