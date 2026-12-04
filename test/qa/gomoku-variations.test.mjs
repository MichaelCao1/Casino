import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import gomoku from '../../src/games/gomoku/index.mjs';
import { loadStudy, publicBoard, portableStudy, studyRound, variation } from '../../scripts/study-gomoku-variations.mjs';

const { cup, version, archiveHash } = await loadStudy();
const source = JSON.stringify(cup);
const first = studyRound(cup,version,1);

test('only compatible completed public Gomoku records enter the study', () => {
  for (const game of ['holdem','mj-riichi','chinese-poker','blackjack','xiangqi']) {
    assert.throws(() => studyRound({...cup,game},version,1), /只接受五子棋/);
  }
  assert.throws(() => studyRound({...cup,perspective:'developer-seat'},version,1));
  assert.throws(() => studyRound(cup,'another-engine',1), /版本不匹配/);
  const bad = structuredClone(cup);
  bad.matches[0].frames.pop();
  assert.throws(() => studyRound(bad,version,1), /没有可验证的终局/);
  bad.matches[0].frames[1].board = '.'.repeat(225);
  assert.throws(() => studyRound(bad,version,1), /局面不一致/);
});

test('branches use one original position and legal moves; short terminal lines stop immediately', () => {
  let stopped = 0;
  for (const match of cup.matches) {
    const study = studyRound(cup,version,match.round);
    for (const decision of study.decisions) {
      const seq = decision.sequence, result = variation(study,seq);
      assert.deepEqual(variation(study,seq),result);
      assert.equal(result.before, match.frames[seq-1].board);
      assert.equal(result.played[0].board,match.frames[seq].board);
      assert.notEqual(result.played[0].action,result.alternative[0].action);
      for (const branch of [result.played,result.alternative]) {
        let state = study.positions[seq-1];
        for (const step of branch) {
          assert.deepEqual(gomoku.actors(state),[step.seat]);
          const action = gomoku.legal(state,step.seat).find(a => a.id === step.action);
          assert.equal(action.coord,step.coord);
          state = gomoku.apply(state,step.seat,action.id);
          assert.equal(publicBoard(gomoku.observe(state,null)),step.board);
          assert.deepEqual(gomoku.outcome(state),step.outcome);
        }
        if (branch.length < result.follow+1) {
          assert.ok(gomoku.outcome(state)); stopped++;
        }
      }
    }
  }
  assert.ok(stopped>0);
  assert.equal(JSON.stringify(cup),source);
});

test('custom alternatives are validated for the selected decision and input ranges', () => {
  const d = first.ranking[0];
  const other = d.alternatives.find(x => x.id !== d.action && x.id !== d.best);
  const custom = variation(first,d.sequence,other.id,2);
  assert.equal(custom.alternative[0].action,other.id);
  assert.equal(custom.alternativeValue,other.value);
  assert.throws(() => variation(first,d.sequence,d.action));
  assert.throws(() => variation(first,d.sequence,'r7c7'), /已有棋子/);
  assert.throws(() => variation(first,0)); assert.throws(() => variation(first,10));
  assert.throws(() => variation(first,d.sequence,undefined,9));
  assert.equal(JSON.stringify(cup),source);
});

test('published compact variations reproduce from the checked archive and engine', async () => {
  const exportFile = new URL('../../public/examples/gomoku-variations.json',import.meta.url);
  const actual = JSON.parse(await readFile(exportFile,'utf8'));
  assert.deepEqual(actual,portableStudy(cup,version,archiveHash));
  assert.equal(actual.rounds.flatMap(s => s.decisions).length,28);
  assert.equal(JSON.stringify(cup),source);
});

test('event-list and stepping timing reports contain the same locations and balanced paired trials', async () => {
  const dir = new URL('../../examples/studies/',import.meta.url);
  const median = list => {
    const values = list.slice().sort((a,b) => a-b);
    return (values[17]+values[18])/2;
  };
  let targets;
  for (const [file,baseline] of [['gomoku-list-navigation.json','eventList'],['gomoku-navigation.json','manual']]) {
    const report = JSON.parse(await readFile(new URL(file,dir),'utf8'));
    const actual = report.samples.map(row => [row.archivedMatch,row.targetFrame,row.seat]);
    if (targets) assert.deepEqual(actual,targets); else targets = actual;
    assert.equal(report.archiveHash,archiveHash);
    assert.equal(report.samples.length,6);
    for (const sample of report.samples) {
      assert.equal(sample.trials.length,6);
      assert.equal(sample.trials.filter(t => t.first === 'rank').length,3);
      assert.equal(sample.trials.filter(t => t.first === baseline).length,3);
      assert.equal(sample.rankClicks,1);
      assert.equal(sample[baseline+'Clicks'],baseline === 'eventList' ? 1 : sample.targetFrame);
    }
    const trials = report.samples.flatMap(s => s.trials);
    assert.ok(trials.every(t => t.rank>0 && t[baseline]>0));
    const rank = median(trials.map(t => t.rank)), base = median(trials.map(t => t[baseline]));
    assert.equal(report.rankMedianMs,Number(rank.toFixed(2)));
    assert.equal(report[baseline+'MedianMs'],Number(base.toFixed(2)));
    const change = 1-rank/base;
    assert.equal(report.reduction,Number(change.toFixed(4)));
    assert.equal(report.meetsTimingTarget,change>=0.3);
  }
});
