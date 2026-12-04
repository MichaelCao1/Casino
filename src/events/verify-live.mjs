import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import * as eventsModule from './index.mjs';

// A single-process HTTP integration check using real production adapters.
// Optional paths allow reviewing unmerged candidates in isolated worktrees.
const project = fileURLToPath(new URL('../../', import.meta.url));
const [game = 'gomoku', serverPath = join(project,'src/server'), gamesPath = join(project,'src/games')] = process.argv.slice(2);
assert.ok(['gomoku','holdem','blackjack'].includes(game), '请选择 gomoku、holdem 或 blackjack');
const { createArenaServer } = await import(pathToFileURL(join(resolve(serverPath),'index.mjs')));
const { loadCatalog } = await import(pathToFileURL(join(resolve(serverPath),'catalog.mjs')));
const catalog = await loadCatalog(resolve(gamesPath));
assert.ok(catalog.get(game), '需要可加载的真实适配器 ' + game);
const directory = await mkdtemp(join(tmpdir(),'arena-live-tournament-'));
let server, base;

async function open() {
  server = await createArenaServer({catalog,eventsModule,directory});
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  base = 'http://127.0.0.1:' + server.address().port;
}
async function close() {
  if (server?.listening) await new Promise((done,reject) => server.close(error => error ? reject(error) : done()));
}
async function request(path, token, body) {
  const headers = {};
  if (body) headers['content-type']='application/json';
  if (token) headers.authorization='Bearer '+token;
  const response=await fetch(base+path,{method:body?'POST':'GET',headers,body:body ? JSON.stringify(body) : undefined});
  const value=await response.json();
  assert.ok(response.ok,path+' '+response.status+' '+(value.error ?? ''));
  return value;
}
try {
  await open();
  const tournament = await request('/api/tournaments',null,{game,mode:'pve',capacity:2,rounds:2,startingStack:game==='blackjack'?120:8,handsPerLevel:1});
  const url='/api/tournaments/'+tournament.id, owner=tournament.token;
  let current = await request(url+'/start',owner,{fillBots:true});
  let hands=0, actions=0, assessed=0, reveals=0;
  while (current.status==='active' && hands<25) {
    current=await request(url+'/next',owner,{});
    if (!current.pending) break;
    const fixture=current.pending, match='/api/matches/'+fixture.matchId;
    let snapshot=await request(match,fixture.matchToken);
    assert.equal(snapshot.game,game);
    if (game==='blackjack') {
      assert.equal(fixture.options.hands,1);
      assert.deepEqual(fixture.options.stacks,fixture.seats.map(id=>current.players[id].stack));
    }
    for (let i=0; !snapshot.outcome && i<320; i++) {
      const command={sequence:snapshot.sequence,key:'fixture-'+i};
      if (snapshot.legal.length) {
        const pick=snapshot.legal.find(a=>/^(call|all-in|check|stand)$/.test(a.id)) ?? snapshot.legal[0];
        snapshot=await request(match+'/actions',fixture.matchToken,{...command,action:pick.id});
      } else snapshot=await request(match+'/step',fixture.matchToken,command);
    }
    assert.ok(snapshot.outcome, '真实子局未在上限内结束');
    const analysis=await request(match+'/analysis',fixture.matchToken);
    assert.equal(analysis.decisions.length,snapshot.sequence);
    assessed+=analysis.ranking.length;
    reveals+=analysis.chanceEvents.length;
    assert.ok(analysis.chanceEvents.every(event=>event.decisionLoss===null && Number.isFinite(event.delta)));
    const replay=await request(match+'/replay?from=1&limit=32',fixture.matchToken);
    assert.ok(Array.isArray(replay.events));
    const result={fixtureId:fixture.id,matchId:fixture.matchId};
    current=await request(url+'/settle',owner,result);
    if (game==='blackjack') {
      for (const [i,id] of fixture.seats.entries()) {
        assert.equal(current.players[id].stack,snapshot.outcome.scores[i]);
        assert.equal(current.players[id].score,snapshot.outcome.scores[i]-120);
      }
    }
    assert.deepEqual(await request(url+'/settle',owner,result),current);
    actions+=snapshot.sequence;
    if (++hands===1) {
      await close();
      await open();
      assert.deepEqual(await request(url,owner),current);
    }
  }
  assert.equal(current.status,'finished');
  assert.equal(current.standings[0].rank,1);
  const archive=await request(url+'/replay',owner);
  assert.equal(archive.events.length,hands);
  if (game==='holdem') assert.ok(reveals>0, '没有观察到实际公共牌的独立估值变化');
  if (game==='blackjack') assert.equal(hands,2);
  console.log(JSON.stringify({game,version:catalog.get(game).row.version,hands,actions,assessed,reveals,
    champion:current.standings[0].id,recovered:true}));
} finally {
  await close();
  await rm(directory,{recursive:true,force:true});
}
