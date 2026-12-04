import assert from 'node:assert/strict';
import {buildRiggedDeck} from '../../src/games/holdem/fixtures.mjs';
import {createFixedHandsRng} from '../../src/games/chinese-poker/fixtures.mjs';
import {createScriptedBagRng,GOLDEN_BAGS,GOLDEN_SINGLE_CLEAR_ACTIONS} from '../../src/games/tetris/fixtures.mjs';

const wants=(label,state,id)=>({label,state,expected:(_,chosen)=>chosen===id});

export function publicGameCases(game,adapter,fresh){
  const a=adapter;
  if(game==='holdem'){
    const deck=buildRiggedDeck({seats:2,dealer:0,holeCardsBySeat:[['As','Ks'],['4d','5h']],board:['Qs','Js','Ts','2d','3h']});
    let state=fresh(31,{deck,dealer:0});
    while(a.observe(state,0).street!=='river'){
      const seat=a.actors(state)[0],legal=a.legal(state,seat);
      const action=legal.find(l=>l.id==='check')??legal.find(l=>l.id==='call');
      assert.ok(action);state=a.apply(state,seat,action.id);
    }
    const opponent=a.actors(state)[0];assert.equal(opponent,1);
    const shove=a.legal(state,opponent).find(l=>l.allIn&&l.type==='raise');
    assert.ok(shove);state=a.apply(state,opponent,shove.id);
    assert.equal(a.actors(state)[0],0);
    assert.ok(a.legal(state,0).some(l=>l.id==='call'));
    return [wants('河牌独有皇家同花顺面对对手全下时跟注',state,'call')];
  }
  if(game==='blackjack'){
    const found=new Map();
    for(let i=0;i<2000&&found.size<3;i++){
      let state=fresh(1400+i);state=a.apply(state,0,'bet_min');
      if(a.outcome(state))continue;
      const view=a.observe(state,0),hand=view.hand?.hands[0],legal=a.legal(state,0);
      if(!hand||view.phase!=='playing')continue;
      const up=view.table.dealer.upcard.rank;
      const save=(label,id)=>{if(!found.has(label)&&legal.some(l=>l.id===id))found.set(label,wants(label,state,id));};
      if(hand.total===20&&!hand.isSoft)save('两张硬20停牌','stand');
      if(hand.total===11&&!hand.isSoft&&/^[2-9]$/.test(up))save('硬11对庄弱明牌加倍','double');
      if(hand.cards.length===2&&hand.cards.every(c=>c.rank==='A'))save('可分牌的双A分牌','split');
    }
    assert.equal(found.size,3);return [...found.values()];
  }
  if(game==='chinese-poker'){
    const hands=[['AS','2H','3D','4C','5S','6H','7D','8C','9S','TH','JD','QC','KS'],
      ['AC','2D','3H','4S','5C','6D','7H','8S','9C','TD','JH','QS','KC']];
    const state=a.create({seats:2,rng:createFixedHandsRng(hands)});
    assert.equal(a.observe(state,0).naturalOption.code,'DRAGON');
    return [wants('四花色分散的一条龙且允许特殊牌型时申报',state,'natural:DRAGON')];
  }
  if(game.startsWith('mj-')){
    for(let i=0;i<12;i++){
      let state=fresh(250+i);
      for(let step=0;step<350&&!a.outcome(state);step++){
        const seat=a.actors(state)[0],legal=a.legal(state,seat);
        const wins=legal.filter(l=>l.id==='tsumo'||l.id==='ron');
        if(wins.length)return [{label:'公共种子可合法宣告和牌时选择和牌',state,expected:(_,id)=>wins.some(w=>w.id===id)}];
        state=a.apply(state,seat,a.bot(a.observe(state,seat),legal,5));
      }
    }
    throw Error('Public Mahjong fixture did not reach a legal win for '+game);
  }
  if(game==='tanks'){
    const state=fresh(192,{spawns:[{x:2,y:5,dir:'E'},{x:3,y:5,dir:'E',hp:1},{x:1,y:1,dir:'E'},{x:11,y:11,dir:'W'}]});
    assert.equal(a.actors(state)[0],0);assert.ok(a.legal(state,0).some(l=>l.id==='fire'));
    return [wants('前方相邻一耐久敌车时开火',state,'fire')];
  }
  if(game==='tetris'){
    let state=a.create({seats:1,rng:createScriptedBagRng(GOLDEN_BAGS.singleLineClear),options:{mode:'classic',maxPieces:14}});
    for(const id of GOLDEN_SINGLE_CLEAR_ACTIONS.slice(0,-1))state=a.apply(state,0,id);
    assert.equal(a.observe(a.apply(state,0,'hard_drop'),0).player.lines,1);
    return [wants('第四块位于完整消行落点时立即硬降',state,'hard_drop')];
  }
  return [];
}

