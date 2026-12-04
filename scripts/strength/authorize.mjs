import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { verifyReport } from './verify.mjs';

const projectRoot=fileURLToPath(new URL('../../',import.meta.url));
const loadJson=async path=>JSON.parse(await readFile(path,'utf8'));

export async function authorize({game, screen, review, note, phase='confirm'}, root=projectRoot) {
  if (!['confirm','reserve'].includes(phase)||!note||!screen||!review) {
    throw Error('Supply --game, --screen, --review, --note and --phase');
  }
  const raw=await loadJson(resolve(screen));
  const inspection=await loadJson(resolve(review));
  assert.equal(inspection.candidateCommit,raw.policy.commit);
  assert.equal(inspection.policySha256,raw.policy.policySha256);
  assert.equal(inspection.game,game);
  assert.ok(inspection.allLegal&&inspection.allRepeatable&&!inspection.mutatedInput);
  const commitments=await loadJson(resolve(root,'reviews/strength/cohort-commitments.json'));
  verifyReport(raw,{commitments,game,phase:'screen',scenario:'primary',
    candidateCommit:inspection.candidateCommit,policySha256:inspection.policySha256});
  const manifest={game,phase,candidateCommit:inspection.candidateCommit,policySha256:inspection.policySha256,
    screeningGroupCount:raw.summary.distinctGroups,screeningPoints:raw.summary.meanPoints,
    screeningMetricDelta:raw.summary.meanMetricDelta,cohortCommitment:commitments.cohorts[phase],reason:note};
  const approvals=resolve(root,'reviews/strength/approvals');
  if (phase==='reserve') {
    const first=await loadJson(resolve(approvals,game+'-confirm.json'));
    assert.equal(first.game,game);
    assert.equal(first.phase,'confirm');
    assert.equal(first.cohortCommitment,commitments.cohorts.confirm);
    assert.notEqual(first.candidateCommit,manifest.candidateCommit,'Reserve requires a newly reviewed revision');
    assert.notEqual(first.policySha256,manifest.policySha256,'Reserve requires a change in the decision policy');
  }

  const path=resolve(approvals,game+'-'+phase+'.json');
  await mkdir(dirname(path),{recursive:true});
  try {
    await writeFile(path,JSON.stringify({...manifest,approvedUtc:new Date().toISOString()},null,2)+'\n',{flag:'wx'});
  } catch(error) {
    if(error.code!=='EEXIST')throw error;
    const saved=await loadJson(path);
    assert.equal(saved.candidateCommit,manifest.candidateCommit,'Cohort already bound to a different revision');
    assert.equal(saved.policySha256,manifest.policySha256);
  }
  return manifest;
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href===import.meta.url) {
  const {values}=parseArgs({options:{game:{type:'string'},screen:{type:'string'},review:{type:'string'},
    note:{type:'string'},phase:{type:'string',default:'confirm'}}});
  const manifest=await authorize(values);
  console.log(manifest.game,manifest.phase,manifest.candidateCommit);
}

