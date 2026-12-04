const selector = document.querySelector("#games");
const container = document.querySelector("#record");
const status = document.querySelector("#status");
const el = (tag, text, className) => {
  const item = document.createElement(tag);
  if (text != null) item.textContent = text;
  if (className) item.className = className;
  return item;
};
const link = (text, href) => {
  const a = el("a", text);
  a.href = href;
  return a;
};
const block = (heading) => {
  const s = el("section", null, "sheet");
  s.append(el("h3", heading));
  return s;
};
const list = (items) => {
  const ul = el("ul");
  for (const item of items) ul.append(el("li", item));
  return ul;
};
function facts(pairs) {
  const dl = el("dl");
  for (const [key, value] of pairs) {
    dl.append(el("dt", key), el("dd", value ?? "未取得"));
  }
  return dl;
}
function format(n) {
  return n == null
    ? "样本不足"
    : new Intl.NumberFormat("zh-CN", { maximumFractionDigits: 4 }).format(n);
}
function ci(v) {
  return v ? v.map(format).join(" – ") : "样本不足";
}
function payoff(a) {
  const details = [
    ["原单位净差", a.meanMetricDelta == null ? "样本不足" : format(a.meanMetricDelta) + " " + (a.metricUnit ?? "")],
    ["原单位净差的 95% 区间", ci(a.metricConfidence95)],
  ];
  if (a.netBigBlindsPer100 != null) details.push(
    ["本版每百手净大盲", format(a.netBigBlindsPer100)],
    ["每百手净大盲的 95% 区间", ci(a.netBigBlindsPer100Confidence95)],
  );
  if (a.metricConclusion) details.push(["收益结论",a.metricConclusion]);
  return details;
}
function show(row) {
  selector.value = row.game;
  const head = el("header", null, "sheet");
  head.append(
    el("h2", row.name),
    el("p", row.title + " · " + row.author + " · v" + row.version, "quiet"),
  );
  for (const line of row.objective) head.append(el("p", line));
  const links = el("div", null, "links");
  links.append(
    link(
      "进入该游戏的策略联赛",
      "/#/league?game=" + encodeURIComponent(row.game),
    ),
    link("打开 Bot 工作台", "/#/bots"),
  );
  head.append(links);
  const evidence = block("独立对战记录"),
    a = row.audit;
  evidence.append(el("p", a.status));
  evidence.append(
    facts([
      ["对照对手", a.opponent],
      ["独立局面或牌组", format(a.distinctGroups)],
      ["对局数", format(a.legs)],
      ["配对平均得分（0–1）", format(a.meanPoints)],
      ["95% 区间", ci(a.confidence95)],
      ["多游戏校正区间", ci(a.familywise95)],
      ...payoff(a),
    ]),
  );
  if (a.metricIntervalMethod) evidence.append(el("p",a.metricIntervalMethod,"quiet"));
  if (a.limitations.length) evidence.append(list(a.limitations));
  if (a.sameViewComparison)
    evidence.append(
      el(
        "p",
        "同一行动视野下对照了 " +
          format(a.sameViewComparison.decisions) +
          " 次，新旧策略有 " +
          format(a.sameViewComparison.changed) +
          " 次选择不同。",
      ),
    );
  if (a.singleGame?.pairedDifferences)
    evidence.append(
      el(
        "p",
        "配对组原单位净差范围 " +
          format(a.singleGame.pairedDifferences.min) +
          " 至 " +
          format(a.singleGame.pairedDifferences.max) +
          "，样本标准差 " +
          format(a.singleGame.pairedDifferences.sampleSd) +
          "。",
      ),
    );
  const individual=a.singleGame?.netChips ?? a.singleGame?.values;
  if(individual?.count) evidence.append(facts([
    ["单局实际样本", format(individual.count)],
    ["单局中位数",format(individual.median)+" "+(a.singleGame.netChips?"净筹码":a.singleGame.unit)],
    ["单局观测值中间 95% 的范围",ci(individual.empiricalMiddle95)],
  ]));
  if (Object.keys(a.abilities).length) {
    const observed = el("details");
    observed.append(
      el("summary", "查看实局中的能力表现"),
      facts(
        Object.entries(a.abilities).map(([label, obs]) => [
          label,
          format(obs.selected) + " / " + format(obs.opportunities) + " 次机会",
        ]),
      ),
    );
    evidence.append(observed);
  }
  for (const s of a.supplementary) {
    evidence.append(
      el(
        "h3",
        s.scenario === "go19"
          ? "19 路围棋实战"
          : "六席德州 · 五个原版 10 级对手",
      ),
      facts([
        [
          "独立组数 / 对局数",
          format(s.distinctGroups) + " / " + format(s.legs),
        ],
        ["配对平均得分", format(s.meanPoints)],
        ["95% 区间", ci(s.confidence95)],
        ...payoff(s),
      ]),
    );
  }
  if (row.supplement) {
    evidence.append(el("h3", row.supplement.title), list(row.supplement.items));
    for(const source of row.supplement.links??[]) {
      const p=el("p");
      p.append(link(source.label,source.href));
      evidence.append(p);
    }
  }
  const columns = el("div", null, "columns"),
    alg = block("算法及能力"),
    budget = block("决策预算和薄弱处");
  alg.append(list([...row.algorithm, ...row.abilities]));
  budget.append(list([...row.budget, ...row.limitations]));
  columns.append(alg, budget);
  const extra = block("依据与复验");
  for (const ref of a.references) {
    const who =
      ref.role === "champion"
        ? "本版策略"
        : ref.role === "frozen-builtin"
          ? "原版 Bot"
          : ref.role;
    extra.append(
      el(
        "p",
        who +
          " 对 " +
          ref.engine +
          " · 胜 " +
          format(ref.wins) +
          " / 和 " +
          format(ref.draws) +
          " / 负 " +
          format(ref.losses) +
          (ref.budget ? " · " + ref.budget : ""),
      ),
    );
    extra.append(link("查看这组公开棋谱（JSON）", ref.raw));
  }
  extra.append(el("p", "策略 SHA-256 · " + row.policySha256, "quiet"));
  if(row.receipt) extra.append(facts([
    ["作者提交",row.receipt.candidateCommit],
    ["独立复核通过",new Date(row.receipt.reviewFinished).toLocaleString("zh-CN")],
    ["代码、能力档与测试的联合摘要",row.receipt.artifactSha256],
  ]));
  for (const source of row.sources) {
    const url = new URL(source);
    const a = link(url.hostname + url.pathname.replace(/\/$/, ""), url.href);
    a.className = "source";
    extra.append(a);
  }
  const details = el("details");
  details.append(
    el("summary", "阅读作者的完整能力文档"),
    el("pre", row.abilityDocument),
  );
  extra.append(details);
  container.replaceChildren(head, evidence, columns, extra);
  container.hidden = false;
}
try {
  const response = await fetch("/strength/edition.json", { cache: "no-cache" });
  if (!response.ok) throw Error("release");
  const data = await response.json();
  if (!Array.isArray(data.rows) || !data.rows.length) throw Error("release");
  const byGame = new Map(data.rows.map((row) => [row.game, row]));
  const overview=document.querySelector('#overview');
  const wrap=el('div',null,'compare-scroll');
  const table=el('table',null,'compare');
  const header=el('tr');
  for(const label of ['游戏','独立组数','对局平均得分','单款 95% 区间','对局结论','收益结论']) {
    const th=el('th',label); th.scope='col'; header.append(th);
  }
  const thead=el('thead');thead.append(header);table.append(thead);
  const tbody=el('tbody');
  for(const {game,title,audit} of data.rows){
    const tr=el('tr'),th=el('th');th.scope='row';
    th.append(link(title,'?game='+encodeURIComponent(game)));
    tr.append(th,el('td',format(audit.distinctGroups)),el('td',format(audit.meanPoints)),el('td',ci(audit.confidence95)),el('td',audit.status),el('td',audit.metricConclusion ?? '样本不足'));
    tbody.append(tr);
  }
  table.append(tbody);wrap.append(table);overview.append(wrap);
  overview.hidden=false;
  overview.open=!new URL(location.href).searchParams.has('game');
  for (const row of data.rows) {
    const o = el("option", row.title);
    o.value = row.game;
    selector.append(o);
  }
  const fromURL = () =>
    byGame.get(new URL(location.href).searchParams.get("game")) ?? data.rows[0];
  selector.disabled = false;
  status.hidden = true;
  show(fromURL());
  selector.addEventListener("change", () => {
    const u = new URL(location.href);
    u.searchParams.set("game", selector.value);
    history.pushState({}, "", u);
    show(byGame.get(selector.value));
  });
  window.addEventListener("popstate", () => show(fromURL()));
} catch {
  status.textContent = "此版本的能力档尚未发布。";
  status.append(" ", link("查看线上实战排行", "/#/league"));
}
