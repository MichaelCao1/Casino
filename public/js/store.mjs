// 本地持久化：对局令牌登记、偏好、策略库与赛事状态。可注入任意 Storage 接口。

export function memoryStorage() {
  const m = new Map();
  return {
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => { m.set(k, String(v)); },
    removeItem: (k) => { m.delete(k); },
  };
}

export function createStore(storage, prefix = 'arena.') {
  const s = storage || memoryStorage();
  const store = {
    get(key, fallback = null) {
      try {
        const raw = s.getItem(prefix + key);
        return raw == null ? fallback : JSON.parse(raw);
      } catch {
        return fallback;
      }
    },
    set(key, value) {
      try {
        s.setItem(prefix + key, JSON.stringify(value));
        return true;
      } catch {
        return false;
      }
    },
    remove(key) {
      try { s.removeItem(prefix + key); } catch { /* 忽略 */ }
    },
    listMatches() {
      const list = store.get('matches', []);
      return Array.isArray(list) ? list : [];
    },
    match(id) {
      return store.listMatches().find((m) => m.id === id) || null;
    },
    token(id) {
      const m = store.match(id);
      return m ? m.token || null : null;
    },
    rememberMatch(rec) {
      if (!rec || !rec.id) return;
      const list = store.listMatches().filter((m) => m.id !== rec.id);
      list.unshift({ ...rec, savedAt: Date.now() });
      store.set('matches', list.slice(0, 60));
    },
    updateMatch(id, patch) {
      const list = store.listMatches();
      const i = list.findIndex((m) => m.id === id);
      if (i < 0) return;
      list[i] = { ...list[i], ...patch };
      store.set('matches', list);
    },
    forgetMatch(id) {
      store.set('matches', store.listMatches().filter((m) => m.id !== id));
    },
  };
  return store;
}
