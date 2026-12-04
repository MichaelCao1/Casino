import { spawn } from 'node:child_process';
import assert from 'node:assert/strict';
import { mkdir, readFile } from 'node:fs/promises';
import { basename, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { configuration, mean, summarize } from './design.mjs';
import { saveJson } from './evaluate.mjs';

const worker=fileURLToPath(new URL('./evaluate.mjs',import.meta.url));
const {values:v}=parseArgs({options:{
  game:{type:'string'},phase:{type:'string',default:'screen'},groups:{type:'string'},scenario:{type:'string',default:'primary'},
  candidate:{type:'string'},baseline:{type:'string'},runtime:{type:'string'},self:{type:'boolean'},cohorts:{type:'string'},
  output:{type:'string'},workers:{type:'string',default:'2'},scratch:{type:'string'},resume:{type:'boolean'},'split-legs':{type:'boolean'},
}});
const cfg=configuration(v.game,v.scenario);
const count=Number(v.groups??cfg.targets[v.phase]);
const workers=Number(v.workers);
if(!Number.isInteger(count)||count<1||!Number.isInteger(workers)||workers<1||workers>8||!v.output||!v.scratch||!v.cohorts)throw Error('Invalid count, workers or paths');
const temp=resolve(v.scratch,basename(v.output,'.json'));
await mkdir(temp,{recursive:true});
const common=['--game',v.game,'--phase',v.phase,'--scenario',v.scenario,'--cohorts',resolve(v.cohorts)];
for(const name of ['candidate','baseline','runtime'])if(v[name])common.push('--'+name,resolve(v[name]));
if(v.self)common.push('--self');
if(v.resume)common.push('--resume');
if(v['split-legs']&&cfg.solo)throw Error('Solo paired trials must run as complete groups');
const seatsPerTask=v['split-legs']?cfg.seatCount:1;
const outputs=new Array(count*seatsPerTask);
let next=0;
async function runner(){
  while(next<outputs.length){
    const job=next++, index=Math.floor(job/seatsPerTask), seat=job%seatsPerTask;
    const suffix=v['split-legs']?'-seat'+seat:'';
    const split=v['split-legs']?['--leg',String(seat)]:[];
    const file=resolve(temp,index+suffix+'.json');
    await new Promise((ok,fail)=>{
      const c=spawn(process.execPath,[worker,...common,'--start',String(index),'--groups','1','--output',file,...split],{windowsHide:true,stdio:['ignore','ignore','pipe']});
      let err='';
      c.stderr.on('data',chunk=>{err=(err+chunk).slice(-1000);});
      c.on('error',fail);
      c.on('close',async code=>{
        if(code===0)return ok();
        if(code===2)try{
          const attempt=JSON.parse(await readFile(file,'utf8'));
          if(attempt.complete && attempt.groups?.[0]?.index===index && attempt.groups[0].error)return ok();
        }catch{}
        fail(Error('Worker '+index+' exited '+code+' '+err));
      });
    });
    const r=JSON.parse(await readFile(file,'utf8'));
    assert.equal(r.start,index);assert.equal(r.groups[0].index,index);assert.equal(r.complete,true);
    outputs[job]=r;
    console.log(v.game,v.phase,'group',index+suffix,'done',r.groups[0].error??'');
  }
}
await Promise.all(Array.from({length:Math.min(workers,outputs.length)},runner));
const [head]=outputs;
for(const other of outputs){
  for(const k of ['game','phase','policy','design','baselineCommit','cohortCommitment'])assert.deepEqual(other[k],head[k],k);
}
const groups=Array.from({length:count},(_,i)=>{
  const chunks=outputs.slice(i*seatsPerTask,(i+1)*seatsPerTask).map(o=>o.groups[0]);
  const [first]=chunks;
  if(!v['split-legs'])return first;
  const legs=chunks.flatMap(c=>c.legs);
  const errors=chunks.filter(c=>c.error).map(c=>c.error);
  if(errors.length)return {...first,legs,error:errors.join(' | ')};
  for(const c of chunks)for(const k of ['index','condition','sequenceCommitment','opening'])assert.deepEqual(c[k],first[k],k);
  assert.deepEqual(legs.map(l=>l.candidateSeat),Array.from({length:cfg.seatCount},(_,j)=>j));
  return {...first,legs,points:mean(legs.map(l=>l.points)),metricDelta:mean(legs.map(l=>l.metricDelta))};
});
const output={...head,start:0,onlySeat:null,requested:count,parallelWorkers:Math.min(workers,outputs.length),groups,summary:summarize(groups)};
await saveJson(resolve(v.output),output);
console.log(JSON.stringify(output.summary));
if(output.summary.failedGroups)process.exitCode=1;

