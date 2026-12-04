import { h, icon, download, setChildren, emptyState } from '../dom.mjs';
import { createLibrary,templateFor } from '../strategy.mjs';
import { authorBrief } from '../author-brief.mjs';
import { rendererFor } from '../render/index.mjs';
import { genericDock } from '../render/dock.mjs';
import { rankedSnapshot } from '../models/ranked-seats.mjs';

const tokenKey='arena.league.visitor.v1';
const states={active:'自动对局中',queued:'配桌中',waiting:'等待真人行动',finished:'已结算',blocked:'等待恢复'};
const kinds={model:'官方署名模型',upload:'上传策略',human:'真人',visitor:'访客',builtin:'内置对手'};
const num=n=>Number.isFinite(n)?n.toLocaleString('zh-CN',{maximumFractionDigits:3}):'暂无';
const pct=n=>Number.isFinite(n)?(n*100).toFixed(1)+'%':'暂无';
const range=(v,format)=>v?v.map(format).join(' 至 '):'样本不足';
const link=(url,text)=>h('a',{href:url,class:'back-link'},text);
const field=(label,input)=>h('label',null,label,input);
const button=(label,fn,primary=false)=>h('button',{type:'button',class:'btn '+(primary?'btn-primary':'btn-quiet'),onClick:fn},label);
const option=(value,text)=>h('option',{value},text);
const panel=(...children)=>h('section',{class:'league-panel'},...children);
let memory=null;
function identity() {try{return JSON.parse(localStorage.getItem(tokenKey))??memory;}catch{return memory;}}
function makeLeagueApi(app) {
  return async function api(path,{body,privateView=false,dev=null}={}) {
    const token=privateView&&identity()?identity().token:null;
    if(app?.api?.league) return app.api.league(path,{body,token,dev});
    const response=await fetch('/api/league/'+path,{method:body===undefined?'GET':'POST',
      headers:{...(body===undefined?{}:{'Content-Type':'application/json'}),...(token?{Authorization:'Bearer '+token}:{}),...(dev?{'X-Arena-Developer':dev}:{})},
      body:body===undefined?undefined:JSON.stringify(body)});
    const text=await response.text();
    let value=null;
    try{value=text?JSON.parse(text):null;}catch{throw Error('排名联赛服务暂不可用，请确认本地服务已启动');}
    if(!response.ok) throw Error(value?.error??'请求失败');
    return value;
  };
}
function friendlyError(err) {
  const msg=err?.message||String(err||'');
  if(/Unexpected token|JSON|<!DOCTYPE/i.test(msg)) return '排名联赛服务暂不可用，请在本地运行 npm start 体验完整功能';
  return msg||'请求失败';
}
async function claim(api,name) {
  async function create() {
    if(identity()) return identity();
    memory=await api('visitors',{body:{...(name.trim()?{name:name.trim()}:{})}});
    try{localStorage.setItem(tokenKey,JSON.stringify(memory));}catch{}
    return memory;
  }
  return navigator.locks?navigator.locks.request('arena-league-visitor',create):create();
}
function rankTable(rows,rules,onSelect) {
  if(!rows.length) return emptyState('暂无符合条件的排名','切换玩法或放宽筛选条件查看公开排名。',null,{iconName:'chart',compact:true});
  const headings=['排名','参赛者 / 作者','实力评级','已结算','胜 / 和 / 负','胜率 · 95% 区间','平均收益 · 约 95%'];
  if(rules.metric==='net-bb') headings.push('总净筹码 / BB 每百手');
  return h('div',{class:'league-data'},h('table',{class:'data'},h('thead',null,h('tr',null,headings.map(x=>h('th',{scope:'col'},x)))),
    h('tbody',null,rows.map(e=>h('tr',null,h('td',null,e.rank??'暂列'),
      h('th',{scope:'row'},button(e.name,()=>onSelect(e)),h('small',null,e.kind==='generator'?
        ({verified:'已验证运行 (Verified)',reported:'自述模型 (未验证)',unreported:'未声明，暂不排名'}[e.source]+' · '+e.scriptCount+' 个脚本，'+e.policyCount+' 种执行打法，'+e.authorCount+' 名作者'):
        [kinds[e.kind],e.author,e.version&&'v'+e.version,e.selfReportedModel&&'自述模型(未验证)：'+e.selfReportedModel].filter(Boolean).join(' · ')),
        e.hash?h('small',{title:e.hash},'版本 '+e.hash.slice(0,16)):null,
        e.kind==='upload'?h('small',{title:e.executionHash},'执行 '+e.executionHash.slice(0,16)):null),
      h('td',null,Number.isFinite(e.rating)?`${e.rating} ± ${e.ratingRd??'–'}`:'1500（初评）',
        h('small',null,e.ratingSystem==='glicko2'?'Glicko-2':e.ratingSystem==='openskill'?'OpenSkill':rules.seats===2?'Glicko-2':'OpenSkill')),
      h('td',null,e.kind==='generator'?e.tableCount+' 桌 / '+e.seatSamples+' 席次':e.samples+' 场',h('small',null,(e.lineups??0)+' 种座位阵容')),
      h('td',null,[e.wins,e.draws,e.losses].join(' / ')),h('td',null,pct(e.winRate),h('small',null,rules.metric==='match-points'?'固定棋局实绩':range(e.winInterval,pct))),
      h('td',null,num(e.mean)+' '+rules.unit,h('small',null,rules.metric==='match-points'?'固定棋局实绩':range(e.meanInterval,num))),
      rules.metric==='net-bb'?h('td',null,num(e.netChips)+' / '+num(e.bbPer100)):null)))));
}
function tableList(tables,app,emptyText='暂时没有公开排名局。') {
  return tables.length?h('ul',{class:'table-list'},tables.map(t=>h('li',null,link('#/league/'+t.id,
    (app.game(t.game)?.title??t.game)+' · '+(states[t.status]??t.status)+' · '+new Date(t.createdAt).toLocaleString('zh-CN')),' · '+t.seats.map(s=>s.name).join(' / ')))):h('p',{class:'muted'},emptyText);
}
export function mount(main,app,params) {
  const api=makeLeagueApi(app);
  if(params.id) return tablePage(main,app,params.id,api);
  let alive=true,timer,pending=false,ticket=0,me=null,games=[];
  const root=h('section',{class:'league'}),notice=h('p',{role:'alert',class:'form-error'});
  const game=h('select',{class:'input','aria-label':'选择排名玩法'}),group=h('select',{class:'input'},option('version','参赛者与版本'),option('author','按作者汇总'),option('model','按生成模型'));
  const rule=h('select',{class:'input'}),author=h('select',{class:'input'}),strength=link('strength/index.html','内置 Bot 能力与盲测');
  const ranking=h('div'),recent=h('div'),description=h('p',{class:'muted'}),serverList=h('div'),own=h('div'),ownTables=h('div');
  const format=h('select',{class:'input'});let focus=null,historyRequest=0;
  let incomingEntrant=params.query.get('entrant'),incomingRule=params.query.get('rules'),incomingFormat=params.query.get('format');
  const visitorName=h('input',{class:'input',placeholder:'公开昵称，留空自动生成',maxLength:40}),identityBox=h('div');
  const status=h('span',{class:'muted',role:'status'}),frozen=h('select',{class:'input','aria-label':'已冻结的策略版本'});
  const input=h('textarea',{class:'input',spellcheck:'false','aria-label':'策略 JSON 或中文文本'});
  const scriptName=h('input',{class:'input',placeholder:'中文策略名称',maxLength:48});
  const model=h('input',{class:'input',placeholder:'可选，上传者自行声明',maxLength:80});
  const lib=createLibrary(app.store);
  function report(fn) {return async()=>{try{notice.textContent='';await fn();}catch(err){if(alive)notice.textContent=friendlyError(err);}};}
  const file=h('input',{type:'file',accept:'.json,.txt,application/json,text/plain',onChange:report(async()=>{
    const f=file.files[0];if(!f)return;if(f.size>65536)throw Error('文件超过 64 KiB');input.value=await f.text();
  })});
  const library=h('select',{class:'input','aria-label':'本机 Bot 工作台策略',onChange:()=>{const doc=lib.activeDoc(library.value);if(doc)input.value=JSON.stringify(doc,null,2);}});
  function loadLibrary() {
    library.replaceChildren(option('','从本机工作台载入…'),...lib.list(game.value).map(x=>option(x.id,x.name)));
    const definition=app.game(game.value);
    if(definition) input.value=JSON.stringify(templateFor(definition),null,2);
  }
  async function ensure() {await claim(api,visitorName.value);await loadMe();}
  async function loadMe() {
    const next=identity()?await api('me',{privateView:true}):null;
    if(!alive)return;me=next;
    identityBox.replaceChildren(me?h('p',null,'当前公开身份 · '+me.name):field('公开昵称',visitorName));
    if(!me&&!app.demoMode)identityBox.append(button('建立本机访客身份',report(ensure)));
    const selected=frozen.value;
    const myStrategies=(me?.strategies??[]).filter(s=>s.game===game.value);
    frozen.replaceChildren(...(myStrategies.length?myStrategies.map(s=>option(s.id,s.name+' · v'+s.version+' · '+s.hash.slice(0,10))):[option('','暂无冻结版本')]));
    if([...frozen.options].some(o=>o.value===selected))frozen.value=selected;
    ownTables.replaceChildren(tableList(me?.tables??[],app,'你还没有参加过公开排名局。'));
  }
  const freeze=button('冻结策略版本',report(async()=>{
    await ensure();const text=input.value.trim();if(!text)throw Error('请填写或导入一份策略');
    const source=text.startsWith('{')?{profile:JSON.parse(text)}:{text,name:scriptName.value.trim()||'我的中文策略'};
    const entry=await api('strategies',{privateView:true,body:{...source,game:game.value,selfReportedModel:model.value.trim()||null}});
    await loadMe();frozen.value=entry.id;status.textContent='策略已冻结 · v'+entry.version;await refresh();
  }),true);
  let queued=null;
  function enter(mode) {return report(async()=>{
    if(pending)return;pending=true;
    try{
      await ensure();const strategyId=mode==='strategy'?frozen.value:null;
      if(mode==='strategy'&&!strategyId)throw Error('请先冻结并选择一个策略版本');
      const signature=JSON.stringify([game.value,mode,strategyId]);
      if(queued?.signature!==signature)queued={signature,key:crypto.randomUUID()};
      const t=await api('tables',{privateView:true,body:{key:queued.key,mode,game:game.value,strategyId}});
      queued=null;if(alive)location.hash='/league/'+t.id;
    }finally{pending=false;}
  });}
  setChildren(own,
    app.demoMode
      ? h('p',{class:'demo-banner'},icon('info'),'静态预览模式仅展示示例公开排名；上传策略或亲自入座排名桌请在本地运行 npm start。')
      : [
        identityBox,
        h('details',null,h('summary',null,'导入或编写策略'),h('p',{class:'muted'},'冻结后公开策略名称、作者、模型声明与版本指纹。服务端保存规则文件并按此版本参赛。'),h('div',{class:'league-form'},library,field('导入 JSON 或文本文件',file),
          field('声明式策略文件或中文指令',input),field('文本策略名称',scriptName),field('自述生成模型',model),freeze)),
        h('div',{class:'league-filters'},field('我的冻结版本',frozen),button('派策略上场',enter('strategy'),true),button('本人入座',enter('human'))),
        status,
      ]);
  async function refresh() {
    if(!game.value)return;
    const id=++ticket, selected=game.value,chosen=rule.value||incomingRule;
    const qs=new URLSearchParams({group:group.value});if(chosen)qs.set('rules',chosen);if(format.value||incomingFormat)qs.set('format',format.value||incomingFormat);
    const [b,t]=await Promise.all([api('boards/'+selected+'?'+qs),api('tables?game='+selected)]);
    if(!alive||id!==ticket)return;
    strength.href='strength/index.html?game='+encodeURIComponent(selected);
    rule.replaceChildren(...b.versions.map(v=>option(v,v.split('@')[0]+' · '+v.split('@').at(-1).slice(0,12))));rule.value=b.rule;
    incomingRule=null;incomingFormat=null;
    format.replaceChildren(...b.formats.map(v=>option(v,v)));format.value=b.format;
    const before=author.value, authors=new Map();
    for(const e of b.entries){
      const key=e.authorId??e.author;
      if(key && ![...authors.values()].includes(e.author)) authors.set(key,e.author);
    }
    setChildren(author,option('',group.value==='model'?'全部来源':'全部作者'),...[...authors].map(([id,label])=>option(id,label)));
    if(authors.has(before))author.value=before;
    async function inspect(e,versionEntry=false) {
      if(e.kind==='generator'){
        focus=e;
        recent.replaceChildren(h('h3',{class:'section-h'},e.name+' · 脚本版本'),h('div',{class:'league-actions'},e.scripts.map(s=>
          button(s.name+' v'+s.version+' · '+s.author,report(()=>inspect(s,true))))));
        return;
      }
      focus=e;const seq=++historyRequest,key=b.group==='author'?'author':'entrant';
      const q=new URLSearchParams({rules:b.rule,format:b.format,group:versionEntry?'version':b.group,[key]:e.id});
      const data=await api('boards/'+selected+'/history?'+q);
      if(!alive||id!==ticket||seq!==historyRequest)return;
      recent.replaceChildren(h('h3',{class:'section-h'},e.name+' · 近期战绩'),h('p',{class:'muted'},'全部 '+data.window.tables+' 场；展示最近 '+data.limit+' 场。'),
        data.records.length?h('ol',{class:'table-list'},data.records.map(r=>h('li',null,
          app.demoMode
            ? h('strong',null,new Date(r.at).toLocaleString('zh-CN')+' · 第 '+r.rank+' 名')
            : link('#/league/'+r.tableId,new Date(r.at).toLocaleString('zh-CN')+' · 第 '+r.rank+' 名'),
          ' · '+({win:'胜',draw:'和',loss:'负'}[r.verdict])+' · '+num(r.value)+' '+data.rules.unit+' · 对手 '+r.opponents.map(o=>o.name).join(' / ')))):h('p',{class:'muted'},'该版本尚无结算局。'));
    }
    const visible=b.entries.filter(e=>!author.value||e.authorId===author.value);
    if(incomingEntrant){focus=visible.find(e=>e.id===incomingEntrant)??null;incomingEntrant=null;}
    ranking.replaceChildren(rankTable(visible,b.rules,e=>report(()=>inspect(e))()));
    if(focus && visible.some(e=>e.id===focus.id))await inspect(visible.find(e=>e.id===focus.id));
    else if(focus && b.group==='model' && visible.some(e=>e.scripts.some(s=>s.id===focus.id)))await inspect(focus,true);
    else {focus=null;recent.replaceChildren();}
    const sample=b.window.tables?'样本窗口 '+new Date(b.window.first).toLocaleDateString('zh-CN')+' 至 '+new Date(b.window.last).toLocaleDateString('zh-CN')+'，共 '+b.window.tables+' 场。':'当前样本 0 场。';
    const aggregation=b.group==='model'?'同一模型的同桌席先求平均，各桌等权；胜和负按席次计数。':'胜率为独赢次数除以完局数。';
    const confidence=b.rules.metric==='match-points'?'棋类另需至少两种座位阵容。固定开局与相同策略可能复演相同棋谱，显示实战比例与阵容数。':
      (b.group==='model'?'胜率按桌用 Hoeffding 界，收益区间按桌间波动作正态近似。':'胜率区间使用 Wilson 法，收益区间为正态近似。')+
      '区间依赖不同桌结果近似独立的假设。';
    description.textContent=b.rules.label+'。'+sample+'满 '+b.rules.minSamples+' 个结算样本按平均收益排名，同分并列。'+aggregation+confidence;
    serverList.replaceChildren(tableList(t.tables,app));
  }
  async function selectGame() {focus=null;rule.replaceChildren();format.replaceChildren();author.replaceChildren();loadLibrary();await Promise.all([loadMe(),refresh()]);}
  game.addEventListener('change',report(selectGame));for(const el of [format,group,author])el.addEventListener('change',report(refresh));
  rule.addEventListener('change',report(async()=>{format.replaceChildren();await refresh();}));
  setChildren(root,
    h('header',{class:'page-head league-head'},h('div',null,h('h1',{class:'display-sm'},'排名联赛'),
      h('p',{class:'lede'},app.demoMode?'公开排名与评级榜单预览；上传策略与真人入座请在本地运行。':'真人、上传策略与署名模型在公开排名桌上交手。')),link('strength/index.html','内置 Bot 能力册')),
    notice,h('div',{class:'league-filters'},field('玩法',game),field('排名维度',group),field('规则版本',rule),field('赛制',format),field('作者',author)),
    panel(h('div',{class:'league-head'},h('h2',{class:'section-h'},'开发者排名'),strength),description,ranking,recent),
    panel(h('div',{class:'league-head'},h('h2',{class:'section-h'},'参赛'),
      button('下载给 AI 的策略提示词',report(()=>{
        const definition=app.game(game.value),rules=games.find(g=>g.id===game.value);
        download('策略提示词-'+game.value+'.md',authorBrief(definition,rules),'text/markdown');
      }))),own),
    app.demoMode ? null : panel(h('h2',{class:'section-h'},'我的对局'),ownTables),
    app.demoMode ? null : panel(h('h2',{class:'section-h'},'公开观战'),serverList));
  main.append(root);
  report(async()=>{const data=await api('games');if(!alive)return;games=data.games;game.replaceChildren(...games.map(g=>option(g.id,g.title)));
    game.value=games.some(g=>g.id===params.query.get('game'))?params.query.get('game'):'holdem';
    if(app.catalogState!=='online')await app.loadCatalog();
    if(!alive)return;await selectGame();if(alive&&!app.demoMode)timer=setInterval(report(async()=>{if(!document.hidden){await refresh();await loadMe();}}),3500);
  })();
  return ()=>{alive=false;clearInterval(timer);};
}

function tablePage(main,app,id,api=makeLeagueApi(app)) {
  let alive=true,timer,busy=false,serial=0,table,renderer,contextState={},fingerprint='',privateSeat=false,pending=null;
  const path='tables/'+id,root=h('section',{class:'league match'}),title=h('h1',{class:'display-sm'},'排名局'),notice=h('p',{role:'alert',class:'form-error'});
  const seatHistory=h('div'),currentMonitor=h('div',{class:'public-monitor'});let historyStamp=0,historySequence=-1,monitorKey='';
  const status=h('p',{role:'status'}),stage=h('div',{class:'stage league-stage'}),dock=h('div',{class:'dock'}),visibility=h('p',{class:'muted'});
  const switches=h('div',{class:'league-actions'}),lineup=h('div');
  function roster(entries) {
    return h('details',{class:'league-roster',open:true},h('summary',null,'参赛席位 · '+entries.length+' 席'),
      h('ol',null,entries.map((e,i)=>h('li',{tabindex:-1},(i+1)+' 号 · '+e.name+'（'+(kinds[e.kind]??e.kind)+'）'))));
  }
  function revealSeat(list,index) {
    list.open=true;
    list.querySelectorAll('li')[index]?.focus();
  }
  const inspect=h('div'),pass=h('input',{class:'input',type:'password',autocomplete:'off','aria-label':'本机开发者口令'}),seat=h('select',{class:'input','aria-label':'查看座位'});
  const trace=h('div');
  async function switchView(isPrivate) {
    privateSeat=isPrivate;fingerprint='';renderer?.destroy?.(contextState);contextState={};pass.value='';
    stage.replaceChildren();dock.replaceChildren();trace.replaceChildren();switches.replaceChildren();visibility.textContent='';
    try{await refresh();}catch(e){privateSeat=false;notice.textContent=friendlyError(e);await refresh();}
  }
  const privacy=button('进入本人席位',()=>switchView(true)),observer=button('切换公开旁观',()=>switchView(false));
  const nav=link('#/league','返回开发者排名'),ability=link('strength/index.html','内置 Bot 能力与盲测');
  function evidence(data,inspection) {
    const bySequence=new Map(data.decisions.map(d=>[d.sequence,d]));
    setChildren(trace,h('p',{class:'muted'},'损失来自当时的行动者视角。未校准估值用引擎单位表示。'),
      Object.keys(data.runtime??{}).length?h('p',{class:'muted'},'Bot 执行来源 · '+Object.entries(data.runtime).map(([k,n])=>
        ({champion:'官方冠军',baseline:'历史基线',strategy:'上传策略','engine-sync':'同步引擎',timeout:'超时回退',invalid:'无效回退',busy:'繁忙回退',empty:'空动作回退',error:'异常回退'}[k]??k)+' '+n).join(' / ')):null,
      h('ol',{class:'table-list'},data.ranking.slice(0,15).map(r=>{
        const d=bySequence.get(r.sequence);
        return h('li',null,button('第 '+r.sequence+' 步 · '+(table.seats[r.seat]?.name??r.seat)+' · '+r.metric+' '+num(r.loss),
          run(()=>showReplay(r.replaySequence,inspection,r.replaySubstep))),
          (d?.action?' · 实选 '+d.action+' / 候选 '+(d.best??'暂无'):'')+' · '+(r.reason??''));
      })));
  }
  const run=fn=>async()=>{try{notice.textContent='';await fn();}catch(e){notice.textContent=friendlyError(e);}};
  const read=button('查看公开决策损失',run(async()=>evidence(await api(path+'/analysis'))));
  const unlock=button('读取赛后座位分析',run(async()=>{const key=pass.value;pass.value='';const index=seat.value;
    evidence(await api(path+'/developer?seat='+index,{dev:key}),{seat:index,key});}));
  async function showReplay(initial=0,inspection,substep) {
    let position=initial,request=0;
    const replayStage=h('div',{class:'stage'}),replayRoster=roster(table.seats),progress=h('output'),prev=button('上一帧',run(()=>paint(position-1))),next=button('下一帧',run(()=>paint(position+1)));
    async function paint(n,first=false) {
      const ticket=++request,mode=inspection?'developer-replay':'replay',index=Math.max(0,n);
      const q=new URLSearchParams({from:String(Math.max(1,index)),limit:'1'});if(inspection)q.set('seat',inspection.seat);
      const page=await api(path+'/'+mode+'?'+q,{dev:inspection?.key});
      if(!alive||ticket!==request)return;
      const frame=page.events[0],hidden=first && inspection && substep!==undefined ? frame?.privateResponses?.find(e=>e.substep===substep):null;
      const view=hidden?.before??(index===0?page.initial:frame?.view);
      if(!view)throw Error('未能还原该行动前帧');
      position=index;
      const snapshot=rankedSnapshot(table.snapshot,table.seats,{frame:view,viewer:inspection?Number(inspection.seat):null});
      renderer.render(replayStage,{game:table.game,view:snapshot.view,snapshot,state:{},
        mySeat:inspection?Number(inspection.seat):null,legal:[],interactive:false,busy:false,act:()=>{},showSeat:i=>revealSeat(replayRoster,i)});
      progress.textContent=(inspection?'开发者席位帧 ':'公开帧 ')+position+' / '+page.sequence+(hidden?' · 私有响应前':'');
      prev.disabled=!position;next.disabled=position>=page.sequence;
    }
    trace.replaceChildren(progress,replayRoster,replayStage,h('div',{class:'league-actions'},prev,next));await paint(initial,true);
  }
  const replay=button('查看公开回放',run(()=>showReplay()));
  function paintMonitor(data){
    const m=data.monitor;
    if(!m){currentMonitor.textContent='等待公开局面';return;}
    const signature=[m.version,m.sequence,m.from,m.history].join('/');
    if(signature===monitorKey)return;monitorKey=signature;
    const f=m.frame,head=h('p',{class:'muted'},'公开帧 '+m.sequence+' · '+(f.terminal?'已结算':f.label));
    let detail=f.method;
    if(f.probability&&!f.terminal){
      detail+=' 当前 '+f.active+' 席仍在局。'+(f.samples?f.samples+' 次公共抽样；按独立均匀抽样模型，单席独赢约有 ±'+(100*f.soleMargin).toFixed(1)+' 个百分点的 95% 抽样误差界。':'当前情形可精确计算。');
    }else if(!f.probability&&!f.terminal)detail+=' 本局胜率未知。';
    const names=i=>(i+1)+' 号 · '+(data.seats[i]?.name??'');
    const rows=h('ol',{class:'table-list monitor-seats'},f.rows.map(r=>{
      let value;
      if(f.probability){
        value=f.terminal?'领取 '+num(r.settledPayout)+' 筹码 · 净 '+num(r.settledNet)+' 筹码':
          (r.folded?'已弃牌 · ':'')+'独赢 '+pct(r.sole)+' · 并列最优 '+pct(r.tie)+' · 平分权益 '+pct(r.share)+' · 当前底池期望领取 '+num(r.potAward)+' 筹码';
      }else{
        value=r.value===null?'暂无公开估值':f.label+' '+num(r.value)+' '+f.unit;
        if(Number.isFinite(r.standNet))value+=' · 当前分手停牌的近似终局净收益 '+num(r.standNet)+' 筹码';
        if(r.settled)value+=' · 结算'+({win:'胜',draw:'和',loss:'负'}[r.settled.verdict]??'')+' · '+num(r.settled.value)+' '+r.settled.unit;
      }
      const peak=m.seatPeaks?.[r.seat];
      const jump=peak?button('本席最大下降 '+num(peak.loss)+' '+f.unit+' · 第 '+peak.sequence+' 步',run(async()=>{
        await showReplay(peak.sequence);trace.scrollIntoView({block:'nearest'});
      })):null;
      return h('li',null,h('strong',null,names(r.seat)),' · '+value,' · ',jump??'本席记录窗口内尚无下降',
        peak?.withinSamplingMargin?' · 在抽样误差范围内':'');
    }));
    const changes=h('ol',{class:'table-list monitor-drops'},m.drops.map(p=>h('li',null,
      button('第 '+p.sequence+' 步 · '+names(p.seat)+' · 下降 '+num(p.loss)+' '+f.unit,run(async()=>{
        await showReplay(p.sequence);trace.scrollIntoView({block:'nearest'});
      })),' · '+num(p.before)+' → '+num(p.after)+(p.withinSamplingMargin?' · 在抽样误差范围内':''))));
    const status=m.history==='recovering'?'早期公开帧正在恢复。':m.history==='unavailable'?'早期公开帧未能通过回放核对。':'';
    setChildren(currentMonitor,head,h('p',null,detail),rows,
      f.pots?.length?h('p',null,f.pots.map((p,i)=>(i?'边池 '+i:'主池')+' '+num(p.amount)+' 筹码 · 当前合资格 '+p.eligible.map(s=>(s+1)+' 号').join('、')).join(' / ')):null,
      f.probability&&f.potNote?h('p',{class:'muted'},f.potNote):null,
      f.result?h('p',null,f.result+' · '+(f.resultPots??[]).map((p,i)=>(i?'边池 '+i:'主池')+' '+num(p.amount)+' 筹码 → '+p.winners.map(s=>(s+1)+' 号').join('、')+(p.oddChipWinners.length?'（奇数筹码给 '+p.oddChipWinners.map(s=>(s+1)+' 号').join('、')+'）':'')).join(' / ')):null,
      h('h3',null,'公开指标跌幅'),h('p',{class:'muted'},status+'全桌覆盖第 '+m.from+' 至 '+m.sequence+' 步，逐席最大值自第 '+(m.peakFrom??m.sequence)+' 步起记录。全桌列出最大的 12 次下降。局势变化可能来自对手行动或公共牌；操作风险另见开发者观察。'),
      changes.childElementCount?changes:h('p',null,'此窗口尚无可比较的下降。'));
  }
  inspect.append(read,replay,h('details',null,h('summary',null,'开发者赛后逐席查看'),h('div',{class:'league-filters'},field('座位',seat),field('开发者口令',pass),unlock)));
  async function act(action) {
    if(busy||!privateSeat)return;busy=true;
    try{
      const signature=JSON.stringify([table.snapshot.sequence,action]);
      if(pending?.signature!==signature)pending={signature,key:crypto.randomUUID()};
      await api(path+'/actions',{privateView:true,body:{action,sequence:table.snapshot.sequence,key:pending.key}});
      pending=null;fingerprint='';await refresh();
    }catch(e){notice.textContent=friendlyError(e);}finally{busy=false;}
  }
  async function refresh(){
    const n=++serial,priv=privateSeat;
    const data=await api(path+(priv?'/seat':''),{privateView:true});
    if(!alive||n!==serial)return;
    table=data;if(!data.snapshot)return;
    const s=rankedSnapshot(data.snapshot,data.seats);
    title.textContent=(app.game(data.game)?.title??data.game)+'排名局';
    nav.href='#/league?game='+data.game;ability.href='strength/index.html?game='+data.game;
    if(Date.now()-historyStamp>3500||data.status==='finished'&&historySequence!==s.sequence){
      const board=await api('boards/'+data.game+'?rules='+encodeURIComponent(data.version)+'&format='+encodeURIComponent(data.format));
      if(!alive||n!==serial)return;
      historyStamp=Date.now();historySequence=s.sequence;
      seatHistory.replaceChildren(h('ol',{class:'table-list'},data.seats.map(e=>{
        const a=board.entries.find(x=>x.id===e.id),q=new URLSearchParams({game:data.game,rules:data.version,format:data.format,entrant:e.id});
        const text=!a?.samples?'暂无历史 · 0 场':a.samples+' 场 · 胜率 '+pct(a.winRate)+' · 平均收益 '+num(a.mean)+' '+board.rules.unit+
          (a.netChips!==null?' · 净筹码 '+num(a.netChips):'');
        return h('li',null,link('#/league?'+q,e.name),' · '+text);
      })));
    }
    status.textContent=(states[data.status]??data.status)+' · 第 '+s.sequence+' 步'+(s.outcome?' · '+s.outcome.reason:'')+(data.issue?' · '+data.issue:'');
    visibility.textContent=priv?'本人私有座位 · '+(s.humanSeat+1)+' 号席':'公开旁观视角';
    paintMonitor(data);
    const nextKey=JSON.stringify([data.status,s.sequence,priv,data.canEnterSeat]);
    if(nextKey===fingerprint)return;fingerprint=nextKey;
    if(!lineup.firstChild)lineup.append(roster(data.seats));
    if(seat.options.length!==data.seats.length)seat.replaceChildren(...data.seats.map((e,i)=>option(i,(i+1)+' 号 · '+e.name)));
    const ctx={snapshot:s,view:s.view,game:data.game,mySeat:priv?s.humanSeat:null,legal:priv?s.legal:[],state:contextState,meta:app.game(data.game),
      interactive:priv&&!s.outcome,busy:false,act,actInput:act,showSeat:i=>revealSeat(lineup.firstChild,i)};
    renderer=rendererFor(data.game);renderer.render(stage,ctx);
    if(priv)(renderer.dock||genericDock)(dock,ctx);else dock.replaceChildren();
    switches.replaceChildren(...(data.canEnterSeat?[priv?observer:privacy]:[]));
  }
  root.append(h('header',{class:'page-head'},nav,title,status),notice,panel(visibility,lineup,switches,stage,dock),
    panel(h('h2',{class:'section-h'},'本局公开局势'),currentMonitor),
    panel(h('h2',{class:'section-h'},'各席已结算历史'),seatHistory),
    panel(h('div',{class:'league-head'},h('h2',{class:'section-h'},'开发者观察'),ability),inspect,trace));
  main.append(root);
  run(async()=>{await refresh();if(!alive)return;
    if(table?.canEnterSeat){
      await switchView(true);
    }
    if(alive)timer=setInterval(run(async()=>{if(!document.hidden&&!busy)await refresh();}),850);
  })();
  return ()=>{alive=false;clearInterval(timer);renderer?.destroy?.(contextState);pass.value='';};
}
