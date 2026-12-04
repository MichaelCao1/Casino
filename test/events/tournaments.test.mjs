import test from 'node:test';
import assert from 'node:assert/strict';
import { createTournament, joinTournament, startTournament, prepareFixture, settleFixture, matchRequest, forfeitTournament } from '../../src/events/index.mjs';

function next(t) {return prepareFixture(JSON.parse(JSON.stringify(t)));}
function finish(t,scores,winners,extra={}) {
  return settleFixture(t,{fixtureId:t.pending.id,matchId:'m'+t.pending.id,outcome:{scores,winners,...extra}});
}
test('freezeout accepts 2 to 7, moves dealer past eliminated seats, escalates blinds and settles a conserved hand only once',()=>{
  for(const n of [1,8]) assert.throws(()=>createTournament({game:'holdem',capacity:n}));
  for(const n of [2,7]) assert.equal(next(startTournament(createTournament({game:'holdem',capacity:n}))).pending.seats.length,n);
  let t=startTournament(createTournament({game:'holdem',capacity:3,startingStack:100,handsPerLevel:1})); t=next(t);
  assert.deepEqual(matchRequest(t).options,{dealer:0,handNumber:1,blindLevel:1,stacks:[100,100,100],smallBlind:5,bigBlind:10});
  assert.throws(()=>finish(t,[0,200,101],[1]),/守恒/);
  t=finish(t,[0,200,100],[1]);
  assert.deepEqual(settleFixture(t,{fixtureId:1,matchId:'m1',outcome:{scores:[0,200,100],winners:[1]}}),t);
  assert.throws(()=>settleFixture(t,{fixtureId:1,matchId:'m1',outcome:{scores:[0,190,110],winners:[1]}}),/不同/);
  t=next(t); assert.equal(t.pending.options.smallBlind,10); assert.equal(t.pending.dealerId,2); assert.deepEqual(t.pending.seats,[1,2]);
  t=finish(t,[100,-100],[0],{scoreMode:'delta'}); assert.equal(t.status,'finished');
  assert.deepEqual(t.standings.map(x=>[x.id,x.rank]),[[1,1],[2,2],[0,3]]);
});
test('TDA 34B restores the correct heads-up big blind after one or multiple eliminations',()=>{
  for (const {scores,dealer,bigBlind} of [
    {scores:[0,100,200],dealer:2,bigBlind:1}, // former button busts
    {scores:[200,0,100],dealer:2,bigBlind:0}, // former small blind busts
    {scores:[200,100,0],dealer:1,bigBlind:0}, // former big blind busts
    {scores:[250,0,0,250,0],dealer:0,bigBlind:3},
    {scores:[0,0,300,0,0,300],dealer:2,bigBlind:5},
  ]) {
    let t=next(startTournament(createTournament({game:'holdem',capacity:scores.length,startingStack:100})));
    t=finish(t,scores,scores.flatMap((n,i)=>n===Math.max(...scores)?[i]:[]));
    // Persisted v1 results store the seat map and dealer, but no blind seat.
    assert.equal(t.results[0].bigBlindSeat,undefined);
    const restored=next(JSON.parse(JSON.stringify(t)));
    const hand=restored.pending;
    assert.equal(hand.dealerId,dealer); assert.equal(hand.seats[1-hand.options.dealer],bigBlind);
    const again=finish(restored,hand.options.stacks,[0,1]);
    assert.equal(next(again).pending.dealerId,bigBlind,'subsequent heads-up hands alternate normally');
  }
});
test('freezeout same-hand equal-chip eliminations tie; forfeiting after the hand crowns the sole live entrant',()=>{
  const bracket=startTournament(createTournament({game:'holdem',capacity:3,startingStack:100}));
  const t=finish(next(bracket),[0,0,300],[2]);
  assert.deepEqual(t.standings.map(x=>x.rank),[1,2,2]);
  const headup=startTournament(createTournament({game:'holdem',capacity:2})); const forfeited=forfeitTournament(headup,0);
  assert.equal(forfeited.status,'finished'); assert.equal(forfeited.standings[0].id,1);
});
test('Berger rounds cover every pair, give alternating seats and a fair bye for odd field sizes',()=>{
  for (let n=2;n<=10;n++) {
    const t=startTournament(createTournament({game:'chess',capacity:n}));
    const pairs=t.fixtures.map(f=>[...f.seats].sort().join('/'));
    assert.equal(new Set(pairs).size,n*(n-1)/2);
    const balance=Array(n).fill(0);
    t.fixtures.forEach(f=>{balance[f.seats[0]]++;balance[f.seats[1]]--;});
    assert.ok(balance.every(x=>Math.abs(x)<=1));
    for (const round of new Set(t.fixtures.map(f=>f.round))) {
      const ids=t.fixtures.filter(f=>f.round===round).flatMap(f=>f.seats);
      assert.equal(ids.length,new Set(ids).size);
    }
  }
  let t=startTournament(createTournament({game:'go',capacity:3})); t=forfeitTournament(t,1);
  while(t.status==='active') { t=next(t); if(t.pending)t=finish(t,[0,0],[]); }
  assert.deepEqual(t.standings.map(x=>x.rank),[1,1,3]); assert.equal(t.results.filter(r=>r.walkover).length,2);
});
test('six mahjong variants rotate all four seats, preserve tied place points and normalize by tables',()=>{
  for(const variant of ['riichi','sichuan','guangdong','tuidaohu','hunan','changsha']){
    const make=()=>createTournament({game:'mj-'+variant,capacity:8,rounds:4});
    assert.throws(()=>createTournament({game:'mj-'+variant,capacity:5}));
    let t=startTournament(make()); const positions=new Map();
    while (t.status==='active') {
      t=next(t); const f=t.pending;
      f.seats.forEach((id,i)=>{if(!positions.has(id))positions.set(id,new Set()); positions.get(id).add(i);});
      t=finish(t,[4,3,3,0],[0]);
    }
    assert.ok([...positions.values()].every(a=>a.size===4)); assert.equal(t.results.length,8);
    assert.equal(t.standings.reduce((sum,p)=>sum+p.points,0),8*6);
  }
});
test('mahjong awards finishing places but carries only the change in table points across independently dealt rounds',()=>{
  const initial = next(startTournament(createTournament({game:'mj-riichi',capacity:4,rounds:2})));
  const scores = [31000,29000,30000,30000];
  const deltas = [1000,-1000,0,0];
  for (const malformed of [[0,0,0], [0,0,NaN,0], null]) {
    assert.throws(()=>finish(initial,scores,[0],{deltas:malformed}),/四个有限数值/);
  }
  const first = finish(initial,scores,[0],{deltas});
  assert.deepEqual(first.players.map(p=>p.points),[3,0,1.5,1.5]);
  assert.deepEqual(first.players.map(p=>p.score),deltas);
  assert.deepEqual(first.results[0].scores,scores);
  assert.deepEqual(first.results[0].deltas,deltas);
  const recovered = JSON.parse(JSON.stringify(first));
  const replay = {fixtureId:1,matchId:'m1',outcome:{scores,winners:[0],deltas}};
  assert.deepEqual(settleFixture(recovered,replay),first);
  assert.throws(()=>settleFixture(recovered,{...replay,outcome:{...replay.outcome,deltas:[0,0,0,0]}}),/不同净分/);
  const second = next(recovered);
  assert.deepEqual(second.pending.seats,[1,2,3,0]);
  const finished = finish(second,[31000,32000,30000,27000],[1],{deltas:[1000,2000,0,-3000]});
  assert.deepEqual(finished.players.map(p=>p.score),[-2000,0,2000,0]);
  const legacy = finish(initial,[12,4,-3,-13],[0]);
  assert.deepEqual(legacy.players.map(p=>p.score),[12,4,-3,-13]);
  assert.deepEqual(settleFixture(legacy,{fixtureId:1,matchId:'m1',outcome:{scores:[12,4,-3,-13],winners:[0]}}),legacy);
});

test('score formats retain shared places and bind the human to their actual seat in each match',()=>{
  for (const game of ['blackjack','chinese-poker']) {
    let t=createTournament({game,mode:'pve',capacity:2,rounds:2});
    t=joinTournament(t,{name:'人',human:true}); t=startTournament(t); t=next(t);
    assert.equal(matchRequest(t).humanSeat,0);
    t=finish(t,[2,-2],[0],{scoreMode:'delta'}); t=next(t); assert.equal(matchRequest(t).humanSeat,1);
    t=finish(t,[2,-2],[0],{scoreMode:'delta'}); assert.equal(t.status,'finished'); assert.deepEqual(t.standings.map(x=>x.rank),[1,1]);
  }
});

test('blackjack asks for one hand, carries real balances through rotated seats and restores between rounds',()=>{
  let t=next(startTournament(createTournament({game:'blackjack',rounds:2,capacity:2,startingStack:120})));
  assert.deepEqual(matchRequest(t).options,{hands:1,stacks:[120,120]});
  t=finish(t,[150,80],[0],{scoreMode:'stacks'});
  t=next(JSON.parse(JSON.stringify(t)));
  assert.deepEqual(t.pending.seats,[1,0]); assert.deepEqual(matchRequest(t).options,{hands:1,stacks:[80,150]});
  t=finish(t,[95,140],[1],{scoreMode:'stacks'});
  assert.deepEqual(t.standings.map(r=>[r.id,r.stack,r.score]),[[0,140,20],[1,95,-25]]);
  const recovered=JSON.parse(JSON.stringify(t));
  assert.deepEqual(settleFixture(recovered,{fixtureId:2,matchId:'m2',outcome:{scores:[95,140],winners:[1],scoreMode:'stacks'}}),t);
});
test('legacy blackjack fixtures can reconcile actual opening/playout balance, with unknown money-in rejected',()=>{
  let t=next(startTournament(createTournament({game:'blackjack',rounds:1,capacity:2,startingStack:120})));
  t.pending.options={};
  assert.throws(()=>finish(t,[1030,960],[0],{scoreMode:'stacks'}),/无法与/);
  t=finish(t,[1030,960],[0],{scoreMode:'stacks',startingStacks:[1000,1000]});
  assert.deepEqual(t.standings.map(r=>r.stack),[150,80]);
});

test('a substitute winning for a forfeited slot earns no wins or points for the withdrawn entrant',()=>{
  let t=startTournament(createTournament({game:'chinese-poker',capacity:3,rounds:1}));
  t=next(forfeitTournament(t,1));
  t=finish(t,[-1,2,-1],[1]);
  const withdrawn=t.standings.find(p=>p.id===1);
  assert.equal(withdrawn.wins,0); assert.equal(withdrawn.score,0); assert.equal(withdrawn.rank,3);
});
