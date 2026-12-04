"""Publish complete verified reviewer decisions into an author's ignored workspace."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import uuid

from relay import (MODEL, MissingVerdict, ReviewRepair, check_scope, config, decision_from_attempt,
                   final_event, fingerprint, git, load_job, read, write)


def hash_file(path):
    with path.open("rb") as stream:
        return hashlib.file_digest(stream,"sha256").hexdigest()


def model_session(folder):
    with (folder/"cli.jsonl").open(encoding="utf-8-sig") as stream:
        first=json.loads(next(line for line in stream if line.strip()))
    result=final_event(folder/"cli.jsonl")
    if (first.get("event")!="init" or first.get("init",{}).get("model")!=MODEL
            or first.get("conversation_id")!=result.get("conversation_id") or read(folder/"exit.json").get("exit")!=0):
        raise MissingVerdict("missing model initialization, success or exit proof")
    return result


def source_digest(folder,result):
    # The reported field only identifies the claimed candidate. Attribution and
    # the whole structured decision are verified again by decision_from_attempt.
    for value in [result.get("response"),*[(p.read_text(encoding="utf-8-sig") if p.is_file() and p.stat().st_size<=2*1024*1024 else None)
                  for p in (folder/"workspace/verdict.submitted.json",folder/"verdict.submitted.json")]]:
        if not isinstance(value,str):continue
        try:info=json.loads(re.sub(r"^```(?:json)?\s*|\s*```$","",value.strip()))
        except ValueError:continue
        if isinstance(info,dict) and re.fullmatch(r"[a-f0-9]{64}",str(info.get("digest",""))):return info["digest"]
    raise MissingVerdict("reviewer did not bind a candidate")


def preserve_repair(cfg,job,folder,result,digest,verdict,author_id):
    game=job["id"];base=cfg["root"]/"attempts"/game
    if (folder.parent.resolve()!=base.resolve() or not re.fullmatch(r"\d+-review",folder.name)
            or not author_id or result["conversation_id"]==author_id
            or verdict.get("verdict")!="repair" or verdict.get("digest")!=digest):
        raise ValueError("wrong game, author identity or repair binding")
    actual=model_session(folder)
    if actual!=result:raise ValueError("review terminal changed")
    try:decision_from_attempt(folder,result,digest)
    except ReviewRepair as repair:
        if repair.verdict!=verdict:raise ValueError("review decision changed")
    else:raise ValueError("review did not request a repair")
    workspace=folder/"workspace";binding="reviewer-declared historical digest"
    if workspace.is_dir():
        check_scope({**job,"files":[*job["files"],"verdict.submitted.json"]},workspace)
        if fingerprint(job,workspace)!=digest:raise ValueError("review evidence belongs to other candidate bytes")
        binding="frozen reviewed four-file snapshot"
    log=folder/"cli.jsonl";exit_record=folder/"exit.json"
    packet={"schemaVersion":1,"game":game,"attempt":int(folder.name.split("-")[0]),"candidateDigest":digest,
            "candidateBinding":binding,"reviewerModel":MODEL,"authorSession":author_id,"reviewerSession":result["conversation_id"],
            "reviewLogSha256":hash_file(log),"reviewExitSha256":hash_file(exit_record),"decision":verdict}
    central=folder/"repair-evidence.json"
    if central.is_file() and read(central)!=packet:raise ValueError("archived review packet differs from original transcript")
    if not central.is_file():write(central,packet)
    file_hash=hash_file(central);work=Path(job["directory"]).resolve()
    relative=".arena-local/review/"+folder.name+"-"+file_hash+".json"
    target=work/relative
    if target.resolve()!=target or target.parent.parent.parent!=work:raise ValueError("author note escaped private workspace")
    git(work,"check-ignore","--quiet","--",relative)
    target.parent.mkdir(parents=True,exist_ok=True)
    if not target.is_file() or hash_file(target)!=file_hash:
        temp=target.with_name(target.name+"."+uuid.uuid4().hex+".tmp")
        try:
            temp.write_bytes(central.read_bytes())
            if hash_file(temp)!=file_hash:raise ValueError("copied review packet checksum mismatch")
            os.replace(temp,target)
        finally:temp.unlink(missing_ok=True)
    return {"path":relative,"sha256":file_hash,"digest":digest,"attempt":packet["attempt"]}


def sync_game(cfg,job):
    base=cfg["root"]/"attempts"/job["id"];packets=[];author=None
    for folder in sorted(base.glob("*-*")):
        if not (folder/"exit.json").is_file():continue
        try:
            result=model_session(folder)
        except (ValueError,OSError,StopIteration):continue
        if folder.name.endswith("-author"):
            author=result["conversation_id"];continue
        if not folder.name.endswith("-review") or not author:continue
        try:
            snapshot=folder/"workspace"
            digest=fingerprint(job,snapshot) if snapshot.is_dir() else source_digest(folder,result)
            decision_from_attempt(folder,result,digest)
        except MissingVerdict:
            # An empty or access-denied review carries no repair decision.
            continue
        except ReviewRepair as repair:
            packets.append(preserve_repair(cfg,job,folder,result,digest,repair.verdict,author))
    return packets


if __name__=="__main__":
    parser=argparse.ArgumentParser();parser.add_argument("config",type=Path)
    option=parser.parse_args();cfg=config(option.config)
    for path in sorted((cfg["root"]/"jobs").glob("*.json")):
        job=load_job(path,cfg);notes=sync_game(cfg,job)
        for note in notes:print(job["id"],note["attempt"],note["path"],flush=True)
