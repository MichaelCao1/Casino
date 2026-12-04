import hashlib
import json
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch
from contextlib import ExitStack
from guardian import approve_files, lease_active, postflight, publish
from blind import checked_copy, issue_holdout, policy_hash, public_tool_access, reference_verified, registered_phase, require_revised_policy, scenario_names, unused_reserve
from primary_release import FILES, main as primary_command, signoff, verified_candidate
from repair_notes import sync_game
from relay import (MissingVerdict, ReviewRepair, checks, decision_from_attempt, fingerprint, git,
                   integrate, read, review_verdict, write)


class RelayRegression(unittest.TestCase):
    def test_overdue_authors_and_reviews_advance_in_original_ready_order(self):
        from relay import queue_order
        def entry(game,phase,since,attempt=1,**extra):
            return ({"id":game,"directory":game},{"phase":phase,"status":"queued","readySince":since,"attempt":attempt,**extra},None)
        stamp=5000
        jobs=[entry("holdem","author",2400,7),entry("go","author",3000,5),entry("blackjack","author",3340,9),
              entry("fresh-review","review",4900),entry("first","author",4900,0),entry("regular","author",4700),
              entry("old-review","review",2700),entry("blocked","author",1500),entry("sleeping","review",1200,retryAt=5010),
              entry("restarted","author",2300,status="running"),entry("ready-now","author",1100,retryAt=4990)]
        names=lambda t:[j["id"] for j,_,_ in queue_order(jobs,{"blocked"},t,["first"])]
        self.assertEqual(names(stamp),["holdem","old-review","go","blackjack","first","fresh-review","regular","ready-now"])
        self.assertEqual(names(5800)[:4],["holdem","old-review","go","blackjack"])
        soon=[entry("high-attempt","author",100,9),entry("fast","review",819)]
        self.assertEqual(queue_order(soon,set(),819)[0][0]["id"],"fast")
        self.assertEqual(queue_order(soon,set(),820)[0][0]["id"],"high-attempt")

    def test_reviewer_tool_trace_rejects_attempts_to_leave_the_public_dossier(self):
        with TemporaryDirectory() as tmp:
            root=Path(tmp).resolve();dossier=root/"public";dossier.mkdir();outside=root/"held-out.json";outside.write_text("test only")
            allowed={"screen.json"};(dossier/"screen.json").write_text("{}");log=root/"review.jsonl"
            def check(tool,params,cid="actual",state="DONE",denied=False):
                rows=[{"event":"step_update","step_update":{"step_type":"tool","state":state,"conversation_id":cid,"tool_name":tool,
                       "tool_info":{"name":tool,"parameters":params}}},{"event":"result","result":{"denied_actions":[{}] if denied else []}}]
                log.write_text("\n".join(json.dumps(r) for r in rows))
                return public_tool_access(log,dossier,allowed,"actual")
            self.assertEqual(check("read_file",{"Path":str(dossier/"screen.json")})["readFiles"],["screen.json"])
            self.assertEqual(check("list_directory",{"Path":"."})["readFiles"],[])
            for tool,params in (("read_file",{"Path":str(outside)}),("read_file",{"Path":"../held-out.json"}),
                                ("read_file",{"Path":"screen.json","Command":"secret"}),("list_dir",{"Path":".."}),
                                ("run_command",{"Command":"dir"}),("web_search",{"query":"file"})):
                with self.assertRaises(ValueError):check(tool,params,state="ACTIVE")
            with self.assertRaises(ValueError):check("read_file",{"Path":"screen.json"},cid="wrong")
            with self.assertRaises(ValueError):check("read_file",{"Path":"screen.json"},denied=True)
    def test_three_complete_reviewer_findings_reach_author_inside_ignored_directory(self):
        from relay import MODEL, prompt_for
        with TemporaryDirectory() as tmp:
            root=Path(tmp).resolve();repo=root/"game";repo.mkdir();git(repo,"init","-b","fixture")
            (repo/".gitignore").write_text(".arena-local/\n");base=root/"attempts/chess"
            headers={"event":"init","init":{"model":MODEL}}
            digest="a"*64
            findings=[{"input":"a legal position "+str(i),"verification":"check rule fixture "+str(i)+"."+("a"*1000)} for i in range(3)]
            decision={"verdict":"repair","digest":digest,"evidence":"The final fixture exposes the missing capture. "*80,"blockers":findings}
            def log(num,stage,cid,response):
                folder=base/(f"{num:03d}-"+stage);folder.mkdir(parents=True)
                write(folder/"exit.json",{"exit":0,"at":"fixture"})
                rows=[{**headers,"conversation_id":cid},{"event":"result","result":{"conversation_id":cid,"status":"SUCCESS","response":response}}]
                (folder/"cli.jsonl").write_text("\n".join(json.dumps(s) for s in rows),encoding="utf8")
            log(1,"author","author","done");log(2,"review","reviewer",json.dumps(decision));log(3,"review","empty","")
            cfg={"root":root};job={"id":"chess","directory":str(repo),"files":["file.mjs"],"prompt":"repair"}
            [packet]=sync_game(cfg,job);local=repo/packet["path"]
            self.assertEqual(read(local)["decision"],decision)
            self.assertEqual(hashlib.sha256(local.read_bytes()).hexdigest(),packet["sha256"])
            text=prompt_for(job,{"phase":"author","repairEvidence":packet})
            self.assertIn(packet["path"],text);self.assertIn(packet["sha256"],text)
            local.write_text("tampered");self.assertEqual(sync_game(cfg,job),[packet])
            self.assertEqual(read(local)["decision"]["blockers"][2],findings[2])
    def test_reserve_requires_fresh_independent_evidence_and_allows_explicit_retirement(self):
        class Return: returncode=0
        for decision in ("retain-original","authorize-reserve","missing-proof","author-is-reviewer"):
            with self.subTest(decision=decision),TemporaryDirectory() as tmp:
                root=Path(tmp).resolve();repo=root/"repo";repo.mkdir();audit=root/"audit";runs=root/"runs";work=runs/"measurement";work.mkdir(parents=True)
                git(repo,"init","-b","fixture");git(repo,"config","user.name","Fixture");git(repo,"config","user.email","fixture@localhost")
                files=["src/games/chess/"+name for name in ("champion.mjs","champion.json","champion.test.mjs","ABILITY.md")]
                for rel in files:
                    (repo/rel).parent.mkdir(parents=True,exist_ok=True);(repo/rel).write_text('{"game":"chess"}' if rel.endswith(".json") else "old")
                git(repo,"add",".");git(repo,"commit","-m","v1");old=git(repo,"rev-parse","HEAD");old_code=policy_hash("chess",repo)
                (repo/files[0]).write_text("correct the public fixture for version two")
                git(repo,"add",".");git(repo,"commit","-m","v2");new=git(repo,"rev-parse","HEAD");code=policy_hash("chess",repo)
                job={"files":files};write(runs/"jobs/chess.json",job)
                receipt={"status":"staged","candidate":new,"authorSession":"author","reviewSession":"code-review","digest":fingerprint(job,repo)}
                write(runs/"state/chess.json",receipt);area=audit/"reviews/strength"
                write(area/"cohort-commitments.json",{"cohorts":{"confirm":"f"*64,"reserve":"r"*64}})
                write(area/"approvals/chess-confirm.json",{"candidateCommit":old,"policySha256":old_code})
                write(area/"raw/chess-confirm.json",{"redactedFixture":True});screen=work/"screen.json";write(screen,{"summary":{"groups":4}})
                cfg={"root":runs,"blindCohorts":"not-read-by-model"};calls=[]
                def logged(args,cwd,path,timeout):
                    if any("inspect.mjs" in str(v) for v in args):
                        write(Path(args[args.index("--output")+1]),{"game":"chess","candidateCommit":new,"policySha256":code,
                              "allLegal":True,"allRepeatable":True,"mutatedInput":False})
                    elif "--out" in args:
                        write(Path(args[args.index("--out")+1]),{"rows":[{"candidateCommit":new,"policySha256":code,"artifactSha256":receipt["digest"],
                              "author":{"session":"author"},"reviewer":{"session":"code-review"}}]})
                    else:
                        calls.append(args);self.assertEqual(args[args.index("--phase")+1],"reserve")
                def reviewer(cfg,cwd,folder,prompt,readonly):
                    self.assertTrue(readonly);self.assertNotEqual(cwd,repo)
                    self.assertEqual({p.name for p in cwd.iterdir()},{Path(v).name for v in files}|{"diagnostic.json","model-receipt.json","screen-summary.json","public-changes.patch"})
                    v={"verdict":"approve","digest":code,"evidence":"Public tests on the revised candidate prove a material correction.",
                       "disposition":"authorize-reserve" if decision!="retain-original" else decision}
                    if decision!="missing-proof":v["publicEvidence"]={"kind":"fixed-defect","source":"public-changes.patch","observation":"The published fixture changed the outdated move selection explicitly."}
                    result={"conversation_id":"author" if decision=="author-is-reviewer" else "independent","response":json.dumps(v),"status":"SUCCESS"}
                    rows=[{"event":"init","conversation_id":result["conversation_id"],"init":{"model":"gemini-4-neon-xhigh"}}]
                    for name in ("champion.mjs","diagnostic.json","screen-summary.json","model-receipt.json","public-changes.patch"):
                        rows.append({"event":"step_update","step_update":{"conversation_id":result["conversation_id"],"state":"DONE",
                            "step_type":"tool","tool_name":"read_file","tool_info":{"name":"read_file","parameters":{"Path":str(cwd/name)}}}})
                    rows.append({"event":"result","result":result})
                    (folder/"cli.jsonl").write_text("\n".join(json.dumps(r) for r in rows))
                    write(folder/"agent.json",{"mode":"plan","sandbox":True})
                    write(folder/"exit.json",{"exit":0})
                    return result
                with patch("blind.subprocess.run",return_value=Return()):
                    diff=repo/files[0]
                    with patch("blind.git",return_value="diff public v1 vs v2: "+diff.read_text()):
                        operation=lambda:issue_holdout(cfg,audit,repo,repo,repo,work,"chess",receipt,screen,reviewer,logged,"reserve")
                        if decision=="author-is-reviewer":
                            with self.assertRaisesRegex(ValueError,"independent"):operation()
                        else:self.assertEqual(operation(),decision!="missing-proof")
                if decision=="retain-original":
                    self.assertEqual(read(runs/"selections/chess.json")["candidate"],old);self.assertFalse(calls)
                elif decision=="authorize-reserve":self.assertEqual(len(calls),1)
                else:self.assertFalse(calls)
                write(area/"raw/chess-reserve.json",{"unexpected":True})
                with self.assertRaisesRegex(ValueError,"closed"):unused_reserve(cfg,audit,"chess")

    def test_publish_crash_before_and_after_real_git_main_commit(self):
        for fault in ("before-main","receipt"):
            with self.subTest(fault=fault), TemporaryDirectory() as temp:
                base=Path(temp).resolve();repo=base/"repo";repo.mkdir()
                git(repo,"init","-b","main");git(repo,"config","user.name","Fixture");git(repo,"config","user.email","fixture@localhost")
                (repo/"code").write_text("first");git(repo,"add","code");git(repo,"commit","-m","old")
                old=git(repo,"rev-parse","HEAD");tree=base/"candidate"
                git(repo,"worktree","add","-b","strength/integration",str(tree),old)
                (tree/"code").write_text("second");git(tree,"add","code");git(tree,"commit","-m","new")
                new=git(tree,"rev-parse","HEAD");cfg={"repository":repo,"root":base/"runs"}
                folder=base/"release";catalog={"chess":"release-id"};candidate={"sha":new,"checkout":str(tree),"catalog":catalog}
                process={"pid":101,"born":"1","name":"node.exe","cmd":str(repo/"src/server/index.mjs")}
                starts=[];postflights=[];armed=True
                class Child:
                    def __init__(self,pid):self.pid=pid
                    def poll(self):return None
                def start(code,data,port,log):
                    nonlocal process
                    pid=len(starts)+102;starts.append(code.name)
                    process={"pid":pid,"born":str(pid),"name":"node.exe","cmd":str(code/"src/server/index.mjs")}
                    return Child(pid)
                def stop(port,p):
                    nonlocal process
                    self.assertEqual(process,p);process=None
                def check(cfg,tree,data,folder,port,versions):
                    postflights.append(tree.name)
                    for f in ("postflight.json","league-smoke.json","live-browser.json","rollout.md"):write(folder/f,{"test":"isolated"})
                def fault_git(work,*args):
                    nonlocal armed
                    if armed and fault=="before-main" and work==repo and args==("merge","--ff-only",new):
                        armed=False;raise OSError("injected prior to main")
                    return git(work,*args)
                def fault_write(path,value):
                    nonlocal armed
                    if armed and fault=="receipt" and path==folder/"release.json":
                        armed=False;raise OSError("injected after main at receipt write")
                    write(path,value)
                with ExitStack() as patches:
                    for k,v in {"owned_listener":lambda *_:process,"stop_listener":stop,"port_free":lambda _:process is None,
                                "start_server":start,"smoke":lambda *_:catalog,"postflight":check,"git":fault_git,"write":fault_write}.items():
                        patches.enter_context(patch("guardian."+k,side_effect=v))
                    with self.assertRaisesRegex(OSError,"injected"):publish(cfg,tree,folder,candidate)
                    journal=cfg["root"]/"publication-intents"/new
                    self.assertEqual(read(journal/"intent.json")["previous"],old)
                    self.assertFalse((folder/"release.json").exists())
                    if fault=="before-main":
                        self.assertEqual(git(repo,"rev-parse","main"),old);self.assertIn("rollback-"+old,process["cmd"])
                        dirty=cfg["root"]/"editions"/("rollback-"+old)/"untracked";dirty.write_text("do not deploy")
                        with self.assertRaisesRegex(ValueError,"uncommitted"):publish(cfg,tree,folder,candidate)
                        dirty.unlink()
                    else:
                        self.assertEqual(git(repo,"rev-parse","main"),new);self.assertIn("production-"+new,process["cmd"])
                        self.assertEqual(starts,["production-"+new]);self.assertEqual(len(postflights),1)
                    publish(cfg,tree,folder,candidate)
                    initial=read(folder/"release.json")
                    self.assertEqual(initial["previous"],old);self.assertEqual(initial["sha"],new)
                    self.assertEqual(git(repo,"rev-parse","main"),new)
                    publish(cfg,tree,folder,candidate);self.assertEqual(read(folder/"release.json"),initial)
                    if fault=="receipt":self.assertEqual(starts,["production-"+new]);self.assertEqual(len(postflights),1)

    def test_postflight_dispatches_strict_browser_to_bound_url_and_rejects_another_origin(self):
        with TemporaryDirectory() as temp:
            root=Path(temp);tree=root/"checkout";folder=root/"checks";data=root/"isolate"
            edition={"rows":[{"game":"go"}]};write(tree/"public/strength/edition.json",edition)
            version={"go":"r1"};revision="f"*40;codes=[];wrong=False
            def logged(args,cwd,path,timeout,env=None):
                if "src/league/verify-preview.mjs" not in args:
                    write(folder/"league-smoke.json",{"complete":True,"seats":6,"settled":True,"replayVerified":True,"idempotent":True});return
                self.assertIn("--strict",args);self.assertEqual(args[args.index("--directory")+1],str(data))
                url=args[args.index("--url")+1];key=args[args.index("--key")+1];codes.append(key)
                write(folder/"live-browser.json",{"complete":True,"release":revision,"origin":"wrong" if wrong else url,
                      "check":key,"issues":[],"games":[{}]*15,"browsers":[{},{}],"exhibition":{"settled":True,"idempotent":True,"seats":6}})
                (folder/"rollout.md").write_text("fixture only")
            def serve(port,path):
                if path.startswith("/strength/"):return json.dumps(edition).encode()
                return {"games":[{"id":"go","version":"r1","ready":True,"champion":{"id":"policy"}}]}
            with patch("guardian.identify_database"),patch("guardian.smoke",return_value=version),patch("guardian.http",side_effect=serve),patch("guardian.digest_tree",return_value=revision),patch("guardian.run_logged",side_effect=logged):
                cfg={"playwright":"test","chrome":"test"}
                self.assertEqual(postflight(cfg,tree,data,folder,4339,version)["port"],4339)
                wrong=True
                with self.assertRaisesRegex(ValueError,"strict desktop"):postflight(cfg,tree,data,folder,4317,version)
                self.assertNotEqual(*codes)

    def test_primary_signoff_is_external_and_binds_preview_evidence_to_production(self):
        with TemporaryDirectory() as temp:
            root=Path(temp).resolve();cfg={"root":root/"runs","repository":root/"repo"}
            revision="1"*40;digest="2"*64
            auth=cfg["root"]/"audit-signoffs"
            # A disposable fixture never touches the operator's signoff directory.
            base={"sha":revision,"scope":"preview","decision":"approve","reviewer":"GPT 6.2 Astra Max",
                  "reason":"Fixture only","reviewedUtc":"2026-01-01T00:00:00Z"}
            with self.assertRaises(ValueError):signoff(cfg,revision,"preview")
            write(auth/(revision+"-preview.json"),base)
            self.assertEqual(len(signoff(cfg,revision,"preview")),64)
            production=auth/(revision+"-production.json")
            write(production,{**base,"scope":"production","previewSha256":"3"*64})
            with self.assertRaises(ValueError):signoff(cfg,revision,"production",digest)
            write(production,{**base,"scope":"production","previewSha256":digest})
            self.assertEqual(len(signoff(cfg,revision,"production",digest)),64)
            write(production,{**base,"sha":"4"*40,"scope":"production","previewSha256":digest})
            with self.assertRaises(ValueError):signoff(cfg,revision,"production",digest)
            folder=cfg["root"]/"primary-release"/revision
            for f in FILES:write(folder/"gate"/f,{})
            write(folder/"preview.json",{"sha":revision,"port":4339,"evidence":{n:"0"*64 for n in FILES}})
            with self.assertRaisesRegex(ValueError,"preview artifact changed"):verified_candidate(cfg,folder,revision)

    def test_manual_commands_refuse_on_wrong_lease_unreviewed_revision_and_publication_lock(self):
        import time
        from relay import lock
        with TemporaryDirectory() as temp:
            root=Path(temp).resolve();cfg={"root":root/"runs","repository":root/"repo"}
            tree=cfg["repository"];tree.mkdir();git(tree,"init","-b","strength/integration")
            (tree/"readme").write_text("not a signed edition")
            git(tree,"add","readme");git(tree,"-c","user.name=Fixture","-c","user.email=fixture@localhost","commit","-m","fixture")
            revision=git(tree,"rev-parse","HEAD")
            with patch("primary_release.gate") as gated,patch("primary_release.publish") as published:
                with self.assertRaisesRegex(ValueError,"lease"):primary_command("verify-preview",cfg,revision)
                write(cfg["root"]/"primary-lease.json",{"expiresAt":time.time()+100})
                with self.assertRaisesRegex(ValueError,"missing independent"):primary_command("verify-preview",cfg,revision)
                with self.assertRaises(OSError):primary_command("publish",cfg,revision)
                with lock(cfg["root"]/"edition-release.lock"):
                    with self.assertRaises(OSError):primary_command("verify-preview",cfg,revision)
                (tree/"readme").write_text("uncommitted")
                with self.assertRaisesRegex(ValueError,"uncommitted"):primary_command("verify-preview",cfg,revision)
                gated.assert_not_called();published.assert_not_called()

    def test_release_uses_staged_or_retired_receipt_matching_four_actual_files(self):
        with TemporaryDirectory() as temp, patch("guardian.GAMES",("chess",)):
            root=Path(temp);tree=root/"tree";tree.mkdir()
            job={"files":["champion.mjs","champion.json","champion.test.mjs","ABILITY.md"]}
            (tree/"champion.mjs").write_text("identical source in both releases")
            (tree/"champion.test.mjs").write_text("same test");(tree/"ABILITY.md").write_text("version one capability")
            write(tree/"champion.json",{"version":"1"})
            write(root/"jobs/chess.json",job)
            old={"candidate":"1"*40,"digest":fingerprint(job,tree),"status":"staged","authorSession":"a","reviewSession":"r"}
            write(root/"superseded/chess/1.json",old)
            (tree/"ABILITY.md").write_text("amended capability with unchanged policy and manifest")
            new={**old,"candidate":"2"*40,"digest":fingerprint(job,tree)}
            self.assertNotEqual(old["digest"],new["digest"])
            write(root/"state/chess.json",new)
            self.assertEqual(approve_files({"root":root},tree)["chess"]["candidate"],new["candidate"])
            shared=hashlib.sha256((tree/"champion.mjs").read_bytes()).hexdigest()
            bound={"candidateCommit":old["candidate"],"policySha256":shared}
            with self.assertRaisesRegex(ValueError,"changed decision code"):require_revised_policy(bound,new["candidate"],shared)
            with self.assertRaises(ValueError):require_revised_policy(bound,old["candidate"],"f"*64)
            require_revised_policy(bound,new["candidate"],"f"*64)
            (tree/"ABILITY.md").write_text("version one capability")
            write(root/"state/chess.json",new)
            self.assertEqual(approve_files({"root":root},tree)["chess"]["candidate"],old["candidate"])
            write(root/"state/chess.json",{**new,"status":"running"})
            self.assertEqual(approve_files({"root":root},tree)["chess"]["status"],"running")
            write(root/"selections/chess.json",{"candidate":old["candidate"],"reason":"Reviewed opening results favor the retained revision."})
            self.assertEqual(approve_files({"root":root},tree)["chess"]["candidate"],old["candidate"])

    def test_once_registered_holdout_and_supplemental_tables(self):
        with TemporaryDirectory() as temp:
            root=Path(temp);area=root/"reviews/strength"
            write(area/"cohort-commitments.json",{"cohorts":{"confirm":"a"*64,"reserve":"b"*64}})
            commit="1"*40;code="2"*64;receipt={"candidate":commit}
            def authorize(phase,commitment,revision):
                write(area/"approvals"/("go-"+phase+".json"),{"phase":phase,"game":"go","cohortCommitment":commitment,
                      "approvedUtc":"2026-12-02T17:00:00Z","reason":"Independent frozen release","candidateCommit":revision,"policySha256":code})
            self.assertIsNone(registered_phase(root,"go",receipt,code))
            authorize("confirm","a"*64,commit)
            self.assertEqual(registered_phase(root,"go",receipt,code),"confirm")
            with self.assertRaises(ValueError):registered_phase(root,"go",{"candidate":"3"*40},code)
            authorize("reserve","a"*64,commit)
            with self.assertRaises(ValueError):registered_phase(root,"go",receipt,code)
            authorize("reserve","b"*64,"3"*40)
            self.assertEqual(registered_phase(root,"go",{"candidate":"3"*40},code),"reserve")
            self.assertEqual(registered_phase(root,"go",receipt,code),"confirm")
            with self.assertRaises(ValueError):registered_phase(root,"go",{"candidate":"4"*40},code)
            self.assertEqual(scenario_names("go"),("primary","go19"))
            self.assertEqual(scenario_names("holdem"),("primary","holdem6"))
            self.assertEqual(scenario_names("blackjack"),("primary",))

    def test_failed_snapshot_cannot_overwrite_valid_ledger_or_count_a_repeated_seat(self):
        with TemporaryDirectory() as temp:
            folder=Path(temp);source=folder/"source.json";dest=folder/"published.json"
            raw={"protocol":"offline-reference-v1","complete":True,"game":"chess","executableSha256":"engine",
                 "legs":[{"openingIndex":i,"localSeat":s,"moves":[{"id":"e2e4"}],"outcome":{"winners":[1]}}
                         for i in range(2) for s in range(2)],"policy":{"kind":"frozen-builtin","level":10}}
            check=lambda p:reference_verified(p,"chess","frozen","code","sha","engine")
            write(source,raw);self.assertTrue(checked_copy(source,dest,check))
            raw["legs"][-1]=raw["legs"][0];write(source,raw)
            self.assertFalse(checked_copy(source,dest,check))
            self.assertTrue(check(dest))

    def test_lease_and_genuine_review_provenance(self):
        with TemporaryDirectory() as temp:
            folder=Path(temp);workspace=folder/"workspace";workspace.mkdir()
            lease=folder/"lease.json";write(lease,{"expiresAt":1})
            self.assertFalse(lease_active(lease))
            digest="d"*64;session="independent"
            verdict={"verdict":"approve","digest":digest,"evidence":"Examined legal slots and expected value counterexamples."}
            with self.assertRaises(MissingVerdict):review_verdict("",digest)
            with self.assertRaises(ReviewRepair):review_verdict(json.dumps({**verdict,"verdict":"repair"}),digest)
            write(workspace/"verdict.submitted.json",verdict)
            log=folder/"cli.jsonl"
            def transcript(owner):
                log.write_text(json.dumps({"event":"step_update","step_update":{"conversation_id":owner,"state":"DONE",
                    "tool_name":"write_file","tool_info":{"parameters":{"Path":"verdict.submitted.json"}}}})+"\n",encoding="utf8")
            transcript("author")
            with self.assertRaises(MissingVerdict):decision_from_attempt(folder,{"conversation_id":session,"response":""},digest)
            transcript(session)
            self.assertEqual(decision_from_attempt(folder,{"conversation_id":session,"response":""},digest),verdict)

    def test_scoped_candidate_real_node_tests_and_isolated_staging(self):
        with TemporaryDirectory() as temp:
            root=Path(temp);repo=root/"repo";repo.mkdir()
            git(repo,"init","-b","main");git(repo,"config","user.name","Fixture");git(repo,"config","user.email","test@localhost")
            (repo/"base.txt").write_text("release base",encoding="utf8");git(repo,"add","base.txt");git(repo,"commit","-m","base")
            trees=root/"trees";trees.mkdir();work=trees/"game";git(repo,"worktree","add","-b","test/game",str(work),"main")
            cfg={"root":root/"run","trees":trees,"repository":repo,"staging":trees/"staging"}
            files=["champion.mjs","champion.test.mjs","champion.json"]
            job={"id":"fixture","files":files};cfg["root"].mkdir();record={"folder":str(cfg["root"])}
            with self.assertRaises(ValueError):fingerprint(job,work)
            (work/files[0]).write_text('export const choose=()=>2;\n',encoding="utf8")
            (work/files[1]).write_text('import assert from "node:assert/strict";import test from "node:test";import {choose} from "./champion.mjs";test("choice",()=>assert.equal(choose(),2));\n',encoding="utf8")
            write(work/files[2],{"game":"fixture"})
            record["digest"]=checks(job,work,cfg["root"]/"checks.log")
            git(work,"add","--",*files);git(work,"commit","-m","candidate");record["candidate"]=git(work,"rev-parse","HEAD")
            baseline=git(repo,"rev-parse","main");state=cfg["root"]/"state.json"
            integrate(cfg,job,record,state)
            self.assertEqual(read(state)["status"],"staged")
            self.assertEqual(fingerprint(job,cfg["staging"]),record["digest"])
            self.assertEqual(git(repo,"rev-parse","main"),baseline)
            self.assertNotEqual(git(cfg["staging"],"rev-parse","HEAD"),baseline)


if __name__=="__main__":
    unittest.main()
