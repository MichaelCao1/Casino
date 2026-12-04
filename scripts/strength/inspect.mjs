import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { openRandom } from '../../src/server/random.mjs';
import { baselineCommit, configuration, sha } from './design.mjs';
import { saveJson } from './evaluate.mjs';
import { publicGameCases } from './public-probes.mjs';

const base=fileURLToPath(new URL('../../',import.meta.url));
const normalized=s=>s.replaceAll('\r\n','\n');
function projectFiles(code) {
  const imports=[];
  for(const match of code.matchAll(/(?:^\s*import\s+(?:[^;'"]*?\sfrom\s*)?|^\s*export\s+[^;'"]*?\sfrom\s*)['"]([^'"]+)['"]/gm))
    imports.push(match[1]);
  return imports;
}
function appendMoves(a,s,ids){
  for(const id of ids){
    const seat=a.actors(s)[0];
    assert.ok(a.legal(s,seat).some(v=>v.id===id),id);
    s=a.apply(s,seat,id);
  }
  return s;
}
export async function inspect(args){
  const {values:v}=parseArgs({args,options:{game:{type:'string'},candidate:{type:'string'},baseline:{type:'string',default:base},output:{type:'string'}}});
  if(!v.candidate||!v.output)throw Error('Supply --game, --candidate and --output');
  const design=configuration(v.game);
  const location=resolve(v.candidate,'src/games',v.game);
  const files=['champion.mjs','champion.json','ABILITY.md','champion.test.mjs'];
  const texts=Object.fromEntries(await Promise.all(files.map(async name=>{
    const raw=normalized(await readFile(resolve(location,name),'utf8'));
    const saved=normalized(execFileSync('git',['-C',v.candidate,'show','HEAD:src/games/'+v.game+'/'+name],{encoding:'utf8',maxBuffer:8*1024*1024}));
    assert.equal(sha(raw),sha(saved),'Uncommitted '+name);
    return [name,raw];
  })));
  const policy=(await import(pathToFileURL(resolve(location,'champion.mjs')))).chooseChampion;
  const rules=(await import(pathToFileURL(resolve(v.baseline,'src/games',v.game,'index.mjs'))));
  const a=rules.default;
  const card=JSON.parse(texts['champion.json'].replace(/^\uFEFF/,''));
  const fresh=(i,options={})=>a.create({seats:design.seatCount,options:{...design.options,...options},rng:openRandom(sha('public diagnostics '+v.game+' '+i),{purpose:'public-diagnostics',game:v.game}).rng});
  const cases=[];
  for(const [i,steps] of [0,2,5].entries()){
    let state=fresh(i),lastDecision=state;
    for(let p=0;p<steps&&!a.outcome(state);p++){
      const seat=a.actors(state)[0],legal=a.legal(state,seat);
      const selected=a.bot(a.observe(state,seat),legal,1);
      lastDecision=state;
      state=a.apply(state,seat,selected);
    }
    if(a.outcome(state))state=lastDecision;
    if(!a.outcome(state))cases.push({label:'public-sequence-'+i,state});
  }
  if(v.game==='chess'){
    cases.push({label:'公开后王一步将杀',state:fresh(3,{fen:'7k/5K2/6Q1/8/8/8/8/8 w - - 0 1'}),expected:(s,id)=>!!a.outcome(a.apply(s,a.actors(s)[0],id))?.winners.includes(a.actors(s)[0])});
  }
  if(v.game==='xiangqi'){
    for(const [label,fen] of [['双车错','4k4/R8/1R7/9/9/9/9/9/9/5K3 w - - 0 1'],['困毙','4k4/9/R8/9/9/3R5/9/9/9/5K3 w - - 0 1']]){
      const state=rules.createPositionFromFen(fen);
      cases.push({label,state,expected:(s,id)=>a.outcome(a.apply(s,a.actors(s)[0],id))?.winners.includes(a.actors(s)[0])??false});
    }
  }
  if(v.game==='go'){
    const s=appendMoves(a,fresh(3),['play:D4','play:D5','play:C5','play:A9','play:E5','play:J9']);
    cases.push({label:'9路打吃的单子立即兑现',state:s,expected:(_s,id)=>id==='play:D6'});
  }
  if(v.game==='gomoku'){
    const win=appendMoves(a,fresh(3),['r7c4','r7c3','r7c5','r2c2','r7c6','r3c2','r7c7','r4c10']);
    const block=appendMoves(a,fresh(4),['r7c3','r7c4','r2c2','r7c5','r3c2','r7c6','r4c10','r7c7']);
    for(const [label,state] of [['唯一五连点',win],['防住对方唯一五连点',block]])cases.push({label,state,expected:(_s,id)=>id==='r7c8'});
  }
  cases.push(...publicGameCases(v.game,a,fresh));
  function choose(state){
    const seat=a.actors(state)[0],safe=a.observe(state,seat),valid=a.legal(state,seat);
    const view=structuredClone(safe),legal=structuredClone(valid);
    const before=sha(JSON.stringify([view,legal]));
    let delegated=false,baseline;
    const fallback=()=>{if(!delegated){baseline=a.bot(safe,valid,10);delegated=true;}return baseline;};
    const answer=policy(view,legal,Object.freeze({game:v.game,level:10,baseline:fallback}));
    const id=answer===null?fallback():answer;
    return {id,legal:valid.some(x=>x.id===id),delegated,mutated:sha(JSON.stringify([view,legal]))!==before};
  }
  const ledger=cases.map(c=>{
    try{
      const r=choose(c.state);
      const row={label:c.label,...r,expected:c.expected?!!c.expected(c.state,r.id):null};
      if(c.expected){
        const seat=a.actors(c.state)[0];
        row.nativeId=a.bot(a.observe(c.state,seat),a.legal(c.state,seat),10);
        row.nativeExpected=!!c.expected(c.state,row.nativeId);
      }
      return row;
    }catch(e){return {label:c.label,error:String(e.message)};}
  });
  for(let i=cases.length-1;i>=0;i--){
    try{ledger[i].sameOnRepeat=choose(cases[i].state).id===ledger[i].id;}catch{ledger[i].sameOnRepeat=false;}
  }
  const source=texts['champion.mjs'];
  const stripped=source.replace(/\/\*[\s\S]*?\*\//g,'').replace(/\/\/[^\n]*/g,'');
  const patterns={random:/Math\.random\s*\(/,clock:/(Date\.now|performance\.now)\s*\(/,
    ambient:/\b(?:process|globalThis|fetch|WebSocket|XMLHttpRequest)\b/,dynamicImport:/\bimport\s*\(/,
    hiddenFields:/\b(?:_private|wallOrder|shoeOrder|seedHex)\b/};
  const report={game:v.game,baselineCommit,candidateCommit:execFileSync('git',['-C',v.candidate,'rev-parse','HEAD'],{encoding:'utf8'}).trim(),
    policySha256:sha(source),fileHashes:Object.fromEntries(files.map(k=>[k,sha(texts[k])])),
    card:{id:card.id,version:card.version,author:card.author,objective:card.objective,sources:card.sources,limitations:card.limitations},
    imports:projectFiles(source),sourceReviewSignals:Object.fromEntries(Object.entries(patterns).map(([k,rx])=>[k,rx.test(stripped)])),
    cases:ledger,allLegal:ledger.every(c=>c.legal),allRepeatable:ledger.every(c=>c.sameOnRepeat),mutatedInput:ledger.some(c=>c.mutated),
    note:'Public diagnostics with cloned seat-scoped inputs. Static signals require manual inspection and provide no sandbox guarantee.'};
  await saveJson(resolve(v.output),report);
  return report;
}
if(process.argv[1]&&pathToFileURL(resolve(process.argv[1])).href===import.meta.url){
  const r=await inspect(process.argv.slice(2));
  console.log(JSON.stringify({game:r.game,cases:r.cases.length,allLegal:r.allLegal,allRepeatable:r.allRepeatable,mutatedInput:r.mutatedInput,expected:r.cases.filter(c=>c.expected!==null).map(c=>[c.label,c.expected])}));
  if(!r.allLegal||!r.allRepeatable||r.mutatedInput)process.exitCode=2;
}

