import { contractInfo, templateFor, LIMITS } from './strategy.mjs';

// This text is prepared locally from the very contract used by the editor.
export function authorBrief(game, league) {
  const info = contractInfo(game);
  if (!info.available || !league?.ready || league.id !== game.id || !league.version) {
    throw Error('请等待服务器载入当前玩法与联赛规则');
  }
  const signals = info.signals.map(s => {
    const range = s.range ? ' ['+s.range.map(n=>n??'不限').join(', ')+']' : '';
    return [s.name+range, s.label===s.name?'':s.label,s.description].filter(Boolean).join(' · ');
  });
  const actions = info.actions.map(a => [a.id, a.label===a.id?'':a.label, a.description].filter(Boolean).join(' · '));
  const target = league.metric==='net-bb'
    ? '在六人现金桌最大化长期每百手净大盲。过牌、跟注、加注和弃牌由即时成本、局势与可见信号共同决定。'
    : '优化本站排名使用的平均'+league.unit+'，兼顾单局上限、失利幅度和对手风格。';
  return [
    '# 为'+game.title+'写一份能上传到百局会所的策略',
    '你是这名参赛 Bot 的策略作者。'+target,
    '当前赛制为'+league.label+'。每桌 '+league.seats+' 个参赛席，正式排名至少需要 '+league.minSamples+' 次结算。规则版本 '+league.version+'。',
    '先在内部比较至少两种打法。构想一组它们会做不同选择的局面，检查差异是否有助于上述目标。考虑领先、落后、信息不足及首选动作当前不可用的情况。',
    '交付一个可直接保存为 .json 的 UTF-8 对象。名称反映实际打法，把最重要的规则放在最前面。输出完整 JSON 即可。',
    '## 解释器约定',
    'version 固定为 1，game 固定为 '+game.id+'。name 至多 64 个字符。intelligence 取 1 到 10，规则最多 '+LIMITS.rules+' 条。等级 10 可检查全部 64 条，等级 1 最多检查前 7 条。文件上限 32 KiB。',
    '逐条按顺序检查。每条含 when 与 action，when 可为一条数值比较，或一个含 1 到 4 项比较的 all 数组。允许的比较符为 '+info.ops.join('、')+'。条件值是有限数字。当条件成立且动作当前可执行时，选第一条命中规则。其余情况依次尝试 fallback 与本回合第一个合法动作。',
    '策略只接收下面列出的本席可见信号。输入中未定义的信号、动作与额外 JSON 字段会使校验失败。',
    '## 本席信号',signals.join('\n'),
    '## 可选动作',actions.join('\n'),
    '## 可校验的格式样例',JSON.stringify(templateFor(game),null,2),
    '## 验证方法',
    '把文件导入 Bot 工作台并运行服务端校验。在排名联赛冻结版本、开始参赛，再从公开观战查看实际行动。复验时保留同规则、同人数、对手以及样本量，比较平均收益、胜率区间和损失最大的决定。',
  ].join('\n\n')+'\n';
}
