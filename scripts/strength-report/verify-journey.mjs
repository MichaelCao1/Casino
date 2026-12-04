import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtemp, rm, writeFile, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { launchBrowser } from "../browser/host.mjs";

const [checkout, resultFile, flag] = process.argv.slice(2);
assert.ok(checkout && resultFile, "传入集成副本和 QA 结果文件");
const candidate = resolve(checkout);
const { createArenaServer } = await import(
  pathToFileURL(join(candidate, "src/server/index.mjs"))
);
const dir = await mkdtemp(join(tmpdir(), "arena-league-journey-"));
const server = await createArenaServer({
  directory: dir,
  publicDirectory: join(candidate, "public"),
});
server.listen(0, "127.0.0.1");
await once(server, "listening");
const origin = "http://127.0.0.1:" + server.address().port;
const browser = await launchBrowser(),
  errors = [];
const report = { desktop: [], mobile: [], aiBriefs: [], upload: null };
async function until(fn, timeout = 120000) {
  const deadline = Date.now() + timeout;
  do {
    const value = await fn();
    if (value) return value;
    await new Promise((r) => setTimeout(r, 150));
  } while (Date.now() < deadline);
  throw Error("未在时间内观察到预期状态");
}
try {
  const { games } = await (await fetch(origin + "/api/catalog")).json();
  assert.equal(games.filter((g) => g.ready).length, 15);
  for (const [kind, width] of [
    ["desktop", 1440],
    ["mobile", 390],
  ]) {
    const context = await browser.newContext({
      viewport: { width, height: 840 },
      isMobile: kind === "mobile",
      hasTouch: kind === "mobile",
    });
    const page = await context.newPage();
    page.on("pageerror", (e) => errors.push(e.message));
    await page.goto(origin + "/#/league");
    for (const game of games) {
      const select = page.getByRole("combobox", { name: "选择排名玩法" });
      await select.selectOption(game.id);
      const ability = page
        .getByRole("link", { name: "内置 Bot 能力与盲测" })
        .first();
      await until(async () =>
        (await ability.getAttribute("href"))?.endsWith("?game=" + game.id),
      );
      assert.ok(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth + 1,
        ),
        game.id + " 排行榜版面溢出",
      );
      const board = await (
        await fetch(origin + "/api/league/boards/" + game.id)
      ).json();
      assert.equal(board.game, game.id);
      if (kind==="desktop" && flag!=="--league-only") {
        const [file]=await Promise.all([
          page.waitForEvent("download"),
          page.getByRole("button",{name:"下载给 AI 的策略提示词"}).click(),
        ]);
        assert.equal(file.suggestedFilename(),"策略提示词-"+game.id+".md");
        const prompt=await readFile(await file.path(),"utf8");
        assert.ok(prompt.includes(board.rules.label));
        const sample=JSON.parse(prompt.split("## 可校验的格式样例\n\n")[1].split("\n\n## 验证方法")[0]);
        const res=await fetch(origin+"/api/bots/validate",{method:"POST",headers:{"Content-Type":"application/json"},
          body:JSON.stringify({game:game.id,profile:sample})});
        assert.equal(res.status,200,game.id+" 提示词样例未通过服务端");
        report.aiBriefs.push(game.id);
      }
      if (flag !== "--league-only" && flag!=="--briefs-only") {
        await ability.click();
        await page.waitForFunction(
          (id) =>
            document.querySelector("#games")?.value === id &&
            !document.querySelector("#record")?.hidden,
          game.id,
        );
        assert.ok(await page.locator("#record header h2").innerText());
        assert.ok(
          (await page.locator("#record").innerText()).includes("独立对战记录"),
        );
        assert.ok(
          await page.evaluate(
            () => document.documentElement.scrollWidth <= innerWidth + 1,
          ),
          game.id + " 能力页版面溢出",
        );
        await page.getByRole("link", { name: "进入该游戏的策略联赛" }).click();
        await select.waitFor();
      }
      report[kind].push(game.id);
    }
    await context.close();
  }
  const owner = await browser.newContext(),
    outsider = await browser.newContext();
  const user = await owner.newPage();
  user.on("pageerror", (e) => errors.push(e.message));
  await user.goto(origin + "/#/league?game=holdem");
  const gamesSelect = user.getByRole("combobox", { name: "选择排名玩法" });
  await gamesSelect.selectOption("holdem");
  await user.getByPlaceholder("公开昵称，留空自动生成").fill("独立参赛者");
  await user.getByRole("button", { name: "建立本机访客身份" }).click();
  await user.getByText("当前公开身份 · 独立参赛者").waitFor();
  await user.getByText("导入或编写策略", { exact: true }).click();
  const editor = user.getByRole("textbox", { name: "策略 JSON 或中文文本" });
  const profile = JSON.parse(await editor.inputValue());
  profile.name = "浏览器独立参赛策略";
  const bytes = Buffer.from(JSON.stringify(profile));
  await user.locator("input[type=file]").setInputFiles({
    name: "my-poker.json",
    mimeType: "application/json",
    buffer: bytes,
  });
  await until(
    async () => JSON.parse(await editor.inputValue()).name === profile.name,
  );
  await user.getByPlaceholder("可选，上传者自行声明").fill("浏览器实测模型");
  await user.getByRole("button", { name: "冻结策略版本" }).click();
  await user.getByText("策略已冻结", { exact: false }).waitFor();
  await user.getByRole("button", { name: "派策略上场" }).click();
  await user.waitForURL(/#\/league\/[0-9a-f-]+$/);
  const publicPage = user.url(),
    id = publicPage.split("/").at(-1);
  await user.close();
  const spectator = await outsider.newPage();
  await spectator.goto(publicPage);
  await spectator.getByText("公开旁观视角", { exact: true }).waitFor();
  const completed = await until(async () => {
    const t = await (await fetch(origin + "/api/league/tables/" + id)).json();
    return t.status === "finished" ? t : null;
  });
  assert.equal(completed.seats.length, 6);
  assert.ok(
    completed.seats.some((s) => s.kind === "upload" && s.name === profile.name),
  );
  const tableRes = await fetch(origin + "/api/league/tables/" + id + "/seat");
  assert.ok([401, 403].includes(tableRes.status));
  await spectator.getByRole("button", { name: "查看公开回放" }).click();
  await spectator.getByText(/公开帧 0 \/ /).waitFor();
  await spectator.getByRole("button", { name: "下一帧" }).click();
  await spectator.getByText(/公开帧 1 \/ /).waitFor();
  const again = await owner.newPage();
  await again.goto(origin + "/#/league?game=holdem");
  await again.getByText("当前公开身份 · 独立参赛者").waitFor();
  await again.getByText(profile.name, { exact: false }).first().waitFor();
  const version = await (
    await fetch(origin + "/api/league/boards/holdem")
  ).json();
  const row = version.entries.find(
    (r) => r.kind === "upload" && r.name === profile.name,
  );
  assert.equal(row.samples, 1);
  assert.equal(row.wins + row.draws + row.losses, 1);
  assert.ok(Number.isFinite(row.bbPer100));
  assert.equal(row.qualified, false);
  const models = await (
    await fetch(origin + "/api/league/boards/holdem?group=model")
  ).json();
  if (flag !== "--league-only")
    assert.ok(
      models.entries.some((r) => JSON.stringify(r).includes("浏览器实测模型")),
    );
  report.upload = {
    id,
    seats: completed.seats.length,
    sequence: completed.snapshot.sequence,
    selfReportedModel: row.selfReportedModel,
    samples: row.samples,
    bbPer100: row.bbPer100,
    qualified: row.qualified,
    unauthorizedStatus: tableRes.status,
  };
  const human=await owner.newPage();
  await human.goto(origin+"/#/league?game=blackjack");
  await human.getByRole("button",{name:"本人入座"}).click();
  await human.waitForURL(/#\/league\/[0-9a-f-]+$/);
  const humanTable=human.url().split("/").at(-1), choices=[];
  const endpoint=origin+"/api/league/tables/"+humanTable;
  for(let i=0;i<8;i++) {
    const choice=await until(async()=>{
      const state=await (await fetch(endpoint)).json();
      if(state.status==="finished") return {finished:true};
      const buttons=human.locator(".bj-dock [data-action-id]:enabled");
      const actions=await buttons.evaluateAll(nodes=>nodes.map(node=>node.dataset.actionId));
      return actions.length?{id:actions.includes("bet_min")?"bet_min":actions.includes("stand")?"stand":actions[0]}:null;
    });
    if(choice.finished) break;
    const [reply]=await Promise.all([
      human.waitForResponse(r=>r.url()===endpoint+"/actions" && r.request().method()==="POST"),
      human.locator(".bj-dock [data-action-id="+choice.id+"]").click(),
    ]);
    assert.equal(reply.status(),200);
    choices.push(choice.id);
    await until(async()=>!(await human.locator(".bj-dock [data-action-id="+choice.id+"]:enabled").count())
      || (await (await fetch(endpoint)).json()).status==="finished");
  }
  const result=await (await fetch(endpoint)).json();
  assert.equal(result.status,"finished");
  assert.ok(choices.includes("bet_min") && result.seats.some(s=>s.kind==="human"));
  const humanBoard=await (await fetch(origin+"/api/league/boards/blackjack")).json();
  const participant=humanBoard.entries.find(e=>e.kind==="human"&&e.name==="独立参赛者");
  assert.ok(participant?.samples===1 && Number.isFinite(participant.mean));
  const humanSeat=result.seats.findIndex(s=>s.kind==="human");
  assert.equal(participant.netChips,result.snapshot.outcome.netProfits[humanSeat]);
  report.human={table:humanTable,game:"blackjack",choices,netChips:participant.netChips,samples:participant.samples};
  report.pageErrors = errors;
  assert.deepEqual(errors, []);
  await writeFile(resultFile, JSON.stringify(report, null, 2) + "\n");
  console.log(
    "已复验15个桌面和15个手机入口、六人牌桌上传观战与回放，以及真人席位入座、执行动作和结算。",
  );
} finally {
  await browser.close();
  server.close();
  await once(server, "close");
  await rm(dir, { recursive: true, force: true });
}
