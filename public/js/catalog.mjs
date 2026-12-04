// 15 款玩法的前端目录元数据。服务端 /api/catalog 为准，本表只补齐展示文案与离线回退。

export const GAME_IDS = Object.freeze([
  'go', 'gomoku', 'mj-riichi', 'mj-sichuan', 'mj-guangdong', 'mj-tuidaohu', 'mj-hunan', 'mj-changsha',
  'tanks', 'xiangqi', 'chess', 'holdem', 'blackjack', 'chinese-poker', 'tetris',
]);

export const CATEGORIES = Object.freeze([
  { id: 'all', label: '全部' },
  { id: 'board', label: '棋类' },
  { id: 'mahjong', label: '麻将' },
  { id: 'cards', label: '纸牌' },
  { id: 'arcade', label: '街机' },
]);

const META = {
  go: { title: '围棋', category: 'board', minSeats: 2, maxSeats: 2, blurb: '19 路棋盘，数子计分，开局前公示贴目', renderer: 'intersection' },
  gomoku: { title: '五子棋', category: 'board', minSeats: 2, maxSeats: 2, blurb: '15 路自由规则，横竖斜先连成五子者胜', renderer: 'intersection' },
  'mj-riichi': { title: '日本立直麻将', category: 'mahjong', minSeats: 4, maxSeats: 4, blurb: '立直、役种与符番计分，赤宝牌按桌规', renderer: 'generic' },
  'mj-sichuan': { title: '四川麻将', category: 'mahjong', minSeats: 4, maxSeats: 4, blurb: '血战到底，先定缺，胡牌后其余三家继续', renderer: 'generic' },
  'mj-guangdong': { title: '广东麻将', category: 'mahjong', minSeats: 4, maxSeats: 4, blurb: '起胡番数门槛、杠牌与封顶赔付', renderer: 'generic' },
  'mj-tuidaohu': { title: '推倒胡', category: 'mahjong', minSeats: 4, maxSeats: 4, blurb: '禁吃可碰杠，点炮与自摸规则明示', renderer: 'generic' },
  'mj-hunan': { title: '湖南麻将', category: 'mahjong', minSeats: 4, maxSeats: 4, blurb: '红中癞子、乱将与抓鸟结算', renderer: 'generic' },
  'mj-changsha': { title: '长沙麻将', category: 'mahjong', minSeats: 4, maxSeats: 4, blurb: '二五八将、起手胡与扎鸟', renderer: 'generic' },
  tanks: { title: '坦克大战', category: 'arcade', minSeats: 4, maxSeats: 6, defaultSeats: 4, blurb: '4 到 6 辆坦克全向实时机动、360° 瞄准与弹道跳弹交火', renderer: 'tanks' },
  xiangqi: { title: '中国象棋', category: 'board', minSeats: 2, maxSeats: 2, blurb: '马腿、炮架与飞将，按竞赛规则判长将', renderer: 'royal-boards' },
  chess: { title: '国际象棋', category: 'board', minSeats: 2, maxSeats: 2, blurb: '标准开局，易位、吃过路兵与升变', renderer: 'royal-boards' },
  holdem: { title: '德州扑克', category: 'cards', minSeats: 2, maxSeats: 7, defaultSeats: 6, blurb: '无限注德州 · 单桌淘汰锦标赛或单手练习', renderer: 'holdem' },
  blackjack: { title: '二十一点', category: 'cards', minSeats: 1, maxSeats: 7, defaultSeats: 1, blurb: '庄家单列，分牌、加倍与软 17 规则公示', renderer: 'blackjack' },
  'chinese-poker': { title: '十三水', category: 'cards', minSeats: 2, maxSeats: 4, defaultSeats: 4, blurb: '13 张牌摆成 3、5、5 三墩，实时牌型与倒水预警', renderer: 'chinese-poker' },
  tetris: { title: '俄罗斯方块', category: 'arcade', minSeats: 1, maxSeats: 2, defaultSeats: 1, blurb: '7-bag 实时重力、Hold 暂存、SRS 与同序/对战比拼', renderer: 'tetromino' },
};

const CATEGORY_ALIASES = new Map([
  ['board', 'board'], ['chess', 'board'], ['boardgame', 'board'], ['board-game', 'board'], ['棋类', 'board'], ['棋', 'board'],
  ['mahjong', 'mahjong'], ['tiles', 'mahjong'], ['麻将', 'mahjong'],
  ['cards', 'cards'], ['card', 'cards'], ['poker', 'cards'], ['纸牌', 'cards'], ['扑克', 'cards'], ['牌类', 'cards'],
  ['arcade', 'arcade'], ['action', 'arcade'], ['realtime', 'arcade'], ['街机', 'arcade'],
]);

export function normalizeCategory(raw, id) {
  if (typeof raw === 'string') {
    const k = raw.trim().toLowerCase();
    if (CATEGORY_ALIASES.has(k)) return CATEGORY_ALIASES.get(k);
  }
  if (META[id]) return META[id].category;
  if (typeof id === 'string' && id.startsWith('mj-')) return 'mahjong';
  return 'board';
}

export function categoryLabel(cat) {
  const c = CATEGORIES.find((x) => x.id === cat);
  return c ? c.label : '其他';
}

function posInt(v, d) {
  return Number.isInteger(v) && v > 0 ? v : d;
}

export function gameMeta(id) {
  return META[id] || null;
}

/** 赛事模板的报名人数边界（与 events/README 的计分约定一致；服务端仍会校验）。 */
export const TOURNAMENT_LIMITS = Object.freeze({
  holdem: { min: 2, max: 7, format: '单桌 freezeout' },
  go: { min: 2, max: 32, format: '单循环' },
  gomoku: { min: 2, max: 32, format: '单循环' },
  xiangqi: { min: 2, max: 32, format: '单循环' },
  chess: { min: 2, max: 32, format: '单循环' },
  'chinese-poker': { min: 2, max: 4, format: '一轮一局累计局分' },
  blackjack: { min: 1, max: 7, format: '固定手数排筹码' },
  tanks: { min: 4, max: 6, format: '多轮积分对抗赛' },
  tetris: { min: 1, max: 8, format: '同序多轮得分赛' },
});

export function tournamentLimits(id) {
  if (TOURNAMENT_LIMITS[id]) return TOURNAMENT_LIMITS[id];
  if (typeof id === 'string' && id.startsWith('mj-')) return { min: 4, max: 32, format: '四人一桌固定轮数' };
  return null;
}

/** ruleSummary 可能是文本、文本数组或键值对象，统一成 [{label?, text}] 以便开局前展示。 */
export function ruleLines(summary) {
  if (summary == null) return [];
  if (typeof summary === 'string') return summary.split(/\n+/).map((t) => t.trim()).filter(Boolean).map((text) => ({ text }));
  if (Array.isArray(summary)) {
    return summary.flatMap((x) => {
      if (typeof x === 'string') return x.trim() ? [{ text: x.trim() }] : [];
      if (x && typeof x === 'object') {
        const label = x.label ?? x.title ?? x.name ?? null;
        const text = x.text ?? x.value ?? x.description ?? x.detail ?? null;
        if (text != null) return [{ label: label != null ? String(label) : null, text: String(text) }];
        return [{ text: JSON.stringify(x) }];
      }
      return x == null ? [] : [{ text: String(x) }];
    });
  }
  if (typeof summary === 'object') {
    return Object.entries(summary).filter(([, v]) => v != null).map(([k, v]) => ({
      label: k, text: typeof v === 'object' ? JSON.stringify(v) : String(v),
    }));
  }
  return [{ text: String(summary) }];
}

/** 合并服务端目录与本地元数据，始终按合同顺序输出 15 项，额外 ID 追加在后。
 *  服务端字段（version、botContract、ruleSummary、publicOptions 等）原样保留。 */
export function mergeCatalog(serverGames) {
  const list = Array.isArray(serverGames) ? serverGames : [];
  const byId = new Map(list.filter((g) => g && typeof g.id === 'string').map((g) => [g.id, g]));
  const ids = [...GAME_IDS, ...[...byId.keys()].filter((id) => !GAME_IDS.includes(id))];
  return ids.map((id) => {
    const meta = META[id] || { title: id, category: 'board', minSeats: 2, maxSeats: 2, blurb: '通用适配视图', renderer: 'generic' };
    const srv = byId.get(id);
    const minSeats = posInt(srv && srv.minSeats, meta.minSeats);
    const maxSeats = Math.max(minSeats, posInt(srv && srv.maxSeats, meta.maxSeats));
    const def = Math.min(maxSeats, Math.max(minSeats, meta.defaultSeats || minSeats));
    const title = srv && typeof srv.title === 'string' && srv.title.trim() ? srv.title.trim() : meta.title;
    return {
      ...(srv || {}),
      id,
      title,
      category: normalizeCategory(srv && srv.category, id),
      minSeats,
      maxSeats,
      defaultSeats: def,
      ready: Boolean(srv && srv.ready === true),
      listed: Boolean(srv),
      blurb: meta.blurb,
      renderer: meta.renderer || 'generic',
      version: srv && srv.version != null ? srv.version : null,
      botContract: srv && srv.botContract && typeof srv.botContract === 'object' ? srv.botContract : null,
      ruleSummary: srv && srv.ruleSummary != null ? srv.ruleSummary : null,
      publicOptions: srv && Array.isArray(srv.publicOptions) ? srv.publicOptions.slice() : [],
    };
  });
}

export function seatRange(g) {
  const out = [];
  for (let i = g.minSeats; i <= g.maxSeats; i++) out.push(i);
  return out;
}

export function seatsLabel(g) {
  return g.minSeats === g.maxSeats ? `${g.minSeats} 人` : `${g.minSeats}–${g.maxSeats} 人`;
}

export function modesLabel(g) {
  if (g.minSeats === 1) return '单人或对 Bot，可 Bot 观战';
  return '真人对 Bot，可 Bot 观战';
}
