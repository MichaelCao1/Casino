import {createHash,createCipheriv} from 'node:crypto';
import {CARD_TO_INDEX,fastEvalIndices} from '../games/holdem/evaluator.mjs';
import {evaluatePosition as blackjackPosition} from '../games/blackjack/evaluator.mjs';
import {leagueRules,seatScore} from './metrics.mjs';

const sampleCount=512, cache=new Map();
const rules={
  holdem:['独赢摊牌估计','百分点','所有仍在局席的底牌按均匀未知处理，假设留到摊牌。独赢与并列按公共牌抽样，平分后的摊牌权益依席位对称性精确计算。'],
  go:['当前中国数子法盘面估分','点','按当前盘面计算子空与贴目，未定型空区会随落子改变。'],
  chess:['现有棋力子值','兵值','沿用棋规引擎的子力合计，未计王安与局面补偿。'],
  xiangqi:['盘上余子数','枚','按该席的公开在盘棋子计数，每枚等计。'],
  gomoku:['最长连子差','枚','己方最长连续棋子数减去对方最长连续棋子数，沿横、竖和两条斜线计数。此值未衡量两端是否敞开。'],
  tanks:['当前装甲','HP','按各坦克的公开剩余生命值记录。'],
  tetris:['相对同序幽灵的比分差','分','当前玩家积分减去同序幽灵积分。'],
  blackjack:['对庄累计已结净收益','筹码','已结净收益使用权威手次账本。轮到某席时另列本手当前分手停牌的估算终局净收益，采用公开余牌比例、放回近似及引擎对其余分手的估值。'],
  'chinese-poker':['已公开墩分','墩分','各席提交牌墩期间胜率未知。公开比牌后显示实际墩分。'],
  mahjong:['当前公开点数','点','使用规则公开的点数含押棒或即时结算；隐藏手牌和未公开响应机会不参与计算。'],
};
const key=game=>game.startsWith('mj-')?'mahjong':game;
const round=x=>Math.round(x*1e7)/1e7;
function ranked(values){return values.map((v,seat)=>({seat,value:Number.isFinite(v)?v:null}));}

// Seat-exchangeability means each live seat has exactly 1/N split-pot hand
// equity with wholly unknown hands. Board texture still changes tie incidence.
// Sample that one shared distribution; independent per-seat sampling would
// manufacture differences between interchangeable seats.
function publicShowdown(board,count){
  const cards=board.map(c=>CARD_TO_INDEX[c]).sort((a,b)=>a-b);
  if(cards.some(c=>!Number.isInteger(c))||new Set(cards).size!==cards.length||![0,3,4,5].includes(cards.length))return null;
  if(count===1)return {sole:1,tied:0,share:1,samples:0,errorBound:0};
  if(cards.length===5&&fastEvalIndices(cards)===(8<<20|14<<16))return {sole:0,tied:1,share:1/count,samples:0,errorBound:0};
  const id=cards.join(',')+'/'+count;
  if(cache.has(id))return cache.get(id);
  const key=createHash('sha256').update('public-holdem-v1/'+id).digest();
  const stream=createCipheriv('aes-256-ctr',key,Buffer.alloc(16)),zeros=Buffer.alloc(4096);
  let bytes=zeros,offset=zeros.length;
  function randomInt(n){
    const limit=Math.floor(0x100000000/n)*n;let sample;
    do{
      if(offset===bytes.length){bytes=stream.update(zeros);offset=0;}
      sample=bytes.readUInt32LE(offset);offset+=4;
    }while(sample>=limit);
    return sample%n;
  }
  const available=Array.from({length:52},(_,i)=>i).filter(i=>!cards.includes(i));
  const complete=Array(7),missing=5-cards.length;
  for(const [i,c] of cards.entries())complete[i]=c;
  let solo=0,tieSeats=0;
  for(let i=0;i<sampleCount;i++){
    const deck=available.slice();
    for(let j=0;j<missing+2*count;j++){
      const other=j+randomInt(deck.length-j);[deck[j],deck[other]]=[deck[other],deck[j]];
    }
    for(let j=0;j<missing;j++)complete[cards.length+j]=deck[j];
    let high=-1,winners=0;
    for(let s=0;s<count;s++){
      complete[5]=deck[missing+2*s];complete[6]=deck[missing+2*s+1];
      const rank=fastEvalIndices(complete);
      if(rank>high){high=rank;winners=1;}else if(rank===high)winners++;
    }
    if(winners===1)solo++;else tieSeats+=winners;
  }
  const data={sole:round(solo/sampleCount/count),tied:round(tieSeats/sampleCount/count),share:1/count,samples:sampleCount,
    // Conservative 95% Hoeffding margin for the bounded tournament-wide
    // indicator that one seat won outright, divided by exchangeability.
    errorBound:Math.sqrt(Math.log(40)/(2*sampleCount))/count};
  if(cache.size>=256)cache.delete(cache.keys().next().value);
  cache.set(id,data);
  return data;
}

function holdem(view,n,outcome) {
  const players=view.table?.players??[],active=players.filter(p=>p.inHand&&!p.folded);
  if(outcome){
    const o=view.outcome??{},payout=o.payouts??[],net=o.netChips??[];
    return {rows:ranked(Array(n).fill(null)).map(row=>({...row,folded:Boolean(players[row.seat]?.folded),settledPayout:payout[row.seat]??null,settledNet:net[row.seat]??null})),
      result:o.showdown?'摊牌结算':'弃牌收池',resultPots:(o.pots??[]).map(p=>({amount:p.amount,winners:p.winners??[],oddChipWinners:p.oddChipWinners??[]}))};
  }
  const distribution=active.length&&publicShowdown(view.board??[],active.length);
  if(!distribution)return {rows:ranked(Array(n).fill(null)),reason:'缺少公共牌面'};
  const potShares=Array(n).fill(0),locked=Array(n).fill(0);
  for(const pot of view.table.pots??[]){
    if(!Number.isFinite(pot.amount)||!pot.eligible?.length)continue;
    for(const seat of pot.eligible){
      potShares[seat]+=pot.amount/pot.eligible.length;
      if(pot.eligible.length===1)locked[seat]+=pot.amount;
    }
  }
  const rows=players.map(p=>{
    const live=p.inHand&&!p.folded;
    return {seat:p.seat,value:live?distribution.sole*100:0,folded:!live,sole:live?distribution.sole:0,
      tie:live?distribution.tied:0,share:live?round(distribution.share):0,potAward:round(potShares[p.seat]),uncontested:locked[p.seat]};
  });
  return {rows,samples:distribution.samples,soleMargin:distribution.errorBound,street:view.street,board:[...view.board],active:active.length,
    pots:(view.table.pots??[]).map(p=>({amount:p.amount,eligible:[...p.eligible]})),
    potNote:'当前已投入的主池和边池按各池公开资格分摊，独享层含未被跟注的投入。未行动者仍可跟注。平局按分数筹码均分，终局按规则分配奇数筹码。'};
}

function longest(board,n) {
  const lengths=Array(n).fill(0);
  for(let r=0;r<board.length;r++)for(let c=0;c<board[r].length;c++){
    const seat=board[r][c];if(!Number.isInteger(seat)||seat<0||seat>=n)continue;
    for(const [dy,dx] of [[1,0],[0,1],[1,1],[1,-1]]){
      if(board[r-dy]?.[c-dx]===seat)continue;
      let steps=1;while(board[r+steps*dy]?.[c+steps*dx]===seat)steps++;
      lengths[seat]=Math.max(lengths[seat],steps);
    }
  }
  return lengths;
}
export function publicEstimate(game,view,seats,outcome=null,options,format) {
  const [label,unit,method]=rules[key(game)]??['公开局面','单位','暂无公开可验证的局面指标。'];
  if(game==='holdem')return {game,label,unit,method,probability:true,terminal:Boolean(outcome),...holdem(view,seats,outcome)};
  let values=Array(seats).fill(null);
  if(game==='go')values=view.scoreEstimate?.scores??values;
  else if(game==='chess')values=view.seatColors?.map(c=>view.material?.[c])??values;
  else if(game==='xiangqi'&&Array.isArray(view.board))values=view.seatSides?.map(side=>view.board.flat().filter(p=>p?.side===side).length)??values;
  else if(game==='gomoku'&&Array.isArray(view.board)&&seats===2){
    const chains=longest(view.board,seats);values=[chains[0]-chains[1],chains[1]-chains[0]];
  }
  else if(game==='tanks')values=view.tanks?.map(t=>t.hp)??values;
  else if(game==='tetris')values=[view.table?.score-view.table?.ghostScore];
  else if(game.startsWith('mj-'))values=view.players?.map(p=>p.score)??values;
  else if(game==='blackjack')values=view.table?.seats?.map?.(p=>p.stats?.netProfit)??values;
  else if(game==='chinese-poker'&&outcome)values=view.table?.scores??values;
  const rows=ranked(values);
  if(game==='blackjack'&&view.phase==='playing'&&Number.isInteger(view.turnSeat)){
    const actor=view.table?.seats?.[view.turnSeat];
    if(actor&&Number.isInteger(actor.activeHandIndex)&&actor.hands?.[actor.activeHandIndex]){
      const predicted=blackjackPosition(view,[{id:'stand'}]);
      if(predicted.model==='with-replacement-dp'&&Number.isFinite(predicted.values.stand)){
        rows[actor.seat].standNet=round(predicted.values.stand-actor.startingChips);
      }
    }
  }
  if(outcome?.scores?.length===seats){
    const rules=leagueRules(game);
    for(const row of rows){
      try{
        const settled=seatScore(game,outcome,row.seat,options??rules.options,format);
        row.settled={verdict:settled.verdict,value:settled.value,unit:rules.unit};
      }catch{ /* Partial archive outcome shapes can still display the public board metric. */ }
    }
  }
  return {game,label,unit,method,probability:false,terminal:Boolean(outcome),rows};
}

export function trackEstimate(prior,sequence,frame) {
  if(prior&&sequence<=prior.sequence)return prior;
  const drops=[...(prior?.drops??[])];
  const seatPeaks=prior?.seatPeaks?.slice()??frame.rows.map(()=>null);
  if(prior&&sequence===prior.sequence+1){
    for(const row of frame.rows){
      const previous=prior.frame.rows.find(p=>p.seat===row.seat),before=previous?.value;
      const closingFold=frame.game==='holdem'&&frame.terminal&&row.folded&&!previous?.folded;
      const after=closingFold?0:row.value;
      if(Number.isFinite(before)&&Number.isFinite(after)&&before>after){
        const noise=frame.game==='holdem'&&!row.folded?100*((prior.frame.soleMargin??0)+(frame.soleMargin??0)):0;
        const drop={seat:row.seat,sequence,before:round(before),after:round(after),loss:round(before-after),withinSamplingMargin:before-after<=noise};
        drops.push(drop);
        if(!seatPeaks[row.seat]||drop.loss>seatPeaks[row.seat].loss)seatPeaks[row.seat]=drop;
      }
    }
  }
  const ordered=drops.sort((a,b)=>b.loss-a.loss||a.sequence-b.sequence||a.seat-b.seat);
  return {version:2,from:prior?.from??sequence,peakFrom:prior?.peakFrom??prior?.sequence??sequence,sequence,frame,drops:ordered.slice(0,12),seatPeaks};
}
