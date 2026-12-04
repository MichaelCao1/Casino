import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { performance } from 'node:perf_hooks';
import { openRandom } from '../../src/server/random.mjs';
import { observeAbility } from './abilities.mjs';
import { baselineCommit, compareSeats, configuration, mean, openingFor, phases, point, seedFor, sha, summarize } from './design.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
const git = (cwd, args) => execFileSync('git', ['-C', cwd, ...args], {encoding:'utf8',maxBuffer:8*1024*1024});
const source = s => s.replaceAll('\r\n','\n');
const pathInGame = (repo, game, name) => resolve(repo,'src/games',game,name);
const actionId = action => typeof action === 'string' ? action : action.id;
const publicError = error => String(error instanceof Error ? error.message : error).slice(0,400);
const counters = () => ({decisions:0, champion:0, baseline:0, invalid:0, error:0, timeout:0, busy:0, maxMs:0});
function addDecision(stats, detail) {
  assert.ok(Object.hasOwn(stats, detail.source), 'Unexpected decision source ' + detail.source);
  stats.decisions++;
  stats[detail.source]++;
  stats.maxMs = Math.max(stats.maxMs, Math.round(detail.elapsedMs * 10) / 10);
}

// These two frozen engines search a deterministic node budget; a repeated
// identical public input can reuse its exact chosen action across seat swaps.
function frozenAdapter(adapter,game) {
  if(game!=='chess' && game!=='xiangqi') return adapter;
  const cache=new Map();
  return {...adapter,bot(view,legal,level){
    const key=sha(JSON.stringify([level,view,legal]));
    if(cache.has(key))return cache.get(key);
    const answer=adapter.bot(view,legal,level);
    if(cache.size>=2048)cache.delete(cache.keys().next().value);
    cache.set(key,answer);
    return answer;
  }};
}

export async function readCandidate(repo, game, baseline, baselinePath, runtime) {
  const policyFile = 'src/games/' + game + '/champion.mjs';
  const code = source(await readFile(resolve(repo,policyFile),'utf8'));
  const committed = source(git(repo,['show','HEAD:' + policyFile]));
  assert.equal(sha(code),sha(committed),'Candidate must be committed at its reported revision');
  const commit = git(repo,['rev-parse','HEAD']).trim();
  const moduleURL = pathToFileURL(resolve(repo,policyFile)).href;
  const policy = (await import(moduleURL)).chooseChampion;
  assert.equal(typeof policy,'function','Missing synchronous chooseChampion export');
  const manifest = source(await readFile(pathInGame(repo,game,'champion.json'),'utf8'));
  assert.equal(sha(manifest),sha(source(git(repo,['show','HEAD:src/games/' + game + '/champion.json']))));
  const card = JSON.parse(manifest.replace(/^\uFEFF/,''));
  assert.equal(card.game,game,'Candidate card is for another game');
  const identity = {role:'candidate',commit,policySha256:sha(code),version:card.version,
    productFingerprint:sha('arena-champion/1\0'+code+'\0'+manifest.replace(/^\uFEFF/,''))};
  if (runtime) {
    const wrapper = await import(pathToFileURL(resolve(runtime,'src/platform/champion.mjs')));
    const adapter = wrapper.championAdapter(baseline,moduleURL,pathToFileURL(baselinePath).href);
    const runtimeCommit = git(runtime,['rev-parse','HEAD']).trim();
    return {identity:{...identity,dispatch:'deployment-worker',runtimeCommit,budgetMs:adapter.championStats().budgetMs},
      select:(view,legal)=>adapter.chooseChampionAsync(view,legal,10)};
  }
  return {identity:{...identity,dispatch:'direct-diagnostic'},select(view,legal) {
    const started = performance.now();
    let invoked = false, saved;
    const native = () => {if (!invoked) {invoked = true; saved = baseline.bot(view,legal,10);} return saved;};
    let id, type = 'champion';
    try {
      id = policy(structuredClone(view), structuredClone(legal), Object.freeze({game,level:10,baseline:native}));
      if (id === null) {id = native(); type = 'baseline';}
      else if (!legal.some(a => actionId(a) === id)) {id = native(); type = 'invalid';}
      else if (invoked && id === saved) type = 'baseline';
    } catch {id = native(); type = 'error';}
    return {action:id,source:type,elapsedMs:performance.now()-started};
  }};
}

export async function runLeg({adapter,design,seed,opening,candidateSeat,challenger}) {
  const {game,seatCount,options} = design;
  const {rng} = openRandom(seed, {study:'independent-strength-v2',game});
  let state = adapter.create({seats:seatCount, rng, options:{...options}});
  for (const id of opening) {
    const seat = adapter.actors(state)[0];
    assert.ok(adapter.legal(state,seat).some(a => actionId(a) === id),'Unplayable opening ' + id);
    state = adapter.apply(state,seat,id);
  }
  const initialPublic = (design.board || game === 'tanks') ? adapter.observe(state,null) : null;
  const condition = design.board ? sha(JSON.stringify([game,opening])) :
    game === 'tanks' ? sha(JSON.stringify([initialPublic.mapId,initialPublic.tanks.map(t=>[t.x,t.y,t.dir])])) : sha(Buffer.from(seed,'hex'));
  const stats = counters(), abilities = {}, movesHash = createHash('sha256'), moveIds=[];
  const compared = {decisions:0, changed:0};
  let plies = 0;
  let terminal;
  while (!(terminal = adapter.outcome(state))) {
    if (plies >= 12000) throw Error('More than 12,000 legal actions without terminal settlement');
    const seat = adapter.actors(state)[0];
    assert.ok(Number.isInteger(seat),'No legal actor before settlement');
    const legal = adapter.legal(state,seat);
    const view = adapter.observe(state,seat);
    assert.ok(legal.length, 'Actor has no legal actions');
    let id;
    if (seat === candidateSeat && challenger) {
      const detail = await challenger.select(view,legal);
      addDecision(stats,detail);
      id = detail.action;
      if (game!=='chess' && game!=='xiangqi') {
        const reference=adapter.bot(view,legal,10);
        compared.decisions++;
        if(reference!==id) compared.changed++;
      }
      observeAbility(game,view,legal,id,abilities);
    } else id = adapter.bot(view,legal,10);
    assert.ok(legal.some(a => actionId(a) === id),'Policy failed to return a legal ID');
    movesHash.update(JSON.stringify([seat,id])+'\n');
    moveIds.push(id);
    state = adapter.apply(state,seat,id);
    plies++;
  }
  const scores = Array.from(terminal.scores ?? []);
  assert.ok(scores.length === seatCount && scores.every(Number.isFinite),'Unsupported score vector');
  const result = {candidateSeat,plies,moveSha256:movesHash.digest('hex'),moveIds,scores,winners:terminal.winners,
    finishReason:terminal.reason??null,settlementMethod:terminal.detail?.method??null,stats,abilities,compared};
  if (Array.isArray(terminal.deltas)) result.deltas = terminal.deltas;
  if (game === 'blackjack') {
    assert.ok(Number.isFinite(terminal.netProfits?.[0]),'Missing individual blackjack net');
    result.value = terminal.netProfits[0];
    assert.equal(adapter.observe(state,0).handsCompleted,1);
  } else if (game === 'tetris') {
    const {score,lines,piecesLocked,toppedOut} = adapter.observe(state,0).player;
    assert.ok(Number.isFinite(score),'Missing Tetris score');
    Object.assign(result,{value:score,lines,piecesLocked,toppedOut});
  } else {
    Object.assign(result,compareSeats(result.deltas ?? scores,candidateSeat));
  }
  return {condition, result};
}

async function groupRun({adapter,design,master,phase,index,challenger,onlySeat=null}) {
  const {game,seatCount,solo} = design;
  const seed = seedFor(master,phase,game,index,design.scenario);
  const opening = openingFor(game,phase,index,seed,design.scenario);
  const group = {index,sequenceCommitment:sha(Buffer.from(seed,'hex')),opening,legs:[]};
  const seats = onlySeat!==null ? [onlySeat] : solo ? [0,null] : Array.from({length:seatCount},(_,i)=>i);
  try {
    for (const candidateSeat of seats) {
      const {condition,result} = await runLeg({adapter,design,seed,opening,candidateSeat,challenger});
      if (group.condition) assert.equal(condition,group.condition,'Starting condition changed between paired legs');
      group.condition = condition;
      group.legs.push(result);
    }
    if (solo) {
      const [candidate,control] = group.legs;
      group.points = point(candidate.value,control.value);
      group.metricDelta = candidate.value-control.value;
    } else {
      group.points = mean(group.legs.map(g=>g.points));
      group.metricDelta = mean(group.legs.map(g=>g.metricDelta));
    }
  } catch(error) {group.error = publicError(error);}
  return group;
}

export async function saveJson(path,data) {
  await mkdir(dirname(path),{recursive:true});
  const tmp = path+'.'+process.pid+'.tmp';
  await writeFile(tmp,JSON.stringify(data,null,2)+'\n');
  await rename(tmp,path);
}

export async function evaluate(args) {
  const {values:v} = parseArgs({args, options:{
    game:{type:'string'},baseline:{type:'string',default:root},candidate:{type:'string'},self:{type:'boolean'},
    runtime:{type:'string'},phase:{type:'string',default:'screen'},scenario:{type:'string',default:'primary'},groups:{type:'string'},cohorts:{type:'string'},output:{type:'string'},
    resume:{type:'boolean',default:false},start:{type:'string',default:'0'},leg:{type:'string'},
  }});
  if (!v.game || !v.output || !v.cohorts || !phases.includes(v.phase) || !!v.self === !!v.candidate)
    throw Error('Use --game, --phase, --cohorts, --output and one of --candidate or --self');
  const design = configuration(v.game,v.scenario);
  const onlySeat=v.leg===undefined?null:Number(v.leg);
  if(onlySeat!==null && (design.solo || !Number.isInteger(onlySeat)||onlySeat<0||onlySeat>=design.seatCount))throw Error('Invalid isolated leg');
  const groups = Number(v.groups ?? design.targets[v.phase]);
  if (!Number.isSafeInteger(groups) || groups < 1 || groups > 10000) throw Error('Invalid number of groups');
  const start=Number(v.start);
  if(!Number.isSafeInteger(start)||start<0||start+groups>10000)throw Error('Invalid group range');
  const cohorts = JSON.parse(await readFile(resolve(v.cohorts),'utf8'));
  const registered = JSON.parse(await readFile(resolve(root,'reviews/strength/cohort-commitments.json'),'utf8'));
  const master = cohorts[v.phase];
  assert.equal(sha(Buffer.from(master,'hex')),registered.cohorts[v.phase],'Cohort commitment mismatch');
  git(v.baseline,['diff','--exit-code', baselineCommit, '--','src/games','src/server/random.mjs']);
  const baselinePath = pathInGame(v.baseline,v.game,'index.mjs');
  const adapter = frozenAdapter((await import(pathToFileURL(baselinePath))).default,v.game);
  const challenger = v.self ? null : await readCandidate(v.candidate,v.game,adapter,baselinePath,v.runtime);
  const identity = challenger?.identity ?? {role:'frozen-self-control',commit:baselineCommit,dispatch:'identical-control'};
  const file = resolve(v.output);
  let report = {schemaVersion:1,game:v.game,phase:v.phase,start,onlySeat,baselineCommit,policy:identity,design,
    cohortCommitment:registered.cohorts[v.phase],requested:groups,registeredTarget:design.targets[v.phase],complete:false,groups:[]};
  if (v.resume) {
    let prior;
    try {prior=JSON.parse(await readFile(file,'utf8'));}catch(error){if(error.code!=='ENOENT')throw error;}
    if (prior) {
      for(const k of ['game','phase','start','baselineCommit','policy','design','cohortCommitment','requested']) assert.deepEqual(prior[k],report[k],'Incompatible resume '+k);
      assert.equal(prior.onlySeat??null,report.onlySeat);
      report=prior;
    }
  }
  for (let index = report.groups.length; index < groups; index++) {
    report.groups.push(await groupRun({adapter,design,master,phase:v.phase,index:index+start,challenger,onlySeat}));
    report.summary = summarize(report.groups);
    await saveJson(file,report);
    if (report.groups.at(-1).error) console.error(v.game,index,report.groups.at(-1).error);
  }
  report.complete=true;
  report.summary=summarize(report.groups);
  await saveJson(file,report);
  return report;
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  const result = await evaluate(process.argv.slice(2));
  console.log(JSON.stringify({game:result.game,phase:result.phase, ...result.summary}));
  if (result.summary.failedGroups) process.exitCode=2;
}

