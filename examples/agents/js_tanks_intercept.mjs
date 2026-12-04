// 百局会所 V2 Track B — JavaScript 沙盒有状态算法示例（支持 60Hz 即时坦克预判截击 & 通用棋牌启发式）。
export function createAgent(config = {}) {
  const seat = config.seat ?? 0;
  let stepCount = 0;
  let strafeDir = seat % 2 === 0 ? 1 : -1;

  return {
    act(obs, legal = []) {
      stepCount += 1;

      // 1. 60Hz 即时坦克大战 V2 连续控制模式
      if (obs && Array.isArray(obs.tanks) && obs.arena && (!legal || legal.length === 0)) {
        const me = obs.tanks.find((t) => t.seat === seat);
        if (!me || !me.alive) return { moveX: 0, moveY: 0, turretAngle: 0, fire: false, dash: false };
        if (stepCount % 35 === 0) strafeDir = -strafeDir;

        let mx = 0;
        let my = 0;
        let dash = false;

        // 躲避来袭炮弹
        for (const b of obs.bullets || []) {
          if (b.owner === seat && b.bounces === 0) continue;
          const spd = Math.hypot(b.vx, b.vy) || 1;
          const ux = b.vx / spd;
          const uy = b.vy / spd;
          const rx = me.x - b.x;
          const ry = me.y - b.y;
          const proj = rx * ux + ry * uy;
          if (proj > -10 && proj < 240) {
            const px = rx - ux * proj;
            const py = ry - uy * proj;
            const pd = Math.hypot(px, py);
            if (pd < 48) {
              mx += (pd > 1 ? px / pd : -uy) * 2.2;
              my += (pd > 1 ? py / pd : ux) * 2.2;
              if (proj < 110 && pd < 32 && me.dashReady) dash = true;
            }
          }
        }

        const enemies = obs.tanks.filter((t) => t.seat !== seat && t.alive && !t.stealthed);
        let turretAngle = me.turretAngle || 0;
        let fire = false;
        if (enemies.length) {
          enemies.sort((a, b) => Math.hypot(a.x - me.x, a.y - me.y) - Math.hypot(b.x - me.x, b.y - me.y));
          const target = enemies[0];
          const dx = target.x - me.x;
          const dy = target.y - me.y;
          const dist = Math.hypot(dx, dy) || 1;
          const tFlight = Math.min(0.95, dist / 570);
          turretAngle = Math.atan2((target.y + target.vy * tFlight) - me.y, (target.x + target.vx * tFlight) - me.x);
          mx += (-dy / dist) * strafeDir * 0.9 + (dx / dist) * (dist > 290 ? 0.8 : -0.5);
          my += (dx / dist) * strafeDir * 0.9 + (dy / dist) * (dist > 290 ? 0.8 : -0.5);
          fire = me.ammo > 0;
        } else if (obs.zone) {
          const dx = obs.zone.cx - me.x;
          const dy = obs.zone.cy - me.y;
          const d = Math.hypot(dx, dy) || 1;
          mx += dx / d;
          my += dy / d;
          turretAngle = Math.atan2(dy, dx);
        }
        return { moveX: mx, moveY: my, turretAngle, fire, dash };
      }

      // 2. 回合制游戏通用启发式
      if (!Array.isArray(legal) || !legal.length) return null;
      const ids = legal.map((a) => (typeof a === 'string' ? a : a.id));
      for (const pref of ['tsumo', 'ron', 'checkmate', 'fire', 'hard_drop', 'call', 'check']) {
        const hit = ids.find((id) => id === pref || id.startsWith(pref + ':'));
        if (hit) return hit;
      }
      // 棋类偏好中心落点
      let best = ids[0];
      let bestScore = -1e9;
      for (const a of legal) {
        const id = typeof a === 'string' ? a : a.id;
        let sc = 0;
        const m = /^(\d+),(\d+)$/.exec(id);
        if (m) sc = -(Math.abs(Number(m[1]) - 7) + Math.abs(Number(m[2]) - 7));
        if (sc > bestScore) { bestScore = sc; best = id; }
      }
      return best;
    },
  };
}
