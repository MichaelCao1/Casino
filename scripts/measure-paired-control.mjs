// Check how much card variation appears when two identical policies are compared.
import { compareBots } from './compare-bots.mjs';

const trials=16, pairs=4, groups=[];
let engine;
for (let trial=0;trial<trials;trial++) {
  const sample=side=>compareBots('holdem','@2','@2',pairs,`holdem-control-v1/${trial}/${side}`);
  const left=await sample('left'), right=await sample('right');
  engine=left.engine;
  const paired=left.meanAPoints;
  const independent=left.rows.reduce((sum,row,i)=>
    sum+row.legs[0].aPoints+right.rows[i].legs[1].aPoints,0)/(2*pairs);
  groups.push({trial:trial+1,paired,independent});
}
function stats(key) {
  const averages=groups.map(row=>row[key]);
  return {
    mean:averages.reduce((sum,x)=>sum+x,0)/trials,
    rootMeanSquaredError:Math.sqrt(averages.reduce((sum,x)=>sum+(x-0.5)**2,0)/trials),
    min:Math.min(...averages), max:Math.max(...averages),
  };
}
console.log(JSON.stringify({
  game:'holdem',engine,policies:['@2','@2'],trials,handsPerEstimate:2*pairs,
  expectedPoints:0.5,paired:stats('paired'),independent:stats('independent'),groups,
},null,2));
