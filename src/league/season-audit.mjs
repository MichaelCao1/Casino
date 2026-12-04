import { DatabaseSync } from 'node:sqlite';
import { existsSync } from 'node:fs';
import { readFile,writeFile } from 'node:fs/promises';
import { resolve,join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { digest } from '../server/random.mjs';

export function openingJobs(games,season) {
  if(!/^[A-Za-z0-9_-]{1,45}$/.test(season))throw Error('赛季标识不合法');
  for(const g of games)if(!Number.isInteger(g.minSamples)||g.minSamples<1||g.minSamples>1000)throw Error('样本门槛不合法 '+g.id);
  const jobs=[];
  for(let round=1;round<=Math.max(0,...games.map(g=>g.minSamples));round++)
    for(const g of games)if(round<=g.minSamples)jobs.push({game:g.id,key:season+'-'+g.id+'-'+String(round).padStart(4,'0')});
  return jobs;
}

const distribution=arr=>{
  if(!arr.length)return null;
  const sorted=arr.toSorted((a,b)=>a-b),quantile=p=>sorted[Math.ceil(p*sorted.length)-1];
  return {count:sorted.length,total:Math.round(sorted.reduce((s,n)=>s+n,0)),median:quantile(.5),p95:quantile(.95),max:sorted.at(-1)};
};
const trusted='Gemini 4 Neon X High';

// All database handles are read-only. Query only the official owner and requested
// keys, projections of the lineup, and numerical runtime telemetry. No cards,
// seeds, credentials, private actions, or private action timestamps are exported.
export async function auditSeason({url,directory,season,selected,expected,runtimeDirectory,workload={}}) {
  const origin=new URL(url);
  if(!['localhost','127.0.0.1','[::1]'].includes(origin.hostname)||origin.protocol!=='http:'||origin.username||origin.password)throw Error('仅支持本机 HTTP');
  const get=async path=>{
    const response=await fetch(new URL('/api/league/'+path,origin),{signal:AbortSignal.timeout(15000)});
    if(!response.ok)throw Error(path+' HTTP '+response.status);
    return response.json();
  };
  const games=(await get('games')).games.filter(g=>!selected||g.id===selected);
  if(!games.length||(!selected&&games.length!==15))throw Error('目录不完整或指定玩法不存在');
  const jobs=openingJobs(games,season),issues=[],details=[];
  const league=new DatabaseSync(join(directory,'league.sqlite'),{readOnly:true});
  const arena=new DatabaseSync(join(directory,'arena.sqlite'),{readOnly:true});
  let statsFor;
  if(runtimeDirectory){
    const runtime=await import(pathToFileURL(resolve(runtimeDirectory,'src/platform/champion.mjs')));
    // Read budget configuration without starting a worker or invoking a strategy.
    statsFor=id=>runtime.championAdapter({id,bot:()=>null}).championStats().budgetMs;
  }
  const tableFor=league.prepare(`SELECT id,status,game,json_extract(doc,'$.mode') mode,json_extract(doc,'$.format') format,
    json_extract(doc,'$.version') version,json_extract(doc,'$.match') child,json_extract(doc,'$.createdAt') started,
    json_extract(doc,'$.finishedAt') ended,json_extract(doc,'$.sequence') sequence FROM tables WHERE owner='official-opening' AND req=?`);
  const seatInfo=league.prepare(`SELECT CAST(j.key AS INTEGER) seat,json_extract(j.value,'$.kind') kind,
    json_extract(j.value,'$.id') id,json_extract(j.value,'$.hash') hash,json_extract(j.value,'$.authorId') authorId,
    json_extract(j.value,'$.author') author,json_extract(j.value,'$.version') version FROM tables t,json_each(t.doc,'$.lineup') j WHERE t.id=?`);
  const resultFor=league.prepare('SELECT seat,entrant,author,rules,format,value FROM scores WHERE tab=?');
  const timings=arena.prepare(`SELECT json_extract(body,'$.botRuntime.source') source,json_extract(body,'$.botRuntime.elapsedMs') elapsed
    FROM events WHERE match=? AND json_extract(body,'$.seat')=? AND json_type(body,'$.botRuntime.source')='text'
    UNION ALL SELECT json_extract(p.value,'$.botRuntime.source'),json_extract(p.value,'$.botRuntime.elapsedMs')
    FROM events e,json_each(e.body,'$.privateSteps') p WHERE match=? AND json_extract(p.value,'$.seat')=? AND json_type(p.value,'$.botRuntime.source')='text'`);
  try{
    for(const g of games){
      const champion=g.champion,pin=expected?.games?.find(x=>x.game===g.id);
      const issue=[],tables=[],counts={},outcomes={},roles=new Set(),matchups=new Set(),elapsed=[],life=[];
      const runtimeSources={},expectedId=champion&&digest([champion.id,champion.version,champion.fingerprint]);
      const [board,authors,models]=await Promise.all(['version','author','model'].map(group=>get('boards/'+g.id+'?group='+group+'&rules='+encodeURIComponent(g.version))));
      const official=board.entries.filter(x=>x.kind==='model'),row=official.find(x=>x.id===expectedId);
      const author=champion&&authors.entries.find(x=>x.id==='model/'+champion.author);
      const verified=models.entries.find(x=>x.source==='verified'&&x.scripts.some(s=>s.id===expectedId));
      if(!g.ready||!champion)issue.push('目录尚无冻结官方策略');
      else if(champion.game!==g.id||champion.author!==trusted||!row||row.hash!==champion.fingerprint||row.authorId!=='model/'+trusted||!author||!verified)
        issue.push('官方作者、版本榜或已验证模型分组不符');
      if(pin&&(pin.version!==g.version||pin.champion?.fingerprint!==champion?.fingerprint))issue.push('当前目录与预检冻结版本不一致');
      for(const {key} of jobs.filter(j=>j.game===g.id)){
        const doc=tableFor.get(key);
        if(!doc){counts.pending=(counts.pending??0)+1;continue;}
        counts[doc.status]=(counts[doc.status]??0)+1;
        const seats=seatInfo.all(doc.id),frozen=seats.find(s=>s.kind==='model');
        const ok=doc.game===g.id&&doc.mode==='exhibition'&&doc.version===g.version&&doc.format===board.format&&seats.length===g.seats&&
          seats.filter(s=>s.kind==='model').length===1&&frozen?.id===expectedId&&frozen.hash===champion?.fingerprint&&frozen.author===trusted&&
          new Set(seats.map(s=>s.id)).size===seats.length&&new Set(seats.map(s=>s.authorId)).size===seats.length;
        if(!ok)issue.push('桌的规则、官方归属或席位构成不符 '+doc.id);
        if(doc.status==='blocked')issue.push('服务标记该桌等待恢复 '+doc.id);
        roles.add(frozen?.seat);matchups.add(seats.map(s=>s.id).join('/'));
        if(doc.ended)life.push(Date.parse(doc.ended)-Date.parse(doc.started));
        const credited=resultFor.all(doc.id),officialScore=credited.find(s=>s.seat===frozen?.seat&&s.entrant===expectedId);
        if(doc.status==='finished'){
          if(!officialScore||credited.length!==seats.length||credited.some(s=>s.format!==doc.format||s.rules!==doc.version||!Number.isFinite(s.value)))issue.push('结算账本不完整 '+doc.id);
          if(officialScore)outcomes.credited=(outcomes.credited??0)+1;
          if(frozen&&doc.child)for(const record of timings.all(doc.child,frozen.seat,doc.child,frozen.seat)){
            runtimeSources[record.source]=(runtimeSources[record.source]??0)+1;
            if(Number.isFinite(record.elapsed))elapsed.push(record.elapsed);
          }
        }
        tables.push({key,id:doc.id,status:doc.status,officialSeat:frozen?.seat??null,publicSteps:doc.sequence});
      }
      if(tables.length){
        const sample=await get('tables/'+tables[0].id);
        if(sample.id!==tables[0].id||sample.version!==g.version)issue.push('HTTP 与本地数据库的样本桌不一致');
        if(!sample.seats.some(s=>s.id===expectedId)||sample.mode!=='exhibition')issue.push('HTTP 与本地数据库的抽样桌归属不符');
      }
      const finished=counts.finished??0,qualified=Boolean(row?.qualified&&Number.isInteger(row.rank)&&author?.qualified&&verified?.qualified);
      if(finished===g.minSamples&&(!qualified||(row?.samples??0)<finished))issue.push('赛季局已结算但官方榜未达资格');
      if(finished===g.minSamples&&!(runtimeSources.champion>0))issue.push('全部赛季样本均无可验证的冠军实际选招');
      const expectedSteps=Number.isFinite(workload[g.id])?workload[g.id]*g.minSamples:null;
      details.push({game:g.id,version:g.version,format:board.format,seats:g.seats,minSamples:g.minSamples,
        champion:champion?{id:champion.id,name:champion.name,author:champion.author,version:champion.version,fingerprint:champion.fingerprint}:null,
        officialOwner:'official-opening',officialRank:row?.rank??null,officialAuthor:author?.authorId??null,modelSource:verified?.source??null,
        standingsSamples:row?.samples??0,qualified,counts,officialCredited:outcomes.credited??0,seatCoverage:[...roles].filter(Number.isInteger).sort(),
        orderedLineups:matchups.size,observedPublicStepsPerBaselineGame:workload[g.id]??null,projectedPublicSteps:expectedSteps,
        configuredPerDecisionMs:statsFor?.(g.id)??null,actualRuntimeSources:runtimeSources,actualDecisionMs:distribution(elapsed),
        elapsedTableWallMs:distribution(life),tables,issues:issue});
      issues.push(...issue.map(s=>g.id+' '+s));
    }
  }finally{league.close();arena.close();}
  const finished=details.reduce((n,d)=>n+(d.counts.finished??0),0);
  return {at:new Date().toISOString(),origin:origin.origin,season,gameCount:games.length,targetTables:jobs.length,
    signed:details.filter(g=>g.champion).length,finished,complete:finished===jobs.length&&!issues.length,issues,games:details,
    projectedPublicSteps:details.every(d=>d.projectedPublicSteps!==null)?details.reduce((n,d)=>n+d.projectedPublicSteps,0):null,
    measurements:'单局基线动作数仅供容量估算。实际计算包含赛季中官方席的所有执行来源；各桌挂钟可能在并行时重叠。'};
}

if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
  const {values:v}=parseArgs({options:Object.fromEntries(['url','directory','season','game','output','expected','runtime','workload'].map(k=>[k,{type:'string'}]))});
  if(!v.url||!v.directory||!v.season||!v.output||!existsSync(join(v.directory,'league.sqlite')))throw Error('需要 --url 本机服务 --directory 已有数据目录 --season 标识 --output JSON');
  const expected=v.expected&&JSON.parse(await readFile(v.expected,'utf8'));
  if(expected&&expected.season!==v.season)throw Error('预检清单的赛季标识不符');
  const workload=v.workload?Object.fromEntries((await readFile(v.workload,'utf8')).trim().split(/\r?\n/).map(l=>{const v=JSON.parse(l);return [v.game,v.sequence];})):{};
  const report=await auditSeason({url:v.url,directory:v.directory,season:v.season,selected:v.game,expected,runtimeDirectory:v.runtime,workload});
  await writeFile(v.output,JSON.stringify(report,null,2)+'\n');
  console.log(JSON.stringify({target:report.targetTables,signed:report.signed,finished:report.finished,complete:report.complete,issues:report.issues}));
}
