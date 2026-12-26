#!/usr/bin/env node
// Read-only health check for the judging period (docs/submission.md 10A/10B, gap G-S22). Run by .github/workflows/judging-health.yml on a schedule,
// and by hand: node deploy/judging-health.mjs [--retry-ms <n>]. For hotel, taxi and the Steward (origins from sites/steward/data/peers.json):
//   GET /llm/health   200 and exactly {"ok":true}   (503 {"ok":false} means the daily cap is spent: raise it, see packages/proxy/wrangler.toml)
//   GET /             200, a page, no bot challenge, and the first response sets ss_sid
// No model call, no POST, no cookie sent, nothing written. A failure is retried once after --retry-ms (default 15 s) so a blip does not page anyone.
// Exit 0 all well, 1 a failure (printed as a GitHub error annotation on a runner), 2 usage.
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { prodOrigins } from '../tools/lib/dev-origins.mjs';
import { BROWSER_UA, challengeProblem } from './stage1-checks.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const SITES = ['hotel', 'taxi', 'steward'];
const RETRY_MS = 15_000;
const REQUEST_MS = 20_000;
// The session middleware adds ss_sid only to a request that asks for a page (Accept names text/html), like a browser or the Stage 1 client.
const get = (url, fetchFn, accept = '*/*') => fetchFn(url, { redirect: 'manual', headers: { 'User-Agent': BROWSER_UA, Accept: accept }, signal: AbortSignal.timeout(REQUEST_MS) });

/** The problems with one origin right now ([] = healthy): strings that name the URL and what was wrong, never a cookie value. */
export async function checkOrigin(site, origin, fetchFn = fetch) {
  const problems = [];
  try {
    const health = await get(`${origin}/llm/health`, fetchFn);
    const body = (await health.text()).trim();
    if (health.status === 200 && body === '{"ok":true}') {
      // healthy
    } else if (health.status === 503 && body === '{"ok":false}') problems.push(`${site} /llm/health: 503 {"ok":false}, the daily model cap is spent (raise SS_GLOBAL_DAILY_CAP)`);
    else problems.push(`${site} /llm/health: status ${health.status}, body is not {"ok":true}`);
  } catch (err) {
    problems.push(`${site} /llm/health: ${err instanceof Error ? err.name : 'error'} (no answer)`);
  }
  try {
    const page = await get(`${origin}/`, fetchFn, 'text/html');
    const html = page.status === 200 ? await page.text() : '';
    const challenge = challengeProblem(page.headers, html);
    if (page.status !== 200) problems.push(`${site} /: status ${page.status}${challenge ? `, ${challenge}` : ''}`);
    else if (!/text\/html/.test(page.headers.get('content-type') ?? '')) problems.push(`${site} /: not an HTML page`);
    else if (challenge) problems.push(`${site} /: ${challenge}`);
    else if (!page.headers.getSetCookie().some((c) => c.startsWith('ss_sid='))) problems.push(`${site} /: no ss_sid cookie on the first response (Stage 1 would get 401)`);
  } catch (err) {
    problems.push(`${site} /: ${err instanceof Error ? err.name : 'error'} (no answer)`);
  }
  return problems;
}

/** Checks every site; a site with a problem is checked once more after `retryMs`. Returns the problems that persisted. */
export async function checkAll(origins, { fetchFn = fetch, retryMs = RETRY_MS, sleep = (ms) => new Promise((r) => setTimeout(r, ms)) } = {}) {
  const first = await Promise.all(Object.entries(origins).map(async ([site, origin]) => [site, await checkOrigin(site, origin, fetchFn)]));
  const failed = first.filter(([, problems]) => problems.length > 0).map(([site]) => site);
  if (failed.length === 0) return [];
  await sleep(retryMs);
  const again = await Promise.all(failed.map((site) => checkOrigin(site, origins[site], fetchFn)));
  return again.flat();
}

async function main(argv) {
  const at = argv.indexOf('--retry-ms');
  const retryMs = at >= 0 ? Number(argv[at + 1]) : RETRY_MS;
  if (!Number.isInteger(retryMs) || retryMs < 0) {
    console.error('usage: node deploy/judging-health.mjs [--retry-ms <milliseconds>]');
    return 2;
  }
  const all = prodOrigins(ROOT);
  const origins = Object.fromEntries(SITES.map((s) => [s, all[s]]));
  const problems = await checkAll(origins, { retryMs });
  const onRunner = process.env['GITHUB_ACTIONS'] === 'true';
  for (const p of problems) console.log(onRunner ? `::error title=judging-health::${p}` : `FAIL ${p}`);
  console.log(problems.length === 0 ? `judging-health: ok (${SITES.join(', ')})` : `judging-health: ${problems.length} problem(s)`);
  return problems.length === 0 ? 0 : 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) process.exit(await main(process.argv.slice(2)));
