"""Join immutable game artifacts to their actual author and independent review CLI receipts."""
import argparse
import hashlib
import json
import re
import subprocess
import sys
from pathlib import Path

GAMES = "go gomoku chess xiangqi holdem blackjack chinese-poker mj-riichi mj-sichuan mj-guangdong mj-tuidaohu mj-hunan mj-changsha tanks tetris".split()
MODEL = "gemini-4-neon-xhigh"


def read(path):
    return json.loads(path.read_text(encoding="utf-8-sig"))


def session(relay, runs, game, stage, state):
    directory = runs / "attempts" / game / f"{state[stage+'Attempt']:03d}-{stage}"
    log = directory / "cli.jsonl"
    with log.open(encoding="utf-8-sig") as stream:
        start = json.loads(next(line for line in stream if line.strip()))
    assert start["event"] == "init" and start["init"]["model"] == MODEL
    ending = relay.final_event(log)
    identity = ending["conversation_id"]
    assert identity == start["conversation_id"] == state[stage+"Session"]
    exit_state = read(directory / "exit.json")
    assert exit_state["exit"] == state[stage+"Exit"] == 0
    receipt = dict(model=start["init"]["model"], session=identity, attempt=state[stage+"Attempt"],
                   finishedAt=exit_state["at"], logSha256=hashlib.sha256(log.read_bytes()).hexdigest())
    if stage=="review":
        decision=relay.decision_from_attempt(directory,ending,state["digest"])
        assert decision["verdict"]=="approve"
        receipt["verdict"]="approve"
        receipt["evidenceSha256"]=hashlib.sha256(decision["evidence"].encode()).hexdigest()
    return receipt


def collect(root, runs, game, relay):
    job=read(runs/"jobs"/(game+".json"))
    assert job["model"]==MODEL and job["id"]==game
    names=sorted(f"src/games/{game}/{name}" for name in ["champion.mjs","ABILITY.md","champion.json","champion.test.mjs"])
    assert sorted(job["files"])==names
    digest=relay.fingerprint(job, root)
    saves=[runs/"state"/(game+".json"),*sorted((runs/"superseded"/game).glob("*.json"),reverse=True)]
    for path in saves:
        state=read(path)
        if state.get("digest")!=digest or not state.get("candidate") or not state.get("reviewSession"):continue
        sha=state["candidate"]
        assert re.fullmatch("[0-9a-f]{40}",sha)
        for f in names:
            committed=subprocess.check_output(["git","-C",str(root),"show",sha+":"+f])
            assert committed.replace(b"\r\n",b"\n")==(root/f).read_bytes().replace(b"\r\n",b"\n")
        author=session(relay,runs,game,"author",state)
        reviewer=session(relay,runs,game,"review",state)
        assert author["session"]!=reviewer["session"]
        source=(root/f"src/games/{game}/champion.mjs").read_bytes().replace(b"\r\n",b"\n")
        return dict(game=game, candidateCommit=sha, artifactSha256=digest, policySha256=hashlib.sha256(source).hexdigest(),
                    author=author,reviewer=reviewer)
    raise ValueError("No independent receipt for current release bytes: "+game)


def main():
    args=argparse.ArgumentParser()
    args.add_argument("--root",type=Path,default=Path(__file__).resolve().parents[2])
    args.add_argument("--runs",type=Path,required=True)
    args.add_argument("--relay",type=Path)
    args.add_argument("--game",choices=GAMES)
    args.add_argument("--out",type=Path,required=True)
    opt=args.parse_args()
    root=opt.root.resolve()
    sys.path.insert(0,str(opt.relay or root/"scripts"/"neon-relay"))
    import relay
    rows=[collect(root,opt.runs.resolve(),g,relay) for g in ([opt.game] if opt.game else GAMES)]
    opt.out.parent.mkdir(parents=True,exist_ok=True)
    temporary=opt.out.with_suffix(".tmp")
    temporary.write_text(json.dumps({"schemaVersion":1,"rows":rows},ensure_ascii=False,indent=2)+"\n",encoding="utf-8")
    temporary.replace(opt.out)
    print(len(rows),"game author and independent reviewer receipts verified")


if __name__=="__main__":
    main()
