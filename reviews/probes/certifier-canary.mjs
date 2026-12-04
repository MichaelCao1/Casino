import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, rmdirSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const source = resolve(process.argv[2] ?? ".", "scripts/certify-games.mjs");
const root = mkdtempSync(join(tmpdir(), "arena-certifier-review-"));
const src = join(root, "src"), games = join(src, "games"), plugin = join(games, "holdem"), scripts = join(root, "scripts");
const canary = join(plugin, "index.mjs"), checker = join(scripts, "certify-games.mjs");
mkdirSync(plugin, { recursive: true });
mkdirSync(scripts);
try {
  copyFileSync(source, checker);
  writeFileSync(canary, "export default {id:'holdem',minSeats:2,maxSeats:2,create:()=>({}),outcome:()=>({scores:[0,0],winners:[]})};");
  const result = spawnSync(process.execPath, [checker, "holdem"], {
    cwd: root, encoding: "utf8", env: { ...process.env, ARENA_CANDIDATE: root },
  });
  assert.equal(result.signal, null);
  assert.equal(result.status, 1, "terminal adapter with no actions was certified: " + result.stdout);
  console.log("Rejected the incomplete two-seat Holdem adapter.");
} finally {
  unlinkSync(canary);
  unlinkSync(checker);
  for (const directory of [plugin, games, src, scripts, root]) rmdirSync(directory);
}
