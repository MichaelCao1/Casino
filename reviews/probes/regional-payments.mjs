import assert from 'node:assert/strict';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';

const [guangdong,hunan]=process.argv.slice(2);
const load=(dir,path)=>import(pathToFileURL(resolve(dir,path)));
const gd=await load(guangdong,'src/games/mj-guangdong/scoring.mjs');
const {MELD_TYPE}=await load(guangdong,'src/games/mahjong-core/index.mjs');
const hn=await load(hunan,'src/games/mj-hunan/rules.mjs');
let settlements=0,kongs=0,birds=0;
for(let seat=0;seat<4;seat++)for(let from=0;from<4;from++){
  if(seat===from)continue;
  for(const unit of [1,2,8,56,128]){
    for(const kind of ['ron','tsumo','rob_kong','open_bloom']){
      const deltas=[0,0,0,0];
      if(kind==='tsumo')for(let i=0;i<4;i++)deltas[i]=i===seat?3*unit:-unit;
      else{deltas[seat]=unit*(kind==='ron'?2:3);deltas[from]=-deltas[seat];}
      const mode=kind==='open_bloom'?'tsumo':kind;
      const expected={ok:true,unitStake:unit,rawFan:3,cappedFan:3,fanBreakdown:[],fans:[],fanSummary:'固定验算'};
      const actual=gd.calculateGuangdongSettlement({winners:[{seat,winTile:{code:'3m'},isAfterKongDraw:kind==='open_bloom',
        validationDetails:expected}],winType:mode,fromSeat:from,winTile:{code:'3m'},
        variantState:{lastKong:{seat,kongType:MELD_TYPE.OPEN_KONG,fromSeat:from}}});
      assert.deepEqual(actual.scoreDeltas,deltas);
      settlements++;
    }
    for(const [type,pay] of [[MELD_TYPE.OPEN_KONG,3],[MELD_TYPE.ADDED_KONG,1],[MELD_TYPE.CONCEALED_KONG,2]]){
      const deltas=[0,0,0,0];
      if(type===MELD_TYPE.OPEN_KONG){deltas[from]=-pay*unit;deltas[seat]=pay*unit;}
      else for(let i=0;i<4;i++)deltas[i]=i===seat?3*pay*unit:-pay*unit;
      assert.deepEqual(gd.calculateKongScoreDeltas({seat,fromSeat:from,kongType:type,config:{baseUnit:unit,kongScoreEnabled:true}}),deltas);
      kongs++;
    }
  }
}
for(let dealer=0;dealer<4;dealer++)for(let winner=0;winner<4;winner++){
  for(let rank=1;rank<=10;rank++){
    const tile={code:rank===10?'7z':rank+'m',rank:rank===10?7:rank};
    for(const mode of ['159','seat_mod4']){
      const observed=hn.evaluateBirds([tile],{birdCount:4,birdMode:mode},dealer,winner);
      const expected=mode==='159'?[1,5,9,10].includes(rank):
        (rank===10?dealer:(dealer+rank-1)%4)===winner;
      assert.equal(observed.actualBirdCount,1);
      assert.equal(observed.hitCount,Number(expected));
      birds++;
    }
  }
}
console.log(JSON.stringify({guangdongPayments:settlements,guangdongKongs:kongs,hunanBirds:birds}));
