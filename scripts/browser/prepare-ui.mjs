import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { local, root, writeJson } from "./host.mjs";

const revisions = process.argv.slice(2);
assert.ok(revisions.length, "Supply the base UI commit, followed by optional renderer commits.");
function git(args, encoding = "utf8") {
  return execFileSync("git", args, { cwd: root, encoding, maxBuffer: 16 * 1024 * 1024 });
}
const commits = revisions.map(rev => {
  assert.match(rev, /^[a-f\d]{7,40}$/iu, "Use explicit commit hashes.");
  return git(["rev-parse", "--verify", rev + "^{commit}"]).trim();
});
const target = join(local, "ui", commits.map(id => id.slice(0, 12)).join("_"));
for (const [i, commit] of commits.entries()) {
  const files = (i === 0
    ? git(["ls-tree", "-r", "-z", "--name-only", commit, "--", "public"])
    : git(["diff-tree", "-r", "-z", "--no-commit-id", "--diff-filter=AM", "--name-only", commit, "--", "public"]))
    .split("\0").filter(Boolean);
  for (const file of files) {
    assert.ok(file.startsWith("public/") && !file.split("/").includes(".."));
    const output = join(target, file);
    mkdirSync(dirname(output), { recursive: true });
    writeFileSync(output, git(["show", commit + ":" + file], null));
  }
}
writeJson(join(target, "arena-qa-source.json"), { baseCommit: commits[0], rendererCommits: commits.slice(1), modified: false });
console.log(join(target, "public"));
