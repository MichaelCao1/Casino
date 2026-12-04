"""Mechanical blind-test handoff; the secret cohort file is only an argv reference."""
import hashlib
import json
import os
import re
import shutil
import subprocess
import uuid
from pathlib import Path
from relay import CREATE_HIDDEN, git, lock, read, write, now, review_verdict


def same_process(game,phase):
    command=("[Console]::OutputEncoding=[Text.UTF8Encoding]::new($false);"
             "$r=@(Get-CimInstance Win32_Process -Filter \"Name='node.exe'\" |ForEach-Object {$_.CommandLine});"
             "ConvertTo-Json -InputObject $r -Compress")
    result=subprocess.run(["powershell","-NoProfile","-NonInteractive","-Command",command],
                          capture_output=True,timeout=15,creationflags=CREATE_HIDDEN)
    if result.returncode:raise ValueError("cannot establish blind-run exclusivity")
    for args in json.loads(result.stdout.decode("utf-8-sig")):
        if not isinstance(args,str) or not re.search(r"(?:evaluate|batch)\.mjs(?:\"|\s|$)",args):continue
        if not re.search(r"--game\s+\"?"+re.escape(game)+r"(?:\"|\s|$)",args):continue
        explicit=re.search(r"--phase\s+\"?([a-z]+)",args)
        if (explicit.group(1) if explicit else "screen")==phase:return True
    return False


def frozen(cfg,sha):
    if not re.fullmatch("[0-9a-f]{40}",sha):raise ValueError("invalid frozen revision")
    work=cfg["root"]/"frozen"/sha
    if not work.exists():
        work.parent.mkdir(parents=True,exist_ok=True)
        git(cfg["repository"],"worktree","add","--detach",str(work),sha)
    if git(work,"rev-parse","HEAD")!=sha:raise ValueError("frozen checkout differs from requested revision")
    return work


def policy_hash(game,work):
    return hashlib.sha256((work/"src"/"games"/game/"champion.mjs").read_bytes().replace(b"\r\n",b"\n")).hexdigest()


SUPPLEMENTARY={"go":"go19","holdem":"holdem6"}
WORKER_FILES=("src/platform/champion.mjs","src/platform/champion-worker.mjs")


class BoundHoldout(ValueError):
    """An authenticated phase was already assigned to a different revision."""


def scenario_names(game):
    return ("primary",SUPPLEMENTARY[game]) if game in SUPPLEMENTARY else ("primary",)


def stem_for(game,scenario):
    return game if scenario=="primary" else game+"-"+scenario


def registered_phase(audit,game,receipt,code):
    commitments=read(audit/"reviews/strength/cohort-commitments.json")["cohorts"]
    seen=False;matched=None
    for phase in ("reserve","confirm"):
        path=audit/"reviews/strength/approvals"/(game+"-"+phase+".json")
        if not path.is_file():continue
        approval=read(path);seen=True
        if (approval.get("game")!=game or approval.get("phase")!=phase
                or approval.get("cohortCommitment")!=commitments[phase]
                or not re.fullmatch(r"[0-9a-f]{40}",str(approval.get("candidateCommit","")))
                or not re.fullmatch(r"[0-9a-f]{64}",str(approval.get("policySha256","")))
                or not approval.get("reason") or not approval.get("approvedUtc")):
            raise ValueError("invalid independent cohort authorization: "+path.name)
        if matched is None and approval.get("candidateCommit")==receipt["candidate"] and approval.get("policySha256")==code:
            matched=phase
    if seen and matched is None:
        raise BoundHoldout("cohort bound to a different candidate; independent fresh authorization required: "+game)
    return matched


def unused_reserve(cfg,audit,game):
    area=audit/"reviews/strength"
    first=area/"approvals"/(game+"-confirm.json")
    if not first.is_file() or (area/"approvals"/(game+"-reserve.json")).is_file():
        raise ValueError("no unused reserve authorization slot: "+game)
    commitment=read(area/"cohort-commitments.json")["cohorts"]["reserve"]
    for scenario in scenario_names(game):
        stem=stem_for(game,scenario)
        if any((area/"raw").glob(stem+"-reserve*.json")) or (cfg["root"]/"blind-claims"/(stem+"-"+commitment+".json")).exists():
            raise ValueError("unregistered reserve evidence exists; keep the holdout closed: "+game)
    return read(first)


def require_revised_policy(prior,commit,code):
    if prior["candidateCommit"]==commit or prior["policySha256"]==code:
        raise ValueError("reserve requires a distinct frozen revision and changed decision code; retain the previously measured candidate for metadata-only updates")


def public_tool_access(log,root,allowed,cid):
    root=root.resolve(strict=True);paths={root/name for name in allowed};reads=set();tools_seen=0
    with log.open(encoding="utf-8-sig") as stream:
        for line in stream:
            if not line.strip():continue
            entry=json.loads(line);kind=entry.get("event")
            if kind not in {"init","step_update","result"}:raise ValueError("unknown reviewer event outside the audited CLI protocol")
            if entry.get("denied_actions") or entry.get("result",{}).get("denied_actions"):
                raise ValueError("the reviewer requested a denied action")
            step=entry.get("step_update",{})
            if step.get("step_type")!="tool" and not step.get("tool_info") and not step.get("tool_name"):continue
            info=step.get("tool_info") or {};tool=step.get("tool_name") or info.get("name");params=info.get("parameters")
            if (step.get("conversation_id")!=cid or step.get("denied_actions") or tool!=info.get("name")
                    or not isinstance(params,dict) or tool not in {"read_file","list_dir","list_directory"}):
                raise ValueError("reviewer requested an unaudited tool or changed session")
            if tool=="read_file":
                if set(params)-{"Path","StartLine","EndLine"}:raise ValueError("unknown file read arguments")
                if any(type(params[n]) is not int or params[n]<0 for n in ("StartLine","EndLine") if n in params):
                    raise ValueError("unexpected read range")
                raw=params.get("Path")
            else:
                names={"Path","Directory","DirectoryPath","TargetDirectory"}
                if len(params)!=1 or not set(params)<=names:raise ValueError("unknown directory list arguments")
                raw=next(iter(params.values()))
            if not isinstance(raw,str) or not raw.strip() or raw.startswith(("//","\\\\")):raise ValueError("invalid public dossier path")
            path=Path(raw)
            if ".." in path.parts:raise ValueError("reviewer requested traversal outside dossier")
            if not path.is_absolute():path=root/path
            if tool=="read_file" and path not in paths:raise ValueError("reviewer requested material outside the sealed files")
            if tool!="read_file" and path!=root:raise ValueError("reviewer listed outside its sealed dossier")
            if path.resolve(strict=True)!=path or path.is_symlink():raise ValueError("reviewer requested an indirect public path")
            tools_seen+=1
            if tool=="read_file" and step.get("state")=="DONE":reads.add(path.name)
    return {"readFiles":sorted(reads),"toolEvents":tools_seen}


def verified(cfg,tree,path,game,scenario,phase,commit,code,calibration=False):
    if not path.is_file():return False
    audit=Path(cfg["auditTree"])
    # Never place the cohort or the verifier's exception (which may contain
    # an opening or expected seed) into receipts or model-visible output.
    command=["node",str(audit/"scripts/strength/verify.mjs"),"--file",str(path),"--game",game,
             "--phase",phase,"--scenario",scenario,"--candidate-commit",commit,"--policy-sha256",code]
    command+=["--calibration"] if calibration else ["--cohorts",str(cfg["blindCohorts"]),"--replay"]
    result=subprocess.run(command,cwd=audit,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL,
                          creationflags=CREATE_HIDDEN,timeout=900)
    if result.returncode:return False
    if calibration:return True
    policy=read(path)["policy"]
    module=tree/"src/games"/game/"champion.mjs"
    manifest=module.with_name("champion.json").read_text(encoding="utf-8-sig")
    fingerprint=hashlib.sha256(("arena-champion/1\0"+module.read_text(encoding="utf-8")+"\0"+manifest).encode()).hexdigest()
    if policy.get("productFingerprint")!=fingerprint or policy.get("version")!=json.loads(manifest)["version"]:
        return False
    if type(policy.get("budgetMs")) is not int or not 0<policy["budgetMs"]<=1000:return False
    revision=policy["runtimeCommit"]
    for name in WORKER_FILES:
        if git(tree,"rev-parse",revision+":"+name)!=git(tree,"hash-object","--path",name,name):return False
    lookup="import {championAdapter} from './src/platform/champion.mjs'; console.log(championAdapter({id:process.argv[1],bot(){}},null,null).championStats().budgetMs)"
    budget=subprocess.check_output(["node","--input-type=module","-e",lookup,game],cwd=tree,
                                   creationflags=CREATE_HIDDEN,timeout=20)
    return budget.strip()==str(policy["budgetMs"]).encode("ascii")


def checked_copy(source,dest,check):
    dest.parent.mkdir(parents=True,exist_ok=True)
    snapshot=dest.with_name(dest.name+"."+uuid.uuid4().hex+".tmp")
    try:
        shutil.copyfile(source,snapshot)
        if not check(snapshot):return False
        os.replace(snapshot,dest)
        return True
    finally:
        snapshot.unlink(missing_ok=True)


def reference_verified(path,game,kind,code,commit,exe_hash,audit=None):
    if not path.is_file():return False
    raw=read(path);policy=raw.get("policy",{});legs=raw.get("legs",[])
    if not (raw.get("protocol")=="offline-reference-v1" and raw.get("complete") is True
            and raw.get("game")==game and raw.get("executableSha256")==exe_hash and len(legs)==4
            and {(l.get("openingIndex"),l.get("localSeat")) for l in legs}=={(0,0),(0,1),(1,0),(1,1)}
            and all(l.get("moves") and l.get("outcome",{}).get("winners") is not None for l in legs)):return False
    if audit is not None:
        args=["node",str(audit/"scripts/strength/verify.mjs"),"--reference","--game",game,"--file",str(path)]
        if kind!="frozen":args.extend(["--candidate-commit",commit,"--policy-sha256",code])
        if subprocess.run(args,cwd=audit,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL,
                          creationflags=CREATE_HIDDEN,timeout=900).returncode:return False
    if kind=="frozen":return policy.get("kind")=="frozen-builtin" and policy.get("level")==10
    return (policy.get("kind")=="champion" and policy.get("role")=="candidate" and policy.get("commit")==commit
            and policy.get("dispatch")=="deployment-worker" and policy.get("sha256")==code and policy.get("policySha256")==code)


def run_measurement(cfg,audit,baseline,tree,runtime,candidate,work,game,scenario,phase,run_logged):
    stem=stem_for(game,scenario)
    code=policy_hash(game,candidate);commit=git(candidate,"rev-parse","HEAD")
    check=lambda path:verified(cfg,tree,path,game,scenario,phase,commit,code)
    location=work/(scenario+"-"+phase)
    location.mkdir(parents=True,exist_ok=True)
    filename=stem+"-"+phase+".json"
    dest=(location/"screened.json") if phase=="screen" else tree/"reviews/strength/raw"/filename
    record=location/"measurement.json"
    if record.exists() and dest.is_file() and read(record).get("fileSha256")==hashlib.sha256(dest.read_bytes()).hexdigest() and check(dest):
        return dest
    trusted=audit/"reviews/strength/raw"/filename
    if trusted.is_file() and checked_copy(trusted,dest,check):
        write(record,{"origin":"independent audit","candidate":commit,"at":now(),"fileSha256":hashlib.sha256(dest.read_bytes()).hexdigest()})
        return dest
    if trusted.is_file():
        observed=read(trusted)
        other=observed.get("policy",{})
        if phase!="screen" and (other.get("commit")!=commit or other.get("policySha256")!=code):
            raise ValueError("a different candidate has already observed this cohort: "+filename)
        if observed.get("complete") is True and (phase!="screen" or (other.get("commit")==commit and other.get("policySha256")==code)):
            raise ValueError("independent report failed full verification: "+filename)
    with lock(cfg["root"]/"blind-locks"/(game+"-"+phase+".lock")):
        if same_process(game,phase):return None
        if phase!="screen":
            if registered_phase(audit,game,{"candidate":commit},code)!=phase:raise ValueError("missing frozen holdout authorization")
            commitment=read(audit/"reviews/strength/cohort-commitments.json")["cohorts"][phase]
            claim=cfg["root"]/"blind-claims"/(stem+"-"+commitment+".json")
            if claim.is_file() and any(read(claim).get(k)!=v for k,v in {"policy":code,"candidate":commit}.items()):
                raise ValueError("holdout claim belongs to another frozen revision: "+filename)
            write(claim,{"policy":code,"candidate":commit,"phase":phase,"game":game,"scenario":scenario})
        out=location/"ledger.json"
        args=["node",str(audit/"scripts/strength/evaluate.mjs"),"--game",game,"--scenario",scenario,"--phase",phase,
              "--candidate",str(candidate),"--baseline",str(baseline),"--runtime",str(runtime),
              "--cohorts",str(cfg["blindCohorts"]),"--output",str(out),"--resume"]
        run_logged(args,audit,location/"evaluate.log",21600)
        if not checked_copy(out,dest,check):raise ValueError("controlled measurement failed full verification: "+filename)
        write(record,{"origin":"guardian evaluator","candidate":commit,"at":now(),"fileSha256":hashlib.sha256(dest.read_bytes()).hexdigest()})
    return dest


def issue_holdout(cfg,audit,baseline,tree,candidate,work,game,receipt,screen,session_round,run_logged,phase):
    import sys
    from guardian import require_controller
    from relay import MODEL, MissingVerdict, fingerprint
    require_controller(cfg,False)
    code=policy_hash(game,candidate);sha=receipt["candidate"]
    prior=unused_reserve(cfg,audit,game) if phase=="reserve" else None
    if prior:require_revised_policy(prior,sha,code)
    if prior:
        first=game+"-confirm.json"
        ledgers=[p/"reviews/strength/raw"/first for p in (audit,tree)]
        def consumed(path):
            if not path.is_file():return False
            args=["node",str(audit/"scripts/strength/verify.mjs"),"--file",str(path),"--game",game,"--phase","confirm",
                  "--candidate-commit",prior["candidateCommit"],"--policy-sha256",prior["policySha256"],"--cohorts",str(cfg["blindCohorts"]),"--replay"]
            return subprocess.run(args,cwd=audit,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL,
                                  creationflags=CREATE_HIDDEN,timeout=900).returncode==0
        if not any(consumed(path) for path in ledgers):raise ValueError("previous confirm is registered but its complete use is not yet verified")
    job=read(cfg["root"]/"jobs"/(game+".json"))
    if not receipt.get("digest") or fingerprint(job,candidate)!=receipt["digest"]:raise ValueError("four frozen files do not match approval")
    review=work/("blind-review-"+phase);review.mkdir(exist_ok=True)
    public=review/"public-inputs";public.mkdir(exist_ok=True)
    if public.resolve(strict=True)!=public.absolute():raise ValueError("public input location must be an owned physical directory")
    for rel in job["files"]:shutil.copyfile(candidate/rel,public/Path(rel).name)
    diagnostic=public/"diagnostic.json"
    if not diagnostic.exists():
        run_logged(["node",str(audit/"scripts/strength/inspect.mjs"),"--game",game,"--candidate",str(candidate),
                    "--baseline",str(baseline),"--output",str(diagnostic)],audit,review/"diagnostic.log",3600)
    check=read(diagnostic)
    if (check.get("candidateCommit")!=sha or check.get("policySha256")!=code or check.get("game")!=game or
            check.get("allLegal") is not True or check.get("allRepeatable") is not True or check.get("mutatedInput") is not False):
        raise ValueError("public diagnostics do not authorize a held-out run")
    # Model isolation: the only files inside the reviewer's cwd are copies of
    # current public code, official public diagnostics, screen and prior public diffs.
    provenance=public/"model-receipt.json"
    if not provenance.exists():
        run_logged([sys.executable,"-B",str(tree/"scripts/strength-report/neon-receipts.py"),"--root",str(candidate),
                    "--runs",str(cfg["root"]),"--relay",str(Path(__file__).resolve().parent),"--game",game,
                    "--out",str(provenance)],tree,review/"model-receipt.log",300)
    author=read(provenance)["rows"][0]
    if (author["candidateCommit"]!=sha or author["artifactSha256"]!=receipt["digest"] or author["policySha256"]!=code
            or author["author"]["session"]!=receipt["authorSession"] or author["reviewer"]["session"]!=receipt["reviewSession"]
            or author["author"]["session"]==author["reviewer"]["session"]):raise ValueError("independent model provenance mismatch")
    write(public/"screen-summary.json",read(screen)["summary"])
    if prior:
        fixed=prior["candidateCommit"]
        diff=git(candidate,"diff","--no-ext-diff","--no-textconv",fixed,sha,"--",*job["files"])
        if not diff.strip():raise ValueError("no public correction was established relative to the used confirm version")
        (public/"public-changes.patch").write_text(diff,encoding="utf-8")
        old_screen=audit/"reviews/strength/raw"/(game+"-screen.json")
        if old_screen.is_file():
            old=read(old_screen)
            if old.get("phase")=="screen" and old.get("policy",{}).get("commit")==fixed:
                write(public/"previous-screen-summary.json",old["summary"])
    allowed={Path(n).name for n in job["files"]}|{"diagnostic.json","model-receipt.json","screen-summary.json"}
    if prior:allowed.update(("public-changes.patch","previous-screen-summary.json"))
    if any(p.name not in allowed or p.is_symlink() or not p.is_file() for p in public.iterdir()):
        raise ValueError("unrecognized content in the public-only reviewer directory")
    prompt=("你是独立的未见集分配审查员。只用当前目录内的冻结策略、测试、能力档、真实模型回执、公开诊断及初筛汇总。"
            "不要读目录外文件、密钥、留出报告，不用终端。仅回复一行 JSON，verdict 为 approve 或 repair，digest 为 "+code+
            "，evidence 是具体证据字符串。先用 read_file 实际读取本目录的 champion.mjs、diagnostic.json、screen-summary.json 和 "
            "model-receipt.json。只用 read_file 或列当前目录。收益方向本身不构成出版门槛。")
    if prior:
        prompt+=("第一版已使用 confirm。请实际读取 public-changes.patch 及所引用的佐证文件。审查此次修改是否有具体已修缺陷或公开改善证据，值不值得花费唯一的剩余 reserve。"
                 "返回 disposition 为 authorize-reserve 或 retain-original。选择 authorize-reserve 时额外填写 publicEvidence 对象，"
                 "含 kind（fixed-defect 或 public-screen）、source（当前目录文件名），observation（至少25字符，具体列何处修正、"
                 "公开用例结果或公开局面对比）。不能确认改善或有理由保留旧版时返回 approve + retain-original，并在 evidence 写依据。")
    for attempt in range(1,1000):
        round_folder=review/str(attempt)
        if (round_folder/"invalid.json").is_file():continue
        round_folder.mkdir(exist_ok=True)
        inputs={p.name:hashlib.sha256(p.read_bytes()).hexdigest() for p in public.iterdir() if p.is_file()}
        bound=round_folder/"inputs.json"
        if bound.is_file() and read(bound)!=inputs:raise ValueError("frozen public reviewer dossier changed")
        if not bound.is_file():write(bound,inputs)
        result=session_round(cfg,public,round_folder,prompt,True)
        if not result:return False
        from repair_notes import hash_file, model_session
        if model_session(round_folder)!=result:raise ValueError("held-out reviewer model, session or exit mismatch")
        if {p.name:hashlib.sha256(p.read_bytes()).hexdigest() for p in public.iterdir() if p.is_file()}!=inputs:
            raise ValueError("reviewer changed the sealed public dossier")
        cid=result["conversation_id"]
        if not cid or cid in {receipt["authorSession"],receipt["reviewSession"]}:raise ValueError("holdout reviewer must be independent")
        for p in [*(cfg["root"]/"state").glob("*.json"),*(cfg["root"]/"superseded").glob("*/*.json")]:
            other=read(p)
            if cid in (other.get("authorSession"),other.get("reviewSession")):raise ValueError("reviewer has conflicting author history")
        for p in (cfg["root"]/"guardian/measurements").rglob("assessment.json"):
            if p.parent!=review and read(p).get("reviewer")==cid:raise ValueError("a previously exposed reviewer cannot allocate a new holdout")
        try:
            agent=read(round_folder/"agent.json")
            if agent.get("sandbox") is not True or agent.get("mode")!="plan":raise MissingVerdict("reviewer lacks a sandboxed read-only receipt")
            try:access=public_tool_access(round_folder/"cli.jsonl",public,allowed,cid)
            except (OSError,ValueError,TypeError) as e:raise MissingVerdict("untrusted access in actual reviewer tool trace: "+str(e)) from e
            required={"champion.mjs","diagnostic.json","screen-summary.json","model-receipt.json"}
            if prior:required.add("public-changes.patch")
            if not required<=set(access["readFiles"]):raise MissingVerdict("review did not read its required public dossier")
            verdict=review_verdict(result.get("response"),code)
            permission=verdict.get("disposition","authorize-confirm")
            supporting=verdict.get("publicEvidence",{})
            if prior and permission=="authorize-reserve":
                if (not isinstance(supporting,dict) or supporting.get("kind") not in ("fixed-defect","public-screen")
                        or supporting.get("source") not in {"public-changes.patch","champion.test.mjs","diagnostic.json","screen-summary.json","previous-screen-summary.json"}
                        or supporting["source"] not in access["readFiles"]
                        or not isinstance(supporting.get("observation"),str) or len(supporting["observation"].strip())<25):
                    raise MissingVerdict("reserve needs specific public corrective evidence")
            elif prior and permission!="retain-original":raise MissingVerdict("reserve disposition missing")
        except MissingVerdict as e:
            write(round_folder/"invalid.json",{"at":now(),"reason":str(e),"conversation":cid});return False
        terminal=hashlib.sha256(json.dumps(result,sort_keys=True,ensure_ascii=False,separators=(",",":")).encode("utf-8")).hexdigest()
        assessment={"model":MODEL,"reviewer":cid,"terminalSha256":terminal,"candidate":sha,"policy":code,"phase":phase,
                    "reviewLogSha256":hash_file(round_folder/"cli.jsonl"),"exitSha256":hash_file(round_folder/"exit.json"),
                    "verdict":verdict,"at":now(),"publicInputSha256":inputs,"toolAudit":access}
        require_controller(cfg,False)
        write(review/"assessment.json",assessment)
        if prior and permission=="retain-original":
            selection=cfg["root"]/"selections"/(game+".json")
            if selection.is_file() and read(selection).get("candidate")!=prior["candidateCommit"]:raise ValueError("explicit edition selection differs from reviewer")
            write(selection,{"candidate":prior["candidateCommit"],"reason":verdict["evidence"],"reviewer":cid,"terminalSha256":terminal})
            return True
        if prior:unused_reserve(cfg,audit,game)
        require_controller(cfg,False)
        note=MODEL+" independent review "+cid+" resultSha256="+terminal+" "+verdict["evidence"]
        run_logged(["node",str(audit/"scripts/strength/authorize.mjs"),"--game",game,"--phase",phase,
                    "--screen",str(screen),"--review",str(diagnostic),"--note",note],audit,review/"authorize.log",180)
        return True
    raise ValueError("independent authorization attempts exhausted")


def prepare_public_experiments(cfg,tree,folder,states,run_logged):
    work=cfg["root"]/"guardian"/"public-experiments";work.mkdir(parents=True,exist_ok=True)
    scripts=tree/"experiments/strength-v2";results=scripts/"results";results.mkdir(parents=True,exist_ok=True)
    # These are the same product validators used when preparing the public edition.
    validate=("import {readFileSync} from 'node:fs'; import assert from 'node:assert/strict';"
              "import {verifySupplement} from './scripts/strength-report/publish.mjs';"
              "import {validateGames} from './experiments/strength-v2/katago-match.mjs';"
              "const [game,digest,file]=process.argv.slice(1),r=JSON.parse(readFileSync(file,'utf8'));"
              "if(game==='go'){assert.equal(r.policy,digest==='baseline'?'frozen-builtin':'champion');"
              "assert.equal(r.policySha256,digest==='baseline'?null:digest);assert.deepEqual(r.summary,validateGames(r));}"
              "else {assert.equal(r.policySha256,digest);verifySupplement(game,r);}")
    def valid(path,game,code):
        return path.is_file() and subprocess.run(["node","--input-type=module","-e",validate,game,code,str(path)],
            cwd=tree,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL,creationflags=CREATE_HIDDEN,timeout=120).returncode==0
    for game,filename in (("blackjack","blackjack-oracle"),("holdem","holdem-six"),("chess","chess-mistakes"),
                          ("go","katago-baseline"),("go","katago-champion")):
        candidate=frozen(cfg,states[game]["candidate"])
        code="baseline" if filename=="katago-baseline" else policy_hash(game,candidate)
        dest=results/(filename+".json");checker=lambda path:valid(path,game,code)
        if checker(dest):continue
        artifact=work/(filename+"-"+code+".json")
        policy=candidate/"src/games"/game/"champion.mjs"
        if game=="blackjack":
            artifact=tree/"reviews/strength/calibration/blackjack.json"
        elif game=="go":
            if not checker(artifact):
                args=["node",str(scripts/"katago-match.mjs"),cfg["katagoExecutable"],cfg["katagoNetwork"],str(artifact),
                      "baseline" if code=="baseline" else str(policy)]
                if code!="baseline":args.append(str(tree))
                run_logged(args,tree,work/(filename+".log"),21600)
        else:
            path=Path(cfg["openBaselines"][game])
            args=["node",str(scripts/(filename+".mjs"))];engine=[cfg["offlineEngines"]["chess"]] if game=="chess" else []
            if not path.is_file():
                path=work/(filename+"-baseline.json")
                if not path.is_file():run_logged([*args,"baseline",*engine,str(path)],tree,work/(filename+"-baseline.log"),21600)
            if not checker(artifact):
                run_logged([*args,"final",*engine,str(path),str(policy),str(artifact)],tree,work/(filename+".log"),21600)
        if not checked_copy(artifact,dest,checker):raise ValueError("supplementary experiment failed public validation: "+filename)
        return False
    return True


def measure_one(cfg,tree,folder,states,session_round,run_logged):
    audit=Path(cfg["auditTree"]).resolve();baseline=Path(cfg["baselineTree"]).resolve()
    if not Path(cfg["blindCohorts"]).is_file():raise ValueError("blind runner cohort reference unavailable")
    if any(r["status"]!="staged" for r in states.values()):return False
    logs=cfg["root"]/"guardian"/"measurements"
    for game,receipt in states.items():
        candidate=frozen(cfg,receipt["candidate"]);code=policy_hash(game,candidate)
        work=logs/game/code/receipt["candidate"];work.mkdir(parents=True,exist_ok=True)
        pin=work/"runtime.json"
        if not pin.exists():write(pin,{"commit":git(cfg["repository"],"rev-parse","platform/strength-runtime")})
        runtime=frozen(cfg,read(pin)["commit"])
        try:
            phase=registered_phase(audit,game,receipt,code);new_phase="confirm"
        except BoundHoldout:
            require_revised_policy(unused_reserve(cfg,audit,game),receipt["candidate"],code)
            if same_process(game,"reserve"):return False
            phase=None;new_phase="reserve"
        if phase is None:
            screened=run_measurement(cfg,audit,baseline,tree,runtime,candidate,work,game,"primary","screen",run_logged)
            if screened:issue_holdout(cfg,audit,baseline,tree,candidate,work,game,receipt,screened,session_round,run_logged,new_phase)
            return False
        auth=audit/"reviews/strength/approvals"/(game+"-"+phase+".json")
        public_auth=tree/"reviews/strength/approvals"/auth.name
        public_auth.parent.mkdir(parents=True,exist_ok=True)
        shutil.copyfile(auth,public_auth)
        for scenario in scenario_names(game):
            if not run_measurement(cfg,audit,baseline,tree,runtime,candidate,work,game,scenario,phase,run_logged):
                return False
    game="blackjack";candidate=frozen(cfg,states[game]["candidate"]);code=policy_hash(game,candidate)
    dest=tree/"reviews/strength/calibration/blackjack.json"
    check=lambda path:verified(cfg,tree,path,game,"primary","confirm",states[game]["candidate"],code,True)
    if not check(dest):
        approved=audit/"reviews/strength/calibration/blackjack.json"
        if not (approved.is_file() and checked_copy(approved,dest,check)):
            exe=Path(cfg["blackjackReference"]).resolve(strict=True)
            outfile=logs/game/code/states[game]["candidate"]/"540-positions.json"
            run_logged(["node",str(tree/"scripts/strength-report/blackjack-oracle.mjs"),str(exe),
                        str(candidate/"src/games/blackjack/champion.mjs"),str(outfile)],tree,folder/"blackjack-oracle.log",3600)
            if not checked_copy(outfile,dest,check):raise ValueError("540-position external blackjack decision ledger invalid")
        return False
    refs=tree/"reviews/strength/references";refs.mkdir(parents=True,exist_ok=True)
    for game,exe in cfg["offlineEngines"].items():
        actual=Path(exe).resolve(strict=True)
        exe_hash=hashlib.sha256(actual.read_bytes()).hexdigest()
        candidate=frozen(cfg,states[game]["candidate"])
        code=policy_hash(game,candidate)
        runtime=frozen(cfg,read(logs/game/code/states[game]["candidate"]/"runtime.json")["commit"])
        for kind in ("frozen","champion"):
            dest=refs/(game+"-"+kind+".json")
            def valid(path):
                return reference_verified(path,game,kind,code,states[game]["candidate"],exe_hash,audit)
            approved=audit/"reviews/strength/references"/dest.name
            if valid(dest):continue
            if approved.is_file() and checked_copy(approved,dest,valid):
                continue
            reference_work=logs/game/"reference"/("frozen" if kind=="frozen" else states[game]["candidate"])
            reference_work.mkdir(parents=True,exist_ok=True)
            issued=reference_work/(kind+"-external.json")
            if not valid(issued):
                options=["node",str(audit/"scripts/strength/reference.mjs"),"--game",game,"--engine",str(actual),
                         "--baseline",str(baseline),"--openings","0,1","--seats","0,1","--output",str(issued)]
                if kind=="champion":options.extend(["--candidate",str(candidate),"--runtime",str(runtime)])
                run_logged(options,audit,reference_work/(kind+"-external.log"),21600)
            if not checked_copy(issued,dest,valid):raise ValueError("external engine run incomplete: "+game)
            return False
    if not prepare_public_experiments(cfg,tree,folder,states,run_logged):return False
    import sys
    run_logged([sys.executable,"-B","scripts/strength-report/neon-receipts.py","--root",str(tree),"--runs",str(cfg["root"]),
                "--out","reviews/strength/neon-receipts.json"],tree,folder/"neon-receipts.log",600)
    run_logged(["node","scripts/strength/scorecard.mjs","--edition",str(tree),"--receipts","reviews/strength/neon-receipts.json",
                "--out","reviews/strength/scorecard.json"],tree,folder/"scorecard.log",180)
    run_logged(["node","scripts/strength-report/publish.mjs",str(tree)],tree,folder/"edition.log",240)
    return True
