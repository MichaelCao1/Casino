import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const [serverRoot, gameRoot, eventsRoot] = process.argv.slice(2);
const load = (root, file) => import(pathToFileURL(resolve(root, file)));
const { loadCatalog } = await load(serverRoot, 'src/server/catalog.mjs');
const { createArenaServer } = await load(serverRoot, 'src/server/index.mjs');
const { openStorage } = await load(serverRoot, 'src/server/storage.mjs');
const eventsModule = await load(eventsRoot, 'src/events/index.mjs');
const catalog = await loadCatalog(resolve(gameRoot, 'src/games'));
const directory = await mkdtemp(join(tmpdir(), 'arena-review-postgame-'));
const store = openStorage(directory);
const developer = store.derive('developer', 'postgame-inspection-v1');
store.close();
const server = await createArenaServer({catalog, directory, eventsModule});
let base;
async function request(path, {token, key, body, status = 200} = {}) {
  const headers = {};
  if (token) headers.authorization = 'Bearer ' + token;
  if (key) headers['x-arena-developer'] = key;
  if (body) headers['content-type'] = 'application/json';
  const response = await fetch(base + path, { method: body ? 'POST' : 'GET', headers, ...(body ? {body: JSON.stringify(body)} : {}) });
  const result = await response.json();
  assert.equal(response.status, status, result.error ?? path);
  return result;
}
try {
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  base = 'http://127.0.0.1:' + server.address().port;
  const opened = await request('/api/matches', {body:{game:'chinese-poker',seats:4,mode:'pve'},status:201});
  const uri = '/api/matches/' + opened.id;
  const token = opened.token;
  await request(uri+'/developer/replay?seat=2',{token,key:developer,status:409});
  let snap = opened;
  for (let i=0; i<4; i++) {
    const mine = snap.turn === 0;
    snap = await request(uri + (mine ? '/actions' : '/step'), {token,body:{
      sequence:snap.sequence,key:'step-'+i,...(mine ? {action:snap.legal[0].id} : {})}});
  }
  assert.ok(snap.outcome);
  const ordinary = await request(uri+'/replay?seat=2',{token});
  const hands = [];
  for (let seat=0; seat<4; seat++) {
    const report = await request(uri+'/developer/analysis?seat='+seat,{token,key:developer});
    const replay = await request(uri+'/developer/replay?seat='+seat,{token,key:developer});
    assert.equal(report.decisions.length, 1);
    assert.ok(report.decisions[0].alternatives.length > 1);
    assert.ok(replay.events.every(row => (row.action !== undefined) === (row.seat === seat)));
    assert.equal(replay.initial.handIds.length, 13);
    hands.push(replay.initial.handIds);
    assert.deepEqual(replay.events.at(-1).outcome, snap.outcome);
    await request(uri+'/developer/replay?seat='+seat,{token,status:403});
    await request(uri+'/developer/replay?seat='+seat,{key:developer,status:401});
  }
  assert.equal(new Set(hands.flat()).size,52);
  assert.deepEqual(ordinary.initial.handIds,hands[0]);
  assert.ok(ordinary.events.every(row => (row.action !== undefined) === (row.seat===0)));
  await request(uri+'/developer/analysis?seat=4',{token,key:developer,status:400});
  await request(uri+'/audit',{token:developer,status:403});
  console.log('Four private 13-card developer projections and ordinary human replay verified independently.');
} finally {
  if (server.listening) await new Promise(done => server.close(done));
  assert.equal(dirname(resolve(directory)),resolve(tmpdir()));
  assert.ok(basename(directory).startsWith('arena-review-postgame-'));
  await rm(directory,{recursive:true});
}
