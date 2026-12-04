import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const root = resolve(process.argv[2] ?? ".");
const read = name => readFileSync(resolve(root, name), "utf8");
const master = read("MASTER_PROMPT.md");
const contract = read("CONTRACT.md");

const gameRows = master.split("### 玩法清单与最少验收判例")[1]
  .split("六个麻将入口")[0].split(/\r?\n/)
  .filter(line => /^\|[^-]/.test(line)).slice(1)
  .map(line => line.split("|")[1]);
const ids = contract.match(/ID 顺序为 ([a-z, -]+)。/)[1].split(", ");
const weights = [...master.matchAll(/^\|[^|\r\n]+\|(\d+)\|/gm)].map(match => Number(match[1]));

assert.deepEqual(gameRows, [
  "围棋", "五子棋", "日麻", "川麻", "广东麻将", "推倒胡", "湖南麻将", "长沙麻将",
  "坦克大战", "中国象棋", "国际象棋", "德州扑克", "二十一点", "十三点", "俄罗斯方块",
]);
assert.deepEqual(ids, [
  "go", "gomoku", "mj-riichi", "mj-sichuan", "mj-guangdong", "mj-tuidaohu", "mj-hunan",
  "mj-changsha", "tanks", "xiangqi", "chess", "holdem", "blackjack", "chinese-poker", "tetris",
]);
assert.equal(new Set(ids).size, 15);
assert.equal(ids.filter(id => id.startsWith("mj-")).length, 6);
assert.deepEqual(weights, [30, 10, 10, 10, 8, 7, 5]);
assert.equal(weights.reduce((total, item) => total + item, 0), 80);
for (const heading of ["/plan", "/goal", "/teamwork"]) assert.ok(master.includes("## " + heading));
console.log("Brief verified: 15 rules, 15 catalog IDs, 6 Mahjong variants, 80 required points.");
