import test from 'node:test';
import assert from 'node:assert/strict';
import { compileStrategy } from '../../src/bot-authoring/index.mjs';
import { chooseBotAction, parseBotProfile } from '../../src/platform/bot.mjs';

const catalog = {
  signals: ['blocked', 'distance'], actions: ['turn', 'move', 'wait'],
  signalLabels: { blocked: '前方阻挡', distance: '距离' },
  actionLabels: { turn: '转向', move: '移动', wait: '等待' },
};
const compile = (text, options = {}) => compileStrategy({ text, game: 'fixture', ...options }, catalog);
test('编译中文策略，将真实合法动作交给同一个决策器', () => {
  const { ready, profile } = compile('如果前方阻挡，则转向。\n当 距离 不低于 3 时就 移动；否则等待');
  assert.equal(ready, true);
  const choose = observations => chooseBotAction(profile, observations, catalog.actions.map(id => ({ id })));
  assert.equal(choose({ blocked: 1, distance: 7 }), 'turn');
  assert.equal(choose({ blocked: 0, distance: 3 }), 'move');
  assert.equal(choose({ blocked: 0, distance: 2 }), 'wait');
});
test('英文 ID 与数值运算符生成同一策略格式', () => {
  const draft = compile('if distance <= -1.5 then turn\nelse wait');
  assert.equal(draft.ready, true);
  assert.deepEqual(draft.profile.rules[0].when, { signal: 'distance', op: 'lte', value: -1.5 });
});
test('旧版中英文默认动作可带逗号', () => {
  for (const text of ['若前方阻挡，则转向；否则，等待','if blocked then turn; else, wait']) {
    const res=compile(text);
    assert.equal(res.ready,true);
    assert.equal(res.profile.fallback,'wait');
  }
});
test('一行中文战术可按优先级组合两个可见条件，文件与文本产生相同动作', () => {
  const schema = {
    game:'tanks',signals:['blocked','enemy','clear'],actions:['turn','fire','patrol'],
    signalLabels:{blocked:'前方阻挡',enemy:'可见对手',clear:'路径通畅'},actionLabels:{turn:'转向',fire:'发射',patrol:'巡逻'},
  };
  const draft = compileStrategy({game:'tanks',text:'前方阻挡则转向，可见对手且路径通畅则发射，否则巡逻'},schema);
  assert.equal(draft.ready,true);
  const profile = parseBotProfile(JSON.stringify(draft.profile),schema);
  for (const [obs,expected] of [
    [{blocked:1,enemy:1,clear:1},'turn'],[{enemy:1,clear:1},'fire'],[{enemy:1,clear:0},'patrol'],
    [{enemy:1},'patrol']
  ]) assert.equal(chooseBotAction(profile,obs,schema.actions),expected);
  const bad = {...draft.profile,rules:[{when:{all:Array(5).fill({signal:'enemy',op:'eq',value:1})},action:'fire'}]};
  assert.throws(()=>parseBotProfile(JSON.stringify(bad),schema));
});
test('标注行号，未知信号、模糊文本或动作均不生成可执行配置', () => {
  for (const text of ['保持灵活', '如果私牌则等待', '若前方阻挡则瞬移']) {
    const result = compile('否则等待\n' + text);
    assert.equal(result.ready, false);
    assert.equal(result.profile, null);
    assert.equal(result.diagnostics[0].line, 2);
  }
});
test('玩法可以为仍在白名单内的信号和动作提供自然语言别名', () => {
  const schema = {...catalog, signalAliases:{'前方有墙':'blocked'}, actionAliases:{'绕开':'turn','等待':'turn','隐身':'invisible'}};
  const input = {game:'fixture',text:'前方有墙则绕开，否则 wait'};
  assert.equal(compileStrategy(input,schema).profile.rules[0].action,'turn');
  assert.equal(compileStrategy({...input,text:'前方有墙则隐身，否则 wait'},schema).ready,false);
  assert.equal(compileStrategy({...input,text:'否则等待'},schema).ready,false);
});
test('文件与文本入口共享智能等级、动作数与资源限制', () => {
  for (const text of ['否则等待；默认转向', ('若前方阻挡则等待\n').repeat(65) + '否则等待', '中'.repeat(11000)]) {
    assert.equal(compile(text).ready, false);
  }
  assert.equal(compile('否则等待', { intelligence: 11 }).ready, false);
  assert.equal(compile('如果前方阻挡则转向').ready, false);
});
test('文字与文件导入均受权威玩法 ID 约束', () => {
  const input = { game: 'fixture', text: '否则等待' };
  const contract = { ...catalog, game: 'fixture' };
  const valid = compileStrategy(input, contract);
  assert.deepEqual(parseBotProfile(JSON.stringify(valid.profile), contract), valid.profile);
  assert.equal(compileStrategy({ ...input, game: 'wrong' }, contract).ready, false);
  assert.throws(() => parseBotProfile(JSON.stringify({ ...valid.profile, game: 'wrong' }), contract));
});
