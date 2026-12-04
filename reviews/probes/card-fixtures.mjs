import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import test from 'node:test';

const [game, gameRoot, eventsRoot, serverRoot] = process.argv.slice(2);
const load = (root, file) => import(pathToFileURL(resolve(root, file)));
const { default: adapter } = await load(gameRoot, 'src/games/' + game + '/index.mjs');
const events = await load(eventsRoot, 'src/events/index.mjs');
const { openRandom } = await load(serverRoot, 'src/server/random.mjs');
const { chooseBotAction } = await load(serverRoot, 'src/platform/bot.mjs');
const rng = key => openRandom('23'.repeat(32), { game, key }).rng;

if (game === 'blackjack') {
  const tournament = events.startTournament(events.createTournament({game, capacity: 2, rounds: 2, startingStack: 120}));
  const fixture = events.prepareFixture(tournament);
  const request = events.matchRequest(fixture);
  let state = adapter.create({ ...request, rng: rng(1) });
  const starting = state.players.map(player => player.startingChips);
  let steps = 0;
  while (!adapter.outcome(state) && steps++ < 500) {
    const seat = adapter.actors(state)[0], legal = adapter.legal(state, seat);
    const id = legal.find(action => ['bet_min', 'stand'].includes(action.id))?.id ?? legal[0].id;
    state = adapter.apply(state, seat, id);
  }
  const result = adapter.outcome(state);
  assert.ok(result);
  const settled = events.settleFixture(fixture, { fixtureId: fixture.pending.id, matchId: 'one', outcome: result });
  console.log(JSON.stringify({game, options: request.options, starting, handsPlayed: result.handsPlayed,
    ending: result.scores, net: result.netProfits, standings: settled.players.map(p => p.stack), steps}));
  test('one fixture consumes one hand and starts with the entrants’ previous stacks', () => {
    assert.equal(result.handsPlayed, 1);
    assert.deepEqual(starting, [120, 120]);
  });
  test('after settlement, player balances equal authoritative ending chips', () => {
    assert.deepEqual(settled.players.map(p => p.stack), result.scores);
    const next = events.matchRequest(events.prepareFixture(settled));
    const before = adapter.create({ ...next, rng: rng(2) });
    assert.deepEqual(before.players.map(p => p.startingChips), [...result.scores].reverse());
  });
}

if (game === 'chinese-poker') {
  let tournament = events.startTournament(events.createTournament({game, capacity: 4, rounds: 3}));
  const cumulative = [0, 0, 0, 0];
  let customHands = 0, isolationChecks = 0;
  let aliasObservation;
  for (let round = 1; round <= 3; round++) {
    tournament = events.prepareFixture(tournament);
    const request = events.matchRequest(tournament);
    let state = adapter.create({ ...request, rng: rng(round) });
    assert.equal(new Set(state.hands.flat()).size, 52);
    for (const seat of [2, 0, 3, 1]) {
      const legal = adapter.legal(state, seat);
      const view = adapter.observe(state, seat);
      assert.deepEqual([...view.handIds].sort(), [...state.hands[seat]].sort());
      for (const viewer of [null, 0, 1, 2, 3]) {
        const json = JSON.stringify(adapter.observe(state, viewer));
        for (let hidden = 0; hidden < 4; hidden++) if (hidden !== viewer) {
          for (const card of state.hands[hidden]) {
            assert.ok(!json.includes(JSON.stringify(card)), 'foreign physical card visible before showdown');
            isolationChecks++;
          }
        }
      }
      const options = new Set(legal.map(action => action.id));
      const inputRng = rng(round * 10 + seat);
      let custom, input;
      for (let i = 0; i < 2000 && !custom; i++) {
        const ids = inputRng.shuffle(view.handIds);
        input = { front: ids.slice(0, 3), middle: ids.slice(3, 8), back: ids.slice(8) };
        const act = adapter.resolveAction(state, seat, input);
        if (!act.foul && !options.has(act.id)) custom = act;
      }
      assert.ok(custom);
      assert.throws(() => adapter.resolveAction(state, seat, { ...input, front: [input.front[0], input.front[0], input.front[2]] }));
      assert.throws(() => adapter.resolveAction(state, seat, { ...input, front: [state.hands[(seat+1)%4][0], ...input.front.slice(1)] }));
      if (!aliasObservation) {
        const target = adapter.botContract.actions.find(alias =>
          !legal[0].tags?.includes(alias) && legal.some(action => action.tags?.includes(alias)));
        if (target) {
          const chosen = chooseBotAction({ intelligence: 10, rules: [], fallback: target }, {}, legal);
          aliasObservation = { target, chosen, tags: legal.find(a => a.id === chosen)?.tags };
        }
      }
      state = adapter.apply(state, seat, custom.id);
      customHands++;
    }
    const result = adapter.outcome(state);
    assert.equal(result.scores.reduce((a,b) => a+b, 0), 0);
    tournament.pending.seats.forEach((entrant, local) => { cumulative[entrant] += result.scores[local]; });
    const settlement = { fixtureId: tournament.pending.id, matchId: 'round-' + round, outcome: result };
    tournament = events.settleFixture(tournament, settlement);
    assert.deepEqual(events.settleFixture(tournament, settlement), tournament);
    assert.deepEqual(tournament.players.map(p => p.score), cumulative);
  }
  console.log(JSON.stringify({game, customHands, isolationChecks, cumulative, aliasObservation}));
  test('twelve nonpreset hands, seat privacy, three rotated rounds and retry yield exact sums', () => {
    assert.equal(customHands, 12);
    assert.equal(tournament.status, 'finished');
  });
  test('a documented strategy alias selects a matching eligible arrangement', () => {
    assert.ok(aliasObservation);
    assert.ok(aliasObservation.tags.includes(aliasObservation.target), JSON.stringify(aliasObservation));
  });
}
