import { readFileSync, statSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
import { loadCatalog } from '../src/server/catalog.mjs';
import { digest, openRandom } from '../src/server/random.mjs';
import { chooseBotAction, parseBotProfile } from '../src/platform/bot.mjs';

const competitive = new Set(['go','gomoku','chess','xiangqi','holdem','chinese-poker']);
const gamesPath = fileURLToPath(new URL('../src/games/', import.meta.url));

function loadPlayer(spec, contract) {
  const builtin = /^@(10|[1-9])$/.exec(spec);
  if (builtin) return { name: '内置 Bot · ' + builtin[1], level: Number(builtin[1]), hash: spec };
  if (statSync(spec).size > 32768) throw new Error('策略超过 32 KiB。');
  const profile = parseBotProfile(readFileSync(spec), contract);
  return { name: profile.name, profile, hash: digest(profile) };
}

function play(adapter, seed, players) {
  const { rng } = openRandom(seed, { kind: 'paired-study-v1', game: adapter.id });
  let state = adapter.create({seats: 2, rng, options: {}});
  let steps = 0;
  while (!adapter.outcome(state)) {
    if (++steps > 25000) throw new Error('对照局超过步数预算。');
    const seat = adapter.actors(state)[0];
    const view = adapter.observe(state,seat);
    const legal = adapter.legal(state,seat);
    const player = players[seat];
    const id = player.profile
      ? chooseBotAction(player.profile, adapter.signals?.(view,legal) ?? {}, legal)
      : adapter.bot(view,legal,player.level);
    if (!legal.some(action => action.id === id)) throw new Error('Bot 提出了非法动作。');
    state = adapter.apply(state,seat,id);
  }
  const { winners, scores } = adapter.outcome(state);
  return { steps, winners, scores };
}

export async function compareBots(game, a, b, pairs, studySeed) {
  if (!competitive.has(game)) throw new Error('请选择支持双席直接对抗的棋类、德州或十三水。');
  if (!Number.isInteger(pairs) || pairs < 1 || pairs > 128) throw new Error('配对组数为 1 至 128。');
  if (typeof studySeed !== 'string' || !studySeed || studySeed.length > 128) throw new Error('请给出 1 至 128 字符的研究种子。');
  const entry = (await loadCatalog(gamesPath)).get(game);
  if (!entry) throw new Error('游戏引擎尚未就绪。');
  const players = [a,b].map(spec => loadPlayer(spec,{...entry.row.botContract,game}));
  const rows = [];
  const counts = { wins:0, draws:0, losses:0 };
  for (let i = 0; i < pairs; i++) {
    const seed = digest([studySeed,game,i]);
    const legs = [];
    for (const aSeat of [0,1]) {
      const result = play(entry.adapter,seed,aSeat ? [players[1],players[0]] : players);
      const draw = result.winners.length !== 1;
      const aPoints = draw ? 0.5 : Number(result.winners[0] === aSeat);
      counts[draw ? 'draws' : (aPoints ? 'wins' : 'losses')]++;
      legs.push({ aSeat, aPoints, ...result });
    }
    rows.push({pair:i+1, legs, aMeanPoints:(legs[0].aPoints+legs[1].aPoints)/2});
  }
  return { protocol:'paired-study-v1', game, engine:entry.row.version, studySeed,
    players:players.map(({name,hash}) => ({name,hash})), counts,
    meanAPoints:(counts.wins+0.5*counts.draws)/(pairs*2),
    interpretation:'同一组复用开局随机流并交换席位。均值是这些配对对局的实测每局得分，胜 1、和 0.5、负 0。不同组在无随机开局的棋种上可能重现同一对局。',
    rows };
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  const [game,a,b,pairs='4',seed='arena-study-1'] = process.argv.slice(2);
  if (!game || !a || !b) {
    console.error('用法：node scripts/compare-bots.mjs 游戏 ID 策略A.json|@等级 策略B.json|@等级 [配对组数] [研究种子]');
    process.exitCode = 2;
  } else {
    try { console.log(JSON.stringify(await compareBots(game,a,b,Number(pairs),seed),null,2)); }
    catch (error) { console.error(error.message); process.exitCode = 1; }
  }
}
