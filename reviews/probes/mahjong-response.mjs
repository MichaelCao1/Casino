import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {basename,dirname,join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';

const [serverRoot,gameRoot,eventsRoot]=process.argv.slice(2);
const load=(root,file)=>import(pathToFileURL(resolve(root,file)));
const fixtures=await load(gameRoot,'src/games/mahjong-core/test/fixtures.mjs');
const eventsModule=await load(eventsRoot,'src/events/index.mjs');
const {createMatchService}=await load(serverRoot,'src/server/matches.mjs');
const {openStorage}=await load(serverRoot,'src/server/storage.mjs');
const h=fixtures.createCoreTestHarness({allowChow:false});
const original=fixtures.SCENARIO_CLAIM_PRIORITY.hands;
const sets=[original,[original[0],original[2],original[1],original[3]]];
const results=[];
const privateActors=[];
for(const hands of sets){
  const wallSpec=fixtures.buildRiggedWallSpec({...fixtures.SCENARIO_CLAIM_PRIORITY,hands,tileSet:'136'});
  const adapter={...h,create:()=>h.create({seats:4,options:{wallSpec,dice:[3,3]}}),
    bot:(v,legal)=>legal.find(a=>a.type==='pass')?.id??legal[0].id};
  const row={id:'mj-riichi',minSeats:4,maxSeats:4,version:'review-mahjong-response'};
  const catalog={get:id=>id===row.id?{row,adapter}:null};
  const directory=await mkdtemp(join(tmpdir(),'arena-review-claim-'));
  let store=openStorage(directory);
  const service=()=>createMatchService({catalog,store,eventsModule});
  try{
    const opened=service().createMatch({game:row.id,seats:4,mode:'pve'});
    const action=opened.legal.find(a=>a.type==='discard'&&a.tile?.code==='5m').id;
    privateActors.push(h.actors(h.apply(adapter.create(),0,action))[0]);
    const request={sequence:0,key:'discard',action};
    const placed=service().act(opened.id,opened.token,'actions',request);
    assert.deepEqual(service().act(opened.id,opened.token,'actions',request),placed);
    store.close();store=openStorage(directory);
    const snapshot=service().readMatch(opened.id,opened.token);
    const archived=service().replay(opened.id,opened.token);
    const report=service().analysis(opened.id,opened.token);
    assert.deepEqual(snapshot.view,placed.view);
    assert.deepEqual(archived.events.at(-1).view,snapshot.view);
    assert.equal(archived.events.length,1);
    results.push({turn:snapshot.turn,sequence:snapshot.sequence,legal:snapshot.legal,view:snapshot.view,history:snapshot.history,
      frames:archived.events,decisions:report.decisions.map(({matchId,...record})=>record)});
  }finally{
    store.close();
    assert.equal(dirname(resolve(directory)),resolve(tmpdir()));
    assert.ok(basename(directory).startsWith('arena-review-claim-'));
    await rm(directory,{recursive:true});
  }
}
assert.notEqual(...privateActors);
assert.deepEqual(results[0],results[1]);
console.log(JSON.stringify({privateActors,equalPublicFrames:results[0].frames.length,turn:results[0].turn,
  publicDecisions:results[0].decisions.length,retryAndReopen:true}));
