import assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";
import { resolve, join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const root=resolve(dirname(fileURLToPath(import.meta.url)),"../..");
const read=async path=>JSON.parse(await readFile(path,"utf8"));
const fmt=n=>n==null?"未测":new Intl.NumberFormat("zh-CN",{maximumFractionDigits:3}).format(n);
const limits=pair=>pair?pair.map(fmt).join(" 至 "):"样本不足";
const text=v=>String(v).replace(/\|/g,"／").replace(/[\r\n]+/g," ");
const row=cells=>"| "+cells.map(text).join(" | ")+" |";
const wdl=s=>[s.wins,s.draws,s.losses].join(" / ");

const [previewFile,productionFile,seasonFile,output]=process.argv.slice(2);
assert.ok(output,"需要预发实测、正式实测、赛季审计、输出 Markdown 四个路径");
const [preview,production,season,edition]=await Promise.all([
  read(previewFile),read(productionFile),read(seasonFile),read(join(root,"public/strength/edition.json"))]);
for(const pass of [preview,production]){
  assert.ok(pass.complete && pass.ordinary && pass.exhibition?.settled && pass.issues.length===0);
  assert.ok(pass.games.length===15 && pass.games.every(g=>g.champion?.fingerprint));
}
assert.equal(preview.release,production.release);
assert.notEqual(preview.origin,production.origin);
assert.equal(new URL(preview.origin).hostname,"127.0.0.1");
assert.equal(new URL(preview.origin).port,"4339");
assert.equal(new URL(production.origin).hostname,"127.0.0.1");
assert.equal(new URL(production.origin).port,"4317");
assert.ok(season.complete && season.issues.length===0 && season.gameCount===15 && season.finished===season.targetTables);
assert.equal(season.origin,production.origin);
assert.equal(edition.rows.length,15);
assert.equal(new Set(edition.rows.map(entry=>entry.game)).size,15);
const servedEdition=await fetch(new URL("/strength/edition.json",production.origin),{cache:"no-store"});
assert.equal(servedEdition.status,200);
assert.deepEqual(await servedEdition.json(),edition);
const audit=await read(join(root,"reviews/strength/scorecard.json"));
assert.ok(audit.rows.length===15 && audit.rows.every(r=>r.complete && r.phase!=="screen" && r.dispatch==="deployment-worker"));
assert.ok(audit.rows.every(r=>r.decisionSources.champion>0 && r.decisionSources.error===0 && r.decisionSources.invalid===0));
const live=await Promise.all(edition.rows.map(async entry=>{
  const checked=season.games.find(g=>g.game===entry.game);
  assert.ok(checked.qualified && checked.modelSource==="verified");
  const measurement=audit.rows.find(r=>r.game===entry.game);
  assert.equal(entry.policySha256,measurement.policySha256);
  assert.equal(entry.receipt.candidateCommit,measurement.candidateCommit);
  assert.match(measurement.productFingerprint,/^[a-f\d]{64}$/);
  assert.equal(checked.champion.fingerprint,measurement.productFingerprint);
  for(const pass of [preview,production]){
    const registration=pass.games.find(r=>r.game===entry.game);
    assert.equal(registration.rules,checked.version);
    assert.equal(registration.champion.fingerprint,measurement.productFingerprint);
  }
  const url=new URL("/api/league/boards/"+entry.game,production.origin);
  url.searchParams.set("rules",checked.version);
  url.searchParams.set("format",checked.format);
  const resp=await fetch(url);
  assert.equal(resp.status,200);
  const board=await resp.json();
  const official=board.entries.find(e=>e.kind==="model" && e.hash===checked.champion.fingerprint);
  assert.ok(official?.qualified && official.samples>=checked.minSamples);
  return {entry,checked,official,rules:board.rules};
}));
const result=[
  "# 百局会所 · Bot 实力与交付记录","",
  "发布版本 `"+production.release+"`。两次实机验收通过。公开赛季 "+season.season+" 已有 "+
    season.finished+" 场正式揭幕局结算，15 个冠军均达到本款游戏的排名样本门槛。下文公开榜为 "+
    new Date().toISOString()+" 的快照，包含同一榜单中已经结算的其他排名桌。","",
  "## 逐款实战与独立盲测","",
  "公开榜的胜和负按本款赛制结算。盲测使用未知条件，在整组换座后计算两两胜 1、和 0.5、负 0 的平均得分。二十一点与方块在同靴、同序列下比较。每局原单位收益另列，完整样本、算法预算与负例可从游戏名称进入。","",
  row(["游戏","公开局数","公开胜 / 和 / 负","公开胜率","公开平均收益","盲测独立组","盲测得分与 95% 区间","盲测原单位净差与探索性 95% 区间"]),
  "|---|---:|---|---:|---|---:|---|---|",
];
for(const {entry,official,rules} of live){
  const a=entry.audit;
  result.push(row(["["+entry.title+"]("+production.origin+"/strength/index.html?game="+entry.game+")",official.samples,wdl(official),
    fmt(100*official.winRate)+"%",fmt(official.mean)+" "+rules.unit,a.distinctGroups,
    fmt(a.meanPoints)+"（"+limits(a.confidence95)+"）",fmt(a.meanMetricDelta)+" "+a.metricUnit+"（"+limits(a.metricConfidence95)+"）"]));
}
const cash=live.find(o=>o.entry.game==="holdem"),six=cash.entry.audit.supplementary.find(s=>s.scenario==="holdem6");
if(cash.entry.supplement?.fullhouse) {
  const f=cash.entry.supplement.fullhouse;
  result.push("","同桌五席使用外部 Fullhouse Deep CFR v17。各打 "+f.hands+" 手后，原版净收益 "+fmt(f.baseline.bbPer100)+
    " BB/100，新版 "+fmt(f.champion.bbPer100)+" BB/100。按牌组配对的净差为 "+fmt(f.difference.bbPer100)+
    " BB/100（95% 区间 "+limits(f.difference.interval95)+"）。[逐手记录]("+production.origin+"/strength/evidence/fullhouse-champion.json)");
}
assert.ok(six?.legs>=288 && Number.isFinite(cash.official.bbPer100));
result.push("","六人德州公开榜按现金桌净收益排名。冠军累计净筹码 "+fmt(cash.official.netChips)+"，每百手净 "+
  fmt(cash.official.bbPer100)+" 大盲。独立六人桌面对五个冻结原版 10 级对手，在 "+six.legs+" 手牌中每百手净 "+
  fmt(six.netBigBlindsPer100)+" 大盲，探索性 95% 区间 "+limits(six.netBigBlindsPer100Confidence95)+"。上表德州盲测栏采用另行登记的双人主测。");
result.push("","## 离线参照","",row(["本版策略","离线对手","胜 / 和 / 负","条件"]),"|---|---|---|---|");
for(const {entry} of live){
  for(const ref of entry.audit.references.filter(r=>r.role==="champion"))
    result.push(row([entry.title,ref.engine,wdl(ref),ref.budget]));
  if(entry.game==="go"){
    const ref=await read(join(root,"experiments/strength-v2/results/katago-champion.json"));
    result.push(row(["围棋","KataGo "+ref.version,wdl(ref.summary),"9 路，贴 7.5 目，每着 32 次访问，两种开局互换颜色"]));
  }
}
const bj=await read(join(root,"experiments/strength-v2/results/blackjack-oracle.json"));
const a=await read(join(root,"experiments/strength-v2/results/holdem-six.json"));
const b=await read(join(root,"experiments/strength-v2/results/chess-mistakes.json"));
const totals={};
for(const {checked} of live)for(const [source,n] of Object.entries(checked.actualRuntimeSources))totals[source]=(totals[source]??0)+n;
result.push("","公开赛季实际执行了 "+fmt(totals.champion)+" 次冠军策略选择，另有 "+fmt(totals.baseline??0)+
  " 次主动委托原版，"+fmt(totals.timeout??0)+" 次超时回退，"+fmt(totals.busy??0)+" 次繁忙回退，"+
  fmt((totals.invalid??0)+(totals.error??0))+" 次非法动作或运行错误回退。这些动作均计入公开赛果。");
result.push("","二十一点与离线组合分析器的首选动作一致数为本版 "+bj.summary.championMatches+" / "+bj.summary.positions+
  "，原版 "+bj.summary.originalMatches+" / "+bj.summary.positions+"。样本限于有足够筹码的两张起手牌。","",
  "## 自选实验","",
  "- 六人德州在 "+a.summary.groups+" 组轮换中，同牌对照的区间宽度变化为缩减 "+
  (a.summary.widthReduction==null?"无法估计":fmt(a.summary.widthReduction*100)+"%")+"。预登记精度目标"+(a.summary.targetMet?"达到":"未达到")+"。",
  "- 国际象棋在 "+b.summary.positions+" 个冻结局面中，原版有 "+b.summary.oldBlunders+" 次大失误，本版 "+b.summary.championBlunders+
  " 次。预登记改进目标"+(b.summary.targetMet?"达到":"未达到")+"。","",
  "## 两轮发行","",
  row(["阶段","核验完成时间（UTC）","真实上传六人桌","官方六人桌"]),"|---|---|---|---|",
  ...[["候选",preview],["正式",production]].map(([label,p])=>row([label,p.finishedAt,
    "["+p.ordinary.id+"]("+p.ordinary.url+")","["+p.exhibition.id+"]("+p.exhibition.url+")"])), "",
  "开源参照程序及权重只在本机离线测量中使用。各游戏的样本数、规则和对手决定了实测结论的适用范围。","");
await writeFile(output,result.join("\n"),"utf8");
console.log("已从两次实际发行、公开榜与独立棋谱生成交付记录",output);
