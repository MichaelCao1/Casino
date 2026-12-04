import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import gomoku, { formatActionId, formatCoord } from '../src/games/gomoku/index.mjs';
import { assessDecision } from '../src/events/analysis.mjs';
import { loadCatalog } from '../src/server/catalog.mjs';

const archive = new URL('../public/examples/gomoku-cup.json', import.meta.url);
const gamesRoot = fileURLToPath(new URL('../src/games/', import.meta.url));
const searchBudget = 128;
const continuationLevel = 5;

export function publicBoard(view) {
  return view.board.flat().map(v => v === null ? '.' : view.colors[v] === 'black' ? 'B' : 'W').join('');
}

export async function loadStudy() {
  const content = await readFile(archive, 'utf8');
  const entry = (await loadCatalog(gamesRoot)).get('gomoku');
  return { cup: JSON.parse(content), version: entry.row.version,
    archiveHash: createHash('sha256').update(content.trimEnd()).digest('hex') };
}

export function studyRound(cup, version, round) {
  assert.equal(cup.game, 'gomoku', '只接受五子棋公开棋谱');
  assert.equal(cup.perspective, 'public-spectator');
  assert.equal(version, cup.engineVersion, '引擎版本不匹配');
  const match = cup.matches.find(m => m.round === round);
  assert.ok(match && match.frames.length >= 2 && match.outcome, '需要已完结的赛事子局');
  assert.deepEqual([...match.colors].sort(), ['black','white']);
  let state = gomoku.create({ seats: 2, options: { firstSeat: match.colors.indexOf('black') } });
  const positions = [state], decisions = [];
  for (const [i, frame] of match.frames.entries()) {
    assert.equal(frame.sequence, i);
    if (i > 0) {
      const seat = gomoku.actors(state)[0];
      const { id: action } = gomoku.resolveAction(state, seat, formatActionId(...frame.last));
      const decision = assessDecision({ adapter: gomoku, view: gomoku.observe(state, seat), legal: gomoku.legal(state, seat),
        action, seat, sequence: i, matchId: match.matchId, budget: searchBudget });
      assert.ok(Number.isFinite(decision.loss), '损失榜缺少估值');
      decisions.push(decision);
      state = gomoku.apply(state, seat, action);
      positions.push(state);
    }
    const view = gomoku.observe(state, null);
    assert.equal(publicBoard(view), frame.board, '原引擎与公开棋谱的局面不一致');
    assert.deepEqual(view.winningLine?.map(p => [p.row, p.col]), frame.line);
  }
  assert.deepEqual(gomoku.outcome(state), match.outcome, '原棋谱没有可验证的终局');
  const ranking = [...decisions].sort((a,b) => b.loss - a.loss || a.sequence - b.sequence);
  return { match, decisions, ranking, positions, version };
}

function playLine(start, first, follow) {
  let state = start;
  const frames = [];
  for (let i = 0; i <= follow && !gomoku.outcome(state); i++) {
    const seat = gomoku.actors(state)[0];
    const action = i === 0 ? first : gomoku.bot(gomoku.observe(state, seat), gomoku.legal(state, seat), continuationLevel);
    const { id, coord } = gomoku.resolveAction(state, seat, action);
    state = gomoku.apply(state, seat, id);
    const view = gomoku.observe(state, null);
    frames.push({ sequence: view.moveCount, seat, action: id, coord, board: publicBoard(view), outcome: view.outcome });
  }
  return frames;
}

export function variation(study, sequence, alternative, follow = 4) {
  assert.ok(Number.isInteger(sequence) && sequence >= 1 && sequence <= study.decisions.length, '手数超出棋谱');
  assert.ok(Number.isInteger(follow) && follow >= 1 && follow <= 8, '后续手数范围为 1 到 8');
  const decision = study.decisions[sequence - 1], start = study.positions[sequence - 1];
  const chosen = alternative ?? decision.alternatives.find(a => a.id !== decision.action).id;
  const legal = gomoku.resolveAction(start, decision.seat, chosen);
  assert.notEqual(legal.id, decision.action, '变招必须不同于实战落子');
  const played = playLine(start, decision.action, follow);
  assert.equal(played[0].board, study.match.frames[sequence].board);
  return { game: 'gomoku', engineVersion: study.version, matchId: study.match.matchId, round: study.match.round,
    sequence, seat: decision.seat, startFrame: sequence - 1, before: publicBoard(gomoku.observe(start, null)),
    metric: decision.metric, calibrated: decision.calibrated, estimator: decision.estimator, budget: searchBudget,
    playedValue: decision.selectedValue, alternativeValue: decision.alternatives.find(a => a.id === legal.id).value,
    continuationLevel, follow, played, alternative: playLine(start, legal.id, follow) };
}

export function portableStudy(cup, version, archiveHash) {
  const steps = frames => frames.map(({ action, coord, seat, outcome }) => ({ action, coord, seat, ...(outcome ? { result: outcome.reason } : {}) }));
  return { version: 1, game: 'gomoku', tournamentId: cup.tournamentId, engineVersion: version, archiveHash,
    searchBudget, continuationLevel, follow: 4, rounds: cup.matches.map(match => {
      const study = studyRound(cup, version, match.round);
      return { matchId: match.matchId, decisions: study.ranking.map(d => {
        const line = variation(study, d.sequence);
        return { sequence: d.sequence, seat: d.seat, loss: d.loss, playedValue: line.playedValue,
          alternativeValue: line.alternativeValue, played: steps(line.played), alternative: steps(line.alternative) };
      }) };
    }) };
}

function coordinate(input) {
  const match = /^([A-O])(1[0-5]|[1-9])$/i.exec(input ?? '');
  return match ? formatActionId(15 - Number(match[2]), match[1].toUpperCase().charCodeAt(0) - 65) : input;
}

function printLines(result) {
  console.log('第 %d 轮，第 %d 手；行动前公开帧 %d，落子席 %d', result.round, result.sequence, result.startFrame, result.seat);
  const summaries = [['实战首手', result.played, result.playedValue], ['替代首手', result.alternative, result.alternativeValue]];
  for (const [label, line, value] of summaries) {
    console.log('%s %s · 估值 %s · %s', label, line[0].coord, value, line.map(f => f.coord).join(' → '));
    console.log(line.at(-1).outcome?.reason ?? '到达推演手数上限');
  }
  console.log('两线均在首手后使用同等级内置 Bot。估值为未校准引擎分。\n    实战首手后续演        替代首手后续演');
  console.log('    ABCDEFGHIJKLMNO        ABCDEFGHIJKLMNO');
  for (let r = 0; r < 15; r++) {
    console.log('%s  %s        %s', String(15-r).padStart(2), ...summaries.map(([,line]) => line.at(-1).board.slice(r*15, r*15+15)));
  }
  console.log('B 黑子，W 白子，. 空点。');
}

async function main() {
  const { values } = parseArgs({ options: { round: { type: 'string' }, move: { type: 'string' },
    alternative: { type: 'string' }, follow: { type: 'string' }, list: { type: 'boolean' }, json: { type: 'boolean' },
    export: { type: 'boolean' } } });
  const { cup, version, archiveHash } = await loadStudy();
  if (values.export) {
    await writeFile(new URL('../public/examples/gomoku-variations.json', import.meta.url),
      JSON.stringify(portableStudy(cup, version, archiveHash)) + '\n');
    return;
  }
  const study = studyRound(cup, version, Number(values.round ?? 1));
  if (values.list) {
    for (const d of study.ranking) {
      const [r,c] = study.match.frames[d.sequence].last;
      console.log('第 %d 手 · %d 号席 · 实选 %s · 估值差 %s', d.sequence, d.seat, formatCoord(r,c), d.loss.toFixed(4));
    }
    return;
  }
  const result = variation(study, Number(values.move ?? study.ranking[0].sequence), coordinate(values.alternative), Number(values.follow ?? 4));
  if (values.json) console.log(JSON.stringify(result, null, 2)); else printLines(result);
}

if (process.argv[1] && resolve(process.argv[1]) === import.meta.filename) {
  main().catch(error => { console.error(error.message); process.exitCode = 1; });
}
