// The lineup is frozen by the league. Rules, legal actions and private views retain engine seat indices.
export function rankedSnapshot(snapshot, entries, {frame, viewer = null} = {}) {
  const replay = frame !== undefined;
  const view = replay ? frame : snapshot.view;
  const narration = value => {
    if (typeof value !== 'string') return value;
    return value.replace(/(\d+)\s*号(位|席|玩家|坦克)|座位\s*(\d+)/g, (match, id, label, index) => {
      const seat = Number(id ?? index);
      if (!entries[seat]) return match;
      return index === undefined ? (seat + 1) + '号' + label : '座位 ' + (seat + 1);
    });
  };
  const outcome = replay ? view.outcome : snapshot.outcome;
  return {
    ...snapshot,
    seats: entries.map(({name, kind}) => ({name, kind})),
    seatNumberBase: 1,
    ...(replay ? {turn: view.turn ?? view.turnSeat ?? null, humanSeat: viewer, mode: viewer === null ? 'bots' : 'pve', legal: []} : {}),
    outcome: outcome ? {...outcome, reason: narration(outcome.reason)} : null,
    view: {...view, message: narration(view.message)},
  };
}
