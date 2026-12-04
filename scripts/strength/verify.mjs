import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { baselineCommit, compareSeats, configuration, mean, openingFor, phases, point, seedFor, sha, summarize } from './design.mjs';
import { referenceOpenings } from './reference.mjs';
import { replayReport } from './replay.mjs';
import { openRandom } from '../../src/server/random.mjs';

const root=fileURLToPath(new URL('../../',import.meta.url));
const hex=(s,n=64)=>typeof s==='string'&&s.length===n&&/^[a-f0-9]+$/.test(s);
const exact=(left,right)=>assert.ok(Number.isFinite(left)&&Number.isFinite(right)&&Math.abs(left-right)<1e-9,'Numeric ledger mismatch');
export const referenceBinaries=Object.freeze({
  chess:'45bc8e4969147db9c2eb533810637994619bff0eacc81ccfd9854394901bcbd0',
  xiangqi:'0d57d64c212e78f96cba9e5e4f140d8872f8faa42ea631a27ab6c5db08509da3',
  gomoku:'1e02497433fb765626f954c895b0b92e057ac12a76c76318abe74d4050914e8e',
});

export async function verifyReferenceTranscript(raw,{game,policySha256,candidateCommit,expectedRole,allowPartial=false}){
  assert.equal(raw.game,game);assert.equal(raw.protocol,'offline-reference-v1');
  assert.ok(Object.hasOwn(referenceBinaries,game));assert.equal(raw.executableSha256,referenceBinaries[game]);
  if(!allowPartial)assert.equal(raw.complete,true);
  if(expectedRole)assert.equal(raw.policy.kind,expectedRole,'Wrong local policy in external match');
  if(raw.policy.kind==='champion'){
    assert.ok(hex(policySha256));assert.equal(raw.policy.sha256,policySha256);
    assert.equal(raw.policy.role,'candidate');assert.equal(raw.policy.dispatch,'deployment-worker');
    assert.ok(hex(raw.policy.commit,40)&&hex(raw.policy.runtimeCommit,40)&&hex(raw.policy.productFingerprint));
    if(candidateCommit)assert.equal(raw.policy.commit,candidateCommit);
  }
  else {assert.equal(raw.policy.kind,'frozen-builtin');assert.equal(raw.policy.level,10);}
  assert.deepEqual(raw.budget,game==='gomoku'?{turnMs:600,threads:1,rule:'freestyle'}:{nodes:100000,threads:1,hashMiB:32});
  assert.ok(raw.legs.length>0);
  const adapter=(await import(pathToFileURL(resolve(root,'src/games',game,'index.mjs')))).default;
  const seen=new Set(),openings=new Set();
  let plies=0,points=0;
  for(const leg of raw.legs){
    assert.ok(leg.localSeat===0||leg.localSeat===1);
    const key=leg.openingIndex+'/'+leg.localSeat;assert.ok(!seen.has(key),'Repeated opening and local side');seen.add(key);openings.add(leg.openingIndex);
    assert.deepEqual(leg.opening,referenceOpenings[game][leg.openingIndex]);
    if(game==='gomoku')assert.match(leg.engine,/name="Rapfi".*version="0\.43\.01/);
    else assert.equal(leg.engine,game==='chess'?'Stockfish 19':'Pikafish 2026-09-06');
    const {rng}=openRandom('a5'.repeat(32),{study:'offline-reference-v1',game,opening:leg.openingIndex});
    let state=adapter.create({seats:2,rng,options:{}});
    const play=(seat,id)=>{
      assert.equal(adapter.actors(state)[0],seat);
      assert.ok(adapter.legal(state,seat).some(a=>a.id===id),'Illegal recorded move '+id);
      state=adapter.apply(state,seat,id);plies++;
    };
    for(const id of leg.opening)play(adapter.actors(state)[0],id);
    let telemetryMoves=0;
    for(const move of leg.moves){
      const local=move.seat===leg.localSeat;
      if(local && raw.policy.kind==='champion'){
        assert.ok(['champion','baseline','error','invalid','busy','timeout'].includes(move.source),'Missing deployment source on a local move');
        assert.ok(Number.isFinite(move.elapsedMs)&&move.elapsedMs>=0);
      }else{
        assert.equal(move.source,undefined,'Deployment source on a non-champion move');
        assert.equal(move.elapsedMs,undefined);
      }
      if(!local && game!=='gomoku'){
        for(const name of ['nodes','depth','cp','mate'])assert.ok(Object.hasOwn(move,name),'Missing UCI response field');
        if(move.nodes!==null){
          assert.ok(Number.isInteger(move.nodes)&&move.nodes>=0);
          assert.ok(Number.isInteger(move.depth)&&move.depth>=0);
          assert.ok((Number.isFinite(move.cp)&&move.mate===null)||(Number.isFinite(move.mate)&&move.cp===null));
          telemetryMoves++;
        }
      }else{
        for(const name of ['nodes','depth','cp','mate'])assert.equal(move[name],undefined,'UCI analysis on the wrong side');
      }
      play(move.seat,move.id);
    }
    assert.ok(game==='gomoku'||telemetryMoves>0,'No UCI search response recorded in this game');
    const terminal=adapter.outcome(state);assert.ok(terminal);
    for(const k of ['winners','scores','reason'])assert.deepEqual(leg.outcome[k],terminal[k]);
    const score=terminal.winners.length===1?Number(terminal.winners[0]===leg.localSeat):0.5;
    assert.equal(leg.localPoints,score);
    assert.equal(leg.plies,leg.opening.length+leg.moves.length);
    points+=score;
  }
  if(!allowPartial){assert.deepEqual([...openings].sort(),[0,1]);assert.equal(seen.size,4);assert.equal(raw.localPoints,points);}
  return {game,referenceSha256:raw.executableSha256,verifiedLegs:seen.size,distinctOpenings:openings.size,plies,points};
}
export function verifyReport(raw,{commitments,game,phase,scenario='primary',candidateCommit,policySha256,master}){
  assert.ok(phases.includes(phase),'Unknown phase');
  const d=configuration(game,scenario), n=d.targets[phase];
  assert.equal(raw.schemaVersion,1);assert.equal(raw.game,game);assert.equal(raw.phase,phase);assert.equal(raw.start,0);
  assert.equal(raw.baselineCommit,baselineCommit);assert.deepEqual(raw.design,d);
  assert.equal(raw.cohortCommitment,commitments.cohorts[phase]);
  assert.equal(raw.policy.role,'candidate');assert.equal(raw.policy.dispatch,'deployment-worker');
  assert.ok(hex(raw.policy.commit,40)&&hex(raw.policy.runtimeCommit,40)&&hex(raw.policy.policySha256)&&hex(raw.policy.productFingerprint));
  if(candidateCommit)assert.equal(raw.policy.commit,candidateCommit);
  if(policySha256)assert.equal(raw.policy.policySha256,policySha256);
  if(master)assert.equal(sha(Buffer.from(master,'hex')),commitments.cohorts[phase]);
  assert.equal(raw.registeredTarget,n);assert.equal(raw.requested,n);assert.equal(raw.groups.length,n);assert.equal(raw.complete,true);
  assert.deepEqual(raw.summary,summarize(raw.groups));assert.equal(raw.summary.failedGroups,0);
  const seeds=new Set();let decisions=0;
  for(const [index,g] of raw.groups.entries()){
    assert.equal(g.index,index);assert.ok(!g.error);
    assert.ok(hex(g.sequenceCommitment)&&hex(g.condition));assert.ok(!seeds.has(g.sequenceCommitment));seeds.add(g.sequenceCommitment);
    assert.ok(Array.isArray(g.opening));
    if(master){
      const seed=seedFor(master,phase,game,index,scenario);
      assert.equal(g.sequenceCommitment,sha(Buffer.from(seed,'hex')));
      assert.deepEqual(g.opening,openingFor(game,phase,index,seed,scenario));
    }
    if(d.board)assert.equal(g.condition,sha(JSON.stringify([game,g.opening])));
    if(!d.board&&game!=='tanks')assert.equal(g.condition,g.sequenceCommitment);
    const seatList=d.solo?[0,null]:Array.from({length:d.seatCount},(_,i)=>i);
    assert.deepEqual(g.legs.map(l=>l.candidateSeat),seatList);
    for(const l of g.legs){
      assert.ok(hex(l.moveSha256));assert.ok(Number.isSafeInteger(l.plies)&&l.plies>=0&&l.plies<=12000);
      assert.ok(Array.isArray(l.scores)&&l.scores.length===d.seatCount&&l.scores.every(Number.isFinite));
      assert.ok(Array.isArray(l.winners)&&l.winners.every(i=>Number.isInteger(i)&&i>=0&&i<d.seatCount));
      const counts=['champion','baseline','invalid','error','timeout','busy'].map(k=>l.stats[k]);
      assert.ok(counts.every(i=>Number.isSafeInteger(i)&&i>=0));
      assert.equal(l.stats.decisions,counts.reduce((a,b)=>a+b,0));assert.ok(l.stats.decisions<=l.plies);
      if(l.candidateSeat===null)assert.equal(l.stats.decisions,0);
      decisions+=l.stats.decisions;
      for(const s of Object.values(l.abilities??{})){
        assert.ok(Number.isSafeInteger(s.opportunities)&&Number.isSafeInteger(s.selected)&&s.selected>=0&&s.selected<=s.opportunities&&s.opportunities<=l.stats.decisions);
      }
      if(game==='blackjack')exact(l.value,l.scores[0]-d.options.startingChips);
      else if(game==='tetris')exact(l.value,l.scores[0]);
      else{
        if(game.startsWith('mj-'))assert.ok(l.deltas?.length===d.seatCount&&l.deltas.every(Number.isFinite));
        if(game==='holdem')exact(l.scores.reduce((a,b)=>a+b,0),d.seatCount*d.options.startingStack);
        const c=compareSeats(l.deltas??l.scores,l.candidateSeat);
        exact(l.points,c.points);exact(l.metricDelta,c.metricDelta);
      }
    }
    if(d.solo){
      const [first,second]=g.legs;
      exact(g.points,point(first.value,second.value));exact(g.metricDelta,first.value-second.value);
    }else {
      exact(g.points,mean(g.legs.map(l=>l.points)));exact(g.metricDelta,mean(g.legs.map(l=>l.metricDelta)));
    }
  }
  assert.ok(decisions>0,'No actual candidate decision');
  assert.equal(raw.summary.legs,n*(d.solo?2:d.seatCount));
  return {game,phase,scenario,groups:n,distinctGroups:raw.summary.distinctGroups,legs:raw.summary.legs,decisions,policySha256:raw.policy.policySha256};
}

export function verifyCalibration(data,policyHash){
  assert.equal(data.policySha256,policyHash);
  assert.equal(data.executableSha256,'48b0f45c3a2096c11487b4f1d7dd1e1dc0569ff18421971d648a2dfc6b464d6e');
  assert.equal(data.rows.length,540);
  const keys=new Set(),ranks=new Set('2 3 4 5 6 7 8 9 10 A'.split(' ')),actions=new Set(['hit','stand','split','double']);
  let originalMatches=0,championMatches=0;
  for(const r of data.rows){
    assert.ok(r.hand.length===2&&r.hand.every(v=>ranks.has(v))&&ranks.has(r.up));
    assert.ok(!r.hand.includes('A')||!r.hand.includes('10'));
    assert.ok([r.expected,r.original,r.champion].every(v=>actions.has(v)));
    const k=[...r.hand].sort().join(',')+'/'+r.up;assert.ok(!keys.has(k));keys.add(k);
    if(r.original===r.expected)originalMatches++;if(r.champion===r.expected)championMatches++;
  }
  assert.deepEqual(data.summary,{positions:540,originalMatches,championMatches});
  return {reference:'Eric Farmer blackjack v7.6',unit:'两张起手首选动作一致率',scope:data.scope,...data.summary};
}

if(process.argv[1]&&pathToFileURL(resolve(process.argv[1])).href===import.meta.url){
  const {values:v}=parseArgs({options:{file:{type:'string'},game:{type:'string'},phase:{type:'string',default:'confirm'},scenario:{type:'string',default:'primary'},
    candidate:{type:'string'},'candidate-commit':{type:'string'},'policy-sha256':{type:'string'},cohorts:{type:'string'},calibration:{type:'boolean'},reference:{type:'boolean'},partial:{type:'boolean'},replay:{type:'boolean'}}});
  if(!v.file)throw Error('Missing --file');
  const raw=JSON.parse(await readFile(resolve(v.file),'utf8'));
  const commitments=JSON.parse(await readFile(resolve(root,'reviews/strength/cohort-commitments.json'),'utf8'));
  const candidateCommit=v.candidate?execFileSync('git',['-C',resolve(v.candidate),'rev-parse','HEAD'],{encoding:'utf8'}).trim():v['candidate-commit'];
  const policySha256=v.candidate?sha((await readFile(resolve(v.candidate,'src/games',v.game,'champion.mjs'),'utf8')).replaceAll('\r\n','\n')):v['policy-sha256'];
  if(v.reference)console.log(JSON.stringify(await verifyReferenceTranscript(raw,{game:v.game,policySha256,candidateCommit,
    expectedRole:policySha256?'champion':'frozen-builtin',allowPartial:!!v.partial})));
  else {
  if(!candidateCommit||!policySha256)throw Error('Supply a frozen --candidate, or both --candidate-commit and --policy-sha256');
  const master=v.cohorts?JSON.parse(await readFile(resolve(v.cohorts),'utf8'))[v.phase]:null;
  const checked=v.calibration?verifyCalibration(raw,policySha256):verifyReport(raw,{commitments,game:v.game,phase:v.phase,
    scenario:v.scenario,candidateCommit,policySha256,master});
  if(v.replay){
    assert.ok(!v.calibration&&master,'Replay requires a tournament file and its cohort');
    checked.replayed=await replayReport(raw,master);
  }
  console.log(JSON.stringify(checked));
  }
}

