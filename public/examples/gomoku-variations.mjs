import { render } from '../js/render/intersection.mjs';

const get = id => document.getElementById(id);
async function content(path) {
  const response = await fetch(path);
  if (!response.ok) throw Error('无法取回公开棋谱');
  return response.text();
}

try {
  const [original, studyText] = await Promise.all([content('./gomoku-cup.json'), content('./gomoku-variations.json')]);
  const cup = JSON.parse(original), study = JSON.parse(studyText);
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(original.trimEnd()));
  const digest = Array.from(new Uint8Array(hash), b => b.toString(16).padStart(2,'0')).join('');
  if (digest !== study.archiveHash || cup.game !== 'gomoku' || cup.perspective !== 'public-spectator' ||
      study.engineVersion !== cup.engineVersion || study.tournamentId !== cup.tournamentId) throw Error('棋谱与变招来源不一致');
  const names = new Map(cup.standings.map(p => [p.id, p.name]));
  const round = get('round'), slider = get('ply');
  const initial = new URLSearchParams(location.search);
  let game, decision;
  for (const match of cup.matches) round.add(new Option('第 ' + match.round + ' 轮 · ' +
    match.participants.map(id => names.get(id)).join(' 对 '), String(match.round)));

  function draw() {
    const originalFrame = game.frames[decision.sequence - 1], step = Number(slider.value);
    const address = new URL(location.href);
    address.search = new URLSearchParams({ match: game.matchId, move: String(decision.sequence), ply: String(step) });
    history.replaceState(null, '', address);
    get('position').textContent = step ? '自分支起点起第 ' + step + ' 手' : '行动前 · 两线共同起点';
    for (const branch of ['played', 'alternative']) {
      const moves = decision[branch].slice(0, step);
      const board = Array.from({length: 15}, (_, i) => [...originalFrame.board.slice(i*15, i*15+15)].map(x => x === '.' ? null : x));
      let lastMove = originalFrame.last;
      for (const move of moves) {
        const [,r,c] = /^r(\d+)c(\d+)$/.exec(move.action);
        lastMove = [Number(r),Number(c)];
        board[r][c] = game.colors[move.seat] === 'black' ? 'B' : 'W';
      }
      const view = {board,lastMove};
      render(get(branch), { game: 'gomoku', view, snapshot: { view, mode:'bots', humanSeat:null }, legal:[], state:{}, interactive:false, busy:false });
      const last = moves.at(-1);
      const value = branch === 'played' ? decision.playedValue : decision.alternativeValue;
      get(branch + '-label').textContent = '首手 ' + decision[branch][0].coord + ' · 估值 ' + value.toFixed(4) +
        (last ? ' · ' + moves.map(m => m.coord).join(' → ') + (last.result ? ' · ' + last.result : '') : '');
    }
  }
  function choose(row, button, initialStep = 0) {
    decision = row;
    for (const item of get('losses').querySelectorAll('button')) item.setAttribute('aria-pressed', String(item === button));
    get('origin').textContent = '第 ' + row.sequence + ' 手 · 行动前第 ' + (row.sequence-1) + ' 帧 · ' + names.get(game.participants[row.seat]);
    slider.max = String(Math.max(row.played.length, row.alternative.length));
    if (!Number.isInteger(initialStep) || initialStep < 0 || initialStep > Number(slider.max)) throw Error('链接中推演步数越界');
    slider.value = String(initialStep);
    draw();
  }
  function chooseRound(move, initialStep = 0) {
    game = cup.matches.find(m => m.round === Number(round.value));
    const { decisions } = study.rounds.find(m => m.matchId === game.matchId);
    const items = decisions.map(row => {
      const li = document.createElement('li'), button = document.createElement('button');
      button.type = 'button'; button.className = 'btn btn-quiet';
      button.textContent = '第 ' + row.sequence + ' 手 · ' + row.loss.toFixed(4);
      button.addEventListener('click', () => choose(row, button));
      li.append(button); return li;
    });
    get('losses').replaceChildren(...items);
    const selected = move == null ? 0 : decisions.findIndex(d => d.sequence === move);
    if (selected < 0) throw Error('棋谱中没有链接指定的手数');
    choose(decisions[selected], items[selected].firstChild, initialStep);
  }
  round.addEventListener('change', () => chooseRound());
  slider.addEventListener('input', draw);
  if (initial.has('match')) {
    const requested = cup.matches.find(m => m.matchId === initial.get('match'));
    if (!requested) throw Error('公开赛事中没有链接指定的子局');
    round.value = String(requested.round);
  }
  chooseRound(initial.has('move') ? Number(initial.get('move')) : undefined, Number(initial.get('ply') ?? 0));
  get('loading').hidden = true; get('study').hidden = false;
} catch (error) {
  get('loading').textContent = '变招回放未载入。' + error.message;
}
