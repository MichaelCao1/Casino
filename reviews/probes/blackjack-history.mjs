import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const [serverRoot, gameRoot] = process.argv.slice(2);
const load = (file) => import(pathToFileURL(resolve(serverRoot, 'src/server', file)));
const {loadCatalog} = await load('catalog.mjs');
const {openStorage} = await load('storage.mjs');
const {createMatchService} = await load('matches.mjs');
const directory = await mkdtemp(join(tmpdir(),'arena-review-blackjack-'));
const store = openStorage(directory);
try {
  const catalog = await loadCatalog(resolve(gameRoot, 'src/games'));
  assert.ok(catalog.get('blackjack').row.publicOptions.includes('hands'));
  const service = createMatchService({catalog,store});
  const config = {game:'blackjack',seats:2,mode:'bots',level:1,options:{hands:1}};
  for (const value of [[],{},'1',1.5,0,-1]) assert.throws(() => service.createMatch({...config,options:{hands:value}}));
  let seats = 0, losses = 0;
  for (let i=0; i<20 && (seats < 12 || losses === 0); i++) {
    let snapshot = service.createMatch(config);
    const token = snapshot.token;
    while (!snapshot.outcome) snapshot = service.act(snapshot.id,token,'step',{sequence:snapshot.sequence,key:'a'+snapshot.sequence});
    const {outcome} = snapshot;
    assert.equal(outcome.scoreMode,'stacks');
    assert.equal(snapshot.view.handsCompleted,1);
    const records = store.resultWindow('blackjack','2000-01-01T00:00:00.000Z').filter(r => r.matchId === snapshot.id);
    assert.equal(records.length,2);
    for (const record of records) {
      const n = outcome.scores[record.seat]-outcome.startingStacks[record.seat];
      assert.equal(n,outcome.netProfits[record.seat]);
      assert.equal(record.result, n>0 ? 'win' : n<0 ? 'loss' : 'draw');
      seats++;
      losses+=Number(n<0);
    }
  }
  assert.ok(losses>0);
  console.log(JSON.stringify({seats,negativeNetClassifiedAsLoss:losses}));
} finally {
  store.close();
  assert.equal(dirname(resolve(directory)),resolve(tmpdir()));
  assert.ok(basename(directory).startsWith('arena-review-blackjack-'));
  await rm(directory,{recursive:true});
}
