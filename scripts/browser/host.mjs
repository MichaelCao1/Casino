import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { once } from "node:events";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync, renameSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

export const root = fileURLToPath(new URL("../../", import.meta.url));
export const appRoot = resolve(process.env.ARENA_QA_APP_ROOT ?? root);
const { createArenaServer } = await import(pathToFileURL(join(appRoot, "src", "server", "index.mjs")));
const { loadCatalog } = await import(pathToFileURL(join(appRoot, "src", "server", "catalog.mjs")));
export const local = resolve(process.env.ARENA_QA_DATA ?? join(root, ".arena-local", "browser-qa"));
export const publicDirectory = resolve(process.env.ARENA_QA_PUBLIC ?? join(root, "public"));
export const trackedCovers = join(root, "public", "covers");
const worktrees = process.env.ARENA_QA_WORKTREES && resolve(process.env.ARENA_QA_WORKTREES);
const integrated = resolve(process.env.ARENA_QA_GAME_ROOT ?? join(appRoot, "src", "games"));

export function readJson(path, initial) {
  return existsSync(path) ? JSON.parse(readFileSync(path, "utf8")) : initial;
}

export function writeJson(path, data) {
  mkdirSync(dirname(path), { recursive: true });
  const temporary = path + "." + process.pid + ".tmp";
  writeFileSync(temporary, JSON.stringify(data, null, 2) + "\n", { mode: 0o600 });
  renameSync(temporary, path);
}

export function uiSource(path) {
  const git = args => spawnSync("git", ["-C", path, ...args], { encoding: "utf8" }).stdout.trim();
  const hash = createHash("sha256");
  function walk(directory, prefix) {
    for (const entry of readdirSync(directory, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name, "en"))) {
      if (entry.name === "covers") continue;
      const name = prefix + entry.name;
      if (entry.isDirectory()) walk(join(directory, entry.name), name + "/");
      else if (entry.isFile()) hash.update(name).update("\0").update(readFileSync(join(directory, entry.name))).update("\0");
    }
  }
  walk(path, "");
  const frozen = readJson(join(dirname(path), "arena-qa-source.json"), null);
  if (frozen) return { ...frozen, sha256: hash.digest("hex") };
  return { baseCommit: git(["rev-parse", "HEAD"]) || null, sha256: hash.digest("hex"),
    modified: !!git(["status", "--porcelain", "--", ".", ":(exclude)covers/"]) };
}

/** By default this tests the checkout as shipped. The optional worktree overlay
 * lets a reviewer check actual candidates without altering the shared checkout. */
export async function startHost({ auditToken } = {}) {
  const base = await loadCatalog(integrated);
  let stagedMahjong, mahjong;
  if (worktrees && process.env.ARENA_QA_MAHJONG_CORE) {
    mkdirSync(local, { recursive: true });
    stagedMahjong = mkdtempSync(join(local, "mahjong-candidates-"));
    cpSync(resolve(process.env.ARENA_QA_MAHJONG_CORE), join(stagedMahjong, "mahjong-core"), { recursive: true });
    for (const row of base.games.filter(r => r.id.startsWith("mj-"))) {
      const source = join(worktrees, row.id, "src", "games", row.id);
      if (existsSync(join(source, "index.mjs"))) cpSync(source, join(stagedMahjong, row.id), { recursive: true });
    }
    mahjong = await loadCatalog(stagedMahjong);
  }
  const engines = new Map();
  const games = [];
  for (const row of base.games) {
    let entry = base.get(row.id);
    if (mahjong && row.id.startsWith("mj-")) entry = mahjong.get(row.id) ?? entry;
    else if (worktrees && existsSync(join(worktrees, row.id, "src", "games", row.id, "index.mjs"))) {
      const team = await loadCatalog(join(worktrees, row.id, "src", "games"));
      entry = team.get(row.id) ?? entry;
    }
    if (entry) engines.set(row.id, entry);
    games.push(entry?.row ?? row);
  }
  const catalog = { games, get: id => engines.get(id) };
  let served = publicDirectory, stagedPublic;
  if (existsSync(publicDirectory) && existsSync(trackedCovers) && resolve(publicDirectory) !== resolve(join(root, "public"))) {
    // Assemble the actual UI and separately owned screenshot assets in an
    // ignored cache. Browser requests still go through the real HTTP server.
    mkdirSync(local, { recursive: true });
    // Each host owns its files. Concurrent HTTP checks and captures must not
    // replace styles or manifest files while another browser is reading them.
    served = stagedPublic = mkdtempSync(join(local, "preview-"));
    cpSync(publicDirectory, served, { recursive: true, force: true });
    cpSync(trackedCovers, join(served, "covers"), { recursive: true, force: true });
  }
  const server = await createArenaServer({ directory: local, publicDirectory: served, catalog, auditToken });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const origin = "http://127.0.0.1:" + server.address().port;
  async function request(path, { data, token, status } = {}) {
    const response = await fetch(origin + path, {
      method: data === undefined ? "GET" : "POST",
      headers: { "Content-Type": "application/json", ...(token ? { Authorization: "Bearer " + token } : {}) },
      body: data === undefined ? undefined : JSON.stringify(data),
    });
    const value = await response.json();
    if (status === undefined ? !response.ok : response.status !== status) {
      throw Error(`${path.split("?")[0]} returned ${response.status}: ${value.error ?? "unexpected response"}`);
    }
    return value;
  }
  async function stop() {
    server.close();
    await once(server, "close");
    if (stagedMahjong && dirname(resolve(stagedMahjong)) === local) rmSync(stagedMahjong, { recursive: true, force: true });
    if (stagedPublic && dirname(resolve(stagedPublic)) === local) rmSync(stagedPublic, { recursive: true, force: true });
  }
  return { origin, request, catalog, stop };
}

export async function launchBrowser() {
  const configured = process.env.ARENA_QA_PLAYWRIGHT;
  const specifier = configured ? pathToFileURL(resolve(configured)).href : "playwright-core";
  const { chromium } = await import(specifier);
  return chromium.launch({ headless: true, executablePath: process.env.ARENA_QA_CHROME || undefined });
}

// Never place these records in URLs, screenshots or tracked artifacts.
export async function grantView(context, origin, match) {
  await context.addInitScript(({ allowed, id, token, game, mode, seats }) => {
    if (location.origin !== allowed) return;
    const records = JSON.parse(localStorage.getItem("arena.matches") || "[]");
    if (!records.some(r => r.id === id)) {
      records.unshift({ id, token, game, mode, seats, savedAt: Date.now() });
      localStorage.setItem("arena.matches", JSON.stringify(records));
    }
  }, { allowed: origin, id: match.id, token: match.token, game: match.game, mode: match.mode, seats: match.seats });
}
