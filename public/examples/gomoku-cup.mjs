import { render } from "../js/render/intersection.mjs";
import { h } from "../js/dom.mjs";

const get = id => document.getElementById(id);
const select = get("match"), slider = get("step"), play = get("play");
try {
  const response = await fetch("./gomoku-cup.json");
  if (!response.ok) throw new Error("无法读取公开棋谱");
  const cup = await response.json();
  const names = new Map(cup.standings.map(p => [p.id, p.name]));
  let game, index, timer;
  const result = g => g.outcome.winners.length === 1 ? names.get(g.participants[g.outcome.winners[0]]) + " 胜" : "和局";
  const pairing = g => g.participants.map(seat => names.get(seat)).join(" 对 ");
  get("standings").append(...cup.standings.map(p => h("tr", null, h("td", null, String(p.rank)),
    h("th", { scope: "row" }, p.name), h("td", null, String(p.wins)), h("td", null, String(p.points)))));
  for (const [i, g] of cup.matches.entries()) {
    select.add(new Option("第 " + g.round + " 轮 · " + pairing(g), String(i)));
    get("results").append(h("li", null, pairing(g) + " · " + result(g)));
  }
  get("source").textContent = "本机全 Bot 单循环赛 " + cup.tournamentId + "。规则版本 " + cup.engineVersion + "。";
  function stop() { clearInterval(timer); timer = null; play.textContent = "播放"; }
  function show(next) {
    index = Math.max(0, Math.min(game.frames.length - 1, next));
    const f = game.frames[index];
    const board = Array.from({ length: 15 }, (_, r) => [...f.board.slice(r * 15, r * 15 + 15)].map(c => c === "." ? null : c));
    const view = { board, lastMove: f.last, winningLine: f.line };
    render(get("board"), { game: "gomoku", view, snapshot: { view, mode: "bots", humanSeat: null },
      legal: [], state: {}, interactive: false, busy: false });
    slider.value = String(index);
    const end = index === game.frames.length - 1;
    get("position").textContent = index === 0 ? "开局 · 0 / " + slider.max + " 手"
      : "第 " + index + " / " + slider.max + " 手" + (end ? " · " + result(game) : "");
    slider.setAttribute("aria-valuetext", get("position").textContent);
    get("prev").disabled = index === 0;
    get("next").disabled = end;
    if (end) stop();
  }
  function choose(i, initial) {
    stop();
    game = cup.matches[i];
    slider.max = String(game.frames.length - 1);
    const black = game.colors.indexOf("black"), white = game.colors.indexOf("white");
    get("score").textContent = "黑 · " + names.get(game.participants[black]) + "　白 · " + names.get(game.participants[white]);
    show(initial ? game.frames.length - 1 : 0);
  }
  select.addEventListener("change", () => choose(Number(select.value), false));
  slider.addEventListener("input", () => { stop(); show(Number(slider.value)); });
  get("prev").addEventListener("click", () => { stop(); show(index - 1); });
  get("next").addEventListener("click", () => { stop(); show(index + 1); });
  play.addEventListener("click", () => {
    if (timer) return stop();
    if (index === game.frames.length - 1) show(0);
    play.textContent = "暂停";
    timer = setInterval(() => show(index + 1), 700);
  });
  window.addEventListener("pagehide", stop);
  choose(0, true);
  get("load").hidden = true;
  get("content").hidden = false;
} catch {
  get("load").textContent = "棋谱读取失败，请刷新页面重试。";
}
