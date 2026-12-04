// 本地权威服务 API 客户端（CONTRACT v1 + 赛事/策略/开发者路由）。无 DOM 依赖，可在 Node 测试中注入 fetch。

export class ApiError extends Error {
  constructor(status, message, body) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.body = body;
  }
}

const STATUS_TEXT = {
  400: '请求参数不合法',
  401: '未认证：缺少或无效的凭据',
  403: '无权访问此项数据',
  404: '找不到该资源',
  405: '不支持此请求方式',
  409: '状态冲突',
  413: '提交内容过大',
  415: '需要 JSON 请求',
  422: '内容未通过校验',
  429: '请求过于频繁，请稍后',
  500: '服务器内部错误',
  502: '上游服务未返回有效结果',
  503: '服务组件尚未加载',
};

export function describeStatus(status) {
  if (STATUS_TEXT[status]) return STATUS_TEXT[status];
  if (status >= 500) return `服务器错误（${status}）`;
  if (status >= 400) return `请求失败（${status}）`;
  return `未知状态（${status}）`;
}

export function newKey() {
  const c = globalThis.crypto;
  if (c && typeof c.randomUUID === 'function') return c.randomUUID();
  return `k-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

function errorDetail(data) {
  if (!data || typeof data !== 'object') return '';
  if (typeof data.error === 'string') return data.error;
  if (data.error && typeof data.error.message === 'string') return data.error.message;
  if (typeof data.message === 'string') return data.message;
  return '';
}

function query(params) {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(params || {})) {
    if (v === undefined || v === null || v === '') continue;
    q.set(k, String(v));
  }
  const s = q.toString();
  return s ? `?${s}` : '';
}

/** 逐页读取 /replay（from/limit 分页，服务端单页上限 256），合并为一个对象。fetchPage(from, limit) 返回单页。 */
export async function collectReplay(fetchPage, { limit = 128, maxPages = 400 } = {}) {
  let from = 1;
  let merged = null;
  for (let page = 0; page < maxPages; page++) {
    const data = await fetchPage(from, limit);
    if (!data || typeof data !== 'object') break;
    if (!merged) merged = { ...data, events: [] };
    if (page === 0 && data.initial !== undefined) merged.initial = data.initial;
    const evs = Array.isArray(data.events) ? data.events : [];
    merged.events.push(...evs);
    merged.sequence = data.sequence ?? merged.sequence;
    const next = Number.isSafeInteger(data.nextSequence) ? data.nextSequence : null;
    merged.nextSequence = next;
    if (next == null || next <= from || !evs.length) break;
    from = next;
  }
  return merged || { events: [] };
}

export function createApi({ base = '', fetchImpl } = {}) {
  const doFetch = fetchImpl || ((...args) => globalThis.fetch(...args));

  async function request(method, path, { body, token, signal, headers: extra } = {}) {
    const headers = { Accept: 'application/json', ...(extra || {}) };
    // 服务端对所有 POST 要求 application/json，即使没有参数也提交空对象。
    const payload = method === 'POST' && body === undefined ? {} : body;
    if (payload !== undefined) headers['Content-Type'] = 'application/json';
    if (token) headers.Authorization = `Bearer ${token}`;
    let res;
    try {
      res = await doFetch(base + path, {
        method,
        headers,
        body: payload === undefined ? undefined : JSON.stringify(payload),
        signal,
        cache: 'no-store',
      });
    } catch (err) {
      if (err && err.name === 'AbortError') throw err;
      throw new ApiError(0, '无法连接本地服务（默认 127.0.0.1:4317），请确认已运行 npm start', null);
    }
    const text = await res.text();
    let data = null;
    if (text) {
      try { data = JSON.parse(text); } catch { data = { raw: text }; }
    }
    if (!res.ok) {
      const detail = errorDetail(data);
      throw new ApiError(res.status, detail ? `${describeStatus(res.status)}：${detail}` : describeStatus(res.status), data);
    }
    return data;
  }

  const enc = encodeURIComponent;
  const api = {
    request,
    catalog: () => request('GET', '/api/catalog'),
    createMatch: (body) => request('POST', '/api/matches', { body }),
    getMatch: (id, token) => request('GET', `/api/matches/${enc(id)}`, { token }),
    act: (id, token, { action, sequence, key }) =>
      request('POST', `/api/matches/${enc(id)}/actions`, { token, body: { action, sequence, key } }),
    step: (id, token, { sequence, key }) =>
      request('POST', `/api/matches/${enc(id)}/step`, { token, body: { sequence, key } }),
    undoMatch: (id, token, { sequence, key }) =>
      request('POST', `/api/matches/${enc(id)}/undo`, { token, body: { sequence, key } }),
    previewAction: (id, token, { action }) =>
      request('POST', `/api/matches/${enc(id)}/preview`, { token, body: { action } }),
    resignMatch: (id, token, { sequence, key }) =>
      request('POST', `/api/matches/${enc(id)}/resign`, { token, body: { sequence, key } }),
    analysis: (id, token, { seat, strategy } = {}) =>
      request('GET', `/api/matches/${enc(id)}/analysis${query({ seat, strategy })}`, { token }),
    replay: (id, token, { from, limit } = {}) =>
      request('GET', `/api/matches/${enc(id)}/replay${query({ from, limit })}`, { token }),
    /** 读取完整回放：超过单页（默认 128）时按 nextSequence 继续翻页。 */
    replayAll: (id, token, { limit = 128 } = {}) =>
      collectReplay((from, lim) => api.replay(id, token, { from, limit: lim }), { limit }),

    // Bot 策略（服务端为准）
    botCompile: (body) => request('POST', '/api/bots/compile', { body }),
    botValidate: (body) => request('POST', '/api/bots/validate', { body }),

    // 赛事（赛事 token 为 Bearer）
    createTournament: (body) => request('POST', '/api/tournaments', { body }),

    // 60Hz 实时竞技场房间（Tanks V2 / Tetris V2）
    createRealtimeRoom: (body) => request('POST', '/api/realtime/rooms', { body }),
    getRealtimeRoom: (id, token) => request('GET', `/api/realtime/rooms/${enc(id)}`, { token }),
    getRealtimeReplay: (id) => request('GET', `/api/realtime/rooms/${enc(id)}/replay`),
    controlRealtimeRoom: (id, token, action) =>
      request('POST', `/api/realtime/rooms/${enc(id)}/control`, { token, body: { action } }),

    // Track B AI 算法运行时
    listAgents: () => request('GET', '/api/agents'),
    registerAgent: (body) => request('POST', '/api/agents/register', { body }),
    runArenaMatch: (body) => request('POST', '/api/agents/arena-match', { body }),
    tournament: (id, token) => request('GET', `/api/tournaments/${enc(id)}`, { token }),
    joinTournament: (id, token, body) => request('POST', `/api/tournaments/${enc(id)}/join`, { token, body }),
    startTournament: (id, token, body = { fillBots: true }) => request('POST', `/api/tournaments/${enc(id)}/start`, { token, body }),
    nextFixture: (id, token) => request('POST', `/api/tournaments/${enc(id)}/next`, { token, body: {} }),
    settleFixture: (id, token, { fixtureId, matchId }) =>
      request('POST', `/api/tournaments/${enc(id)}/settle`, { token, body: { fixtureId, matchId } }),
    forfeit: (id, token, playerId) => request('POST', `/api/tournaments/${enc(id)}/forfeit`, { token, body: { playerId } }),
    tournamentReplay: (id, token) => request('GET', `/api/tournaments/${enc(id)}/replay`, { token }),

    // 开发者座位视图：同时需要对局 Bearer 凭据与本机 developer-key 口令（只在内存中保存）。
    developerAnalysis: (id, token, password, seat) =>
      request('GET', `/api/matches/${enc(id)}/developer/analysis${query({ seat })}`, {
        token, headers: { 'X-Arena-Developer': password },
      }),
    developerReplay: (id, token, password, seat, { from = 1, limit = 128 } = {}) =>
      request('GET', `/api/matches/${enc(id)}/developer/replay${query({ seat, from, limit })}`, {
        token, headers: { 'X-Arena-Developer': password },
      }),
    developerReplayAll: (id, token, password, seat, { limit = 128 } = {}) =>
      collectReplay((from, lim) => api.developerReplay(id, token, password, seat, { from, limit: lim }), { limit }),

    // 公开排名联赛
    league: (path, { body, token, dev } = {}) => {
      const headers = dev ? { 'X-Arena-Developer': dev } : {};
      return request(body === undefined ? 'GET' : 'POST', `/api/league/${path}`, { token, body, headers });
    },
  };
  return api;
}
