"""Local supervisor takeover. Renewals suspend future takeover actions, never in-flight audits."""
import argparse
import hashlib
import hmac
import json
import os
import re
import socket
import shutil
import sqlite3
import subprocess
import sys
import threading
import time
import uuid
from datetime import datetime, timezone
from http.client import HTTPConnection
from pathlib import Path
from urllib.request import Request, urlopen
from relay import (CREATE_HIDDEN, MODEL, config, final_event, git, lock, now, processes, read,
                   MissingVerdict, review_verdict, tail_bytes, write)

OWNERS=("strength/integration","platform/strength-runtime","platform/league-v2","audit/strength-v2",
        "product/strength-dossier","product/strategy-author-brief","relay/strength-integration")
GAMES=("go","gomoku","chess","xiangqi","holdem","blackjack","chinese-poker","tanks","tetris","mj-riichi",
       "mj-sichuan","mj-guangdong","mj-hunan","mj-changsha","mj-tuidaohu")
BRANCH="relay/strength-supervision"


def renew(cfg):
    stamp=time.time()
    record={"owner":"Codex primary","renewed":now(),"expiresAt":stamp+20*60}
    write(cfg["root"]/"primary-lease.json",record)
    return record


def active(cfg):
    return lease_active(cfg["root"]/"primary-lease.json")


def lease_active(path):
    return path.exists() and read(path).get("expiresAt",0)>time.time()


def keep_relay_alive(cfg):
    root=cfg["root"]
    pulse=root/"heartbeat.json"
    if pulse.exists() and time.time()-pulse.stat().st_mtime<45:return
    try:
        with lock(root/"scheduler.lock"):
            pass
    except PermissionError:
        return
    marker=root/"guardian"/"scheduler-restart.json"
    if marker.exists() and time.time()-marker.stat().st_mtime<60:return
    with (root/"guardian"/"scheduler-recovery.log").open("ab") as stream:
        child=subprocess.Popen([sys.executable,"-B","-u",str(Path(__file__).with_name("relay.py")),str(cfg["_configPath"])],
                               stdin=subprocess.DEVNULL,stdout=stream,stderr=stream,creationflags=CREATE_HIDDEN)
    write(marker,{"pid":child.pid,"at":now()})


def unwrap(text):
    value=str(text).strip()
    if value.startswith("```"):
        value=re.sub(r"^```(?:json)?\s*|\s*```$","",value).strip()
    return json.loads(value)


def worktrees(repo):
    result={}
    for block in git(repo,"worktree","list","--porcelain").split("\n\n"):
        rows=dict(s.split(" ",1) for s in block.splitlines() if " " in s)
        if "branch" in rows:
            result[rows["branch"].removeprefix("refs/heads/")]=Path(rows["worktree"]).resolve()
    return result


def supervisor_tree(cfg):
    repo=cfg["repository"]
    known=worktrees(repo)
    if BRANCH in known:
        return known[BRANCH]
    tree=cfg["trees"]/"strength-supervision"
    if tree.exists():
        raise ValueError("unowned supervisor worktree")
    exists=subprocess.run(["git","-C",str(repo),"show-ref","--verify","--quiet","refs/heads/"+BRANCH],
                          creationflags=CREATE_HIDDEN).returncode==0
    args=["worktree","add",str(tree),BRANCH] if exists else ["worktree","add","-b",BRANCH,str(tree),"strength/integration"]
    git(repo,*args)
    return tree


def digest_tree(tree):
    head=git(tree,"rev-parse","HEAD")
    if git(tree,"status","--porcelain"):
        raise ValueError("supervisor candidate contains uncommitted files")
    return head


def owner_heads(cfg):
    refs={}
    for name in OWNERS:
        base=subprocess.run(["git","-C",str(cfg["repository"]),"rev-parse","--verify","--quiet","refs/heads/"+name],
                            capture_output=True,creationflags=CREATE_HIDDEN)
        if base.returncode==0:
            refs[name]=base.stdout.decode().strip()
    return refs


def approve_files(cfg,tree=None):
    state={}
    for game in GAMES:
        p=cfg["root"]/"state"/(game+".json")
        record=read(p) if p.exists() else {}
        if tree is not None:
            from relay import fingerprint
            job=read(cfg["root"]/"jobs"/(game+".json"))
            choicefile=cfg["root"]/"selections"/(game+".json")
            choice=read(choicefile) if choicefile.is_file() else None
            if choice and (not choice.get("candidate") or not choice.get("reason")):
                raise ValueError("edition selection requires candidate revision and reason: "+game)
            if record.get("status")=="staged" or choice:
                try:target=fingerprint(job,tree)
                except ValueError:target=None
                history=cfg["root"]/"superseded"/game
                for saved in [record,*(read(i) for i in sorted(history.glob("*.json"),reverse=True))]:
                    if (saved.get("status")=="staged" and saved.get("digest")==target
                            and (choice is None or saved.get("candidate")==choice["candidate"])):
                        record=saved;break
                else:
                    record={"status":"pending-edition-selection"}
        state[game]={k:record.get(k) for k in ("status","candidate","digest","authorSession","reviewSession","stagingCommit")}
    return state


def apply_selections(cfg,tree):
    # Never change an owner's checkout. A selection can only point to bytes
    # already staged by the independent game reviewer, including retired releases.
    if git(tree,"branch","--show-current")!=BRANCH:raise ValueError("selections require the supervisor checkout")
    from relay import fingerprint, load_job
    for choicefile in sorted((cfg["root"]/"selections").glob("*.json")):
        game=choicefile.stem
        if game not in GAMES:raise ValueError("unknown selected game")
        choice=read(choicefile)
        if not choice.get("reason") or not re.fullmatch(r"[0-9a-f]{40}",str(choice.get("candidate",""))):
            raise ValueError("unsigned or incomplete edition selection: "+game)
        saved=[cfg["root"]/"state"/(game+".json"),*sorted((cfg["root"]/"superseded"/game).glob("*.json"))]
        receipt=next((r for p in saved if p.is_file() for r in [read(p)]
                      if r.get("status")=="staged" and r.get("candidate")==choice["candidate"]),None)
        if receipt is None:raise ValueError("selected revision lacks a completed independent receipt: "+game)
        job=load_job(cfg["root"]/"jobs"/(game+".json"),cfg);files=job["files"]
        try:unchanged=fingerprint(job,tree)==receipt["digest"]
        except ValueError:unchanged=False
        if unchanged:continue
        if git(tree,"status","--porcelain","--",*files):raise ValueError("selected game paths have pending local changes: "+game)
        git(tree,"restore","--source",choice["candidate"],"--staged","--worktree","--",*files)
        if fingerprint(job,tree)!=receipt["digest"]:raise ValueError("selected revision differs from its reviewed bytes: "+game)
        git(tree,"-c","user.name=Neon relay","-c","user.email=neon-relay@localhost","commit","--only",
            "-m","Select independently reviewed "+game+" revision "+choice["candidate"][:12],"--",*files)


def run_logged(args, cwd, path, timeout, env=None):
    with path.open("ab") as stream:
        shown=[str(x) if i==0 or args[i-1]!="--cohorts" else "<private-cohort-file>" for i,x in enumerate(args)]
        stream.write(("\n"+json.dumps(shown)+"\n").encode());stream.flush()
        result=subprocess.run(args,cwd=cwd,stdout=stream,stderr=subprocess.STDOUT,creationflags=CREATE_HIDDEN,timeout=timeout,env=env)
    if result.returncode:
        raise ValueError("failed "+str(args[0])+"; "+tail_bytes(path,1800).decode("utf-8","replace"))
    return result.returncode


def branch_integrate(cfg,tree):
    # Only the private relay checkout is mutated. Uncommitted owner work is
    # neither copied nor removed. A conflict stays here for the supervisor to resolve.
    if git(tree,"status","--porcelain"):
        return
    for name,revision in owner_heads(cfg).items():
        result=subprocess.run(["git","-C",str(tree),"merge-base","--is-ancestor",revision,"HEAD"],
                              creationflags=CREATE_HIDDEN)
        if result.returncode==0:
            continue
        if result.returncode!=1:
            raise ValueError("cannot inspect branch "+name)
        try:
            git(tree,"-c","user.name=Neon relay","-c","user.email=neon-relay@localhost","merge","--no-edit","--no-ff",revision)
        except ValueError:
            return


def inspect_evidence(tree,cfg):
    statuses=approve_files(cfg,tree);evaluated={}
    for g,r in statuses.items():
        if r["status"]!="staged" or not r["authorSession"] or not r["reviewSession"] or r["authorSession"]==r["reviewSession"]:
            raise ValueError("pending independent game receipt: "+g)
        game=tree/"src"/"games"/g
        for name in ("champion.mjs","champion.json","champion.test.mjs","ABILITY.md"):
            if not (game/name).is_file() or not (game/name).stat().st_size:
                raise ValueError("missing "+g+"/"+name)
        job=read(cfg["root"]/"jobs"/(g+".json"))
        from relay import fingerprint
        if fingerprint(job,tree)!=r["digest"]:
            raise ValueError("reviewed artifact mismatch: "+g)
        from blind import registered_phase, scenario_names, stem_for, policy_hash, verified
        code=policy_hash(g,tree)
        phase=registered_phase(Path(cfg["auditTree"]),g,r,code)
        if phase is None:raise ValueError("independent cohort authorization missing: "+g)
        for scenario in scenario_names(g):
            raw=tree/"reviews/strength/raw"/(stem_for(g,scenario)+"-"+phase+".json")
            if not verified(cfg,tree,raw,g,scenario,phase,r["candidate"],code):
                raise ValueError("independent ledger validation failed: "+raw.name)
            evaluated[(g,scenario)]=read(raw)
        if g=="blackjack":
            cal=tree/"reviews/strength/calibration/blackjack.json"
            if not verified(cfg,tree,cal,g,"primary",phase,r["candidate"],code,True):
                raise ValueError("required external 540-position blackjack calibration failed")
            calibration=read(cal)["summary"]
    rows=read(tree/"reviews"/"strength"/"scorecard.json").get("rows",[])
    if len(rows)!=len(GAMES) or {r.get("game") for r in rows}!=set(GAMES):
        raise ValueError("strength scorecard must cover all games")
    edition=read(tree/"public"/"strength"/"edition.json")
    if len(edition.get("rows",[]))!=len(GAMES) or {r.get("game") for r in edition["rows"]}!=set(GAMES):
        raise ValueError("public edition does not cover all games")
    for row in rows:
        g=row["game"]
        public=next(r for r in edition["rows"] if r["game"]==g)
        if any(r.get("policySha256")!=evaluated[g,"primary"]["policy"]["policySha256"] for r in (row,public)):
            raise ValueError("edition/scorecard policy does not match measured candidate: "+g)
        for scenario in scenario_names(g):
            measured=evaluated[g,scenario]
            scored=row if scenario=="primary" else next((v for v in row.get("supplementary",[]) if v.get("scenario")==scenario),{})
            printed=public.get("audit",{})
            if scenario!="primary":printed=next((v for v in printed.get("supplementary",[]) if v.get("scenario")==scenario),{})
            for entry in (scored,printed):
                if any(entry.get(key)!=measured["summary"].get(key) for key in ("groups","distinctGroups","legs","meanPoints","meanMetricDelta","confidence95","familywise95")):
                    raise ValueError("published summary differs from held-out games: "+stem_for(g,scenario))
            if scored.get("candidateCommit")!=measured["policy"]["commit"] or scored.get("phase")!=measured["phase"]:
                raise ValueError("scorecard different candidate or cohort: "+stem_for(g,scenario))
        if g=="blackjack" and any(row.get("calibration",{}).get(k)!=v for k,v in calibration.items()):
            raise ValueError("published blackjack comparison disagrees with 540 external decisions")
    for game in ("chess","xiangqi","gomoku"):
        from blind import reference_verified
        exe_hash=hashlib.sha256(Path(cfg["offlineEngines"][game]).read_bytes()).hexdigest()
        for kind in ("frozen","champion"):
            p=tree/"reviews"/"strength"/"references"/(game+"-"+kind+".json")
            if not reference_verified(p,game,kind,policy_hash(game,tree),statuses[game]["candidate"],exe_hash,Path(cfg["auditTree"])):
                raise ValueError("external reference match missing: "+p.name)


def http(port,path,body=None):
    data=None if body is None else json.dumps(body).encode()
    r=Request(f"http://127.0.0.1:{port}"+path,data=data,headers={"Content-Type":"application/json"} if data else {})
    with urlopen(r,timeout=12) as response:
        out=response.read(10*1024*1024)
    return json.loads(out) if path.startswith("/api/") else out


def port_free(port):
    with socket.socket() as s:
        try:
            s.bind(("127.0.0.1",port));return True
        except OSError:
            return False


def start_server(tree,data,port,logs):
    args=["node",str(tree/"src"/"server"/"index.mjs")]
    env={**os.environ,"PORT":str(port),"ARENA_DATA_DIRECTORY":str(data)}
    logs.mkdir(parents=True,exist_ok=True)
    with (logs/"server.log").open("ab") as out:
        return subprocess.Popen(args,cwd=tree,env=env,stdin=subprocess.DEVNULL,stdout=out,
                                stderr=subprocess.STDOUT,creationflags=CREATE_HIDDEN)


def smoke(port,expected_champions=True):
    end=time.monotonic()+30
    while True:
        try:
            entries=http(port,"/api/catalog")["games"];break
        except (OSError,ValueError):
            if time.monotonic()>end:
                raise
            time.sleep(.3)
    if len(entries)!=15 or not all(g["ready"] for g in entries):
        raise ValueError("catalog smoke did not find all 15 games")
    if expected_champions and not all(g.get("champion",{}).get("fingerprint") for g in entries):
        raise ValueError("not all 15 champions visible")
    if not http(port,"/"):
        raise ValueError("empty home page")
    return {g["id"]:g["version"] for g in entries}


def postflight(cfg,tree,data,folder,port,versions):
    folder.mkdir(parents=True,exist_ok=True)
    if smoke(port)!=versions:raise ValueError("listener catalog differs from frozen release")
    identify_database(port,data/"arena.sqlite")
    edition=tree/"public/strength/edition.json"
    served=http(port,"/strength/edition.json")
    if json.loads(served)!=read(edition):raise ValueError("listener serves another public edition")
    league=http(port,"/api/league/games").get("games",[])
    if {game["id"]:game.get("version") for game in league}!=versions or not all(g.get("ready") and g.get("champion") for g in league):
        raise ValueError("live league has a different champion catalog")
    result=folder/"league-smoke.json"
    run_logged(["node",str(tree/cfg.get("leagueSmoke","src/league/smoke.mjs")),"--url",
                f"http://127.0.0.1:{port}","--output",str(result)],tree,folder/"league-smoke.log",900)
    evidence=read(result)
    if (not evidence.get("complete") or evidence.get("seats")!=6 or not evidence.get("settled")
            or not evidence.get("replayVerified") or not evidence.get("idempotent")):
        raise ValueError("live postflight lacks a settled, replayable, idempotent six-seat upload")
    revision=digest_tree(tree);key=f"qa{port}-{revision[:16]}";url=f"http://127.0.0.1:{port}"
    browser=folder/"live-browser.json";rollout=folder/"rollout.md"
    env={**os.environ,"ARENA_QA_PLAYWRIGHT":cfg["playwright"],"ARENA_QA_CHROME":cfg["chrome"]}
    run_logged(["node","src/league/verify-preview.mjs","--url",url,"--directory",str(data),"--release",revision,
                "--key",key,"--output",str(browser),"--rollout",str(rollout),"--strict"],tree,folder/"live-browser.log",1800,env=env)
    actual=read(browser);ex=actual.get("exhibition") or {}
    if (actual.get("complete") is not True or actual.get("release")!=revision or actual.get("origin")!=url
            or actual.get("check")!=key or actual.get("issues")!=[] or len(actual.get("games",[]))!=15
            or len(actual.get("browsers",[]))!=2 or not ex.get("settled") or not ex.get("idempotent") or ex.get("seats")!=6):
        raise ValueError("actual port failed strict desktop, mobile and official exhibition checks")
    receipt={"at":now(),"port":port,"sha":revision,"gameCount":len(league),
             "editionSha256":hashlib.sha256(edition.read_bytes()).hexdigest(),
             "liveBrowserSha256":hashlib.sha256(browser.read_bytes()).hexdigest(),"rolloutSha256":hashlib.sha256(rollout.read_bytes()).hexdigest(),
             "leagueSmokeSha256":hashlib.sha256(result.read_bytes()).hexdigest()}
    write(folder/"postflight.json",receipt)
    return receipt


def gate(cfg,tree,folder,*,preview_port=None,keep_preview=False):
    inspect_evidence(tree,cfg)
    provenance=folder/"neon-receipts.json"
    run_logged([sys.executable,"-B","scripts/strength-report/neon-receipts.py","--root",str(tree),"--runs",str(cfg["root"]),
                "--out",str(provenance)],tree,folder/"neon-receipts.log",600)
    if read(provenance)!=read(tree/"reviews/strength/neon-receipts.json"):
        raise ValueError("published model provenance differs from independent CLI receipts")
    digest=digest_tree(tree)
    run_logged(["node","--test"],tree,folder/"full-test.log",3600)
    # Re-run on a clean checkout of exactly the signed revision.
    clean=(cfg["root"]/"editions"/(digest+"-"+uuid.uuid4().hex[:8])).resolve()
    clean.parent.mkdir(parents=True,exist_ok=True)
    git(tree,"worktree","add","--detach",str(clean),digest)
    run_logged(["node","--test"],clean,folder/"clean-test.log",3600)
    browser_record=folder/"browser-journey.json"
    browser_env={**os.environ,"ARENA_QA_PLAYWRIGHT":cfg["playwright"],"ARENA_QA_CHROME":cfg["chrome"]}
    run_logged(["node","scripts/strength-report/verify-journey.mjs",str(clean),str(browser_record)],clean,
               folder/"browser-journey.log",1800,env=browser_env)
    journey=read(browser_record)
    human=journey.get("human",{})
    if (any(len(journey.get(k,[]))!=15 or set(journey[k])!=set(GAMES) for k in ("desktop","mobile","aiBriefs"))
            or journey.get("pageErrors")!=[] or journey.get("upload",{}).get("seats")!=6 or journey["upload"].get("samples")!=1
            or not human.get("table") or human.get("game")!="blackjack" or human.get("samples")!=1
            or not human.get("choices") or type(human.get("netChips")) not in (int,float)):
        raise ValueError("browser gate requires 15 downloaded and validated briefs, all desktop/mobile games, settled human and six-seat tables")
    port=preview_port or 4338
    if not port_free(port):
        if preview_port:raise ValueError("required preview port is owned by another listener")
        with socket.socket() as s:
            s.bind(("127.0.0.1",0));port=s.getsockname()[1]
    server=start_server(clean,folder/"candidate-data",port,folder)
    retained=False
    try:
        versions=smoke(port)
        postflight(cfg,clean,folder/"candidate-data",folder,port,versions)
        if server.poll() is not None:raise ValueError("gate listener exited unexpectedly")
        result={"sha":digest,"checkout":str(clean),"catalog":versions,"candidatePort":port,"at":now(),"leagueSmoke":True}
        if keep_preview:
            identity=official_process(port)
            if identity["pid"]!=server.pid:raise ValueError("unexpected preview listener")
            result.update(previewPid=server.pid,previewBorn=identity["born"],previewData=str(folder/"candidate-data"))
        write(folder/"candidate.json",result)
        retained=keep_preview
        return result
    finally:
        if not retained and server.poll() is None:
            server.terminate();server.wait(timeout=15)


def official_process(port):
    command=("$ErrorActionPreference='Stop';$c=@(Get-NetTCPConnection -LocalAddress 127.0.0.1 -LocalPort "+
             str(port)+" -State Listen -ErrorAction SilentlyContinue);if($c.Count -ne 1){exit 2};"+
             "$p=Get-CimInstance Win32_Process -Filter ('ProcessId='+$c[0].OwningProcess);"+
             "[Console]::OutputEncoding=[Text.UTF8Encoding]::new($false);"+
             "@{pid=[int]$p.ProcessId;name=$p.Name;cmd=$p.CommandLine;born=$p.CreationDate.ToUniversalTime().Ticks.ToString()}|ConvertTo-Json -Compress")
    p=subprocess.run(["powershell","-NoProfile","-NonInteractive","-Command",command],capture_output=True,timeout=15,creationflags=CREATE_HIDDEN)
    if p.returncode:
        raise ValueError("production listener could not be identified")
    return json.loads(p.stdout.decode("utf-8-sig"))


def identify_database(port,db):
    match=str(uuid.uuid4())
    with sqlite3.connect(db.as_uri()+"?mode=ro",uri=True) as conn:
        if conn.execute("SELECT 1 FROM matches WHERE id=?",(match,)).fetchone():raise ValueError("identity nonce collision")
        row=conn.execute("SELECT value FROM settings WHERE key='local-secret'").fetchone()
        if not row:raise ValueError("server database has no local identity")
        correct=hmac.new(bytes.fromhex(row[0]),("owner\0"+match).encode(),"sha256").hexdigest()
    for token,expected in ((uuid.uuid4().hex,403),(correct,404)):
        # Only communicate with the verified local listener. Never follow redirects or log tokens.
        connection=HTTPConnection("127.0.0.1",port,timeout=10)
        try:
            connection.request("GET","/api/matches/"+match,headers={"Authorization":"Bearer "+token})
            if connection.getresponse().status!=expected:
                raise ValueError("production database identity challenge failed")
        finally:
            connection.close()


def require_controller(cfg,primary):
    if active(cfg)!=primary:
        raise ValueError("primary lease is not active" if primary else "primary lease active; relay defers")


def owned_listener(repo,port):
    if port_free(port):return None
    process=official_process(port)
    normalized=process["cmd"].lower().replace("\\","/")
    if process["name"].lower()!="node.exe" or not re.search(r'src/server/index\.mjs(?:"|\s|$)',normalized):
        raise ValueError("production listener does not run the project server")
    identify_database(port,repo/".arena-local/arena.sqlite")
    return process


def serves_checkout(process,tree):
    return process is not None and (tree/"src/server/index.mjs").as_posix().casefold() in process["cmd"].replace("\\","/").casefold()


def stop_listener(port,expected):
    if official_process(port)!=expected:raise ValueError("listener identity changed before shutdown")
    subprocess.run(["powershell","-NoProfile","-Command",f"Stop-Process -Id {int(expected['pid'])} -ErrorAction Stop"],
                   check=True,timeout=15,creationflags=CREATE_HIDDEN)
    for _ in range(100):
        if port_free(port):return
        time.sleep(.1)
    raise ValueError("owned listener did not release its port")


def immutable_checkout(repo,where,revision):
    if not where.exists():git(repo,"worktree","add","--detach",str(where),revision)
    if digest_tree(where)!=revision:raise ValueError("archived production or rollback checkout differs from recorded revision")


def publish(cfg,tree,folder,candidate,*,primary=False,signoff_check=None):
    repo=cfg["repository"];port=4317;data=repo/".arena-local"
    target=candidate["sha"];tested=Path(candidate["checkout"]);editions=cfg["root"]/"editions"
    def authority():
        require_controller(cfg,primary)
        if digest_tree(tested)!=target:raise ValueError("frozen publication checkout changed")
        if signoff_check:signoff_check()
    authority()
    journal=cfg["root"]/"publication-intents"/target
    journal.mkdir(parents=True,exist_ok=True);folder.mkdir(parents=True,exist_ok=True)
    intent_path=journal/"intent.json";proof_path=journal/"verified.json";verified_dir=journal/"verified"
    main=git(repo,"rev-parse","main");process=owned_listener(repo,port)
    if intent_path.is_file():
        intent=read(intent_path)
        if intent.get("target")!=target or not re.fullmatch(r"[a-f0-9]{40}",str(intent.get("previous",""))):
            raise ValueError("invalid persisted publication intent")
        previous=intent["previous"]
    else:
        if main==target:raise ValueError("target is already main without a previous local publication intent")
        previous=main
        intent={"target":target,"previous":previous,"previousListener":process,"openedAt":now()}
        write(intent_path,intent) # Durable before any listener, worktree branch or main changes.
    if main not in {previous,target}:raise ValueError("main moved away from both revisions recorded in publication intent")
    git(repo,"merge-base","--is-ancestor",previous,target)
    editions.mkdir(parents=True,exist_ok=True)
    rollback=editions/("rollback-"+previous);deployment=editions/("production-"+target)
    immutable_checkout(repo,rollback,previous);immutable_checkout(repo,deployment,target)
    integration=worktrees(repo).get("strength/integration");main_tree=worktrees(repo).get("main")
    for owned in (integration,main_tree):
        if owned:
            head=digest_tree(owned)
            git(owned,"merge-base","--is-ancestor",head,target)
    proof_files=("postflight.json","league-smoke.json","live-browser.json","rollout.md")
    def digests():
        return {name:hashlib.sha256((verified_dir/name).read_bytes()).hexdigest() for name in proof_files}
    def usable_proof(process):
        if not proof_path.is_file():return False
        proof=read(proof_path)
        return (proof.get("target")==target and proof.get("listener")==process and all((verified_dir/n).is_file() for n in proof_files)
                and proof.get("artifacts")==digests())
    def start(which,logs,champions):
        child=start_server(which,data,port,logs)
        try:
            versions=smoke(port,champions)
            live=owned_listener(repo,port)
            if child.poll() is not None or not live or live["pid"]!=child.pid or not serves_checkout(live,which):
                raise ValueError("unexpected identity after server startup")
            if champions and versions!=candidate["catalog"]:raise ValueError("activated server differs from tested catalog")
            return live
        except Exception:
            if child.poll() is None:child.terminate();child.wait(timeout=15)
            raise
    authority()
    try:
        if not serves_checkout(process,deployment):
            if process is not None:
                prior_deployment=editions/("production-"+previous)
                prior_live=serves_checkout(process,prior_deployment) and digest_tree(prior_deployment)==previous
                if process!=intent.get("previousListener") and not serves_checkout(process,rollback) and not prior_live:
                    raise ValueError("another local release now owns the listener")
                stop_listener(port,process)
            process=start(deployment,journal/"live",True)
        if smoke(port)!=candidate["catalog"]:raise ValueError("production catalog differs from preview")
        if not usable_proof(process):
            postflight(cfg,deployment,data,verified_dir,port,candidate["catalog"])
            write(proof_path,{"target":target,"listener":process,"at":now(),"artifacts":digests()})
        authority()
        if integration and git(integration,"rev-parse","HEAD")!=target:git(integration,"merge","--ff-only",target)
        if git(repo,"rev-parse","main")!=target:
            if main_tree:git(main_tree,"merge","--ff-only",target)
            else:git(repo,"update-ref","refs/heads/main",target,previous)
        # main is the commit point. A failure below is recoverable without
        # replacing the already-verified new origin with old code.
        receipt=folder/"release.json";delivery=folder
        if receipt.is_file():
            saved=read(receipt)
            if saved.get("sha")!=target or saved.get("previous")!=previous or saved.get("checkout")!=str(deployment):
                raise ValueError("existing release receipt conflicts with durable intent")
            if saved.get("pid")==process["pid"] and saved.get("born")==process["born"]:return
            delivery=folder/"reactivations"/(str(process["pid"])+"-"+str(process["born"]))
            receipt=delivery/"release.json"
        delivered=delivery/"production";delivered.mkdir(parents=True,exist_ok=True)
        for name in proof_files:shutil.copyfile(verified_dir/name,delivered/name)
        write(receipt,{"sha":target,"previous":previous,"checkout":str(deployment),"port":port,
                                     "pid":process["pid"],"born":process["born"],"at":now()})
    except Exception:
        committed=git(repo,"rev-parse","main")
        if committed==previous:
            live=owned_listener(repo,port)
            if serves_checkout(live,deployment):stop_listener(port,live)
            if port_free(port):
                immutable_checkout(repo,rollback,previous)
                start(rollback,journal/"rollback",False)
        elif committed==target and port_free(port):
            immutable_checkout(repo,deployment,target)
            start(deployment,journal/"live",True)
        raise


def qualified_season(cfg,candidate,folder,*,primary=False):
    tree=Path(candidate["checkout"]);data=cfg["repository"]/".arena-local"
    season=cfg.get("season","season-neon-01");address="http://127.0.0.1:4317"
    if smoke(4317)!=candidate["catalog"]:raise ValueError("season listener differs from frozen candidate")
    require_controller(cfg,primary)
    env={**os.environ,"ARENA_DATA_DIRECTORY":str(data)}
    run_logged(["node","scripts/strength-report/open-season.mjs",address,season,"all","qualify"],tree,
               folder/"season.log",21600,env=env)
    report=folder/"season.json"
    run_logged(["node","src/league/season-audit.mjs","--url",address,"--directory",str(data),
                "--season",season,"--output",str(report)],tree,folder/"season-audit.log",600,env=env)
    evidence=read(report)
    if (evidence.get("complete") is not True or evidence.get("gameCount")!=15 or evidence.get("signed")!=15
            or evidence.get("issues")!=[] or not evidence.get("finished") or evidence["finished"]!=evidence.get("targetTables")):
        raise ValueError("persisted season still has outstanding games or ranking mismatches")


def agy_round(cfg,tree,folder,prompt,readonly=False):
    folder.mkdir(parents=True,exist_ok=True)
    log=folder/"cli.jsonl"; receipt=folder/"agent.json"
    if not log.exists():
        marker="guardian-"+uuid.uuid4().hex
        with lock(cfg["root"]/"dispatch.lock"):
            live=processes()
            if len(live)>=10:return None
            write(receipt,{"marker":marker,"mode":"plan" if readonly else "accept-edits","started":now(),"model":MODEL,"sandbox":readonly})
            with log.open("xb") as out,(folder/"stderr.log").open("xb") as err:
                child=subprocess.Popen([str(cfg["agy"]),"--model",MODEL,*(["--sandbox"] if readonly else []),"--mode","plan" if readonly else "accept-edits",
                    "--output-format","stream-json","-p",prompt+"\n记录标记 "+marker],cwd=tree,
                    stdin=subprocess.DEVNULL,stdout=out,stderr=err,creationflags=CREATE_HIDDEN)
            info=read(receipt);info["pid"]=child.pid;write(receipt,info)
            from relay import watch_exit
            watch_exit(child.pid,folder)
        return None
    info=read(receipt)
    if any(info["marker"] in (p.get("args") or "") for p in processes()):return None
    if not (folder/"exit.json").exists():raise ValueError("missing external CLI exit receipt")
    if read(folder/"exit.json")["exit"]!=0:raise ValueError("supervisor CLI returned nonzero")
    result=final_event(log)
    return result


def drill(cfg):
    base=cfg["root"]/"guardian"/"drills"/uuid.uuid4().hex
    base.mkdir(parents=True)
    expired={"owner":"fault-injection","expiresAt":time.time()-600}
    write(base/"expired-lease.json",expired)
    if lease_active(base/"expired-lease.json"):raise ValueError("drill lease not expired")
    nonce=uuid.uuid4().hex
    write(base/"pending.json",{"mode":"separate read-only CLI takeover drill","nonce":nonce,"at":now()})
    stamp=hashlib.sha256(nonce.encode()).hexdigest()
    prompt=("这是有意注入主租约过期的只读接管演习，不要改动任何文件，不要运行命令。读取当前工作树 STRENGTH_PROMPT.md "
            "简述两个真正的发布门槛。仅输出 JSON {verdict:'approve',digest:'"+stamp+"',evidence:'至少两项具体事实'}，使用双引号。")
    tree=supervisor_tree(cfg)
    for _ in range(240):
        result=agy_round(cfg,tree,base,prompt,True)
        if result:
            v=review_verdict(result["response"],stamp)
            write(base/"takeover.json",{"drill":True,"expiredLease":expired,"conversation":result["conversation_id"],
                 "model":MODEL,"exit":0,"verdict":v,"at":now(),"productionChanged":False})
            print(base,flush=True);return
        time.sleep(5)
    raise ValueError("drill still pending; inspect preserved log")


def supervise(cfg):
    root=cfg["root"]; folder=root/"guardian";folder.mkdir(exist_ok=True)
    statefile=folder/"state.json"
    with lock(folder/"guardian.lock"):
        def pulse():
            while True:
                try:
                    state=read(statefile) if statefile.exists() else {"phase":"work"}
                    write(folder/"heartbeat.json",{"pid":os.getpid(),"at":now(),"phase":state.get("phase"),"primaryActive":active(cfg)})
                    keep_relay_alive(cfg)
                except (OSError,ValueError,subprocess.SubprocessError):pass
                time.sleep(10)
        threading.Thread(target=pulse,daemon=True,name="supervisor-heartbeat").start()
        while True:
            try:
                state=read(statefile) if statefile.exists() else {"phase":"work","round":1}
                if active(cfg) or state.get("released") or state.get("retryAt",0)>time.time():
                    time.sleep(10);continue
                tree=supervisor_tree(cfg);phase=state["phase"]
                attempt=folder/"rounds"/(str(state["round"]).zfill(4)+"-"+phase)
                attempt.mkdir(parents=True,exist_ok=True)
                if phase=="work":
                    if not (attempt/"cli.jsonl").exists():
                        branch_integrate(cfg,tree)
                    prompt=("主 Codex 租约已过期，你是受权独立接棒的 Gemini 4 Neon X High 全项目总监工。直接执行，不等待人。"
                        "阅读 STRENGTH_PROMPT.md、当前 HEAD、所有平台分支与可靠回执。工作范围仅本项目，"
                        "只在当前专属 supervisor 工作树修复剩余平台、联赛、开发者界面、盲测证据及发布门，不自改守门代码，"
                        "不能更换盲测种子、造战报、代签、重派仍然在跑的游戏或把成绩不足写为已赢。只访问当前目录的文件。"
                        "游戏作者缺陷应交还对应 Neon 游戏工单（在回复 flags 中描述），不要在本工作树改冠军策略。"
                        "本地协调器已将其他分支的提交集成到当前工作树；只用本工作树的读写编辑工具处理实现和冲突标记。"
                        "外部脚本会执行真实测试、保留集、开源参考和端口验证；不要访问旁边的工作树、其他会话或运行 shell。"
                        "不要自行执行主分支切换、更新正式服务或其他外部发布，不写主工作树；经过 runner 独立审查和机械门禁后自动执行。"
                        "跑独立保留组与开源对手，缺证时补测；若尚有在跑组件，处理独立的未完成项。"
                        "不读写密钥，不把隐藏盲测种子传给作者。最终只给 JSON 对象 action (work 或 gate)、evidence、"
                        "gameRepairs（对象，键为游戏id、值为具体失败反例，无则{}）。"
                        "\n近期诊断="+str(state.get("error",""))[:1800]+"\n各游戏状态="+json.dumps(approve_files(cfg),ensure_ascii=False)+
                        "\n分支="+json.dumps(owner_heads(cfg)))
                    result=agy_round(cfg,tree,attempt,prompt)
                    if result:
                        verdict=unwrap(result["response"])
                        if verdict.get("action") not in ("work","gate") or not verdict.get("evidence"):raise ValueError("missing action/evidence")
                        write(attempt/"handoff.json",{"conversation":result["conversation_id"],"response":verdict})
                        repairs=verdict.get("gameRepairs",{})
                        if isinstance(repairs,dict):
                            for game,reason in repairs.items():
                                if game in GAMES and isinstance(reason,str) and reason.strip():
                                    write(root/"repair-requests"/(game+".json"),{"id":game,"reason":reason[:1800],"nonce":uuid.uuid4().hex,"at":now()})
                        if git(tree,"diff","--name-only","--diff-filter=U"):raise ValueError("unresolved merge conflict")
                        if git(tree,"status","--porcelain"):
                            names=set()
                            for gargs in (("diff","--name-only"),("ls-files","--others","--exclude-standard")):
                                names.update(git(tree,*gargs).splitlines())
                            if any(n.startswith("scripts/neon-relay/") or n.startswith("src/games/") or
                                   re.search(r"(^|/)(\.env|.*\.private\.json|.*\.pem)$",n) for n in names):
                                raise ValueError("supervisor edited restricted ownership paths; restore its changes or delegate to owner")
                            git(tree,"add","--all","--",".")
                            git(tree,"-c","user.name=Neon supervisor","-c","user.email=neon-supervisor@localhost","commit","-m","Integrate supervisor fixes and measured acceptance evidence")
                        state.update(author=result["conversation_id"],phase="measure" if verdict["action"]=="gate" else "work",
                                     round=state["round"]+1,error="",retryAt=time.time()+30)
                elif phase=="measure":
                    from blind import measure_one
                    branch_integrate(cfg,tree)
                    if git(tree,"diff","--name-only","--diff-filter=U"):
                        raise ValueError("reconcile new independently owned branches in the supervisor checkout")
                    apply_selections(cfg,tree)
                    if measure_one(cfg,tree,attempt,approve_files(cfg,tree),agy_round,run_logged):
                        if git(tree,"status","--porcelain"):
                            git(tree,"add","--","reviews/strength","public/strength","experiments/strength-v2/results")
                            git(tree,"-c","user.name=Neon relay","-c","user.email=neon-relay@localhost","commit","-m",
                                "Record frozen blind and independent external engine measurements")
                        # Publication copy and the public edition may still need to reflect these real results.
                        state.update(phase="verify" if (tree/"public/strength/edition.json").is_file() else "work",
                                     round=state["round"]+1,error="Update public edition from actual measurements")
                elif phase=="verify":
                    sha=digest_tree(tree)
                    prompt=("你是与实现者不同的独立 Neon 发版审计。只读当前 commit "+sha+"、STRENGTH_PROMPT.md、"
                        "15份原始确认报告、外部参考棋谱、公开联赛/开发者 UI/测试/发行证据。检查是否真实达到80门槛，"
                        "仅用 read_file 等本工作树内的只读工具核验，不启动 shell、命令或其他会话。若弱点、样本不足、身份冲突或运行门槛未满足点名 repair。最后仅输出 JSON："
                        "verdict 为 approve/repair，digest 必须为 "+sha+"，evidence 说明具体支撑理由。")
                    result=agy_round(cfg,tree,attempt,prompt,True)
                    if result:
                        if result["conversation_id"]==state["author"]:raise ValueError("independent release review required")
                        v=review_verdict(result["response"],sha);write(attempt/"verdict.json",v)
                        state.update(phase="gate",review=result["conversation_id"],sha=sha,round=state["round"]+1)
                elif phase=="gate":
                    if digest_tree(tree)!=state["sha"]:raise ValueError("post-review candidate changed")
                    with lock(root/"edition-release.lock"):
                        require_controller(cfg,False)
                        prod=gate(cfg,tree,attempt)
                    state.update(phase="publish",candidate=prod,round=state["round"]+1)
                elif phase=="publish":
                    with lock(root/"edition-release.lock"):publish(cfg,tree,attempt,state["candidate"])
                    state.update(phase="season",published=now(),round=state["round"]+1)
                elif phase=="season":
                    with lock(root/"edition-release.lock"):qualified_season(cfg,state["candidate"],attempt)
                    state.update(released=True,qualified=now())
                write(statefile,state)
            except (OSError,ValueError,KeyError,TypeError,RuntimeError,subprocess.SubprocessError) as e:
                failed=state.get("failures",0)+1
                problem=str(e)[-2300:]
                write(folder/"last-error.json",{"at":now(),"failure":problem})
                next_phase="work"
                if state.get("phase")=="verify" and isinstance(e,MissingVerdict):next_phase="verify"
                if state.get("phase")=="season":next_phase="season"
                state.update(phase=next_phase,round=state.get("round",1)+1,failures=failed,error=problem,
                             retryAt=time.time()+min(600,20*failed))
                write(statefile,state)
            time.sleep(5)


if __name__=="__main__":
    parser=argparse.ArgumentParser()
    parser.add_argument("command",choices=("renew","run","drill"))
    parser.add_argument("config",type=Path)
    args=parser.parse_args();cfg=config(args.config)
    cfg["_configPath"]=args.config.resolve()
    if args.command=="renew": print(json.dumps(renew(cfg)),flush=True)
    elif args.command=="drill":drill(cfg)
    else:supervise(cfg)
