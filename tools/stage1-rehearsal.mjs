#!/usr/bin/env node
// Stage 1 rehearsal (npm run stage1): runs the upstream conformance/check_site.mjs from the pinned
// clone against every site under sites/ (each folder with an agent-manifest.json, see
// tools/lib/sites.mjs) served locally with its own `_headers` (tools/serve-site.mjs). It is the
// check the judges run on the submitted URL, minus HTTPS and the real model request:
//   check_site.mjs <url> --local-site --scripted-only --chrome <chrome>
// One run covers the published files and the page, so it is stricter than `--files-only`, which
// exits 1 by design because it never checks the page. Any FAIL, or a page check that did not run,
// fails that site and this script; every site is checked before it exits. Needs Chrome or Chromium
// 120+ with a working sandbox: set CHROME, or install Google Chrome in the usual place. A missing
// Chrome is an error here, never a skipped page check.
//   node tools/stage1-rehearsal.mjs          all sites
//   STAGE1_SITES=hotel,taxi node ...         only these (comma-separated folder names)
//   node tools/stage1-rehearsal.mjs --list   print the sites that would be checked, then exit
// The check calls each site's demo actions with made-up values; the demo backends are in memory.
// Run `npm run sites:build` first so the pages find /shapeshift/* (generated, gitignored).
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { listSites, sitesDirOf } from './lib/sites.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const sitesDir = sitesDirOf(root);
const only = process.env.STAGE1_SITES?.split(',').map((s) => s.trim()).filter(Boolean);
const all = listSites(sitesDir);
const sites = only ? all.filter((name) => only.includes(name)) : all;
const fail = (message) => {
  console.error(`stage1 FAILED: ${message}`);
  process.exit(1);
};
if (only) for (const name of only) if (!all.includes(name)) fail(`STAGE1_SITES names "${name}", which is not a site (no agent-manifest.json) under ${sitesDir}`);
if (process.argv.includes('--list')) {
  console.log(sites.join('\n'));
  process.exit(0);
}
if (sites.length === 0) fail(`no folder with an agent-manifest.json under ${sitesDir}`);

const pin = JSON.parse(readFileSync(join(root, 'tools/runtime-integrity.json'), 'utf8'));
const clone = resolve(root, process.env.AGENTIC_WEB_CLONE ?? '.cache/agentic-web');
const checkSite = join(clone, 'conformance/check_site.mjs');
const CHROME_PATHS = [
  '/usr/bin/google-chrome', '/usr/bin/google-chrome-stable',
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
];

let head = '';
try {
  head = execFileSync('git', ['-C', clone, 'rev-parse', 'HEAD'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
} catch {
  /* reported below */
}
if (head !== pin.commit || !existsSync(checkSite)) {
  fail(`${clone} is not a checkout of the pinned commit ${pin.commit}. Run: bash tools/fetch-upstream.sh <dir>, then set AGENTIC_WEB_CLONE=<dir>`);
}
const chrome = [process.env.CHROME, ...CHROME_PATHS].find((p) => p && existsSync(p));
if (!chrome) fail('no Chrome found. Set CHROME to a Chrome or Chromium 120+ binary; without it the page check would not run.');

/** Serves one site, runs check_site.mjs on it, returns null when it passed, else the reason. */
async function rehearse(name) {
  const server = spawn(process.execPath, [join(root, 'tools/serve-site.mjs'), join(sitesDir, name), '--port', '0'], { stdio: ['ignore', 'pipe', 'inherit'] });
  const url = await new Promise((done) => {
    let seen = '';
    server.stdout.on('data', (chunk) => {
      seen += chunk;
      const m = seen.match(/Open (http:\/\/\S+)/);
      if (m) done(m[1]);
    });
    server.once('exit', () => done(null));
  });
  if (!url) return 'the local server did not start';

  console.log(`\nstage1: sites/${name} at ${url}, Chrome ${chrome}`);
  let report = '';
  const run = spawn(process.execPath, [checkSite, url, '--local-site', '--scripted-only', '--chrome', chrome], { stdio: ['ignore', 'pipe', 'inherit'] });
  run.stdout.on('data', (chunk) => {
    report += chunk;
    process.stdout.write(chunk);
  });
  const code = await new Promise((done) => run.once('exit', (c) => done(c ?? 1)));
  server.kill();
  if (code !== 0) return `check_site.mjs exited ${code}`;
  if (!/^Result: PASS\. The files and the page meet/m.test(report)) return 'exit 0 but no "Result: PASS. The files and the page meet" line: the page check may not have run';
  return null;
}

const failed = [];
for (const name of sites) {
  const why = await rehearse(name);
  if (why) failed.push(`sites/${name}: ${why}`);
}
console.log('');
if (failed.length > 0) fail(`${failed.length} of ${sites.length} site(s)\n  ${failed.join('\n  ')}`);
console.log(`stage1: PASS for ${sites.length} site(s): ${sites.join(', ')} (files and page, scripted model, each site's own _headers)`);
