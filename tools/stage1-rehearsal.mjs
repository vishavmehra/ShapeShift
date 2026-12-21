#!/usr/bin/env node
// Stage 1 rehearsal (npm run stage1): runs the upstream conformance/check_site.mjs from the pinned
// clone against sites/hotel served locally with its own `_headers` (tools/serve-site.mjs). It is
// the check the judges run on the submitted URL, minus HTTPS and the real model request:
//   check_site.mjs <url> --local-site --scripted-only --chrome <chrome>
// One run covers the published files and the page, so it is stricter than `--files-only`, which
// exits 1 by design because it never checks the page. Any FAIL, or a page check that did not run,
// fails this script. Needs Chrome or Chromium 120+ with a working sandbox: set CHROME, or install
// Google Chrome in the usual place. A missing Chrome is an error here, never a skipped page check.
// The check calls the hotel's demo actions with made-up values; the demo backend is in memory.
// Run `npm run sites:build` first so the pages find /shapeshift/* (generated, gitignored).
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const pin = JSON.parse(readFileSync(join(root, 'tools/runtime-integrity.json'), 'utf8'));
const clone = resolve(root, process.env.AGENTIC_WEB_CLONE ?? '.cache/agentic-web');
const checkSite = join(clone, 'conformance/check_site.mjs');
const site = process.env.STAGE1_SITE ?? 'sites/hotel';
const CHROME_PATHS = [
  '/usr/bin/google-chrome', '/usr/bin/google-chrome-stable',
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
];
const fail = (message) => {
  console.error(`stage1 FAILED: ${message}`);
  process.exit(1);
};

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

const server = spawn(process.execPath, [join(root, 'tools/serve-site.mjs'), join(root, site), '--port', '0'], { stdio: ['ignore', 'pipe', 'inherit'] });
const url = await new Promise((done) => {
  let seen = '';
  server.stdout.on('data', (chunk) => {
    seen += chunk;
    const m = seen.match(/Open (http:\/\/\S+)/);
    if (m) done(m[1]);
  });
  server.once('exit', () => done(null));
});
if (!url) fail(`the local server for ${site} did not start`);

console.log(`stage1: ${site} at ${url}, Chrome ${chrome}`);
let report = '';
const run = spawn(process.execPath, [checkSite, url, '--local-site', '--scripted-only', '--chrome', chrome], { stdio: ['ignore', 'pipe', 'inherit'] });
run.stdout.on('data', (chunk) => {
  report += chunk;
  process.stdout.write(chunk);
});
const code = await new Promise((done) => run.once('exit', (c) => done(c ?? 1)));
server.kill();

if (code !== 0) fail(`check_site.mjs exited ${code}`);
if (!/^Result: PASS\. The files and the page meet/m.test(report)) fail('exit 0 but no "Result: PASS. The files and the page meet" line: the page check may not have run');
console.log('stage1: PASS (files and page, scripted model, our _headers)');
