import { createServer } from "node:http";
import { createReadStream, existsSync, realpathSync, statSync } from "node:fs";
import { extname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { loadCatalog } from "./catalog.mjs";
import { createMatchService } from "./matches.mjs";
import { check, HttpError, openStorage } from "./storage.mjs";
import { createLeague } from "../league/index.mjs";
import { attachWebSocketServer } from "./ws.mjs";
import { createRealtimeManager } from "../realtime/session.mjs";
import { realtimeTanksEngine } from "../games/tanks/realtime.mjs";
import { realtimeTetrisEngine } from "../games/tetris/realtime.mjs";
import { createAgentRegistry } from "../runtime/agent-host.mjs";
import { runHeadlessBatch } from "../league/fairness.mjs";

const project = fileURLToPath(new URL("../../", import.meta.url));
const mime = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8", ".json": "application/json; charset=utf-8",
  ".css": "text/css; charset=utf-8", ".svg": "image/svg+xml", ".png": "image/png",
  ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp", ".ico": "image/x-icon",
  ".woff2": "font/woff2", ".woff": "font/woff", ".avif": "image/avif" };

async function optionalModule(path) {
  return existsSync(path) ? import(pathToFileURL(path)) : null;
}

function json(res, status, result) {
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
  res.end(JSON.stringify(result));
}

async function readBody(req) {
  if (req.method !== "POST") return {};
  check((req.headers["content-type"] ?? "").split(";")[0].trim() === "application/json", 415, "需要 JSON 请求");
  const chunks = [];
  let total = 0;
  for await (const chunk of req) {
    total += chunk.length;
    check(total <= 256 * 1024, 413, "上传内容超过 256 KiB");
    chunks.push(chunk);
  }
  try { return JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}"); }
  catch { throw new HttpError(400, "JSON 格式错误"); }
}

function staticFile(req, res, directory, pathname) {
  check(req.method === "GET" || req.method === "HEAD", 405, "不支持该请求方式");
  let path;
  try { path = decodeURIComponent(pathname); } catch { throw new HttpError(400, "路径编码无效"); }
  check(!/[\\:\0]/.test(path) && !path.split("/").some(part => part.startsWith(".")), 404, "资源不存在");
  check(existsSync(directory), 404, "前端尚未集成");
  const root = realpathSync(directory);
  let candidate = resolve(root, "." + (path === "/" ? "/index.html" : path));
  if (!existsSync(candidate) && !extname(path) && (req.headers.accept ?? "").includes("text/html")) {
    candidate = join(root, "index.html");
  }
  check(existsSync(candidate), 404, "资源不存在");
  candidate = realpathSync(candidate);
  const rel = relative(root, candidate);
  check(rel && !isAbsolute(rel) && rel !== ".." && !rel.startsWith(".." + sep) && statSync(candidate).isFile(),
    404, "资源不存在");
  res.writeHead(200, { "Content-Type": mime[extname(candidate).toLowerCase()] ?? "application/octet-stream",
    "Cache-Control": "no-cache" });
  if (req.method === "HEAD") return res.end();
  const stream = createReadStream(candidate);
  stream.on("error", () => res.destroy());
  stream.pipe(res);
}

export async function createArenaServer({
  directory = join(project, ".arena-local"), publicDirectory = join(project, "public"),
  catalog, eventsModule, botAuthoring, auditToken = process.env.ARENA_AUDIT_TOKEN, leagueTickMs, leagueWorkers,
} = {}) {
  catalog ??= await loadCatalog(join(project, "src", "games"),{archiveDirectory:join(directory,'champion-archive')});
  if (eventsModule === undefined) eventsModule = await optionalModule(join(project, "src", "events", "index.mjs"));
  if (botAuthoring === undefined) botAuthoring = await optionalModule(join(project, "src", "bot-authoring", "index.mjs"));
  const store = openStorage(directory);
  const service = createMatchService({ catalog, store, eventsModule, botAuthoring, auditToken });
  const league = createLeague({ directory, catalog, service, derive:store.derive, tickMs:leagueTickMs,workers:leagueWorkers });
  const tournament = await eventsModule?.createTournamentApi?.({
    directory: join(directory, "tournaments"), createMatch: service.createMatch, readMatch: service.readMatch,
  });
  const realtime = createRealtimeManager();
  realtime.registerEngine(realtimeTanksEngine);
  realtime.registerEngine(realtimeTetrisEngine);
  const agentRegistry = createAgentRegistry();
  const server = createServer(async (req, res) => {
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Referrer-Policy", "no-referrer");
    try {
      const host = req.headers.host;
      check(host && /^(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/i.test(host), 403, "仅提供本机访问");
      const url = new URL(req.url, "http://" + host);
      check(url.host === host && (!req.headers.origin || req.headers.origin === "http://" + host), 403, "来源无效");
      const path = url.pathname;
      if (!path.startsWith("/api/")) return staticFile(req, res, publicDirectory, path);
      const token = /^Bearer ([^\s]+)$/.exec(req.headers.authorization ?? "")?.[1];
      const { method } = req;
      const body = await readBody(req);
      if (path.startsWith('/api/league/')) {
        const result=league.request({method,path,body,token,query:url.searchParams,developerKey:req.headers['x-arena-developer']});
        if (result) return json(res,result.status??200,result.body);
        throw new HttpError(404,'排名联赛接口不存在');
      }
      if (method === "GET" && path === "/api/catalog") return json(res, 200, { games: catalog.games, tournamentEntrants: true });
      if (method === "POST" && path === "/api/matches") return json(res, 201, service.createMatch(body));
      const bot = /^\/api\/bots\/(compile|validate)$/.exec(path);
      if (method === "POST" && bot) return json(res, 200, service.botDraft(bot[1], body));
      const match = /^\/api\/matches\/([\da-f-]{32,36})(?:\/(developer\/analysis|developer\/replay|actions|step|undo|resign|preview|analysis|replay|audit))?$/.exec(path);
      if (match) {
        const [, id, route] = match;
        if (method === "GET" && !route) return json(res, 200, service.readMatch(id, token));
        if (method === "POST" && route === "step") return json(res, 200, await service.advanceBot(id,token,body));
        if (method === "POST" && route === "actions") return json(res, 200, service.act(id, token, route, body));
        if (method === "POST" && route === "undo") return json(res, 200, service.undo(id, token, body));
        if (method === "POST" && route === "resign") return json(res, 200, service.resign(id, token, body));
        if (method === "POST" && route === "preview") return json(res, 200, service.preview(id, token, body));
        const requestedSeat = url.searchParams.get("seat");
        const inspection = route?.startsWith("developer/") ? {
          key: req.headers["x-arena-developer"],
          seat: requestedSeat !== null && /^\d+$/.test(requestedSeat) ? Number(requestedSeat) : NaN,
        } : undefined;
        if (method === "GET" && (route === "analysis" || route === "developer/analysis")) {
          const filters = {};
          if (url.searchParams.has("seat")) filters.seat = Number(url.searchParams.get("seat"));
          if (url.searchParams.has("strategy")) filters.strategy = url.searchParams.get("strategy");
          return json(res, 200, service.analysis(id, token, filters, inspection));
        }
        if (method === "GET" && route === "audit") return json(res, 200, service.audit(id, token));
        if (method === "GET" && (route === "replay" || route === "developer/replay")) {
          const paging = {};
          for (const key of ["from", "limit"]) if (url.searchParams.has(key)) paging[key] = Number(url.searchParams.get(key));
          return json(res, 200, service.replay(id, token, paging, inspection));
        }
      }
      if (path === "/api/agents" && method === "GET") {
        return json(res, 200, {
          runtimes: ["js-worker", "wasm", "stdio", "ws-remote"],
          agents: agentRegistry.list(),
        });
      }
      if (path === "/api/agents/register" && method === "POST") {
        try {
          const registered = await agentRegistry.register(body);
          return json(res, 201, registered);
        } catch (err) {
          throw new HttpError(400, err.message || "算法注册校验失败");
        }
      }
      if (path === "/api/agents/arena-match" && method === "POST") {
        const game = String(body.game || "gomoku");
        const useRealtime = Boolean(body.realtime && (game === "tanks" || game === "tetris"));
        const entry = catalog.get(game);
        check(useRealtime || entry, 404, "指定的游戏引擎不存在");
        const agentSpec = body.agentId
          ? agentRegistry.get(body.agentId)
          : (body.code ? { id: "inline", name: String(body.name || "自定义算法"), kind: "js-worker", code: body.code } : null);
        check(agentSpec, 400, "请提供已注册的 agentId 或 JS 算法源码 code");
        const opponentLevel = Math.max(1, Math.min(10, Number(body.opponentLevel ?? 10)));
        const matchesCount = Math.max(1, Math.min(12, Number(body.matches ?? 2)));
        const seats = useRealtime
          ? (game === "tanks" ? Math.max(2, Math.min(4, Number(body.seats ?? 4))) : 2)
          : Math.max(entry.row.minSeats, Math.min(entry.row.maxSeats, Number(body.seats ?? entry.row.minSeats)));
        const entrants = [
          { id: agentSpec.id, name: agentSpec.name, kind: "track-b", spec: agentSpec },
          ...Array.from({ length: seats - 1 }, (_, i) => ({
            id: `champion-L${opponentLevel}-${i + 1}`,
            name: opponentLevel >= 10 ? `官方冠军 L10 #${i + 1}` : `内置 Bot L${opponentLevel} #${i + 1}`,
            kind: "builtin",
            level: opponentLevel,
          })),
        ];
        try {
          const report = await runHeadlessBatch({
            adapter: useRealtime ? null : entry.adapter,
            realtimeEngine: useRealtime ? realtime.engines.get(game) : null,
            entrants,
            matches: matchesCount,
            openingBook: body.openingBook !== false,
            duplicate: body.duplicate !== false,
            timeoutMs: Math.max(20, Math.min(500, Number(body.timeoutMs ?? 120))),
            agentFactory: (e, cfg) => agentRegistry.instantiate(e.spec, cfg),
          });
          return json(res, 200, report);
        } catch (err) {
          throw new HttpError(400, err.message || "算法对战执行失败");
        }
      }
      if (path === "/api/realtime/rooms" && method === "POST") {
        const result = realtime.createRoom(body);
        if (result.error) throw new HttpError(result.status || 400, result.error);
        return json(res, result.status || 201, result.body);
      }
      const rtMatch = /^\/api\/realtime\/rooms\/([\da-f-]{32,36})(?:\/(replay|control|input))?$/.exec(path);
      if (rtMatch) {
        const [, rid, rRoute] = rtMatch;
        const room = realtime.getRoom(rid);
        check(room, 404, "实时房间不存在或已过期");
        const role = room.tokenRole(token);
        if (!rRoute && method === "GET") {
          check(role, 401, "缺少有效房间令牌");
          return json(res, 200, { id: room.id, game: room.game, mode: room.mode, seats: room.seats, state: room.observe(role.seat) });
        }
        if (rRoute === "replay" && method === "GET") {
          return json(res, 200, room.getReplay());
        }
        if (rRoute === "control" && method === "POST") {
          check(role, 401, "缺少有效房间令牌");
          room.handleControl(body.action);
          return json(res, 200, { ok: true, paused: room.paused, state: room.observe(role.seat) });
        }
        if (rRoute === "input" && method === "POST") {
          check(role && role.seat != null, 401, "需要玩家席位令牌");
          room.submitInput(role.seat, body);
          return json(res, 200, { ok: true, tick: room.state.tick });
        }
      }
      if (path === "/api/tournaments" || path.startsWith("/api/tournaments/")) {
        check(tournament, 503, "赛事组件尚未加载");
        const response = await tournament({ method, path, body, token });
        if (response) return json(res, response.status, response.body);
      }
      throw new HttpError(404, "接口不存在");
    } catch (error) {
      const status = Number.isInteger(error.status) && error.status >= 400 && error.status <= 599 ? error.status : 500;
      if (status === 500) console.error("本机竞技服务内部错误", error.name);
      if (!res.headersSent) json(res, status, { error: status === 500 ? "服务内部错误" : error.message });
      else res.destroy();
    }
  });
  const wsServer = attachWebSocketServer(server, {
    onUpgrade({ url }) {
      const m = /^\/ws\/realtime\/([\da-f-]{32,36})$/.exec(url.pathname);
      if (!m) return { ok: false, status: 404, reason: "Unknown WebSocket Route" };
      const room = realtime.getRoom(m[1]);
      if (!room) return { ok: false, status: 404, reason: "Room Not Found" };
      const role = room.tokenRole(url.searchParams.get("token"));
      if (!role) return { ok: false, status: 401, reason: "Invalid Room Token" };
      return {
        ok: true,
        onConnect(conn) {
          room.attachClient(conn, role.seat);
        },
      };
    },
  });
  server.realtime = realtime;
  server.once("close", () => { wsServer.closeAll(); realtime.closeAll(); league.close(); store.close(); });
  return server;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const leagueTickMs=Number(process.env.ARENA_LEAGUE_TICK_MS??100);
  if(!Number.isSafeInteger(leagueTickMs)||leagueTickMs<5||leagueTickMs>2000)throw Error('ARENA_LEAGUE_TICK_MS 必须为 5 至 2000 的整数');
  const leagueWorkers=Number(process.env.ARENA_LEAGUE_WORKERS??1);
  const server = await createArenaServer({ directory: process.env.ARENA_DATA_DIRECTORY || undefined,leagueTickMs,leagueWorkers });
  const port = Number(process.env.PORT ?? 4317);
  server.listen(port, "127.0.0.1", () => console.log("竞技场已启动 http://127.0.0.1:" + server.address().port));
}
