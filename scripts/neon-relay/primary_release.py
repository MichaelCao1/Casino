"""Primary-controlled publication of an exact, independently approved local revision."""
import argparse
import hashlib
import json
import re
import subprocess
from datetime import datetime, timezone
from pathlib import Path

from guardian import (digest_tree, gate, identify_database, official_process, port_free, publish,
                      qualified_season, require_controller, smoke, start_server, worktrees)
from relay import CREATE_HIDDEN, config, git, lock, now, read, write

PREVIEW=4339
REVIEWER="GPT 6.2 Astra Max"
FILES=("candidate.json","full-test.log","clean-test.log","browser-journey.json","neon-receipts.json",
       "postflight.json","league-smoke.json","live-browser.json","rollout.md")


def sha256(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def signoff(cfg,sha,scope,preview_sha=None):
    # The publisher has no operation for creating or overwriting signoffs.
    plain=cfg["root"]/"audit-signoffs"/(sha+"-"+scope+".json")
    if not plain.is_file() or plain!=plain.resolve() or cfg["repository"] in plain.parents:
        raise ValueError("missing independent external "+scope+" signoff")
    signed=read(plain)
    if (signed.get("sha")!=sha or signed.get("scope")!=scope or signed.get("reviewer")!=REVIEWER
            or signed.get("decision")!="approve" or not isinstance(signed.get("reason"),str) or not signed["reason"].strip()
            or not isinstance(signed.get("reviewedUtc"),str)):
        raise ValueError("independent signoff does not authorize this exact revision and scope")
    when=datetime.fromisoformat(signed["reviewedUtc"].replace("Z","+00:00"))
    if when.utcoffset() is None or when>datetime.now(timezone.utc):raise ValueError("invalid independent signature time")
    if scope=="production" and signed.get("previewSha256")!=preview_sha:
        raise ValueError("production signoff does not bind the exact 4339 preview receipt")
    return sha256(plain)


def verified_candidate(cfg,folder,sha):
    preview=folder/"preview.json";record=read(preview)
    if record.get("sha")!=sha or record.get("port")!=PREVIEW or set(record.get("evidence",{}))!=set(FILES):
        raise ValueError("preview receipt does not cover this revision and evidence set")
    for filename,expected in record["evidence"].items():
        if sha256(folder/"gate"/filename)!=expected:raise ValueError("preview artifact changed: "+filename)
    if record.get("previewSignoffSha256")!=signoff(cfg,sha,"preview"):raise ValueError("preview signoff changed")
    candidate=read(folder/"gate/candidate.json");clean=Path(candidate["checkout"]).resolve()
    if (candidate.get("sha")!=sha or candidate.get("candidatePort")!=PREVIEW or clean.parent!=(cfg["root"]/"editions")
            or digest_tree(clean)!=sha or Path(candidate["previewData"]).resolve()!=folder/"gate/candidate-data"):
        raise ValueError("preview checkout or storage no longer matches the frozen revision")
    return candidate,sha256(preview)


def preview_alive(cfg,candidate,folder):
    if port_free(PREVIEW):
        child=start_server(Path(candidate["checkout"]),Path(candidate["previewData"]),PREVIEW,folder/"preview-resumed")
        try:
            if smoke(PREVIEW)!=candidate["catalog"] or official_process(PREVIEW)["pid"]!=child.pid:
                raise ValueError("resumed preview identity differs")
            identify_database(PREVIEW,Path(candidate["previewData"])/"arena.sqlite")
        except Exception:
            if child.poll() is None:child.terminate();child.wait(timeout=15)
            raise
    else:
        process=official_process(PREVIEW)
        expected=(Path(candidate["checkout"])/"src/server/index.mjs").as_posix().casefold()
        args=process["cmd"].replace("\\","/").casefold()
        if process["name"].lower()!="node.exe" or expected not in args:raise ValueError("4339 belongs to another program")
        identify_database(PREVIEW,Path(candidate["previewData"])/"arena.sqlite")
        if smoke(PREVIEW)!=candidate["catalog"]:raise ValueError("preview catalog changed")


def main(command,cfg,sha):
    if not re.fullmatch(r"[a-f0-9]{40}",sha):raise ValueError("an explicit full lowercase Git SHA is required")
    require_controller(cfg,True)
    with lock(cfg["root"]/"edition-release.lock"):
        require_controller(cfg,True)
        tree=worktrees(cfg["repository"]).get("strength/integration")
        if tree is None:raise ValueError("missing integration checkout")
        head=digest_tree(tree)
        if command!="close-preview" and head!=sha:raise ValueError("clean strength/integration must be at the exact requested SHA")
        folder=cfg["root"]/"primary-release"/sha
        folder.mkdir(parents=True,exist_ok=True)
        preview=folder/"preview.json"
        if command=="close-preview":
            candidate,_=verified_candidate(cfg,folder,sha)
            if not port_free(PREVIEW):
                before=official_process(PREVIEW)
                preview_alive(cfg,candidate,folder)
                if official_process(PREVIEW)!=before:raise ValueError("preview process changed")
                require_controller(cfg,True)
                subprocess.run(["powershell","-NoProfile","-Command",f"Stop-Process -Id {int(before['pid'])} -ErrorAction Stop"],
                               check=True,timeout=15,creationflags=CREATE_HIDDEN)
            return {"phase":"preview-closed","sha":sha,"port":PREVIEW}
        if command=="verify-preview":
            approval=signoff(cfg,sha,"preview")
            if not preview.is_file():
                area=folder/"gate";area.mkdir(exist_ok=True)
                existing=area/"candidate.json"
                if existing.is_file():
                    pending=read(existing)
                    if pending.get("sha")!=sha or pending.get("candidatePort")!=PREVIEW:raise ValueError("unexpected earlier candidate receipt")
                    preview_alive(cfg,pending,folder)
                else:
                    if not port_free(PREVIEW):raise ValueError("4339 is in use; preview cannot replace an unrelated listener")
                    gate(cfg,tree,area,preview_port=PREVIEW,keep_preview=True)
                require_controller(cfg,True)
                if digest_tree(tree)!=sha or approval!=signoff(cfg,sha,"preview"):raise ValueError("preview authority or revision changed")
                write(preview,{"sha":sha,"at":now(),"port":PREVIEW,"previewSignoffSha256":approval,
                               "evidence":{name:sha256(area/name) for name in FILES}})
            candidate,digest=verified_candidate(cfg,folder,sha)
            preview_alive(cfg,candidate,folder)
            return {"phase":"preview","sha":sha,"receipt":str(preview),"previewSha256":digest,"port":PREVIEW}
        candidate,digest=verified_candidate(cfg,folder,sha)
        authority=signoff(cfg,sha,"production",digest)
        def check_authority():
            require_controller(cfg,True)
            if (digest_tree(tree)!=sha or verified_candidate(cfg,folder,sha)[1]!=digest
                    or signoff(cfg,sha,"production",digest)!=authority):
                raise ValueError("review, preview proof, or clean integration changed during publication")
        receipt=folder/"production/release.json"
        area=receipt.parent;area.mkdir(exist_ok=True)
        if command=="publish":
            if not receipt.is_file():
                preview_alive(cfg,candidate,folder)
            publish(cfg,tree,area,candidate,primary=True,signoff_check=check_authority)
        if not receipt.is_file():raise ValueError("the exact signed revision has not been published")
        live=read(receipt);proc=official_process(4317)
        deployment=cfg["root"]/"editions"/("production-"+sha)
        checkout=(deployment/"src/server/index.mjs").as_posix().casefold()
        if (live.get("sha")!=sha or live.get("port")!=4317 or Path(live.get("checkout","")).resolve()!=deployment
                or digest_tree(deployment)!=sha or proc["name"].lower()!="node.exe"
                or checkout not in proc["cmd"].replace("\\","/").casefold() or smoke(4317)!=candidate["catalog"]):
            raise ValueError("live 4317 disagrees with the signed release")
        identify_database(4317,cfg["repository"]/".arena-local/arena.sqlite")
        proof=area/"signed-publication.json"
        values={"sha":sha,"port":4317,"productionSignoffSha256":authority,"previewSha256":digest,
                "releaseSha256":sha256(receipt),"postflightSha256":sha256(area/"production/postflight.json")}
        if proof.is_file() and read(proof)!=values:raise ValueError("saved production evidence changed")
        if not proof.is_file():write(proof,values)
        if command=="publish":
            return {"phase":"published","sha":sha,"receipt":str(proof),"productionSignoffSha256":authority}
        area=folder/"season";area.mkdir(exist_ok=True)
        qualified_season(cfg,candidate,area,primary=True)
        return {"phase":"season","sha":sha,"receipt":str(area/"season.json"),"productionSignoffSha256":authority}


if __name__=="__main__":
    parser=argparse.ArgumentParser()
    parser.add_argument("command",choices=("verify-preview","publish","season","close-preview"))
    parser.add_argument("--config",type=Path,required=True);parser.add_argument("--sha",required=True)
    args=parser.parse_args();configuration=config(args.config)
    try:print(json.dumps(main(args.command,configuration,args.sha),ensure_ascii=False),flush=True)
    except (OSError,ValueError,KeyError,RuntimeError) as error:raise SystemExit(str(error))
