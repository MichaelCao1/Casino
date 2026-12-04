import test from 'node:test';
import assert from 'node:assert/strict';
import { configuration, compareSeats, games, interval, mean, metricInterval, openingFor, phases, seedFor, standardContinuations, summarize } from '../../scripts/strength/design.mjs';
import { measured } from '../../scripts/strength/scorecard.mjs';
import { baselineCommit } from '../../scripts/strength/design.mjs';
import { runLeg } from '../../scripts/strength/evaluate.mjs';
import { observeAbility } from '../../scripts/strength/abilities.mjs';
import { authorize } from '../../scripts/strength/authorize.mjs';
import { publicGameCases } from '../../scripts/strength/public-probes.mjs';
import { replayReport } from '../../scripts/strength/replay.mjs';
import { openRandom } from '../../src/server/random.mjs';
import { verifyReferenceTranscript, verifyReport } from '../../scripts/strength/verify.mjs';
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { sha } from '../../scripts/strength/design.mjs';

test('fifteen games have prespecified scopes, independent seed domains and fair seat counts', () => {
  assert.equal(games.length,new Set(games).size);
  assert.equal(games.length,15);
  const outputs=new Set();
  for (const game of games) for (const phase of phases) {
    const cfg=configuration(game);
    assert.ok(cfg.targets[phase]>=4);
    const key=seedFor('11'.repeat(32),phase,game,0);
    assert.ok(!outputs.has(key));outputs.add(key);
    assert.equal(key,seedFor('11'.repeat(32),phase,game,0));
    assert.notEqual(key,seedFor('11'.repeat(32),phase,game,1));
  }
});

test('distinct conditions are units of inference and technical failures survive aggregation', () => {
  const groups=[
    {condition:'same',points:1,metricDelta:10,legs:[{},{}]},
    {condition:'same',points:1,metricDelta:10,legs:[{},{}]},
    {condition:'other',points:0,metricDelta:-6,legs:[{},{}]},
    {error:'failed',legs:[{}]},
  ];
  const report=summarize(groups);
  assert.equal(report.distinctGroups,2);assert.equal(report.meanPoints,0.5);
  assert.equal(report.meanMetricDelta,2);assert.equal(report.failedGroups,1);assert.equal(report.legs,7);
  assert.deepEqual(report.confidence95,interval(0.5,2));
  assert.ok(interval(0.7,100)[0] > interval(0.7,100,0.05/15)[0]);
  assert.equal(summarize([]).meanPoints,null);
});

test('full seat rotation of an identical policy splits every tie and yields exactly one half', () => {
  for (const scores of [[1,0],[5,3,3,-2],[-4,-4,1,7],[0,0,0,0]]) {
    const rows=scores.map((_,i)=>compareSeats(scores,i));
    assert.equal(mean(rows.map(r=>r.points)),0.5);
    assert.equal(mean(rows.map(r=>r.metricDelta)),0);
  }
});

test('whole-condition net uncertainty separates profit from frequent small losses', () => {
  const design=configuration('holdem','holdem6');
  const groups=Array.from({length:20},(_,i)=>({
    condition:String(i),points:i===0?1:0,metricDelta:i===0?600:-12,
    legs:[{candidateSeat:0,scores:i===0?[1500,900,900,900,900,900]:[990,1002,1002,1002,1002,1002],
      stats:{decisions:0,champion:0,baseline:0,invalid:0,error:0,timeout:0,busy:0}}],
  }));
  const raw={game:'holdem',phase:'confirm',baselineCommit,design,policy:{role:'candidate',dispatch:'deployment-worker'},groups,
    registeredTarget:20,complete:true,summary:summarize(groups)};
  const r=measured(raw,'fixture');
  assert.ok(r.meanPoints<0.5);assert.ok(r.meanMetricDelta>0);assert.ok(r.netBigBlindsPer100>0);
  assert.deepEqual(r.metricConfidence95,metricInterval(groups,'holdem/holdem6/confirm'));
  assert.ok(r.netBigBlindsPer100Confidence95[0]<0 && r.netBigBlindsPer100Confidence95[1]>0);
  assert.equal(metricInterval([groups[0],groups[0]],'duplicate'),null);
});

test('release evidence rejects stale policy, wrong cohort, duplicated rotations and corrupt payoff', () => {
  const game='holdem',phase='confirm',master='73'.repeat(32),candidateCommit='aa'.repeat(20),policySha256='bb'.repeat(32);
  const commitments={cohorts:{confirm:sha(Buffer.from(master,'hex'))}},design=configuration(game);
  const groups=Array.from({length:design.targets.confirm},(_,index)=>{
    const condition=sha(Buffer.from(seedFor(master,phase,game,index),'hex'));
    const scores=[1010,990];
    const legs=[0,1].map(candidateSeat=>({candidateSeat,plies:2,moveSha256:sha('fixture-path'),scores,winners:[0],
      stats:{decisions:1,champion:1,baseline:0,invalid:0,error:0,timeout:0,busy:0},...compareSeats(scores,candidateSeat)}));
    return {index,condition,sequenceCommitment:condition,opening:[],legs,points:0.5,metricDelta:0};
  });
  const raw={schemaVersion:1,start:0,game,phase,baselineCommit,design,cohortCommitment:commitments.cohorts.confirm,complete:true,
    registeredTarget:groups.length,requested:groups.length,groups,summary:summarize(groups),
    policy:{role:'candidate',dispatch:'deployment-worker',commit:candidateCommit,policySha256,productFingerprint:'cc'.repeat(32),runtimeCommit:'dd'.repeat(20)}};
  const expected={game,phase,candidateCommit,policySha256,commitments,master};
  assert.equal(verifyReport(raw,expected).legs,96);
  for(const mutate of [r=>{r.policy.commit='00'.repeat(20);},r=>{r.cohortCommitment='00'.repeat(32);},
    r=>{r.groups[1].legs[1].candidateSeat=0;},r=>{r.groups[0].legs[0].scores=[1200,995];}]){
    const bad=structuredClone(raw);mutate(bad);assert.throws(()=>verifyReport(bad,expected));
  }
});

test('a frozen game is attributed to its actual policy and external seat', async()=>{
  const record=JSON.parse(await readFile(new URL('../../reviews/strength/references/gomoku-frozen.json',import.meta.url),'utf8'));
  await assert.rejects(verifyReferenceTranscript(record,{game:'gomoku',expectedRole:'champion',policySha256:'c1'.repeat(32)}));
  const other=structuredClone(record), first=other.legs[0];
  first.moves.find(m=>m.seat!==first.localSeat).source='champion';
  await assert.rejects(verifyReferenceTranscript(other,{game:'gomoku'}));
});

test('a documentation-only revision cannot consume the second hidden cohort', async t=>{
  const game='chinese-poker';
  const root=await mkdtemp(join(tmpdir(),'arena-strength-approval-'));
  t.after(()=>rm(root,{recursive:true,force:true}));
  const folder=join(root,'reviews','strength');
  await mkdir(folder,{recursive:true});
  const source=relative=>fileURLToPath(new URL('../../reviews/strength/'+relative,import.meta.url));
  await copyFile(source('cohort-commitments.json'),join(folder,'cohort-commitments.json'));
  const first={game,screen:source('raw/'+game+'-screen.json'),review:source('inspection/'+game+'.json'),note:'public diagnostics'};
  await authorize(first,root);
  await assert.rejects(authorize({...first,phase:'reserve'},root),/newly reviewed revision/);
  const raw=JSON.parse(await readFile(first.screen,'utf8')), inspection=JSON.parse(await readFile(first.review,'utf8'));
  raw.policy.commit=inspection.candidateCommit='ce'.repeat(20);
  const second={...first,phase:'reserve',screen:join(root,'screen.json'),review:join(root,'inspection.json')};
  await writeFile(second.screen,JSON.stringify(raw));
  await writeFile(second.review,JSON.stringify(inspection));
  await assert.rejects(authorize(second,root),/change in the decision policy/);
  await assert.rejects(readFile(join(folder,'approvals',game+'-reserve.json')),{code:'ENOENT'});
  raw.policy.policySha256=inspection.policySha256='ab'.repeat(32);
  await writeFile(second.screen,JSON.stringify(raw));
  await writeFile(second.review,JSON.stringify(inspection));
  assert.equal((await authorize(second,root)).candidateCommit,inspection.candidateCommit);
});

test('all published fixed lines and generated opening points validate in frozen rule engines', async () => {
  for (const game of ['chess','xiangqi','go','gomoku']) {
    const g=(await import('../../src/games/'+game+'/index.mjs')).default;
    const design=configuration(game);
    for (const phase of phases) for (let i=0;i<design.targets[phase];i++) {
      const seed=seedFor('22'.repeat(32),phase,game,i);
      const {rng}=openRandom(seed,{test:true});
      let state=g.create({seats:2,rng,options:design.options});
      for (const id of openingFor(game,phase,i,seed)) {
        const seat=g.actors(state)[0];
        assert.ok(g.legal(state,seat).some(a=>a.id===id),game+' '+id);
        state=g.apply(state,seat,id);
      }
    }
  }
});

test('every possible sealed orthodox continuation is legal and changing the unseen key can change the opening', async () => {
  for(const game of ['chess','xiangqi']){
    const a=(await import('../../src/games/'+game+'/index.mjs')).default;
    const initial=a.create({seats:2,options:{}});
    const states=new Map([['',initial]]);
    for(const phase of phases)for(let i=0;i<4;i++){
      const variations=standardContinuations(game,phase,i);
      for(const variation of variations){
        let prefix='';
        for(const move of variation){
          const key=prefix+' '+move;
          if(!states.has(key)){
            const state=states.get(prefix),seat=a.actors(state)[0];
            assert.ok(a.legal(state,seat).some(l=>l.id===move),game+' '+key);
            states.set(key,a.apply(state,seat,move));
          }
          prefix=key;
        }
      }
    }
    const sample=new Set(Array.from({length:12},(_,i)=>openingFor(game,'confirm',0,sha('trial'+i)).join(' ')));
    assert.ok(sample.size>=4,game+' must use the registered hidden seed');
  }
});

test('one-hand same-shoe blackjack uses authoritative individual net and strict seat observations', async () => {
  const adapter=(await import('../../src/games/blackjack/index.mjs')).default;
  const base={adapter,design:configuration('blackjack'),seed:'42'.repeat(32),opening:[]};
  const seen=[];
  const first=await runLeg({...base,candidateSeat:0,challenger:{select:(view,legal)=>{
    seen.push(view.viewerSeat);
    assert.equal(view.rules.minBet,10);assert.equal(view.rules.maxBet,10);assert.equal(view.maxHands,1);
    return {action:adapter.bot(view,legal,10),source:'baseline',elapsedMs:0};
  }}});
  const second=await runLeg({...base,candidateSeat:null});
  assert.ok(seen.length && seen.every(x=>x===0));
  assert.equal(first.result.value,second.result.value);
  assert.equal(first.result.moveSha256,second.result.moveSha256);
});

test('private-seed replay checks the actual action fingerprint and terminal payoff',async()=>{
  const game='blackjack',phase='screen',master='58'.repeat(32),design=configuration(game);
  const seed=seedFor(master,phase,game,0);
  const adapter=(await import('../../src/games/blackjack/index.mjs')).default;
  const {result}=await runLeg({adapter,design,seed,opening:[],candidateSeat:null});
  const raw={game,phase,design,cohortCommitment:sha(Buffer.from(master,'hex')),groups:[
    {index:0,sequenceCommitment:sha(Buffer.from(seed,'hex')),opening:[],legs:[result]},
  ]};
  assert.deepEqual(await replayReport(raw,master),{games:1,actions:result.plies});
  const wrongPayoff=structuredClone(raw);
  wrongPayoff.groups[0].legs[0].scores[0]++;
  await assert.rejects(replayReport(wrongPayoff,master));
  const wrongMoves=structuredClone(raw);
  wrongMoves.groups[0].legs[0].moveIds[0]='unknown-action';
  await assert.rejects(replayReport(wrongMoves,master));
});

test('an actual Go atari and a Tetris landing count as observed opportunities',async()=>{
  const {default:a}=await import('../../src/games/go/index.mjs');
  let state=a.create({seats:2,rng:openRandom('81'.repeat(32),{}).rng,options:{boardSize:9}});
  for(const id of ['play:D4','play:D5','play:C5','play:A9','play:E5','play:J9'])state=a.apply(state,a.actors(state)[0],id);
  const seat=a.actors(state)[0],metrics={};
  observeAbility('go',a.observe(state,seat),a.legal(state,seat),'play:D6',metrics);
  assert.deepEqual(metrics['有当手可提的棋串时提子'],{opportunities:1,selected:1});
  const tetris={board:[['J',null],['J',null],['J',null],['J',null]],ghostPiece:{cells:[[1,0],[1,1],[1,2],[1,3]]}};
  observeAbility('tetris',tetris,[{id:'hard_drop'}],'hard_drop',metrics);
  assert.deepEqual(metrics['当前落点可一次消四行时硬降'],{opportunities:1,selected:1});
});

test('each card, region, and arcade capability probe supplies a legal seat decision',async()=>{
  for(const game of games.filter(g=>!configuration(g).board)){
    const {default:a}=await import('../../src/games/'+game+'/index.mjs');
    const d=configuration(game);
    const fresh=(index,options={})=>a.create({seats:d.seatCount,options:{...d.options,...options},
      rng:openRandom(sha('public diagnostics '+game+' '+index),{purpose:'public-diagnostics',game}).rng});
    const cases=publicGameCases(game,a,fresh);
    assert.ok(cases.length,game);
    for(const c of cases){const seat=a.actors(c.state)[0];assert.ok(a.legal(c.state,seat).some(x=>c.expected(c.state,x.id)),c.label);}
  }
});

