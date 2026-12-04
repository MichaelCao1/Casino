import { readFile, writeFile, mkdir } from "node:fs/promises";
import { createHash } from "node:crypto";
import assert from 'node:assert/strict';
import { dirname, resolve, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { positions, mistake } from "../../experiments/strength-v2/chess-mistakes.mjs";
import { score } from "../../experiments/strength-v2/holdem-six.mjs";
import { validateGames } from "../../experiments/strength-v2/katago-match.mjs";
import { verifyFullhouse } from "../../experiments/strength-v2/fullhouse-six.mjs";

const repository = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const games = {
  go: "围棋",
  gomoku: "五子棋",
  chess: "国际象棋",
  xiangqi: "中国象棋",
  holdem: "德州扑克",
  blackjack: "二十一点",
  "chinese-poker": "十三水",
  "mj-riichi": "日本立直麻将",
  "mj-sichuan": "四川麻将",
  "mj-guangdong": "广东麻将",
  "mj-tuidaohu": "太原推倒胡",
  "mj-hunan": "湖南麻将",
  "mj-changsha": "长沙麻将",
  tanks: "坦克大战",
  tetris: "俄罗斯方块",
};
const sha = (bytes) => createHash("sha256").update(bytes).digest("hex");
const numeric = (v) => (typeof v === "number" && Number.isFinite(v) ? v : null);
const interval = (v) =>
  Array.isArray(v) &&
  v.length === 2 &&
  v.every((n) => numeric(n) !== null) &&
  v[0] <= v[1]
    ? v
    : null;

export function verifySupplement(game, result) {
  const { rows, summary } = result;
  if (game === "blackjack") {
    assert.equal(result.executableSha256, "48b0f45c3a2096c11487b4f1d7dd1e1dc0569ff18421971d648a2dfc6b464d6e");
    assert.match(result.rules, /6 decks, S17, DOA, DAS, SPL3, NRSA, CDZ-/);
    assert.equal(rows.length, 540);
    const ranks = new Set(["A","2","3","4","5","6","7","8","9","10"]);
    const actions = new Set(["stand","hit","double","split"]);
    const conditions = new Set();
    for (const row of rows) {
      assert.ok(row.hand.length === 2 && row.hand.every(card => ranks.has(card)) && ranks.has(row.up));
      assert.ok(!(row.hand.includes("A") && row.hand.includes("10")));
      assert.ok([row.original,row.champion,row.expected].every(action => actions.has(action)));
      conditions.add([...row.hand].sort().join("/") + ":" + row.up);
    }
    assert.equal(conditions.size, 540);
    assert.deepEqual(summary, {
      positions: rows.length,
      originalMatches: rows.filter(row => row.original === row.expected).length,
      championMatches: rows.filter(row => row.champion === row.expected).length,
    });
    return;
  }
  assert.equal(result.baseline, "4aab833");
  if (game === "chess") {
    assert.equal(result.nodes, 32768);
    assert.equal(result.engine, "Stockfish 19");
    assert.equal(result.binarySha256,"45bc8e4969147db9c2eb533810637994619bff0eacc81ccfd9854394901bcbd0");
    assert.deepEqual(rows.map(row => row.fen), positions.map(p => p.fen));
    for (const row of rows) {
      for (const evaluation of [row.best,row.old,row.ev]) {
        assert.ok(["cp","mate"].includes(evaluation.kind) && Number.isFinite(evaluation.value) && evaluation.nodes > 0);
      }
      assert.equal(row.oldMistake, mistake(row.best, row.old));
      assert.equal(row.mistake, mistake(row.best, row.ev));
    }
    const oldBlunders = rows.filter(row => row.oldMistake).length;
    const championBlunders = rows.filter(row => row.mistake).length;
    assert.deepEqual(summary, {positions: rows.length, oldBlunders, championBlunders,
      improvement: oldBlunders ? 1 - championBlunders / oldBlunders : null,
      targetMet: oldBlunders - championBlunders >= 2 && championBlunders <= oldBlunders * 0.8});
    return;
  }
  assert.equal(game, "holdem");
  assert.equal(result.study, "six-seat-paired-v1");
  assert.deepEqual(rows.map(row => row.group), Array.from({length:48}, (_,i) => i));
  for (const row of rows) {
    for (const key of ["paired","independent","candidate"]) {
      assert.deepEqual(row[key].map(leg => leg.seat), [0,1,2,3,4,5]);
      assert.ok(row[key].every(leg => Number.isFinite(leg.netBB) && leg.steps > 0 && /^[0-9a-f]{64}$/.test(leg.trace)));
    }
  }
  assert.deepEqual(summary, score(rows));
}

async function readSupplement(root, game, hash) {
  if(game==="go") {
    const items=[],links=[];
    for(const kind of ["baseline","champion"]) {
      const file="katago-"+kind+".json";
      const record=JSON.parse(await readFile(join(root,"experiments/strength-v2/results",file),"utf8"));
      assert.equal(record.policy,kind==="baseline"?"frozen-builtin":"champion");
      if(kind==="champion") assert.equal(record.policySha256,hash);
      const summary=validateGames(record);
      assert.deepEqual(record.summary,summary);
      const label=kind==="baseline"?"原版":"本版";
      items.push(label+"执黑、执白各两盘，"+summary.wins+" 胜 "+summary.draws+" 和 "+summary.losses+" 负。");
      links.push({label:label+"对 KataGo 完整棋谱",href:"/strength/evidence/"+file});
      await writeFile(join(root,"public/strength/evidence",file),JSON.stringify(record)+"\n");
    }
    items.push("9 路中国数子，贴 7.5 目。KataGo 1.16.4 CPU 单线程，官方 b10c128 权重，每着 32 次访问。两种开局各自换色，样本用于观察在这两种局面下的差距。");
    return {title:"KataGo 离线对战",items,links};
  }
  const files = {
    holdem: "experiments/strength-v2/results/holdem-six.json",
    chess: "experiments/strength-v2/results/chess-mistakes.json",
    blackjack: "experiments/strength-v2/results/blackjack-oracle.json",
  };
  if (!files[game]) return null;
  const result = JSON.parse(await readFile(join(root, files[game]), "utf8"));
  if (hash !== result.policySha256)
    throw Error("扩展测量来自另一个策略版本：" + game);
  verifySupplement(game, result);
  const s = result.summary;
  if (game === "blackjack")
    return {
      title: "六副牌开局组合校验",
      items: [
        "在 " +
          s.positions +
          " 个实际两张牌局面，与离线组合分析器首选动作相同的次数：本版 " +
          s.championMatches +
          "，原版 " +
          s.originalMatches +
          "。",
        result.scope,
      ],
    };
  if (game === "chess")
    return {
      title: "Stockfish 离线着法复核",
      items: [
        "16 个冻结局面，每次根搜索 32,768 节点。按预登记的大失误定义，本版 " +
          s.championBlunders +
          " 次，原版 " +
          s.oldBlunders +
          " 次。",
        "此项只覆盖给定局面的首着。",
      ],
    };
  const change =
    s.widthReduction === null
      ? "无法计算"
      : (100 * s.widthReduction).toFixed(1) + "%";
  const supplement = {
    title: "六人桌同牌对照",
    items: [
      s.groups +
        " 组，每组轮换六个座位，新版与原版分别坐在五个 5 级对手中间。三种条件共 " +
        s.hands +
        " 手。",
      "配对平均净差 " +
        s.pairedMean.toFixed(3) +
        " BB/手，95% 区间 " +
        s.paired95.map((x) => x.toFixed(3)).join(" – ") +
        "。同牌配对相对独立牌序的区间宽度缩减 " +
        change +
        "。",
    ],
  };
  const research=join(root,"experiments/strength-v2/results");
  let candidate;
  try { candidate=JSON.parse(await readFile(join(research,"fullhouse-champion.json"),"utf8")); }
  catch(error) { if(error.code==="ENOENT") return supplement;throw error; }
  const original=JSON.parse(await readFile(join(research,"fullhouse-baseline.json"),"utf8"));
  verifyFullhouse(candidate,original,hash);
  const value=s=>s.bbPer100.toFixed(2)+" BB/100（95% 区间 "+s.interval95.map(n=>n.toFixed(2)).join(" 至 ")+"）";
  supplement.items.push("另与五席独立的开源 Fullhouse Deep CFR 对局。桌深 100 大盲，同样的 32 副牌轮换六席，新旧各打 192 手。",
    "原版净收益 "+value(original.focal)+"，新版净收益 "+value(candidate.focal)+"，同牌同座配对改善 "+value(candidate.pairedVsOriginal)+"。",
    "本站 "+candidate.runtime.budgetMs+" 毫秒决策预算内，共 "+candidate.runtime.decisions+" 次焦点席决策，直接使用本版算法 "+candidate.runtime.champion+
    " 次，采用原版 "+candidate.runtime.baseline+" 次，运行失败或繁忙回退 "+(candidate.runtime.timeout+candidate.runtime.invalid+candidate.runtime.error+candidate.runtime.busy)+" 次。");
  supplement.links=[];
  for(const [name,record] of [["baseline",original],["champion",candidate]]) {
    const file="fullhouse-"+name+".json";
    await writeFile(join(root,"public/strength/evidence",file),JSON.stringify(record)+"\n");
    supplement.links.push({label:(name==="baseline"?"原版":"本版")+"对 Fullhouse 的逐手记录",href:"/strength/evidence/"+file});
  }
  supplement.fullhouse={baseline:original.focal,champion:candidate.focal,difference:candidate.pairedVsOriginal,hands:candidate.rows.length};
  return supplement;
}

export function publishedReceipt(proof, game, files) {
  assert.ok(proof && proof.game===game && /^[0-9a-f]{40}$/.test(proof.candidateCommit));
  const combined=createHash("sha256");
  for(const name of Object.keys(files).sort()) {
    const digest=sha(files[name].toString("utf8").replace(/\r\n/g,"\n"));
    combined.update("src/games/"+game+"/"+name).update("\0").update(Buffer.from(digest,"hex"));
    if(name==="champion.mjs") assert.equal(proof.policySha256,digest);
  }
  assert.equal(proof.artifactSha256,combined.digest("hex"));
  for(const event of [proof.author,proof.reviewer]) {
    assert.equal(event.model,"gemini-4-neon-xhigh");
    assert.match(event.session,/^[a-f\d]{8}-[a-f\d-]{27}$/i);
    assert.match(event.logSha256,/^[a-f\d]{64}$/);
    assert.ok(Number.isFinite(Date.parse(event.finishedAt)));
  }
  assert.notEqual(proof.author.session,proof.reviewer.session);
  assert.equal(proof.reviewer.verdict,"approve");
  assert.match(proof.reviewer.evidenceSha256,/^[a-f\d]{64}$/);
  return {candidateCommit:proof.candidateCommit,artifactSha256:proof.artifactSha256,
    authorFinished:proof.author.finishedAt,reviewFinished:proof.reviewer.finishedAt,
    authorLogSha256:proof.author.logSha256,reviewLogSha256:proof.reviewer.logSha256};
}
function lines(v) {
  if (v == null) return [];
  if (typeof v === "string") return [v];
  if (typeof v === "number" || typeof v === "boolean") return [String(v)];
  if (Array.isArray(v)) return v.flatMap(lines);
  return Object.entries(v).flatMap(([k, item]) =>
    lines(item).map((s) => k + " · " + s),
  );
}
export function measured(r, policyHash, candidateCommit) {
  if (!r || r.policySha256 !== policyHash)
    throw new Error("盲测与当前策略摘要不一致");
  if (candidateCommit !== undefined)
    assert.equal(r.candidateCommit,candidateCommit,"盲测与作者四文件的提交不一致");
  return {
    status: String(r.status),
    groups: numeric(r.groups),
    distinctGroups: numeric(r.distinctGroups),
    legs: numeric(r.legs),
    opponent: lines(r.opponent).join("，"),
    unit: r.unit,
    meanPoints: numeric(r.meanPoints),
    confidence95: interval(r.confidence95),
    familywise95: interval(r.familywise95),
    metricUnit: r.metricUnit,
    meanMetricDelta: numeric(r.meanMetricDelta),
    metricConfidence95: interval(r.metricConfidence95),
    metricConclusion: r.metricConclusion ?? null,
    metricIntervalMethod: r.metricIntervalMethod ?? null,
    netBigBlindsPer100: numeric(r.netBigBlindsPer100),
    netBigBlindsPer100Confidence95: interval(r.netBigBlindsPer100Confidence95),
    sameViewComparison: r.sameViewComparison ?? null,
    decisionSources: r.decisionSources ?? null,
    abilities: r.abilities ?? {},
    singleGame: r.singleGame ?? null,
    supplementary: (r.supplementary ?? []).map((s) => ({
      scenario: s.scenario,
      ...measured(s, policyHash, candidateCommit),
    })),
    limitations: lines(r.limitations),
    references: (r.references ?? []).map((ref) => ({
      engine: lines(ref.engine).join(" "),
      role: ref.role,
      wins: numeric(ref.wins),
      draws: numeric(ref.draws),
      losses: numeric(ref.losses),
      budget: lines(ref.budget).join("；"),
      policySha256: ref.policySha256 ?? null,
      complete: ref.complete,
      distinctOpenings:ref.distinctOpenings,
      raw: ref.raw,
    })),
  };
}

export function verifyReference(match, ref, game, policySha256) {
  assert.equal(match.game,game);
  assert.equal(match.policy.kind,ref.role);
  assert.equal(match.complete,ref.complete);
  assert.ok(match.legs.length>0 && /^[0-9a-f]{64}$/i.test(match.executableSha256));
  if(ref.role==='champion') {
    assert.equal(match.policy.sha256,policySha256,'棋谱不是当前冠军');
    assert.equal(ref.policySha256,policySha256,'引用不是当前冠军');
  } else {
    assert.equal(ref.role,'frozen-builtin');
    assert.equal(match.policy.level,10);
  }
  assert.equal(lines(match.budget).join('；'),ref.budget);
  assert.equal(new Set(match.legs.map(l=>l.openingIndex)).size,ref.distinctOpenings);
  const counts={wins:0,draws:0,losses:0};
  for(const leg of match.legs){
    const engine=leg.engine.startsWith('name="Rapfi"')?'Rapfi 0.43.01':leg.engine;
    assert.equal(engine,ref.engine);
    const winners=leg.outcome.winners;
    assert.ok([0,1].includes(leg.localSeat)&&Array.isArray(winners));
    assert.equal(new Set(winners).size,winners.length);
    assert.ok(winners.every(n=>n===0||n===1));
    const points=winners.length===1?Number(winners[0]===leg.localSeat):.5;
    assert.equal(leg.localPoints,points);
    counts[points===1?'wins':points===.5?'draws':'losses']++;
  }
  assert.deepEqual(counts,{wins:ref.wins,draws:ref.draws,losses:ref.losses},'公开统计与棋谱终局不符');
}

export async function publish(root = repository) {
  const {verifyReferenceTranscript}=await import(pathToFileURL(join(root,"scripts/strength/verify.mjs")));
  const audit = JSON.parse(
    await readFile(join(root, "reviews/strength/scorecard.json"), "utf8"),
  );
  const rows = new Map(audit.rows.map((r) => [r.game, r]));
  const provenance = JSON.parse(await readFile(join(root,"reviews/strength/neon-receipts.json"),"utf8"));
  const receipts = new Map(provenance.rows.map(record=>[record.game,record]));
  assert.ok(provenance.schemaVersion===1 && receipts.size===15 && provenance.rows.length===15);
  if (
    rows.size !== Object.keys(games).length ||
    audit.rows.length !== rows.size
  )
    throw new Error("需逐游戏独立签证");
  const release = [];
  const folder = join(root, "public/strength");
  await mkdir(join(folder, "evidence"), { recursive: true });
  for (const [game, title] of Object.entries(games)) {
    const directory = join(root, "src/games", game);
    const [card, md, source, test] = await Promise.all(
      ["champion.json", "ABILITY.md", "champion.mjs", "champion.test.mjs"].map((f) =>
        readFile(join(directory, f)),
      ),
    );
    const info = JSON.parse(card.toString("utf8").replace(/^\uFEFF/, ""));
    if (
      info.game !== game ||
      info.author !== "Gemini 4 Neon X High" ||
      !info.name ||
      !info.version
    )
      throw new Error("能力档身份不符 " + game);
    const policySha256 = sha(source.toString("utf8").replace(/\r\n/g, "\n"));
    const row = rows.get(game);
    const receipt=publishedReceipt(receipts.get(game),game,{"champion.json":card,"ABILITY.md":md,"champion.mjs":source,"champion.test.mjs":test});
    const auditData = measured(row, policySha256, receipt.candidateCommit);
    for (const ref of auditData.references) {
      if (
        !["chess", "xiangqi", "gomoku"].includes(game) ||
        !/^reviews\/strength\/references\/[a-z0-9-]+\.json$/.test(ref.raw)
      )
        throw Error("未知公开棋谱来源");
      const match = JSON.parse(await readFile(join(root, ref.raw), "utf8"));
      await verifyReferenceTranscript(match,{game,policySha256});
      verifyReference(match,ref,game,policySha256);
      const name = ref.raw.split("/").at(-1);
      const replay = {
        game,
        engine: ref.engine,
        engineSha256: match.executableSha256,
        policy: ref.role,
        budget: match.budget,
        complete: match.complete,
        games: match.legs.map((l) => ({
          opening: l.opening,
          localSeat: l.localSeat,
          localPoints: l.localPoints,
          outcome: l.outcome,
          moves: l.moves.map((m) => ({ seat: m.seat, action: m.id })),
        })),
      };
      await writeFile(
        join(folder, "evidence", name),
        JSON.stringify(replay) + "\n",
      );
      ref.raw = "/strength/evidence/" + name;
    }
    const urls = lines(info.sources)
      .flatMap((v) => v.match(/https?:\/\/[^\s<>）)]+/g) ?? [])
      .filter((u) => u.startsWith("https://"));
    release.push({
      game,
      title,
      name: info.name,
      author: info.author,
      version: info.version,
      policySha256,
      receipt,
      objective: lines(info.objective),
      algorithm: lines(info.algorithm),
      abilities: lines(info.abilities),
      budget: lines(info.budget),
      limitations: lines(info.limitations),
      sources: [...new Set(urls)],
      abilityDocument: md.toString("utf8"),
      audit: auditData,
      supplement: await readSupplement(root, game, policySha256),
    });
  }
  await writeFile(
    join(folder, "edition.json"),
    JSON.stringify({
      schemaVersion: 1,
      baselineCommit: audit.baselineCommit,
      rows: release,
    }) + "\n",
  );
  return release.length;
}
if (
  process.argv[1] &&
  pathToFileURL(resolve(process.argv[1])).href === import.meta.url
) {
  console.log(
    await publish(process.argv[2] ? resolve(process.argv[2]) : repository),
    "款能力档已按源文件与盲测摘要核对。",
  );
}
