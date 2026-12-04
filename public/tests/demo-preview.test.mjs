// 静态演示引擎回归测试：覆盖十三水渲染数据结构、锦标赛全链路、联赛演示数据、围棋/五子棋空盘开局。
import test from 'node:test';
import assert from 'node:assert/strict';
import { createDemoApi } from '../js/demo-preview.mjs';
import { normalizeChinesePoker } from '../js/render/chinese-poker.mjs';

test('十三水静态演示快照满足渲染器数据契约并可完成摆牌结算', async () => {
  const api = createDemoApi();
  const snap = await api.createMatch({ game: 'chinese-poker', seats: 4, mode: 'pve' });
  const m = normalizeChinesePoker(snap.view, snap, snap.legal);
  assert.equal(m.handIds.length, 13);
  assert.equal(m.editable, true);
  assert.equal(m.players.length, 4);
  assert.equal(m.players.filter((p) => !p.isSelf && p.cardBacks === 13).length, 3);
  assert.ok(m.presets.length >= 2);
  const settled = await api.act(snap.id, snap.token, { action: m.presets[0].id });
  assert.ok(settled.outcome);
  const m2 = normalizeChinesePoker(settled.view, settled, settled.legal);
  assert.equal(m2.settled, true);
  assert.equal(m2.players.every((p) => p.arrangement), true);
});

test('德州锦标赛静态演示支持创建、入座、结算与下一手', async () => {
  const api = createDemoApi();
  const t = await api.createTournament({
    game: 'holdem',
    capacity: 6,
    mode: 'pve',
    startingStack: 1000,
    handsPerLevel: 5,
    entrants: [
      { name: '你', human: true },
      { name: 'Bot 2' },
      { name: 'Bot 3' },
      { name: 'Bot 4' },
      { name: 'Bot 5' },
      { name: 'Bot 6' },
    ],
  });
  assert.equal(t.format, 'freezeout');
  const fetched = await api.tournament(t.id, t.token);
  assert.equal(fetched.id, t.id);
  const first = await api.nextFixture(t.id, t.token);
  assert.ok(first.pending?.matchId);
  assert.ok(first.pending?.matchToken);
  assert.equal(first.pending.options.smallBlind, 5);
  const snap = await api.getMatch(first.pending.matchId, first.pending.matchToken);
  assert.equal(snap.game, 'holdem');
  const settled = await api.settleFixture(t.id, t.token, { fixtureId: first.pending.id, matchId: first.pending.matchId });
  assert.equal(settled.completed, 1);
  assert.equal(settled.pending, null);
  const rep = await api.tournamentReplay(t.id, t.token);
  assert.equal(rep.events.length, 1);
});

test('排名联赛静态演示返回玩法、榜单与近期战绩', async () => {
  const api = createDemoApi();
  const { games } = await api.league('games');
  assert.ok(games.length >= 2);
  const board = await api.league('boards/holdem?group=version');
  assert.ok(board.entries.length >= 4);
  assert.ok(board.versions.length >= 1);
  const hist = await api.league('boards/holdem/history?entrant=' + encodeURIComponent(board.entries[0].id));
  assert.ok(hist.records.length >= 1);
});

test('围棋与五子棋静态演示均从空棋盘黑方先手开始', async () => {
  const api = createDemoApi();
  for (const game of ['go', 'gomoku']) {
    const snap = await api.createMatch({ game, seats: 2, mode: 'pve' });
    assert.equal(snap.view.lastMove, null);
    assert.equal(snap.view.moveCount, 0);
    assert.equal(snap.view.board.flat().every((x) => x === 0), true);
  }
});
