#!/usr/bin/env node
// `npm run check:production-build` (NEW-22; gaps T-466, T-471, T-445). Fails unless every site's engine build says it was a production
// build with ?ss_fault and ?ss_session off. The record is sites/<site>/shapeshift/build-info.json, written by tools/build-core.mjs and
// copied by tools/sites-build.mjs (tools/lib/build-env.mjs). The deploy workflow runs it right after `npm run sites:build`; deploy/stage.mjs
// makes the same check again before anything is staged. The check also holds the bundle to its gzip budget (NEW-40: the budget binds production only). A local build (faults allowed, what the fault suite needs) fails it by design:
// rebuild with `SS_ENV=production npm run sites:build` before a deploy, and a local build afterwards for the browser tests.
//   node tools/check-production-build.mjs
// SHAPESHIFT_SITES_DIR points it at another sites folder (the tests use a fixture).
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { BUILD_INFO_FILE, liveBundleProblems } from './lib/build-env.mjs';
import { bundleSizeProblems } from './lib/bundle-budget.mjs';
import { listSites, sitesDirOf } from './lib/sites.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const sitesDir = sitesDirOf(root);
const sites = listSites(sitesDir);
if (sites.length === 0) {
  console.error(`FAIL no site under ${sitesDir}, so there is nothing to check`);
  process.exit(1);
}
let failed = false;
for (const site of sites) {
  const file = join(sitesDir, site, 'shapeshift', BUILD_INFO_FILE);
  // NEW-40: a production bundle over its gzip budget (tools/lib/bundle-budget.mjs) fails here too; a local build is held to the budget by nothing but this and the stage step.
  const problems = [...liveBundleProblems(existsSync(file) ? readFileSync(file, 'utf8') : undefined), ...bundleSizeProblems(join(sitesDir, site, 'shapeshift'))];
  if (problems.length === 0) console.log(`ok   sites/${site}: production build, faults off, within the size budget`);
  else {
    failed = true;
    for (const p of problems) console.error(`FAIL sites/${site}/shapeshift: ${p}`);
  }
}
if (failed) console.error('Rebuild with SS_ENV=production npm run sites:build, then run this again.');
process.exit(failed ? 1 : 0);
