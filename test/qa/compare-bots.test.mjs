import test from 'node:test';
import assert from 'node:assert/strict';
import { compareBots } from '../../scripts/compare-bots.mjs';

test('相同策略在同一随机开局换先后各打一场，战绩不因席位偏置而获利', async () => {
  const run = () => compareBots('gomoku','@2','@2',1,'fixture');
  const first = await run();
  assert.equal(first.meanAPoints,0.5);
  assert.deepEqual(first.rows[0].legs.map(l => l.aSeat),[0,1]);
  assert(first.rows[0].legs.every(l => l.steps > 0));
  assert.deepEqual(await run(), first);
});
