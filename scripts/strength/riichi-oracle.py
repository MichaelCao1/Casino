"""Calculate first-discard shanten and improving tiles using a pinned, offline distribution."""
from collections import Counter
from functools import lru_cache
from hashlib import sha256
import json
from pathlib import Path
import sys

WHEEL_SHA256 = "536b93a3940a179c17494c5c5c9e388c4d52dbadd395ff7f6d941059f7f7742d"
wheel = Path(sys.argv[1]).resolve(strict=True)
if sha256(wheel.read_bytes()).hexdigest() != WHEEL_SHA256:
    raise ValueError("Expected the unmodified mahjong 2.3.0 wheel")
sys.path.insert(0, str(wheel))
from mahjong.shanten import Shanten

CODES = [str(rank) + suit for suit, count in (("m", 9), ("p", 9), ("s", 9), ("z", 7)) for rank in range(1, count + 1)]


@lru_cache(maxsize=65536)
def shanten(tiles):
    return Shanten.calculate_shanten(tiles)


def evaluate(frame):
    hand = frame["hand"]
    indicators = frame["indicators"]
    if len(hand) != 14 or len(indicators) != 1 or set(hand + indicators) - set(CODES):
        raise ValueError("Expected one visible opening hand and its public dora indicator")
    in_hand = Counter(hand)
    observed = in_hand + Counter(indicators)
    if any(n > 4 for n in observed.values()):
        raise ValueError("More than four copies of a visible tile")
    counts = [in_hand[code] for code in CODES]
    results = {}
    for out, discard in enumerate(CODES):
        if not counts[out]:
            continue
        counts[out] -= 1
        distance = shanten(tuple(counts))
        improving = 0
        for index, draw in enumerate(CODES):
            available = 4 - observed[draw]
            if available:
                counts[index] += 1
                if shanten(tuple(counts)) < distance:
                    improving += available
                counts[index] -= 1
        results[discard] = {"shanten": distance, "improvingTiles": improving}
        counts[out] += 1
    return results


if __name__ == "__main__":
    print(json.dumps([evaluate(row) for row in json.load(sys.stdin)], separators=(",", ":")))

