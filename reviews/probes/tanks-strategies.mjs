import assert from 'node:assert/strict';
import {readFile,mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {basename,dirname,join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {once} from 'node:events';

const [gameRoot,platformRoot]=process.argv.slice(2);
const load=(root,file)=>import(pathToFileURL(resolve(root,file)));
const {default:game,createRng}=await load(gameRoot,'src/games/tanks/index.mjs');
const {chooseBotAction}=await load(platformRoot,'src/platform/bot.mjs');
const {createArenaServer}=await load(platformRoot,'src/server/index.mjs');
const {loadCatalog}=await load(platformRoot,'src/server/catalog.mjs');
const catalog=await loadCatalog(resolve(gameRoot,'src/games'));
const directory=await mkdtemp(join(tmpdir(),'arena-review-script-'));
const service=await createArenaServer({directory,catalog});
service.listen(0,'127.0.0.1');
await once(service,'listening');
const origin='http://127.0.0.1:'+service.address().port;
async function post(path,data,token){
  const response=await fetch(origin+path,{method:'POST',headers:{'Content-Type':'application/json',
    ...(token?{Authorization:'Bearer '+token}:{})},body:JSON.stringify(data)});
  assert.equal(response.status, path==='/api/matches'?201:200, path);
  return response.json();
}
const defaults={version:1,game:'tanks',name:'等待',intelligence:7,rules:[],fallback:'wait'};
try {
  const compiled=await post('/api/bots/compile',{game:'tanks',text:'前方阻挡则转向，可见对手且路径通畅则发射，否则巡逻'});
  assert.equal(compiled.ready,true,JSON.stringify(compiled.diagnostics));
  assert.deepEqual(compiled.profile.rules.map(row=>row.action),['turn_right','fire']);
  assert.equal(compiled.profile.fallback,'move_forward');
  const json=JSON.parse(await readFile(resolve(gameRoot,'src/games/tanks/sample-profile.json'),'utf8'));
  const uploaded=await post('/api/bots/validate',{game:'tanks',profile:json});
  const snap=await post('/api/matches',{game:'tanks',seats:4,mode:'bots',profiles:{0:compiled.profile,1:uploaded.profile}});
  const receipt=await post('/api/matches/'+snap.id+'/step',{sequence:0,key:'step-0'},snap.token);
  assert.equal(receipt.sequence,1);
  const lane=game.create({seats:4,rng:createRng(721),options:{
    grid:['#######','#.....#','#.....#','#.....#','#.....#','#.....#','#######'],
    spawns:[{x:1,y:1,dir:'E'},{x:5,y:1,dir:'W'},{x:5,y:5,dir:'N'},{x:1,y:5,dir:'N'}],
  }});
  const visible=game.observe(lane,0), allowed=game.legal(lane,0);
  assert.equal(chooseBotAction(compiled.profile,game.signals(visible,allowed),allowed),'fire');
  function run(profile,seats){
    let state=game.create({seats,rng:createRng(721),options:{maxTicks:24}});
    const trace=[],actions=[];
    while(!game.outcome(state)){
      const seat=game.actors(state)[0], view=game.observe(state,seat), legal=game.legal(state,seat);
      const id=chooseBotAction(seat===0?profile:defaults,game.signals(view,legal),legal);
      if(seat===0) actions.push(id);
      const tick=state.tick;
      state=game.apply(state,seat,id);
      if(state.tick!==tick){
        const player=state.tanks[0];
        trace.push([player.x,player.y,player.dir]);
      }
    }
    return {trace,actions,outcome:game.outcome(state)};
  }
  for(const seats of [4,6]){
    const moving=run(compiled.profile,seats), waiting=run(defaults,seats);
    assert.deepEqual(moving,run(compiled.profile,seats));
    assert.deepEqual(waiting,run(defaults,seats));
    const positions=list=>new Set(list.map(([x,y])=>x+','+y)).size;
    assert.equal(positions(waiting.trace),1);
    assert.ok(positions(moving.trace)>1);
    assert.notDeepEqual(waiting.trace,moving.trace);
    console.log(JSON.stringify({seats,steps:moving.trace.length,patrolPositions:positions(moving.trace),
      waitPositions:positions(waiting.trace),patrolActions:[...new Set(moving.actions)],replay:true}));
  }
  console.log(JSON.stringify({realHttp:true,compiled:compiled.profile.rules.length,uploadHash:uploaded.hash,match:snap.id}));
}finally{
  service.close();
  await once(service,'close');
  assert.equal(dirname(resolve(directory)),resolve(tmpdir()));
  assert.ok(basename(directory).startsWith('arena-review-script-'));
  await rm(directory,{recursive:true});
}
