"""Local NDJSON bridge to a frozen Fullhouse bot. This process never serves HTTP."""
import hashlib
import json
import os
from pathlib import Path
import subprocess
import sys

ROOT = Path(sys.argv[1]).resolve()
REVISION = "e504793d480b1b975f25258d25939b45c6dbd5a4"
FILES = {
    "data/deep_cfr_model.npz": "1102326b68da95564de147106612df71cb891b42f0726ba0212d3b9a5bcae295",
    "data/preflop_equity.npz": "6b3b74778854fcebcd3179753c0252392e5f4118e6b623375c98fafa372863b3",
}

def git(*args):
    return subprocess.check_output(["git", "-C", str(ROOT), *args], text=True).strip()

if git("rev-parse", "HEAD") != REVISION or git("status", "--porcelain", "--", "bot", "data"):
    raise ValueError("Use the pristine pinned reference checkout")
for path, expected in FILES.items():
    if hashlib.sha256((ROOT / path).read_bytes()).hexdigest() != expected:
        raise ValueError("Reference checksum failed: " + path)

os.environ["BOT_DATA_DIR"] = str(ROOT / "data")
sys.path.insert(0, str(ROOT))
import eval7
from bot import bot
import numpy as np
from importlib.metadata import version

network_calls = 0
original_strategy = bot._DEEP_CFR.get_strategy

def counted_strategy(state):
    global network_calls
    network_calls += 1
    return original_strategy(state)

def fail_closed(state):
    raise RuntimeError("Reference entered its safe default on this request")

bot._DEEP_CFR.get_strategy = counted_strategy
bot._safe_default_action = fail_closed
if eval7.evaluate([eval7.Card(c) for c in ("As", "Ks", "Qs", "Js", "Ts")]) <= 0:
    raise RuntimeError("eval7 reference evaluator did not initialize")
print(json.dumps({"revision": REVISION, "files": FILES, "numpy": np.__version__, "eval7": version("eval7")}), flush=True)
for line in sys.stdin:
    request = json.loads(line)
    try:
        state = request["state"]
        if len(state["players"]) != 6 or len(state["your_cards"]) != 2:
            raise ValueError("Expected a single visible six-handed seat")
        if any(p.keys() - {"seat", "stack", "bet_this_street", "is_folded", "is_all_in"} for p in state["players"]):
            raise ValueError("Unexpected opponent data")
        # Independent common random numbers for each opposing seat's nth decision.
        bot._RNG.seed(int(request["decisionSeed"], 16))
        before = network_calls
        action = bot.decide(state)
        result = {"action": action, "source": "network" if network_calls > before else "short-stack-chart"}
    except Exception as exc:
        result = {"error": str(exc)}
    print(json.dumps(result), flush=True)
