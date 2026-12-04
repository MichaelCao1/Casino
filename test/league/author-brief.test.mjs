import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp,rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { authorBrief } from '../../public/js/author-brief.mjs';
import { loadCatalog } from '../../src/server/catalog.mjs';
import { leagueRules } from '../../src/league/metrics.mjs';
import { parseBotProfile } from '../../src/platform/bot.mjs';

test('十五款给 AI 的提示词采用实际合约、报名人数、排名单位与可上传的样例',async()=>{
  const archiveDirectory=await mkdtemp(join(tmpdir(),'arena-author-contract-'));
  try {
    const catalog=await loadCatalog(fileURLToPath(new URL('../../src/games/',import.meta.url)),{archiveDirectory});
    assert.equal(catalog.games.length,15);
    for(const game of catalog.games) {
      const rules={...leagueRules(game.id),id:game.id,ready:game.ready,version:game.version};
      const text=authorBrief(game,rules);
      assert.ok(text.includes(game.version) && text.includes(rules.label));
      assert.ok(text.includes('至少需要 '+rules.minSamples+' 次结算'));
      const sample=text.split('## 可校验的格式样例\n\n')[1].split('\n\n## 验证方法')[0];
      assert.equal(parseBotProfile(sample,{game:game.id,...game.botContract}).game,game.id);
      for(const id of [...game.botContract.actions,...game.botContract.signals]) assert.ok(text.includes(id));
    }
    assert.throws(()=>authorBrief(null,null),/等待服务器/);
  } finally { await rm(archiveDirectory,{recursive:true,force:true}); }
});
