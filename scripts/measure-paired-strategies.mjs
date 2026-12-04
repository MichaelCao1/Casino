import { createHash } from 'node:crypto';
import { compareBots } from './compare-bots.mjs';
import { openRandom } from '../src/server/random.mjs';

const policies = ['@2', '@8'];
const pairs = 100;
const draws = 5000;
const protocol = 'holdem-unequal-pairs-v1';
const play = side => compareBots('holdem', ...policies, pairs, protocol + '/' + side);
const left = await play('left');
const right = await play('right');
const rows = left.rows.map((pair, i) => ({
  pair: i + 1,
  sameDeal: pair.aMeanPoints,
  independentDeals: (pair.legs[0].aPoints + right.rows[i].legs[1].aPoints) / 2,
}));
const mean = values => values.reduce((a, b) => a + b, 0) / values.length;
const averages = { sameDeal: [], independentDeals: [] };
const seed = createHash('sha256').update(protocol + '/resample').digest('hex');
const { rng } = openRandom(seed, { purpose: 'bootstrap-groups', groups: pairs });
for (let i = 0; i < draws; i++) {
  let sameDeal = 0;
  let independentDeals = 0;
  for (let j = 0; j < pairs; j++) {
    const row = rows[rng.int(pairs)];
    sameDeal += row.sameDeal;
    independentDeals += row.independentDeals;
  }
  averages.sameDeal.push(sameDeal / pairs);
  averages.independentDeals.push(independentDeals / pairs);
}
function summarize(key) {
  const sampled = averages[key].sort((a, b) => a - b);
  const quantile = p => sampled[Math.floor((draws - 1) * p)];
  const interval = [quantile(0.025), quantile(0.975)];
  return { mean: mean(rows.map(r => r[key])), interval, width: interval[1] - interval[0] };
}
const sameDeal = summarize('sameDeal');
const independentDeals = summarize('independentDeals');
console.log(JSON.stringify({
  protocol, engine: left.engine, policies, pairs, draws, handsPerMethod: 2 * pairs,
  sameDeal, independentDeals,
  widthReduction: independentDeals.width ? 1 - sameDeal.width / independentDeals.width : null,
  rows,
}, null, 2));
