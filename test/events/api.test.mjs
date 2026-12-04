import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, readFile, writeFile, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createTournamentApi } from '../../src/events/index.mjs';

test('德州一键入座按原席位建赛，升级盲注并把难度、策略和筹码带到每手，真人出局后可打到冠军',async t=>{
  const directory=await mkdtemp(join(tmpdir(),'holdem-freezeout-'));
  t.after(()=>rm(directory,{recursive:true,force:true}));
  const hands=new Map();
  const createMatch=(request,{key})=>{
    const child={...request,id:key,token:'child',outcome:null};
    hands.set(key,child);
    return child;
  };
  const readMatch=id=>hands.get(id);
  const connect=()=>createTournamentApi({directory,createMatch,readMatch});
  const api=connect();
  const create=body=>api({method:'POST',path:'/api/tournaments',body});
  const profile=JSON.parse(await readFile(new URL('../../src/games/holdem/bot-sample.json',import.meta.url),'utf8'));
  const entrants=[{name:'甲'},{name:'乙'},{name:'我',human:true},{name:'自选策略',profile}];
  const config={game:'holdem',capacity:4,mode:'pve',level:9,handsPerLevel:2,entrants};
  for(const wrong of [
    {level:0},{level:11},{level:2.5},{entrants:entrants.slice(0,3)},
    {entrants:[{},...entrants.slice(1)]},{entrants:[null,...entrants.slice(1)]},
    {entrants:entrants.map(({human,...other})=>other)},
    {entrants:[{name:'第二人',human:true},...entrants.slice(1)]},{mode:'bots'},
    {game:'chess'},{entrants:[...entrants.slice(0,2),{name:'我',human:true,profile},entrants[3]]}
  ]) assert.equal((await create({...config,...wrong})).status,400);
  assert.deepEqual(await readdir(directory),[]);
  const created=await create(config);
  assert.equal(created.status,201);
  assert.equal(created.body.status,'active');assert.equal(created.body.level,9);
  assert.deepEqual(created.body.players.map(x=>[x.name,x.human]),[['甲',false],['乙',false],['我',true],['自选策略',false]]);
  const {id,token}=created.body;
  const post=(op,body={})=>connect()({method:'POST',path:'/api/tournaments/'+id+'/'+op,token,body});
  async function hand(number,scores,winner){
    const started=await post('next');
    const child=hands.get(started.body.pending.matchId);
    assert.equal(child.options.handNumber,number);assert.equal(child.level,9);
    child.outcome={scores,winners:[winner],reason:'摊牌'};
    const ended=await post('settle',{fixtureId:number,matchId:child.id});
    assert.equal(ended.status,200);
    return {hand:child,tournament:ended.body};
  }
  const a=await hand(1,[0,1400,1600,1000],2);
  assert.equal(a.hand.humanSeat,2);assert.equal(a.hand.options.blindLevel,1);assert.deepEqual(a.hand.profiles,{3:profile});
  assert.equal(a.tournament.status,'active');
  const b=await hand(2,[1400,0,2600],2);
  assert.equal(b.hand.humanSeat,1);assert.equal(b.hand.options.blindLevel,1);assert.deepEqual(b.hand.options.stacks,[1400,1600,1000]);
  assert.deepEqual(b.hand.profiles,{2:profile});assert.equal(b.tournament.status,'active');
  const c=await hand(3,[0,4000],1);
  assert.equal(c.hand.mode,'bots');assert.equal(c.hand.options.blindLevel,2);assert.equal(c.hand.options.bigBlind,20);
  assert.deepEqual(c.hand.options.stacks,[1400,2600]);assert.deepEqual(c.hand.profiles,{1:profile});
  assert.equal(c.tournament.status,'finished');assert.equal(c.tournament.standings[0].id,3);assert.equal(c.tournament.standings[0].stack,4000);
  assert.equal((await post('next')).body.pending,null);
});

test('owner-authorized tournament binds authoritative matches; concurrent next, retry, recovery and replay work',async t=>{
  const directory=await mkdtemp(join(tmpdir(),'events-test-'));
  t.after(()=>rm(directory,{recursive:true,force:true}));
  const childByKey=new Map();
  let temporarilyUnavailable=true;
  async function createMatch(request,{key}) {
    if (!childByKey.has(key)) {
      const i=childByKey.size+1;
      childByKey.set(key,{...request,id:'hand-'+i,token:'secret-'+i,outcome:null});
    }
    if(temporarilyUnavailable) {temporarilyUnavailable=false;throw Error('aborted after allocation');}
    return childByKey.get(key);
  }
  async function readMatch(id,token) {
    const row=[...childByKey.values()].find(m=>m.id===id);
    assert.equal(token,row.token);return row;
  }
  const connect=()=>createTournamentApi({directory,createMatch,readMatch});
  let api=connect();
  const req=(method,path,body={},token)=>api({method,path,body,token});
  const created=await req('POST','/api/tournaments',{game:'holdem',capacity:2,startingStack:100,mode:'pve'});
  assert.equal(created.status,201);
  const {id,token}=created.body,url='/api/tournaments/'+id;
  const post=(op,body={})=>req('POST',url+'/'+op,body,token);
  assert.equal((await req('GET',url,{},'fake-token')).status,403);
  assert.equal((await post('start')).body.players[0].human,true);
  assert.equal((await post('next')).status,500);
  api=connect(); // startup reads intent written before the interrupted call
  const [a,b]=await Promise.all([post('next'),post('next')]);
  assert.equal(a.body.pending.matchId,b.body.pending.matchId);
  assert.equal(childByKey.size,1);
  const fixture={fixtureId:1,matchId:a.body.pending.matchId};
  assert.equal((await post('settle',{...fixture,outcome:{scores:[200,0],winners:[0]}})).status,409);
  assert.equal((await post('settle',{...fixture,matchId:'unowned'})).status,409);
  const authoritative=[...childByKey.values()][0];
  authoritative.outcome={winners:[1],scores:[0,200],reason:'摊牌'};
  const final=await post('settle',fixture);
  assert.equal(final.body.status,'finished');assert.equal(final.body.standings[0].id,1);
  api=connect();
  const repeated=await post('settle',fixture);
  assert.deepEqual(repeated.body,final.body);
  const replay=await req('GET',url+'/replay',{},token);
  assert.equal(replay.body.events[0].matchId,authoritative.id);
  assert.equal(replay.body.events[0].matchToken,authoritative.token);
});

test('旧德州赛事重启时复用已保存的子局参数，维持持久化创建键',async t=>{
  const directory=await mkdtemp(join(tmpdir(),'holdem-existing-intent-'));
  t.after(()=>rm(directory,{recursive:true,force:true}));
  let request;
  const createMatch=body=>{request=body;return {id:'prior-hand',token:'token'};};
  const api=await createTournamentApi({directory,createMatch,readMatch:async()=>null});
  const {body:{id,token}}=await api({method:'POST',path:'/api/tournaments',body:{game:'holdem',capacity:2,mode:'pve'}});
  const path='/api/tournaments/'+id;
  await api({method:'POST',path:path+'/start',token});
  const filename=join(directory,id+'.tournament.json');
  const record=JSON.parse(await readFile(filename,'utf8'));
  const options={dealer:0,stacks:[1000,1000],smallBlind:5,bigBlind:10};
  record.tournament.pending={id:1,round:1,seats:[0,1],dealerId:0,options};
  await writeFile(filename,JSON.stringify(record));
  const reopened=await createTournamentApi({directory,createMatch,readMatch:async()=>null});
  assert.equal((await reopened({method:'POST',path:path+'/next',token})).status,200);
  assert.deepEqual(request,{game:'holdem',seats:2,mode:'pve',humanSeat:0,profiles:{},options});
});

test('recover a frozen legacy blackjack API fixture using public table.seats and its physical seat numbers',async t=>{
  const directory=await mkdtemp(join(tmpdir(),'events-legacy-'));
  t.after(()=>rm(directory,{recursive:true,force:true}));
  const createMatch=()=>({id:'legacy-match',token:'child-token'});
  const readMatch=()=>({id:'legacy-match',game:'blackjack',seats:2,
    view:{table:{seats:[{seat:1,startingChips:1000},{seat:0,startingChips:1000}]}},
    outcome:{scoreMode:'stacks',scores:[1030,960],winners:[0]}});
  const api=createTournamentApi({directory,createMatch,readMatch});
  const created=await api({path:'/api/tournaments',method:'POST',body:{game:'blackjack',capacity:2,startingStack:120,rounds:1}});
  const {id,token}=created.body,path='/api/tournaments/'+id;
  const send=(op,body={})=>api({method:'POST',path:path+'/'+op,token,body});
  await send('start');const next=await send('next');
  const filename=join(directory,id+'.tournament.json');
  const record=JSON.parse(await readFile(filename,'utf8'));
  record.tournament.pending.options={};
  await writeFile(filename,JSON.stringify(record));
  const result=await send('settle',{fixtureId:next.body.pending.id,matchId:'legacy-match'});
  assert.equal(result.status,200);assert.deepEqual(result.body.players.map(p=>p.stack),[150,80]);
});
