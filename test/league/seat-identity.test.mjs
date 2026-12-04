import assert from 'node:assert/strict';
import test from 'node:test';
import {displaySeat,seatName} from '../../public/js/models/common.mjs';
import {rankedSnapshot} from '../../public/js/models/ranked-seats.mjs';

test('ranked frames keep frozen display identities, their own turn, and the original action coordinates',()=>{
  const names=[{kind:'human',name:'写着 0号位 的昵称'},{kind:'model',name:'冠军'}];
  const live={mode:'pve',humanSeat:0,turn:1,seats:2,legal:[{id:'choose:0'}],
    view:{turn:1,message:'座位 1：轮到1号位，剩余 10 张'}};
  const display=rankedSnapshot(live,names);
  assert.equal(display.view.message,'座位 2：轮到2号位，剩余 10 张');
  assert.equal(displaySeat(display,0),1);
  assert.equal(seatName(display,0,'Bot 0'),names[0].name);
  assert.equal(display.legal[0].id,'choose:0');
  const replay=rankedSnapshot({...live,outcome:{reason:'1号位获胜'}},names,{frame:{turn:0,seat:null}});
  assert.equal(replay.turn,0);
  assert.equal(replay.humanSeat,null);
  assert.equal(replay.outcome,null);
  assert.deepEqual(replay.legal,[]);
  assert.equal(displaySeat(live,0),1);
  assert.equal(seatName(live,0),'你');
  assert.equal(seatName(live,1,'旧玩家昵称'),'旧玩家昵称');
});
