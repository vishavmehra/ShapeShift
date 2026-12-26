#!/usr/bin/env node
// T-517 (testing.md 13K.4, E10): the Stage 1 rehearsal on a BYOK-only site. The hotel is publisher_funded, so the normal rehearsal types
// no key and the key checks pass vacuously. This runs the same rehearsal on a temp copy of one site whose manifest says
// llm_router.publisher_funded = false, so the check types a fake key (the Otari path) and we can see the outcome the judges see:
//   F1 files.secrets PASS, P6 page.key PASS, P2 page.model INFO (the real model request is skipped), no FAIL line, "typed its key".
//   node tools/stage1-byok.mjs [site]        default site: hotel. Needs the pinned clone and Chrome, like `npm run stage1`.
// Nothing under sites/ is changed: the copy lives in a temp folder and is deleted at the end. Exit 0 only when every line above holds.
import { spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { sitesDirOf } from './lib/sites.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const RUN_MS = 290_000;

/** The problems with one rehearsal output ([] = it gave INFO for the model request, PASS for the key checks, and typed a key). */
export function judgeByokRun(out, status) {
  const problems = [];
  if (status !== 0) problems.push(`the rehearsal exited ${status}`);
  if (/^FAIL\s/m.test(out)) problems.push('a FAIL line is in the report');
  if (!/^PASS\s+F1 files\.secrets/m.test(out)) problems.push('F1 files.secrets is not PASS');
  if (!/^PASS\s+P6 page\.key/m.test(out)) problems.push('P6 page.key is not PASS');
  if (!/^INFO\s+P2 page\.model/m.test(out)) problems.push('P2 page.model is not INFO');
  if (!/The check typed its key/.test(out)) problems.push('the check did not type a key (is the site still publisher_funded?)');
  if (/The check typed no key/.test(out)) problems.push('the report says the check typed no key');
  return problems;
}

/** A copy of one site under `dest/sites/<name>` whose manifest asks the visitor for a key. */
export function copyAsByokOnly(sitesDir, name, dest) {
  const target = join(dest, 'sites', name);
  mkdirSync(join(dest, 'sites'), { recursive: true });
  cpSync(join(sitesDir, name), target, { recursive: true });
  const file = join(target, 'agent-manifest.json');
  const manifest = JSON.parse(readFileSync(file, 'utf8'));
  manifest.llm_router = { ...manifest.llm_router, publisher_funded: false };
  writeFileSync(file, `${JSON.stringify(manifest, null, 2)}\n`);
  return join(dest, 'sites');
}

function main(argv) {
  const name = argv[0] ?? 'hotel';
  const dest = mkdtempSync(join(tmpdir(), 'ss-stage1-byok-'));
  try {
    const sitesDir = copyAsByokOnly(sitesDirOf(ROOT), name, dest);
    const run = spawnSync(process.execPath, [join(ROOT, 'tools/stage1-rehearsal.mjs')], {
      encoding: 'utf8', cwd: ROOT, timeout: RUN_MS, maxBuffer: 20_000_000,
      env: { ...process.env, SHAPESHIFT_SITES_DIR: sitesDir, STAGE1_SITES: name },
    });
    const out = `${run.stdout}\n${run.stderr}`;
    const problems = judgeByokRun(out, run.status);
    for (const line of out.split('\n').filter((l) => /^(PASS|INFO|FAIL)\s+(F1|P2|P6)\b/.test(l))) console.log(line);
    for (const p of problems) console.error(`stage1-byok: ${p}`);
    console.log(problems.length === 0 ? `stage1-byok: ok (${name} as a BYOK-only site: key checks PASS, model request INFO)` : `stage1-byok: ${problems.length} problem(s)`);
    return problems.length === 0 ? 0 : 1;
  } finally {
    rmSync(dest, { recursive: true, force: true });
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) process.exit(main(process.argv.slice(2)));
