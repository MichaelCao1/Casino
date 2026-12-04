import test from 'node:test';
import assert from 'node:assert/strict';
import {assessDecision, summarizeDecisions, empiricalStats, chanceImpact, compareScenarios, assessReveal} from '../../src/events/index.mjs';

const legal=[{id:'fold',label:'弃牌'},{id:'call',label:'跟注'}];
const estimator = {metric:'winProbability',version:'paired-fixture-1',samples:2000,calibrated:true,
  simultaneousIntervals:true,values:{fold:0.48,call:0.62},intervals:{fold:[0.47,0.49],call:[0.61,0.63]}};
function assess(change={}, fields={}) {
  return assessDecision({adapter:{evaluate:()=>({...estimator,...change})},view:{kind:'hand',cards:['own']},legal,action:'fold',seat:0,sequence:12,matchId:'m1',...fields});
}

test('14 percentage-point counterfactual loss, conservative interval, replay target and separate chance event',()=>{
  const row=assess();
  assert.ok(Math.abs(row.loss-0.14)<1e-9);
  assert.equal(row.risk,'high');
  assert.ok(Math.abs(row.lossInterval[0]-0.12)<1e-9);
  const chance=chanceImpact({before:{metric:'equity',version:'1',calibrated:false,value:.62},after:{metric:'equity',version:'1',calibrated:false,value:.15},seat:0,sequence:13,matchId:'m1',event:'river'});
  assert.ok(Math.abs(chance.delta+0.47)<1e-9); assert.equal(chance.decisionLoss,null);
  const summary=summarizeDecisions([row],{viewerSeat:0,chanceEvents:[chance]});
  assert.equal(summary.ranking[0].replaySequence,11);
  assert.equal(summary.chanceEvents.length,1);
  assert.equal(summary.decisions[0].alternatives[0].id,'call');
});
test('uncalibrated, incomplete, unbounded and sparse estimates do not receive strong risk',()=>{
  for(const change of [{samples:2},{calibrated:false},{values:{fold:.48}},{simultaneousIntervals:false},
    {intervals:{fold:[0,1],call:[0,1]}},{metric:'engineScore'},{values:{fold:-1,call:.7}}]){
    assert.equal(assess(change).risk,'unknown');
  }
  const bad=assess({}, {action:'bad'}); assert.equal(bad.issue,'illegal'); assert.equal(bad.loss,null);
  const unknown=assess({}, {adapter:{}}); assert.equal(unknown.loss,null);
});
test('eligibility excludes other hands, action identifiers, private evaluations and chance deltas while live',()=>{
  const mine=assess(), other=assess({}, {seat:1,action:'call'});
  assert.equal(summarizeDecisions([mine,other],{viewerSeat:0}).decisions.length,1);
  const audience=summarizeDecisions([mine,other],{chanceEvents:[{seat:1,delta:1}]});
  assert.equal(audience.ranking.length,0); assert.equal(audience.chanceEvents.length,0);
  assert.doesNotMatch(JSON.stringify(audience), /"fold"|"call"|0\.62/);
  const after=summarizeDecisions([mine,other],{finished:true});
  assert.equal(after.ranking.length,2); assert.doesNotMatch(JSON.stringify(after), /"fold"|"call"|跟注/);
});
test('common scenarios are sampled once before evaluating all candidates; scenario mutations are isolated',()=>{
  let count=0;
  const result=compareScenarios({view:{},legal,budget:50,version:'v',sample:()=>({i:count++}),score:(world,id)=>{
    const n=world.i; world.i=88; return id==='call'?n%2:0;
  }});
  assert.equal(count,50); assert.equal(result.values.call,.5);
  assert.equal(result.calibrated,false); assert.ok(result.intervals.call[0]<.5 && result.intervals.call[1]>.5);
});
test('historical win rate is deduplicated per seat and grouped by actual rule, strategy, opponents and time window',()=>{
  const one={matchId:'1',game:'chess',rule:'s1',player:'Ada',strategy:'a',opponents:['Bot'],seat:0,at:'2026-11-29T00:00:00Z',result:'win',rank:1};
  const rows=[one,one,{...one,matchId:'2',result:'draw',rank:2},{...one,matchId:'3',at:'2026-01-01T00:00:00Z'},{...one,matchId:'4',opponents:['Other']}];
  const found=empiricalStats(rows,{from:'2026-11-01T00:00:00Z',opponents:['Bot']}).groups[0];
  assert.equal(found.samples,2); assert.equal(found.winRate,.5); assert.equal(found.draws,1);
  assert.deepEqual(found.ranks,{1:1,2:1}); assert.ok(found.interval[0]<.5 && found.interval[1]>.5);
});

test('timeout and Bot fallback are operational incidents, never errors assigned to the strategy',()=>{
  for (const issue of ['timeout','bot-fallback']) {
    const row=assess({}, {issue});
    assert.equal(row.issue,issue); assert.equal(row.risk,'unknown'); assert.equal(row.loss,null);
    // Old stored rows from previous formats must also stay out of the strategy ranking.
    assert.equal(summarizeDecisions([{...row,loss:.14}],{viewerSeat:0}).ranking.length,0);
  }
});
test('missing and malformed outcome timestamps do not enter a historical window',()=>{
  const record={matchId:'x',seat:0,result:'win'};
  for (const at of [undefined,null,'bad']) {
    assert.deepEqual(empiricalStats([{...record,at}],{to:'2026-12-02'}).groups,[]);
    assert.deepEqual(empiricalStats([{...record,at}],{from:'2026-11-02'}).groups,[]);
  }
  assert.throws(()=>empiricalStats([],{from:'invalid'}),/窗口/);
});
test('actual public card reveal is isolated from post-action stack and showdown information',()=>{
  const beforeView={seat:0,board:[],hand:['our-1','our-2'],table:{pot:16,players:[{seat:0},{seat:1}]}};
  const afterView={seat:0,board:['A','B','C'],table:{pot:300,players:[{seat:0},{seat:1,hand:['hidden']}]}};
  const adapter={id:'holdem',evaluate(view) {
    assert.equal(view.table.pot,16); assert.equal(view.table.players[1].hand,undefined);
    return {...estimator,handEquity:view.board.length ? .25 : .7,equityInterval:[.2,.8],evaluatorVersion:'visible-1'};
  }};
  const args={adapter,beforeView,afterView,seat:0,sequence:12,matchId:'m1'};
  const decision=assess({}, {adapter,view:beforeView});
  assert.equal(decision.estimator,'visible-1'); assert.equal(decision.forecast.value,.7);
  const reveal=assessReveal({...args,decision}); assert.ok(Math.abs(reveal.delta+.45)<1e-9);
  assert.equal(reveal.decisionLoss,null);
  assert.equal(assessReveal({...args,decision,afterView:beforeView}),null);
  assert.equal(assessReveal({...args,decision,seat:1}),null);
});

test('authorized postgame response replay can target substep zero within the same public event',()=>{
  const privateResponse={...assess(),sequence:4,replaySequence:4,replaySubstep:0};
  const summary=summarizeDecisions([privateResponse],{viewerSeat:0,finished:true});
  for(const row of [summary.decisions[0],summary.ranking[0],summary.curve[0]]) {
    assert.equal(row.replaySequence,4); assert.equal(row.replaySubstep,0);
  }
  for(const finished of [false,true]) {
    const row=finished ? {...privateResponse,replaySubstep:-1} : privateResponse;
    const hidden=summarizeDecisions([row],{viewerSeat:0,finished});
    assert.doesNotMatch(JSON.stringify(hidden),/replaySubstep/);
  }
  assert.doesNotMatch(JSON.stringify(summarizeDecisions([privateResponse],{viewerSeat:1,finished:true})),/replaySubstep/);
});
