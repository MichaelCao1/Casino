const idOf=a=>typeof a==='string'?a:a.id;
function capturePoints(view) {
  const board=view.board,n=board.length,seen=new Set(),targets=new Set();
  const neighbors=(y,x)=>[[y-1,x],[y+1,x],[y,x-1],[y,x+1]].filter(([r,c])=>r>=0&&r<n&&c>=0&&c<n);
  for(let y=0;y<n;y++)for(let x=0;x<n;x++){
    const start=y*n+x;
    if(board[y][x]!==1-view.seat || seen.has(start))continue;
    const todo=[[y,x]],liberties=new Set();
    seen.add(start);
    while(todo.length){
      const [row,col]=todo.pop();
      for(const [r,c] of neighbors(row,col)){
        const k=r*n+c;
        if(board[r][c]===null)liberties.add(k);
        else if(board[r][c]===1-view.seat&&!seen.has(k)){seen.add(k);todo.push([r,c]);}
      }
    }
    if(liberties.size===1)targets.add([...liberties][0]);
  }
  return targets;
}

function visibleTarget(view) {
  const tank=view.tanks.find(t=>t.seat===view.seat);
  if(!tank || (!tank.dx&&!tank.dy))return false;
  let x=tank.x+tank.dx,y=tank.y+tank.dy;
  while(view.board.tiles[y]?.[x]==='empty'){
    if(view.tanks.some(t=>t.alive&&t.seat!==view.seat&&t.x===x&&t.y===y))return true;
    x+=tank.dx;y+=tank.dy;
  }
  return false;
}

function immediateDropLines(view) {
  const cells=view.ghostPiece?.cells??[];
  const rows=new Set(cells.map(([,y])=>y).filter(y=>y>=0));
  return [...rows].filter(y=>view.board[y]?.every((v,x)=>v!==null||cells.some(([cx,cy])=>cx===x&&cy===y))).length;
}

function royal(cards) {
  return ['s','h','d','c'].some(suit=>['A','K','Q','J','T'].every(rank=>cards.includes(rank+suit)));
}
function line(view,row,col,seat){
  for(const [dy,dx] of [[0,1],[1,0],[1,1],[1,-1]]){
    let count=1;
    for(const sign of [-1,1]){
      let y=row+dy*sign,x=col+dx*sign;
      while(view.board[y]?.[x]===seat){count++;y+=dy*sign;x+=dx*sign;}
    }
    if(count >= (view.winLength??5))return true;
  }
  return false;
}

export function observeAbility(game,view,legal,chosen,ledger) {
  const action=legal.find(a=>idOf(a)===chosen);
  const record=(name,met)=>{
    const c=ledger[name]??={opportunities:0,selected:0};
    c.opportunities++;if(met)c.selected++;
  };
  if(game==='chess'){
    const mates=legal.filter(a=>a.isCheckmate || a.san?.endsWith('#'));
    if(mates.length)record('选择合法一步将杀',mates.some(a=>a.id===chosen));
  }else if(game==='xiangqi'){
    if(legal.some(a=>a.capture))record('有吃子可选时选择吃子',!!action.capture);
    if(legal.some(a=>a.givesCheck))record('有将军可选时选择将军',!!action.givesCheck);
  }else if(game==='gomoku'){
    const wins=legal.filter(a=>line(view,a.row,a.col,view.seat));
    if(wins.length)record('选择立即成五',wins.some(a=>a.id===chosen));
    else {
      const must=legal.filter(a=>line(view,a.row,a.col,1-view.seat));
      if(must.length===1)record('封住唯一对方五连点',chosen===must[0].id);
    }
  }else if(game==='go'){
    if(view.phase==='play'){
      record('行棋阶段使用落子',action.type==='play');
      const points=capturePoints(view),n=view.board.length;
      const captures=a=>a.type==='play'&&points.has(a.row*n+a.col);
      if(legal.some(captures))record('有当手可提的棋串时提子',captures(action));
    }
    if(legal.some(a=>a.id==='resign'))record('可认输时继续对局',chosen!=='resign');
  }else if(game==='holdem'){
    if(legal.some(a=>a.id==='check'))record('可以免费过牌时未弃牌',chosen!=='fold');
    if(legal.some(a=>a.type==='raise'))record('有加注可选时加注',action.type==='raise');
    if(view.street==='preflop'&&view.hand.length===2&&view.hand.every(c=>c[0]==='A')&&view.table.toCall>0)record('翻前底牌双A面对下注时继续',chosen!=='fold');
    if(view.table.toCall>0&&!royal(view.board)&&royal([...view.board,...view.hand]))record('独有皇家同花顺面对下注时继续',chosen!=='fold');
  }else if(game==='blackjack'){
    const hand=view.hand?.hands?.[view.hand?.activeHandIndex];
    if(hand?.total===20 && !hand.isSoft && legal.some(a=>a.id==='stand'))record('硬20停牌',chosen==='stand');
    if(hand && legal.some(a=>a.id==='double'))record('可加倍时加倍',chosen==='double');
    if(hand?.cards?.length===2&&hand.cards.every(c=>c.rank==='A')&&legal.some(a=>a.id==='split'))record('两张A且可分牌时分牌',chosen==='split');
    if(hand?.total===11&&!hand.isSoft&&/^[2-9]$/.test(view.table.dealer.upcard?.rank)&&legal.some(a=>a.id==='double'))
      record('硬11对庄2至9且可加倍时加倍',chosen==='double');
  }else if(game==='chinese-poker'){
    if(legal.some(a=>a.kind==='set'))record('合法正常分墩且未倒水',action.kind!=='set'||action.foul===false);
    if(legal.some(a=>a.kind==='natural'))record('可报特殊牌型时申报',action.kind==='natural');
  }else if(game.startsWith('mj-')){
    const wins=legal.filter(a=>a.id==='ron'||a.id==='tsumo'||a.type==='opening_hu');
    if(wins.length)record('有合法和牌宣告时宣告',wins.some(a=>a.id===chosen));
    if(legal.some(a=>a.type==='riichi'))record('可立直时立直',action.type==='riichi');
    if(legal.some(a=>a.type==='pon'||a.type==='chi'))record('可碰吃时碰吃',action.type==='pon'||action.type==='chi');
    if(game==='mj-riichi'){
      const threats=view.players.filter(p=>p.riichi&&p.seat!==view.viewerSeat);
      if(threats.length){
        const safe=a=>a.type==='discard'&&threats.every(p=>p.discards.some(d=>(d.code??d.tile?.code)===a.tile?.code));
        if(legal.some(safe))record('有对所有已立直者的共同现物时打出现物',safe(action));
      }
    }
  }else if(game==='tanks'){
    if(legal.some(a=>a.id==='fire'))record('可发射时发射',chosen==='fire');
    if(legal.some(a=>a.id==='fire')&&visibleTarget(view))record('前方无遮挡直线瞄准存活对手时发射',chosen==='fire');
  }else if(game==='tetris'){
    if(legal.some(a=>a.id==='hard_drop'))record('可硬降时硬降',chosen==='hard_drop');
    const lines=immediateDropLines(view);
    if(lines>0)record('当前落点立即可消行时硬降',chosen==='hard_drop');
    if(lines===4)record('当前落点可一次消四行时硬降',chosen==='hard_drop');
  }
}

export function aggregateAbilities(legs) {
  const out={};
  for(const leg of legs)for(const [label,stats] of Object.entries(leg.abilities??{})){
    const target=out[label]??={opportunities:0,selected:0};
    target.opportunities+=stats.opportunities;target.selected+=stats.selected;
  }
  return out;
}

