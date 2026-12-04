import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, writeFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { spawnSync } from "node:child_process";
import { loadCatalog } from "../../src/server/catalog.mjs";

test("versioned champions respect seat visibility, declared identity, old archives and bounded async selection",async t=>{
  const root=await mkdtemp(join(tmpdir(),"neon-catalog-")), dir=join(root,"gomoku");
  t.after(()=>rm(root,{recursive:true,force:true}));
  await mkdir(dir);
  await writeFile(join(dir,"index.mjs"),`export default {id:"gomoku",minSeats:2,maxSeats:2,
    botContract:{actions:["one","base","top"],signals:[]},create(){},observe(){},actors(){},legal(){},apply(){},outcome(){},
    bot(view,legal,level){return level===10?"base":"one"}};`);
  await writeFile(join(dir,"fixed-helper.mjs"),'export const best="top";');
  const legacy=(await loadCatalog(root)).get("gomoku");
  const manifest={game:"gomoku",id:"gomoku-neon-champion",version:"1.0.0",name:"测试",author:"Gemini 4 Neon X High",
    algorithm:"fixture",abilities:{position:"own visible view",seed:"private"},budget:{nodes:120},
    objective:"maximize wins",limitations:["fixture"],sources:["https://example.org/rules","file:///private"],token:"private"};
  await writeFile(join(dir,"champion.json"),JSON.stringify(manifest));
  assert.equal((await loadCatalog(root)).get("gomoku").row.championStatus,"unavailable");
  await writeFile(join(dir,"champion.mjs"),`import {best} from "./fixed-helper.mjs";
  export function chooseChampion(view,legal,context){
    if(Object.keys(context).sort().join("/")!=="baseline/game/level")throw Error("context");
    if(view.kind==="illegal")return "invented";
    if(view.kind==="fail")throw Error("broken");
    if(view.kind==="baseline")return context.baseline();
    if(view.kind==="delegate")return null;
    if(view.kind==="occupy")Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,230);
    if(view.kind==="delay")Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,1500);
    view.marker="mutated";legal[0].label="mutated";
    return context.level===10&&context.game==="gomoku"?best:"one"
  }`);
  const catalog=await loadCatalog(root),{row,adapter}=catalog.get("gomoku");
  assert.equal(row.rulesVersion,legacy.row.version);
  assert.equal(row.version,legacy.row.version+"+champion."+row.champion.fingerprint);
  assert.equal(catalog.get("gomoku",legacy.row.version).adapter.bot({},[],10),"base");
  assert.equal(catalog.get("gomoku",row.version).adapter,adapter);
  assert.equal(catalog.get("gomoku","unknown"),undefined);
  assert.deepEqual(row.champion.abilities,{position:"own visible view"});
  assert.deepEqual(row.champion.sources,["https://example.org/rules"]);
  assert.equal(row.champion.token,undefined);
  const view={}, legal=["one","base","top"].map(id=>({id,label:id}));
  assert.equal(adapter.baselineBot(view,legal,10),"base");
  assert.equal(adapter.bot(view,legal,9),"one");
  assert.equal(adapter.bot(view,legal,10),"top");
  assert.deepEqual(view,{});assert.equal(legal[0].label,"one");
  for(const [kind,action,source] of [["default","top","champion"],["illegal","base","invalid"],["fail","base","error"],["baseline","base","baseline"],["delegate","base","baseline"]]){
    const r=await adapter.chooseChampionAsync({kind},legal,10);
    assert.equal(r.action,action);assert.equal(r.source,source);
  }
  let responsive=false;
  const timer=setTimeout(()=>{responsive=true},15);
  const late=await adapter.chooseChampionAsync({kind:"delay"},legal,10);
  clearTimeout(timer);
  assert(responsive);assert.equal(late.source,"timeout");assert.equal(late.action,"one");assert(late.elapsedMs<1300);
  assert.equal(adapter.championStats().timeout,1);
  const occupied=[adapter.chooseChampionAsync({kind:"occupy"},legal),adapter.chooseChampionAsync({kind:"occupy"},legal)];
  const queued=await adapter.chooseChampionAsync({kind:"delay"},legal);
  assert.equal(queued.source,"timeout");
  assert(queued.elapsedMs<queued.budgetMs+110, "queue time and execution share one deadline: "+queued.elapsedMs);
  await Promise.all(occupied);
  assert.equal((await adapter.chooseChampionAsync({},[],10)).action,null);
  await writeFile(join(dir,"champion.json"),JSON.stringify({...manifest,version:"1.1.0"}));
  await writeFile(join(dir,"champion.mjs"),'export function chooseChampion(){return "one"}');
  const afterRestart=await loadCatalog(root);
  const updated=afterRestart.get("gomoku").row;
  assert.notEqual(updated.version,row.version);assert.equal(updated.rulesVersion,row.rulesVersion);
  assert.equal((await afterRestart.get("gomoku",row.version).adapter.chooseChampionAsync({},legal)).action,"top");
  assert.equal((await afterRestart.get("gomoku",updated.version).adapter.chooseChampionAsync({},legal)).action,"one");
  assert.equal(afterRestart.get("gomoku",legacy.row.version).adapter.bot({},legal,10),"base");
  const cold=spawnSync(process.execPath,["--input-type=module","-e",`
    const {loadCatalog}=await import(process.argv[1]);
    const c=await loadCatalog(process.argv[2]),actions=["one","base","top"].map(id=>({id}));
    const entries=process.argv.slice(3).map(v=>c.get("gomoku",v));
    console.log(JSON.stringify(entries.map(e=>e.adapter.bot({},actions,10))));
  `,new URL("../../src/server/catalog.mjs",import.meta.url).href,root,legacy.row.version,row.version,updated.version],
  {timeout:5000,encoding:"utf8"});
  assert.equal(cold.status,0,cold.stderr);assert.deepEqual(JSON.parse(cold.stdout),["base","top","one"]);
});
