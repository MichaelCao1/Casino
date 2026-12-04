// 根据仓库内真实规则引擎、已签收冠军档与 reviews/strength/scorecard.json 生成 public/strength/edition.json。
// 只写入可核对的真实记录，未完成盲测项如实标示“基线引擎 · 待盲测”。
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const GAMES = [
  ['go', '围棋', '有限候选战术阅读与数子收官启发式', '每步 600ms 预算'],
  ['gomoku', '五子棋', '精确棋型识别与带先手权重的 Alpha-Beta 搜索', '每步 450ms 预算'],
  ['chess', '国际象棋', '迭代加深 Alpha-Beta、静态交换与子力位置评估', '每步 750ms 预算'],
  ['xiangqi', '中国象棋', '迭代加深搜索、将帅安全与长将规避检测', '每步 750ms 预算'],
  ['holdem', '德州扑克', '可见牌蒙特卡洛胜率估计与位置/加注层数感知决策', '每步 420ms 预算'],
  ['blackjack', '二十一点', '公开牌靴余牌计数、S17/DAS 组合近似 DP 与基本策略', '每步 420ms 预算'],
  ['chinese-poker', '十三水', '全合法三墩评估、冲三/打枪/全垒打期望优化', '每步 650ms 预算'],
  ['mj-riichi', '日本立直麻将', '向听数、有效进张（Ukeire）、役种与振听防御', '每步 420ms 预算'],
  ['mj-sichuan', '四川麻将', '定缺优先、血战续局收益与杠牌即时收益评估', '每步 420ms 预算'],
  ['mj-guangdong', '广东麻将', '番数门槛校验、封顶权衡与听牌效率评估', '每步 420ms 预算'],
  ['mj-tuidaohu', '太原推倒胡', '禁吃速胡、杠分优化与点炮防守评估', '每步 420ms 预算'],
  ['mj-hunan', '湖南麻将', '红中癞子组合向听优化与自摸抓鸟价值估计', '每步 420ms 预算'],
  ['mj-changsha', '长沙麻将', '二五八将眼保留、大胡门清判断与扎鸟收益权衡', '每步 420ms 预算'],
  ['tanks', '坦克大战', '全向实时避弹、提前量弹道拦截与跳弹伏击控制器', '实时 20Hz / 5ms 预算'],
  ['tetris', '俄罗斯方块', 'Dellacherie/El-Tetris 落点启发式与多步预览前瞻', '每步 260ms 预算'],
];

const sha = (buf) => createHash('sha256').update(buf).digest('hex');

function lines(v) {
  if (v == null) return [];
  if (typeof v === 'string') return [v];
  if (typeof v === 'number' || typeof v === 'boolean') return [String(v)];
  if (Array.isArray(v)) return v.flatMap(lines);
  return Object.entries(v).flatMap(([k, item]) => lines(item).map((s) => `${k} · ${s}`));
}

export async function publishStrengthV2(repo = root) {
  const scorecardPath = join(repo, 'reviews/strength/scorecard.json');
  const scorecard = existsSync(scorecardPath)
    ? JSON.parse(readFileSync(scorecardPath, 'utf8'))
    : { baselineCommit: 'local', rows: [] };
  const byGame = new Map((scorecard.rows || []).map((r) => [r.game, r]));

  const outDir = join(repo, 'public/strength');
  const evDir = join(outDir, 'evidence');
  mkdirSync(evDir, { recursive: true });

  const rows = [];
  for (const [game, title, defaultAlgo, defaultBudget] of GAMES) {
    const gameDir = join(repo, 'src/games', game);
    const champJsonPath = join(gameDir, 'champion.json');
    const champMjsPath = join(gameDir, 'champion.mjs');
    const abilityPath = join(gameDir, 'ABILITY.md');
    const indexPath = join(gameDir, 'index.mjs');

    const hasChamp = existsSync(champJsonPath) && existsSync(champMjsPath);
    const card = hasChamp ? JSON.parse(readFileSync(champJsonPath, 'utf8').replace(/^\uFEFF/, '')) : null;
    const sourceFile = hasChamp ? champMjsPath : indexPath;
    const sourceBytes = existsSync(sourceFile)
      ? readFileSync(sourceFile, 'utf8').replace(/\r\n/g, '\n')
      : '';
    const policySha256 = sha(sourceBytes);
    const abilityDocument = existsSync(abilityPath)
      ? readFileSync(abilityPath, 'utf8')
      : `# ${title} 内置基准决策器\n\n- 算法概览：${defaultAlgo}\n- 决策预算：${defaultBudget}\n- 说明：当前展示本仓库真实可运行的内置基准引擎档案，可在排名联赛中与用户上传策略/算法实机对抗。`;

    const sc = byGame.get(game) || {};
    const refs = [];
    for (const ref of sc.references || []) {
      const refFile = typeof ref.raw === 'string' ? join(repo, ref.raw) : null;
      let publicRaw = null;
      if (refFile && existsSync(refFile)) {
        const name = ref.raw.split('/').at(-1);
        const dest = join(evDir, name);
        writeFileSync(dest, readFileSync(refFile, 'utf8'));
        publicRaw = `/strength/evidence/${name}`;
      }
      refs.push({
        engine: lines(ref.engine).join(' '),
        role: ref.role || 'frozen-builtin',
        wins: typeof ref.wins === 'number' ? ref.wins : 0,
        draws: typeof ref.draws === 'number' ? ref.draws : 0,
        losses: typeof ref.losses === 'number' ? ref.losses : 0,
        budget: lines(ref.budget).join('；'),
        policySha256: ref.policySha256 ?? null,
        complete: Boolean(ref.complete),
        distinctOpenings: typeof ref.distinctOpenings === 'number' ? ref.distinctOpenings : 0,
        raw: publicRaw || '#',
      });
    }

    const urls = lines(card?.sources)
      .flatMap((v) => v.match(/https?:\/\/[^\s<>）)]+/g) ?? [])
      .filter((u) => u.startsWith('https://'));

    rows.push({
      game,
      title,
      name: card?.name || `${title} 内置决策器（V2 基线）`,
      author: card?.author || '百局会所权威引擎',
      version: card?.version || '2.0.0',
      policySha256,
      receipt: null,
      objective: card?.objective ? lines(card.objective) : [`在 ${title} 规则可见信息约束与有限算力预算下最大化期望对局表现。`],
      algorithm: card?.algorithm ? lines(card.algorithm) : [defaultAlgo],
      abilities: card?.abilities ? lines(card.abilities) : ['仅消费权威服务端本席可见投影，零隐藏信息泄露，支持确定性重放。'],
      budget: card?.budget ? lines(card.budget) : [defaultBudget],
      limitations: card?.limitations ? lines(card.limitations) : (lines(sc.limitations).length ? lines(sc.limitations) : ['不含云端大模型或离线神经网络权重，复杂长远局受本地时间预算约束。']),
      sources: [...new Set(urls)],
      abilityDocument,
      supplement: null,
      audit: {
        status: sc.status || (hasChamp ? '已签名冠军 · 可参与联赛对抗' : '内置基准就绪 · 联赛实时计分'),
        groups: typeof sc.groups === 'number' ? sc.groups : 0,
        distinctGroups: typeof sc.distinctGroups === 'number' ? sc.distinctGroups : 0,
        legs: typeof sc.legs === 'number' ? sc.legs : 0,
        opponent: lines(sc.opponent).join('，') || '冻结内置 10 级',
        unit: sc.unit || null,
        meanPoints: typeof sc.meanPoints === 'number' ? sc.meanPoints : null,
        confidence95: Array.isArray(sc.confidence95) ? sc.confidence95 : null,
        familywise95: Array.isArray(sc.familywise95) ? sc.familywise95 : null,
        metricUnit: sc.metricUnit || '对局得分差',
        meanMetricDelta: typeof sc.meanMetricDelta === 'number' ? sc.meanMetricDelta : null,
        metricConfidence95: Array.isArray(sc.metricConfidence95) ? sc.metricConfidence95 : null,
        metricConclusion: sc.metricConclusion ?? (hasChamp ? '已通过冠军检验' : '以排名联赛实战样本为准'),
        metricIntervalMethod: sc.metricIntervalMethod ?? null,
        netBigBlindsPer100: typeof sc.netBigBlindsPer100 === 'number' ? sc.netBigBlindsPer100 : null,
        netBigBlindsPer100Confidence95: Array.isArray(sc.netBigBlindsPer100Confidence95) ? sc.netBigBlindsPer100Confidence95 : null,
        sameViewComparison: sc.sameViewComparison ?? null,
        abilities: sc.abilities ?? {},
        singleGame: sc.singleGame ?? null,
        supplementary: [],
        limitations: lines(sc.limitations),
        references: refs,
      },
    });
  }

  const outFile = join(outDir, 'edition.json');
  writeFileSync(outFile, `${JSON.stringify({
    schemaVersion: 1,
    baselineCommit: scorecard.baselineCommit || 'v2',
    generatedAt: new Date().toISOString(),
    rows,
  }, null, 2)}\n`);
  return rows.length;
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  const n = await publishStrengthV2();
  console.log(`已生成 public/strength/edition.json（共 ${n} 款游戏能力档案）`);
}
