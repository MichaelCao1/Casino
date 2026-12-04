import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { baselineCommit, configuration, games, mean, metricInterval, sha, summarize } from './design.mjs';
import { saveJson } from './evaluate.mjs';
import { aggregateAbilities } from './abilities.mjs';
import { verifyCalibration } from './verify.mjs';

const root=fileURLToPath(new URL('../../',import.meta.url));
const base='reviews/strength/';
const limits={
  chess:'小样本与有限局面无法校准全球 Elo，冻结 28,000 节点旧版可能显著慢于线上时限。',
  xiangqi:'包含比赛长将判例的覆盖范围取决于实际棋谱，固定开局不能代表全部棋型。',
  go:'9路为主要分数。19路按另列的空棋盘和两组前缀判读。',
  gomoku:'使用自由五子棋的长连获胜规则与15路棋盘。',
  holdem:'单手发牌方差大。六人桌另与五个冻结10级轮换，每百手净大盲按实际筹码折算。',
  blackjack:'单人对庄、每手新牌靴、平注10。加倍、分牌、自然黑杰克仍可改变净额；这里未测跨鞋下注偏差。',
  'chinese-poker':'主样本为双人具名规则版，四人全垒打的收益仍需四人桌独立比较。',
  'mj-riichi':'按单局结算，未评价半庄末局守位与跨局棒。',
  'mj-sichuan':'血战可有多家先后胡，按最后净分比较，组内四次轮换共同计一次。',
  'mj-guangdong':'只适用于本站广州鸡平胡番表、过水和封顶配置。',
  'mj-tuidaohu':'只适用于本站太原推倒胡规则和杠分结算配置。',
  'mj-hunan':'只适用于本站岳阳红中、抓鸟与赖子规则。',
  'mj-changsha':'只适用于本站长沙规则、258将、大胡及扎鸟配置。',
  tanks:'四席公开地图及规则引擎终局分，未测试六席与其他地图。',
  tetris:'classic 60块上限，得分同时受消行、打法与积累状态影响；长局与竞速另需评估。',
};
async function optional(path) {
  try {return JSON.parse(await readFile(resolve(root,path),'utf8'));}catch(e){if(e.code==='ENOENT')return null;throw e;}
}
function moments(values) {
  if (!values.length) return null;
  const average=mean(values);
  const ordered=[...values].sort((a,b)=>a-b);
  const quantile=p=>{
    const index=p*(ordered.length-1), lower=Math.floor(index);
    return ordered[lower]+(ordered[Math.ceil(index)]-ordered[lower])*(index-lower);
  };
  return {count:values.length,mean:average,median:quantile(0.5),min:ordered[0],max:ordered.at(-1),
    empiricalMiddle95:values.length>=20?[quantile(0.025),quantile(0.975)]:null,
    sampleSd:values.length>1?Math.sqrt(values.reduce((s,x)=>s+(x-average)**2,0)/(values.length-1)):null};
}

export function measured(raw,file) {
  assert.equal(raw.baselineCommit,baselineCommit);
  assert.equal(raw.policy.role,'candidate');
  const summary=summarize(raw.groups);
  assert.deepEqual(summary,raw.summary,'Raw ledger aggregate does not recompute');
  const metricConfidence95=metricInterval(raw.groups,raw.game+'/'+raw.design.scenario+'/'+raw.phase);
  let metricConclusion;
  if(!metricConfidence95)metricConclusion='独立组不足，无法估计原单位平均差区间';
  else if(summary.distinctGroups<12)metricConclusion='不足12组，原单位差及区间仅作局面描述';
  else if(metricConfidence95[0]>0)metricConclusion='配对样本平均收益较高，探索性区间下界高于零';
  else if(metricConfidence95[1]<0)metricConclusion='配对样本平均收益较低，探索性区间上界低于零';
  else if(summary.meanMetricDelta>0)metricConclusion='配对样本平均收益较高，区间包含零';
  else if(summary.meanMetricDelta<0)metricConclusion='配对样本平均收益较低，区间包含零';
  else metricConclusion='配对样本平均收益相同，区间包含零';
  const legs=raw.groups.flatMap(g=>g.legs);
  const completeLegs=raw.groups.filter(g=>!g.error).flatMap(g=>g.legs);
  const candidateLegs=completeLegs.filter(l=>l.candidateSeat!==null);
  const sources={decisions:0,champion:0,baseline:0,invalid:0,error:0,timeout:0,busy:0};
  for(const leg of legs) for(const key of Object.keys(sources)) sources[key]+=leg.stats[key];
  const invalid=sources.invalid+sources.error;
  const fallback=sources.timeout+sources.busy;
  const complete=raw.complete && summary.failedGroups===0 && summary.groups===raw.registeredTarget;
  let status;
  if(!raw.complete || summary.failedGroups) status='有未完成或失败组';
  else if(raw.phase==='screen') status='开发筛选样本';
  else if(!complete) status='确认样本少于预登记目标';
  else if(invalid) status='存在策略违规或错误，尚未取得强度认证';
  else if(summary.familywise95?.[0]>0.5) status='多款同时区间下界超过0.5';
  else if(summary.confidence95?.[0]>0.5) status='单款95%区间下界超过0.5';
  else if(summary.confidence95?.[1]<0.5) status='单款95%区间上界低于0.5';
  else if(summary.meanPoints>0.5) status='确认样本领先，区间包含0.5';
  else if(summary.meanPoints<0.5) status='确认样本落后，区间包含0.5';
  else status='确认样本持平，区间包含0.5';
  const bounded=raw.phase!=='screen' && raw.policy.dispatch==='deployment-worker';
  const limitations=[limits[raw.game]];
  if(!bounded) limitations.push('独立筛选或直接执行的样本，产品部署成绩以实际执行器的确认集为准。');
  if(fallback) limitations.push('实际执行器 '+fallback+' 次超时或忙碌，平台合法回退计入此成绩。');
  if(invalid) limitations.push('有 '+invalid+' 次异常或非法返回，实际采用的回退已计入。');
  if(summary.failedGroups) limitations.push('失败组在原始文件中保留，已完成组的均值可能偏离总体。');
  const singleValues=candidateLegs.map(l=>raw.design.solo?l.value:(l.deltas??l.scores)[l.candidateSeat]);
  const result={game:raw.game,scenario:raw.design.scenario??'primary',policySha256:raw.policy.policySha256,
    candidateCommit:raw.policy.commit,productFingerprint:raw.policy.productFingerprint,phase:raw.phase,
    status,metricConclusion,metricConfidence95,metricIntervalMethod:'按完整独立组等权重采样10000次的百分位95%区间；探索性原单位比较',
    registeredTarget:raw.registeredTarget,complete,dispatch:raw.policy.dispatch,runtimeCommit:raw.policy.runtimeCommit??null,
    budgetMs:raw.policy.budgetMs??null,...summary,seatRotations:raw.design.solo?0:raw.design.seatCount,
    opponent:raw.design.solo?'相同未见初始条件下的冻结内置10级':(raw.design.seatCount-1)+'个冻结内置10级',
    unit:'每个独立条件先汇总全部换座对局，两两胜1、和0.5、负0；同靴/同块按最终原单位比较',
    metricUnit:raw.design.metricUnit,decisionSources:sources,maxObservedDecisionMs:Math.max(0,...legs.map(l=>l.stats.maxMs??0)),abilities:aggregateAbilities(legs),
    sameViewComparison:{decisions:legs.reduce((n,l)=>n+(l.compared?.decisions??0),0),changed:legs.reduce((n,l)=>n+(l.compared?.changed??0),0)},
    singleGame:{values:moments(singleValues),unit:raw.design.solo?raw.design.metricUnit.replace('差',''):'席位结算值',
      pairedDifferences:moments(raw.groups.filter(g=>!g.error).map(g=>g.metricDelta))},
    limitations,raw:file};
  if(raw.game==='holdem' && candidateLegs.length){
    const bigBlind=raw.design.options.bigBlind;
    const n=raw.design.seatCount, starting=raw.design.options.startingStack;
    assert.ok(candidateLegs.every(l=>Math.abs(l.scores.reduce((a,b)=>a+b,0)-n*starting)<1e-9),'Cash-game chips must be conserved');
    const chips=candidateLegs.map(l=>l.scores[l.candidateSeat]-raw.design.options.startingStack);
    result.netChipsPerHand=mean(chips);
    result.netBigBlindsPer100=100*result.netChipsPerHand/bigBlind;
    result.netBigBlindsPer100Confidence95=metricConfidence95?.map(x=>x*(n-1)/n*100/bigBlind)??null;
    result.singleGame={...result.singleGame,netChips:moments(chips)};
  }
  return result;
}

async function getReports(game,scenario='primary') {
  const stem=game+(scenario==='primary'?'':'-'+scenario);
  const reports=[];
  for(const phase of ['reserve','confirm','screen']) {
    const name=base+'raw/'+stem+'-'+phase+'.json';
    const report=await optional(name);
    if(report)reports.push(measured(report,name));
  }
  const historical=base+'raw/development';
  let names=[];
  try{names=await readdir(resolve(root,historical));}catch(e){if(e.code!=='ENOENT')throw e;}
  for(const file of names.filter(name=>name.startsWith(game+'-')&&name.endsWith('.json')).sort()){
    const path=historical+'/'+file,report=await optional(path);
    if(report.game===game&&report.design.scenario===scenario)reports.push(measured(report,path));
  }
  return reports;
}

async function referenceRows() {
  const result=[];
  let files=[];
  try {files=await readdir(resolve(root,base,'references'));}catch(e){if(e.code!=='ENOENT')throw e;}
  for(const file of files.filter(f=>f.endsWith('.json')).sort()){
    const raw=base+'references/'+file;
    const report=await optional(raw);
    if(!report?.complete || !report.legs?.length) continue;
    const points=report.legs.map(l=>l.localPoints);
    const engine=report.legs[0].engine;
    result.push({game:report.game,engine:engine.startsWith('name="Rapfi"')?'Rapfi 0.43.01':engine,
      role:report.policy.kind,policySha256:report.policy.sha256??null,candidateCommit:report.policy.commit??null,
      referenceSha256:report.executableSha256,level:report.policy.level??10,
      wins:points.filter(p=>p===1).length,draws:points.filter(p=>p===0.5).length,losses:points.filter(p=>p===0).length,
      complete:report.complete,distinctOpenings:new Set(report.legs.map(l=>l.openingIndex)).size, budget:report.budget,raw});
  }
  return result;
}

export async function scorecard(edition=root,receiptFile) {
  const references=await referenceRows();
  let receipts;
  try{receipts=JSON.parse(await readFile(receiptFile??resolve(edition,'reviews/strength/neon-receipts.json'),'utf8'));}
  catch(e){if(e.code!=='ENOENT'||receiptFile)throw e;}
  const rows=[];
  for(const game of games){
    const reports=await getReports(game);
    let policy=null,fingerprint=null;
    try{
      const code=(await readFile(resolve(edition,'src/games',game,'champion.mjs'),'utf8')).replaceAll('\r\n','\n');
      const manifest=(await readFile(resolve(edition,'src/games',game,'champion.json'),'utf8')).replace(/^\uFEFF/,'').replaceAll('\r\n','\n');
      policy=sha(code);fingerprint=sha('arena-champion/1\0'+code+'\0'+manifest);
    }
    catch(e){if(e.code!=='ENOENT')throw e;}
    const candidate=receipts?.rows?.find(r=>r.game===game)?.candidateCommit;
    const installed=r=>(!policy||r.policySha256===policy&&r.productFingerprint===fingerprint)&&(!candidate||r.candidateCommit===candidate);
    const row=reports.find(installed)??{game,policySha256:null,candidateCommit:null,status:'待冻结候选实测',
      groups:0,distinctGroups:0,legs:0,seatRotations:null,opponent:'冻结内置10级',meanPoints:null,
      confidence95:null,familywise95:null,meanMetricDelta:null,metricUnit:configuration(game).metricUnit,
      limitations:[limits[game]],raw:null};
    row.references=references.filter(r=>r.game===game && (r.role==='frozen-builtin'||r.policySha256===row.policySha256&&r.candidateCommit===row.candidateCommit));
    row.rawHistory=reports.map(r=>({phase:r.phase,candidateCommit:r.candidateCommit,raw:r.raw}));
    row.otherEvaluations=reports.filter(r=>r.candidateCommit!==row.candidateCommit||r.policySha256!==row.policySha256||r.productFingerprint!==row.productFingerprint).map(r=>({
      phase:r.phase,policySha256:r.policySha256,candidateCommit:r.candidateCommit,raw:r.raw,groups:r.groups,meanPoints:r.meanPoints,meanMetricDelta:r.meanMetricDelta,
    }));
    if(game==='blackjack' && row.policySha256) {
      const file=base+'calibration/blackjack.json', calibration=await optional(file);
      if(calibration)row.calibration={...verifyCalibration(calibration,row.policySha256),raw:file};
    }
    row.supplementary=[];
    const scenario=game==='go'?'go19':(game==='holdem'?'holdem6':null);
    if(scenario){const result=(await getReports(game,scenario)).find(r=>r.candidateCommit===row.candidateCommit&&r.policySha256===row.policySha256&&r.productFingerprint===row.productFingerprint);if(result)row.supplementary.push(result);}
    rows.push(row);
  }
  return {schemaVersion:1,baselineCommit,protocol:base+'protocol.md',
    confidenceMethod:'Two-sided Hoeffding on distinct groups, Bonferroni 15 for familywise95; fixed opening panels are descriptive.',
    rows};
}
if(process.argv[1] && pathToFileURL(resolve(process.argv[1])).href===import.meta.url){
  const {values}=parseArgs({options:{out:{type:'string',default:base+'scorecard.json'},edition:{type:'string',default:root},receipts:{type:'string'}}});
  const out=await scorecard(resolve(values.edition),values.receipts?resolve(values.receipts):undefined);
  await saveJson(resolve(values.out),out);
  console.log(JSON.stringify({rows:out.rows.length,tested:out.rows.filter(r=>r.policySha256).length,
    referencedGames:out.rows.filter(r=>r.references.length).length}));
}

