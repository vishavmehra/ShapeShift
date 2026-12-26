#!/usr/bin/env node
// Is CI green on a real runner (T-863, arch §23)? Reads the newest run of a workflow with the GitHub CLI and prints one line per job.
// Read-only: it starts nothing, changes nothing and needs no secret beyond what `gh auth login` already holds.
//
//   node tools/ci-status.mjs                 newest run of ci.yml on the current commit
//   node tools/ci-status.mjs --workflow=sr-macos.yml --sha=<commit>
//   node tools/ci-status.mjs --branch=ai/wave-1
//
// Exit 0 only when every job of that run ended "success". A cancelled, skipped, timed-out or still-running job is a failure here:
// a cancelled engine leg proves nothing. The engine legs (Chromium, Firefox, WebKit) are named in the output so the page can say
// "green on three engines" only when it is true. Writes .cache/conformance/ci-status.json for the conformance page.
import { spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';

const arg = (name, fallback) => process.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3) ?? fallback;
const gh = (...args) => {
  const r = spawnSync('gh', args, { encoding: 'utf8' });
  if (r.error || r.status !== 0) throw new Error(`gh ${args.slice(0, 3).join(' ')} failed: ${(r.stderr || String(r.error)).trim().split('\n')[0]}`);
  return JSON.parse(r.stdout);
};
const git = (...args) => spawnSync('git', args, { encoding: 'utf8' }).stdout.trim();

const workflow = arg('workflow', 'ci.yml');
const sha = arg('sha', git('rev-parse', 'HEAD'));
const branch = arg('branch', '');
const ENGINE = /chromium|firefox|webkit/i;

try {
  const listArgs = ['run', 'list', '--workflow', workflow, '--limit', '20', '--json', 'databaseId,headSha,headBranch,status,conclusion,url,createdAt'];
  if (branch) listArgs.push('--branch', branch);
  const runs = gh(...listArgs).filter((r) => r.headSha === sha);
  if (runs.length === 0) throw new Error(`no ${workflow} run for commit ${sha.slice(0, 9)}: push it, or pass --sha=`);
  const run = runs[0]; // newest first
  const { jobs } = gh('run', 'view', String(run.databaseId), '--json', 'jobs');
  const rows = jobs.map((j) => ({ name: j.name, conclusion: j.conclusion || j.status, engine: ENGINE.test(j.name) }));
  for (const row of rows) console.log(`${row.conclusion === 'success' ? 'ok  ' : 'FAIL'} ${row.name}${row.engine ? '  [engine leg]' : ''}: ${row.conclusion}`);
  const bad = rows.filter((r) => r.conclusion !== 'success');
  const engines = rows.filter((r) => r.engine);
  console.log(`\n${workflow} on ${sha.slice(0, 9)}: run ${run.url}`);
  console.log(`${rows.length - bad.length} of ${rows.length} jobs green; engine legs: ${engines.length === 0 ? 'none found by name (check the matrix)' : engines.map((r) => `${r.name} ${r.conclusion}`).join(', ')}`);
  mkdirSync('.cache/conformance', { recursive: true });
  writeFileSync('.cache/conformance/ci-status.json', `${JSON.stringify({ workflow, sha, run: run.url, checkedAt: new Date().toISOString(), jobs: rows }, null, 2)}\n`);
  process.exit(bad.length === 0 ? 0 : 1);
} catch (error) {
  console.error(`ci-status: ${error instanceof Error ? error.message : 'failed'}`);
  process.exit(2);
}
