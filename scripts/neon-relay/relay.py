"""Persistent, single-instance Antigravity build and independent review queue (Windows)."""
import argparse
from concurrent.futures import ThreadPoolExecutor
import contextlib
import hashlib
import json
import os
import re
import shutil
import subprocess
import sys
import time
import uuid
from datetime import datetime, timezone
from pathlib import Path

MODEL = "gemini-4-neon-xhigh"
ID = re.compile(r"[a-z0-9]+(?:-[a-z0-9]+)*\Z")
CREATE_HIDDEN = getattr(subprocess, "CREATE_NO_WINDOW", 0)


def now():
    return datetime.now(timezone.utc).isoformat()


def read(path):
    return json.loads(path.read_text(encoding="utf-8-sig"))


def write(path, data):
    path.parent.mkdir(parents=True, exist_ok=True)
    temp = path.with_name(path.name + "." + uuid.uuid4().hex + ".tmp")
    temp.write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding="utf-8")
    os.replace(temp, path)


@contextlib.contextmanager
def lock(path):
    import msvcrt
    path.parent.mkdir(parents=True, exist_ok=True)
    handle = path.open("a+b")
    try:
        handle.seek(0)
        msvcrt.locking(handle.fileno(), msvcrt.LK_NBLCK, 1)
        yield
    finally:
        handle.close()


def config(path):
    cfg = read(path)
    for name in ("root", "trees", "agy", "repository", "staging"):
        cfg[name] = Path(cfg[name]).resolve(strict=name not in ("root", "staging"))
    if any(not 1<=cfg.get(name,8)<=9 for name in ("authors","gameSlots")):
        raise ValueError("author and game slot caps must be 1–9, keeping one supervisor slot")
    return cfg


def load_job(path, cfg):
    job = read(path)
    work = Path(job["directory"])
    if not work.is_absolute():
        raise ValueError("directory must be absolute")
    work = work.resolve(strict=True)
    if not ID.fullmatch(job["id"]) or job["id"] != path.stem or job["model"] != MODEL:
        raise ValueError("job id or model mismatch")
    if work.parent != cfg["trees"] or not (work / ".git").is_file() or work == cfg["staging"]:
        raise ValueError("expected an isolated game worktree")
    if not isinstance(job["prompt"], str) or not job["prompt"].strip():
        raise ValueError("missing prompt")
    paths = job["files"]
    if not isinstance(paths, list) or not paths or len(paths) > 100 or len(set(paths)) != len(paths):
        raise ValueError("invalid declared output paths")
    for value in paths:
        relative = Path(value)
        if relative.is_absolute() or ".." in relative.parts or ".git" in relative.parts or not relative.parts:
            raise ValueError("invalid output path")
        target = (work / relative).resolve()
        if work not in target.parents:
            raise ValueError("output escapes worktree")
    job["directory"] = str(work)
    return job


def fingerprint(job, work):
    digest = hashlib.sha256()
    for name in sorted(job["files"]):
        path = (work / name).resolve()
        if work not in path.parents or not path.is_file() or not 0 < path.stat().st_size <= 12 * 1024 * 1024:
            raise ValueError("missing, empty or oversized artifact: " + name)
        data = path.read_bytes()
        if path.suffix == ".json":
            value = json.loads(data.decode("utf-8-sig"))
            if not value:
                raise ValueError("empty JSON artifact: " + name)
        # Git may normalize text when checking out the approved commit.
        if path.suffix.lower() in {".mjs", ".js", ".md", ".json", ".txt"}:
            data = data.replace(b"\r\n", b"\n")
        digest.update(name.replace("\\", "/").encode() + b"\0" + hashlib.sha256(data).digest())
    return digest.hexdigest()


def git(work, *args):
    result = subprocess.run(["git", "-C", str(work), *args], capture_output=True, timeout=90,
                            encoding="utf-8", errors="replace", creationflags=CREATE_HIDDEN)
    if result.returncode:
        raise ValueError((result.stderr or result.stdout or str(args))[-1500:])
    return result.stdout.strip()


def check_scope(job, work):
    changed = set()
    for args in (("diff", "--name-only", "-z"), ("diff", "--cached", "--name-only", "-z"),
                 ("ls-files", "--others", "--exclude-standard", "-z")):
        changed.update(filter(None, git(work, *args).split("\0")))
    unexpected = changed.difference(str(Path(p).as_posix()) for p in job["files"])
    if unexpected:
        raise ValueError("undeclared changes: " + ", ".join(sorted(unexpected))[:800])


def checks(job, work, log):
    stamp = fingerprint(job, work)
    commands = [["node", "--check", name] for name in job["files"] if name.endswith((".mjs", ".js"))]
    tests = [name for name in job["files"] if name.endswith((".test.mjs", ".test.js"))]
    if not tests:
        raise ValueError("missing declared executable .test.mjs or .test.js fixture")
    commands.append(["node", "--test", *tests])
    with log.open("ab") as stream:
        for args in commands:
            stream.write(("\n" + json.dumps(args) + "\n").encode())
            stream.flush()
            result = subprocess.run(args, cwd=work, stdout=stream, stderr=subprocess.STDOUT,
                                    stdin=subprocess.DEVNULL, timeout=900, creationflags=CREATE_HIDDEN)
            if result.returncode:
                tail = tail_bytes(log, 1800).decode("utf-8", "replace")
                raise ValueError("local check failed: " + " ".join(args) + "\n" + tail)
    return stamp


def tail_bytes(path, limit=300000):
    if not path.is_file():
        return b""
    with path.open("rb") as f:
        f.seek(max(0, path.stat().st_size - limit))
        return f.read()


def final_event(path):
    lines = tail_bytes(path, 4 * 1024 * 1024).splitlines()
    for line in reversed(lines):
        if not line.strip():
            continue
        record = json.loads(line)
        if record.get("event") != "result":
            break
        result = record["result"]
        if result.get("status") == "SUCCESS" and result.get("conversation_id"):
            return result
        raise ValueError("CLI result: " + str(result.get("status")) + " " + str(result.get("response", ""))[:900])
    raise ValueError("no complete successful CLI result")


class ReviewRepair(ValueError):
    def __init__(self,verdict):
        self.verdict=verdict
        super().__init__("independent review requested repair: "+verdict["evidence"][:240])


class MissingVerdict(ValueError):
    pass


def review_verdict(response, digest):
    if not isinstance(response, str):
        raise MissingVerdict("missing reviewer decision text")
    txt = response.strip()
    if txt.startswith("```"):
        txt = re.sub(r"^```(?:json)?\s*|\s*```$", "", txt).strip()
    try:
        verdict = json.loads(txt)
    except ValueError as e:
        raise MissingVerdict("reviewer supplied no structured verdict") from e
    if (not isinstance(verdict, dict) or verdict.get("verdict") not in ("approve","repair")
            or verdict.get("digest") != digest or not isinstance(verdict.get("evidence"), str)
            or len(verdict["evidence"].strip()) < 20):
        raise MissingVerdict("review formatted incorrectly or digest/evidence mismatched")
    if verdict["verdict"]=="repair":
        raise ReviewRepair(verdict)
    return verdict


def decision_from_attempt(folder,result,digest):
    try:
        return review_verdict(result.get("response"),digest)
    except MissingVerdict as failure:
        workspace=folder/"workspace" if (folder/"workspace").is_dir() else folder
        target=workspace/"verdict.submitted.json"
        if not target.is_file() or target.stat().st_size>2*1024*1024:
            raise failure
        with (folder/"cli.jsonl").open(encoding="utf-8-sig") as log:
            for line in log:
                step=json.loads(line).get("step_update",{})
                if (step.get("conversation_id")!=result["conversation_id"] or step.get("state")!="DONE" or
                    step.get("tool_name") not in {"write_file","edit_file"}):
                    continue
                reported=step.get("tool_info",{}).get("parameters",{}).get("Path")
                if isinstance(reported,str) and (workspace/reported).resolve()==target.resolve():
                    return review_verdict(target.read_text(encoding="utf-8-sig"),digest)
        raise MissingVerdict("could not attribute submitted verdict to this independent reviewer")


def processes():
    # Record creation time in addition to PID, so a reused PID cannot claim a lease.
    cmd = ("[Console]::OutputEncoding=[Text.UTF8Encoding]::new($false);$ErrorActionPreference='Stop';"
           "$r=@(Get-CimInstance Win32_Process -Filter \"Name='agy.exe'\" |"
           "ForEach-Object {@{pid=[int]$_.ProcessId;born=$_.CreationDate.ToUniversalTime().Ticks.ToString();"
           "args=$_.CommandLine}});ConvertTo-Json -Compress -InputObject $r")
    r = subprocess.run(["powershell", "-NoProfile", "-NonInteractive", "-Command", cmd], capture_output=True,
                       timeout=15, creationflags=CREATE_HIDDEN)
    if r.returncode:
        raise RuntimeError("could not inspect CLI process count")
    return json.loads(r.stdout.decode("utf-8-sig"))


def prompt_for(job, record):
    if record["phase"] == "author":
        retry = record.get("failure", "")
        packet=record.get("repairEvidence")
        notes=("\n已验证的独立代码审查要求修复。先用 read_file 完整读取本工作树相对文件 "+packet["path"]+
               "（已核对 SHA-256 "+packet["sha256"]+"）。读取 decision.evidence、所有 blockers/反例及其验证步骤，逐条处理和复测。"
               if packet else "")
        return (job["prompt"] + "\n\n只在该独立工作树写入以下声明产物：" + json.dumps(job["files"], ensure_ascii=False)
                + "。不启动子代理或其他 CLI，不写工单或 Git 历史。依照工单实做并留下可复测证据。"
                + notes
                + ("\n修复或接续上次发现：" + retry[:2000] if retry else ""))
    return ("你是全新独立的 Gemini 4 Neon X High 代码与强度审查会话。只读该游戏工作树中的实现、策略、测试和基准。"
            "核验原要求、观察隐私、合法动作、样本对手与证据、声明的强度与适用局限，寻找具体反例。"
            "仅审查，不写文件，不启动其它 CLI 或子代理。不凭文件存在给通过。最后必须只输出一个 JSON 对象，"
            "字段 verdict 为 approve 或 repair，digest 原样，evidence 为完整检查与行动依据。对规则、收益计算、观察权限、失实能力文档、"
            "正常部署失败等可验证缺陷必须 repair。blockers 请列最多三个最重要问题，每项给可构造的合法局面或输入、当前实际表现、"
            "预期结果与复验方法。时间或节点受限下如实标注的搜索盲区、开放玩法的启发式取舍和未来优化，放入 recommendations，"
            "其它硬门槛满足时 approve 后进入独立盲测。强度主张需有相符证据，未测写待测，不能要求启发式等同全知最优。"
            "\n候选 digest=" + record["digest"] + "\n文件=" + json.dumps(job["files"], ensure_ascii=False)
            + "\n原任务=" + job["prompt"])


def launch(cfg, job, record, statefile, current):
    marker = "relay-" + uuid.uuid4().hex
    phase = record["phase"]
    attempts=cfg["root"]/"attempts"/job["id"]
    used=[int(p.name.split("-",1)[0]) for p in attempts.glob("*-*") if p.name.split("-",1)[0].isdigit()]
    attempt=max([record.get("attempt",0),*used])+1
    folder = attempts / (str(attempt).zfill(3) + "-" + phase)
    folder.mkdir(parents=True, exist_ok=False)
    if phase=="author" and record.get("rejectedDigest"):
        from repair_notes import sync_game
        packets=sync_game(cfg,job)
        selected=next((v for v in reversed(packets) if v["digest"]==record["rejectedDigest"]),None)
        if selected:record["repairEvidence"]=selected
        else:record.pop("repairEvidence",None)
    prompt = prompt_for(job, record) + "\n接力记录标记 " + marker
    cwd=Path(job["directory"])
    if phase=="review":
        snapshot=folder/"workspace"
        git(cwd,"worktree","add","--detach",str(snapshot),"HEAD")
        for name in job["files"]:
            target=snapshot/name
            target.parent.mkdir(parents=True,exist_ok=True)
            shutil.copyfile(cwd/name,target)
        if fingerprint(job,snapshot)!=record["digest"]:
            raise ValueError("candidate changed before independent review")
        cwd=snapshot
        prompt += ("\n当前目录就是你的全新完整审查工作树，候选四文件、规则和金标都在本目录。"
                   "只用本目录的相对路径读取指定文件；不要开 shell、run_command、终端、子代理。"
                   "本机运行器已在进入本独立审查前执行声明的测试。不要访问其他会话目录或日志。"
                   "本轮唯一获授权的写入是用 write_file 将最终 JSON 写到本目录下相对路径 verdict.submitted.json"+
                   "，除此文件不要写入任何地方。随后在最终回复原样给出该 JSON。")
    record.update(status="launching", attempt=attempt, phase=phase, marker=marker, folder=str(folder),
                  started=now(), cliAtDispatch=len(current), directory=job["directory"])
    write(statefile, record)
    with (folder/"cli.jsonl").open("xb") as out, (folder/"stderr.log").open("xb") as err:
        child = subprocess.Popen([str(cfg["agy"]), "--model", MODEL, "--mode","accept-edits",
                                  "--output-format", "stream-json", "-p", prompt],
                                 cwd=cwd, stdin=subprocess.DEVNULL, stdout=out, stderr=err,
                                 creationflags=CREATE_HIDDEN)
    record.update(pid=child.pid, status="running")
    write(statefile, record)
    watch_exit(child.pid,folder)


def watch_exit(pid, folder):
    if (folder/"exit-watch.json").exists() or (folder/"exit.json").exists():
        return
    subprocess.Popen([sys.executable,"-B",str(Path(__file__).with_name("exit_watcher.py")),str(pid),str(folder)],
                     stdin=subprocess.DEVNULL,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL,creationflags=CREATE_HIDDEN)


def retry(statefile, record, problem, reopen=True):
    n = record.get("failures", 0) + 1
    delay = min(3600, 30 * (2 ** min(n - 1, 7)))
    if re.search(r"quota|rate.limit|429|capacity", str(problem), re.I):
        delay = max(delay, 600)
    eligible=time.time()+delay
    record.update(status="backoff", failures=n, retryAt=eligible,readySince=eligible,failure=str(problem)[-2000:])
    if reopen:
        record["phase"] = "author"
    write(statefile, record)


def reap(cfg, job, record, statefile, current):
    folder = Path(record["folder"])
    hosts = [p for p in current if record["marker"] in (p.get("args") or "") or
             (not p.get("args") and p["pid"] == record.get("pid") and
              (not record.get("born") or p["born"] == record["born"]))]
    if hosts:
        watch_exit(hosts[0]["pid"],folder)
        last_output=max((folder/"cli.jsonl").stat().st_mtime,(folder/"stderr.log").stat().st_mtime)
        elapsed=time.time()-datetime.fromisoformat(record["started"]).timestamp()
        idle=time.time()-last_output
        if (idle>cfg.get("idleTimeoutSec",5400) or elapsed>cfg.get("maxAttemptSec",14400)):
            owner=next((p for p in processes() if p["pid"]==hosts[0]["pid"] and p["born"]==hosts[0]["born"]
                        and record["marker"] in (p.get("args") or "")),None)
            if owner:
                subprocess.run(["powershell","-NoProfile","-Command",
                    "Stop-Process -Id "+str(int(owner["pid"]))+" -ErrorAction Stop"],check=True,timeout=12,creationflags=CREATE_HIDDEN)
                write(folder/"timeout.json",{"at":now(),"idleSeconds":round(idle),"elapsedSeconds":round(elapsed)})
                return
        record.update(status="running", pid=hosts[0]["pid"], born=hosts[0]["born"],
                      outputBytes=(folder/"cli.jsonl").stat().st_size, lastSeen=now())
        write(statefile, record)
        return
    try:
        result = final_event(folder/"cli.jsonl")
        exit_record=read(folder/"exit.json")
        if exit_record.get("exit")!=0:
            raise ValueError("CLI exited with code "+str(exit_record.get("exit")))
    except (ValueError, OSError) as e:
        # A restart can observe a launch intent before the OS process appears.
        age=(datetime.now(timezone.utc)-datetime.fromisoformat(record["started"])).total_seconds()
        if age < 30:
            return
        err = tail_bytes(folder/"stderr.log", 1000).decode("utf-8", "replace")
        retry(statefile, record, str(e) + " " + err, reopen=record["phase"] != "review")
        return
    work = Path(job["directory"])
    try:
        check_scope(job, work)
        if record["phase"] == "author":
            record["digest"] = checks(job, work, folder/"checks.log")
            if record["digest"] == record.get("rejectedDigest"):
                raise ValueError("previous independent review requested a substantive correction to this unchanged candidate")
            record.update(authorSession=result["conversation_id"], authorAttempt=record["attempt"], authorExit=0,phase="review",
                          status="queued", retryAt=0,readySince=time.time())
        else:
            if result["conversation_id"] == record["authorSession"] or fingerprint(job, work) != record["digest"]:
                raise ValueError("reviewer was not independent or candidate changed")
            snapshot=folder/"workspace"
            if snapshot.exists():
                try:
                    check_scope({**job,"files":[*job["files"],"verdict.submitted.json"]},snapshot)
                    if fingerprint(job,snapshot)!=record["digest"]:
                        raise ValueError("reviewer changed the inspected candidate")
                except (ValueError,OSError) as e:
                    raise MissingVerdict("independent review snapshot was modified; renew reviewer") from e
            verdict = decision_from_attempt(folder,result,record["digest"])
            write(folder/"verdict.json",verdict)
            git(work,"add","--",*job["files"])
            if git(work,"diff","--cached","--name-only"):
                git(work,"-c","user.name=Neon relay","-c","user.email=neon-relay@localhost","commit",
                    "-m","Implement independently reviewed "+job["id"]+" champion")
            sha = git(work, "rev-parse", "HEAD")
            record.update(reviewSession=result["conversation_id"], reviewAttempt=record["attempt"], reviewExit=0,candidate=sha,
                          status="reviewed", phase="integrate", retryAt=0)
        write(statefile,record)
    except (ValueError, OSError, subprocess.SubprocessError) as e:
        if isinstance(e,ReviewRepair):
            record["rejectedDigest"] = record["digest"]
            from repair_notes import preserve_repair
            record["repairEvidence"]=preserve_repair(cfg,job,folder,result,record["digest"],e.verdict,record["authorSession"])
        retry(statefile,record,e,reopen=not isinstance(e,MissingVerdict))


def integrate(cfg, job, record, statefile):
    stage=cfg["staging"]
    branch=cfg.get("stageBranch","relay/strength-integration")
    if not stage.exists():
        exists = subprocess.run(["git","-C",str(cfg["repository"]),"rev-parse","--verify","--quiet",
                                 "refs/heads/"+branch],capture_output=True,creationflags=CREATE_HIDDEN).returncode == 0
        args=["worktree","add",str(stage),branch] if exists else ["worktree","add","-b",branch,str(stage),cfg.get("base","main")]
        git(cfg["repository"],*args)
    if git(stage,"branch","--show-current") != branch:
        raise ValueError("staging checkout branch does not match")
    if not stage.is_relative_to(cfg["trees"]):
        raise ValueError("unexpected staging checkout")
    if git(stage,"status","--porcelain"):
        raise ValueError("integration checkout has local edits; preserve them and retry later")
    scratch_root=(cfg["root"]/"checkouts").resolve()
    scratch_root.mkdir(parents=True,exist_ok=True)
    scratch=(scratch_root/(job["id"]+"-"+uuid.uuid4().hex[:12])).resolve()
    if scratch.parent != scratch_root:
        raise ValueError("invalid verification checkout")
    git(stage,"worktree","add","--detach",str(scratch),"HEAD")
    git(scratch,"restore","--source",record["candidate"],"--staged","--worktree","--",*job["files"])
    stamp=checks(job,scratch,Path(record["folder"])/"integration.log")
    if stamp!=record["digest"]:
        raise ValueError("integration contents differ from approved candidate")
    check_scope(job,scratch)
    if git(scratch,"diff","--cached","--name-only"):
        git(scratch,"-c","user.name=Neon relay","-c","user.email=neon-relay@localhost","commit","-m",
            "Stage reviewed "+job["id"]+" champion "+record["candidate"][:12])
    approved=git(scratch,"rev-parse","HEAD")
    git(stage,"merge","--ff-only",approved)
    # Removal is permitted only for our unique verified checkout. No force: if a
    # test wrote new files, preserve the directory and its evidence for inspection.
    try:
        git(stage,"worktree","remove",str(scratch))
    except ValueError:
        pass
    record.update(status="staged",stagingCommit=approved,finished=now())
    write(statefile,record)


def queue_order(queue,busy,timestamp,priority=(),max_wait=720):
    eligible=[]
    for item in queue:
        job,state,_=item
        if state["status"] in ("staged","running","launching","checking") or state.get("retryAt",0)>timestamp:continue
        if state["phase"]!="integrate" and job["directory"] in busy:continue
        since=max(state.get("readySince",timestamp),state.get("retryAt",0));game=job["id"]
        if state["phase"]=="integrate":rank=(0,0,since,game)
        elif timestamp-since>=max_wait:rank=(1,since,0,game)
        elif not state.get("attempt") and game in priority:rank=(2,priority.index(game),since,game)
        elif state["phase"]=="review":rank=(3,0,since,game)
        elif not state.get("attempt"):rank=(4,0,since,game)
        else:rank=(5,0,since,game)
        eligible.append((rank,item))
    return [item for _,item in sorted(eligible,key=lambda v:v[0])]


def serve(cfg):
    root=cfg["root"]
    for name in ("jobs","state","attempts"):
        (root/name).mkdir(parents=True,exist_ok=True)
    checks_in_flight={}
    staging_future=None
    with lock(root/"scheduler.lock"), ThreadPoolExecutor(max_workers=3) as workers:
        while True:
            try:
                current=processes()
                queue=[]
                records=[]
                for path in sorted((root/"jobs").glob("*.json")):
                    statefile=root/"state"/(path.stem+".json")
                    try:
                        job=load_job(path,cfg)
                        record=read(statefile) if statefile.exists() else {"id":job["id"],"phase":"author","status":"queued"}
                        prior=checks_in_flight.get(job["id"])
                        if prior:
                            if not prior.done():
                                records.append({**record,"status":"checking"})
                                continue
                            del checks_in_flight[job["id"]]
                            prior.result()
                            record=read(statefile)
                        request=root/"repair-requests"/(job["id"]+".json")
                        if request.exists() and record["status"] not in ("running","launching"):
                            repair=read(request)
                            if repair.get("nonce") and repair["nonce"]!=record.get("repairNonce"):
                                if record.get("candidate"):
                                    write(root/"superseded"/job["id"]/(str(record.get("attempt",0))+".json"),record)
                                record.update(phase="author",status="queued",retryAt=0,readySince=time.time(),repairNonce=repair["nonce"],
                                              rejectedDigest=record.get("digest"),failure=str(repair.get("reason",""))[:1800])
                                write(statefile,record)
                        if record["status"] in ("running","launching"):
                            live_marker=any(record["marker"] in (p.get("args") or "") or
                                            (not p.get("args") and p["pid"]==record.get("pid")) for p in current)
                            if live_marker:
                                reap(cfg,job,record,statefile,current)
                            else:
                                checks_in_flight[job["id"]]=workers.submit(reap,cfg,job,record,statefile,current)
                                records.append({**record,"status":"checking"})
                                continue
                        if record["status"] in ("queued","backoff") and "readySince" not in record:
                            record["readySince"]=record.get("retryAt") or (statefile if statefile.exists() else path).stat().st_mtime
                            write(statefile,record)
                        records.append(record)
                        queue.append((job,record,statefile))
                    except (ValueError, OSError, KeyError, TypeError) as e:
                        write(root/"errors"/(path.stem+".json"),{"at":now(),"error":str(e)[:1200]})
                busy={item.get("directory") for item in records if item["status"] in ("running","launching")}
                authors=sum(x["status"] in ("running","launching") and x["phase"]=="author" for x in records)
                game_sessions=sum(x["status"] in ("running","launching") for x in records)
                priority=cfg.get("priorityJobs",[])
                for job,record,statefile in queue_order(queue,busy,time.time(),priority):
                    status=record["status"]
                    if status=="staged" or status in ("running","launching") or record.get("retryAt",0)>time.time():
                        continue
                    if record["phase"]=="integrate":
                        if staging_future is None or staging_future.done():
                            def stage_one(j=job,r=record,s=statefile):
                                try:
                                    integrate(cfg,j,r,s)
                                except (ValueError,OSError,subprocess.SubprocessError) as e:
                                    problem=str(e)
                                    reopen="local check failed:" in problem
                                    retry(s,r,"integration: "+problem,reopen=reopen)
                            staging_future=workers.submit(stage_one)
                            checks_in_flight[job["id"]]=staging_future
                        continue
                    if (job["directory"] in busy or game_sessions>=cfg.get("gameSlots",8) or
                        record["phase"]=="author" and authors>=cfg.get("authors",8)):
                        continue
                    current=processes()
                    if len(current)>=9:
                        break
                    try:
                        with lock(root/"dispatch.lock"):
                            current=processes()
                            if len(current)>=9:
                                break
                            launch(cfg,job,record,statefile,current)
                        busy.add(job["directory"])
                        authors+=record["phase"]=="author"
                        game_sessions+=1
                    except (ValueError,OSError,subprocess.SubprocessError) as e:
                        if not isinstance(e, OSError) or e.errno != 13:
                            retry(statefile,record,e,reopen=False)
                stamp=time.time()
                waiting=[{"game":j["id"],"phase":s["phase"],"seconds":max(0,int(stamp-s.get("readySince",stamp)))}
                         for j,s,_ in queue_order(queue,busy,stamp,priority) if s["phase"]!="integrate"]
                write(root/"heartbeat.json",{"at":now(),"pid":os.getpid(),"cliCount":len(processes()),"readyOrder":waiting,
                                              "jobs":{r["id"]:r["status"] for r in records}})
            except (OSError,ValueError,RuntimeError,subprocess.SubprocessError) as e:
                write(root/"heartbeat.json",{"at":now(),"pid":os.getpid(),"error":str(e)[:600]})
            time.sleep(5)


if __name__=="__main__":
    parser=argparse.ArgumentParser()
    parser.add_argument("config",type=Path)
    serve(config(parser.parse_args().config))
