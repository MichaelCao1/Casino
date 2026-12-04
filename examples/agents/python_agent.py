#!/usr/bin/env python3
"""
百局会所 V2 Track B — Python 3 stdio JSON-Lines 示例算法 Agent。
同时支持回合制棋牌游戏（act 模式）与 60Hz 即时全向坦克大战 V2（realtime 模式）。
完全只依赖 Python 标准库，具备局内状态记忆（turn_count / target_history）。
"""
import json
import math
import sys


class ArenaPythonAgent:
    def __init__(self, config):
        self.config = config or {}
        self.seat = self.config.get("seat", 0)
        self.turns = 0
        self.last_target = None

    def choose_turn_action(self, obs, legal):
        self.turns += 1
        if not legal:
            return None
        ids = [a["id"] if isinstance(a, dict) else str(a) for a in legal]
        # 优先选择包含胡/自摸/绝杀或居中落子的启发式示例
        for pref in ("tsumo", "ron", "win", "fire", "hard_drop"):
            for aid in ids:
                if aid == pref or aid.startswith(pref + ":"):
                    return aid
        # 五子棋/围棋：偏好棋盘中心附近
        best_id = ids[0]
        best_score = -1e9
        for a in legal:
            aid = a["id"] if isinstance(a, dict) else str(a)
            score = 0.0
            if isinstance(a, dict) and isinstance(a.get("x"), (int, float)) and isinstance(a.get("y"), (int, float)):
                score = -(abs(a["x"] - 7) + abs(a["y"] - 7))
            elif "," in aid:
                parts = aid.split(",")
                if len(parts) == 2 and parts[0].isdigit() and parts[1].isdigit():
                    score = -(abs(int(parts[0]) - 7) + abs(int(parts[1]) - 7))
            if score > best_score:
                best_score = score
                best_id = aid
        return best_id

    def choose_realtime_tank(self, obs):
        self.turns += 1
        tanks = obs.get("tanks", [])
        me = next((t for t in tanks if t.get("seat") == self.seat), None)
        if not me or not me.get("alive"):
            return {"moveX": 0, "moveY": 0, "turretAngle": 0, "fire": False, "dash": False}
        enemies = [t for t in tanks if t.get("seat") != self.seat and t.get("alive") and not t.get("stealthed")]
        move_x, move_y = 0.0, 0.0
        zone = obs.get("zone") or {}
        zx, zy = zone.get("cx", 600), zone.get("cy", 450)
        if enemies:
            target = min(enemies, key=lambda e: math.hypot(e["x"] - me["x"], e["y"] - me["y"]))
            self.last_target = target["seat"]
            dx, dy = target["x"] - me["x"], target["y"] - me["y"]
            dist = math.hypot(dx, dy) or 1.0
            lead_t = min(0.8, dist / 570.0)
            aim_x = target["x"] + target.get("vx", 0) * lead_t
            aim_y = target["y"] + target.get("vy", 0) * lead_t
            angle = math.atan2(aim_y - me["y"], aim_x - me["x"])
            # 侧移绕行 + 保持中距
            strafe = 1.0 if (self.turns // 30) % 2 == 0 else -1.0
            move_x = (-dy / dist) * strafe + (dx / dist) * (0.6 if dist > 300 else -0.5)
            move_y = (dx / dist) * strafe + (dy / dist) * (0.6 if dist > 300 else -0.5)
            fire = me.get("ammo", 0) > 0
            return {"moveX": move_x, "moveY": move_y, "turretAngle": angle, "fire": fire, "dash": False}
        # 无人可见时朝安全区中心巡逻
        dx, dy = zx - me["x"], zy - me["y"]
        dist = math.hypot(dx, dy) or 1.0
        return {"moveX": dx / dist, "moveY": dy / dist, "turretAngle": math.atan2(dy, dx), "fire": False, "dash": False}


def main():
    agent = None
    for raw in sys.stdin:
        line = raw.strip()
        if not line:
            continue
        try:
            msg = json.loads(line)
        except Exception:
            continue
        mtype = msg.get("type")
        if mtype == "init":
            agent = ArenaPythonAgent(msg.get("config") or {})
            sys.stdout.write(json.dumps({"ok": True, "name": "Python Track-B Example Agent"}) + "\n")
            sys.stdout.flush()
        elif mtype == "act":
            obs = msg.get("obs") or {}
            legal = msg.get("legal") or []
            if isinstance(obs, dict) and "tanks" in obs and "arena" in obs and not legal:
                res = {"input": agent.choose_realtime_tank(obs), "turns": agent.turns}
            else:
                res = {"action": agent.choose_turn_action(obs, legal), "turns": agent.turns}
            sys.stdout.write(json.dumps(res) + "\n")
            sys.stdout.flush()
        elif mtype == "close":
            break


if __name__ == "__main__":
    main()
