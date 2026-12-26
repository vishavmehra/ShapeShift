#!/usr/bin/env node
// Smoke checks against a LIVE deployment. Prints one line per check and exits 1 if any failed. Prints no cookie, no key and no model text.
//   node deploy/smoke.mjs <site>                 files, headers, health, origin and session checks (no model call)
//   node deploy/smoke.mjs <site> --chat          plus one real chat round trip (one provider call)
//   node deploy/smoke.mjs <site> --ratelimit     plus up to MAX_TRIES real chat calls, to see the first 429 (spends provider calls)
//   node deploy/smoke.mjs <site> --stage1        what the judges' Stage 1 does: health 200 {"ok":true} (also means the daily cap is not spent), the
//                                                 FIRST PAGE response sets ss_sid, then one real chat with that cookie from the listed origin (one provider call)
//                                                 and the public side (deploy/stage1-checks.mjs, no model call): ACAO on the six public files, a CSP with Trusted Types, no
//                                                 Cloudflare bot challenge, the .json network, a pinned runtime file, the assistant mount. Needs the site folder (sites/<site>)
//   node deploy/smoke.mjs --llm-only --base https://shapeshift-listing.vercel.app [--chat] [--ratelimit]
//                                                 only the /llm/v1 checks, for the listing relay (no staged site to compare)
//   --base <url> overrides the production origin of <site> (sites/steward/data/peers.json).
//   --origin <url> is the Origin header the chat and session calls send (default: the base). Only for a rehearsal on localhost,
//   where the base is http://127.0.0.1:<port> but SS_SITE_ORIGINS lists the production origin.
// "Files" compares every file the staging step uploaded (dist/deploy/<site>/site) with what the site serves, byte for byte,
// and each file's headers with the rules in its _headers. Run `node deploy/stage.mjs <site>` first.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isTextFile, prodOrigins } from '../tools/lib/dev-origins.mjs';
import { DEV_ORIGIN, expectedHeaders, isPinnedFile, parseHeaders, urlPath, walk } from './lib.mjs';
import { runStage1Public } from './stage1-checks.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const MAX_TRIES = 12; // the per-visitor limit is 6 a minute by default (env.template.md section 2); 12 tries find it with room to spare
const POOL = 8;
const SSE_MS = 60_000; // Stage 1 allows 60 s for the model (D-107)
const argv = process.argv.slice(2);
const flag = (n) => argv.includes(n);
const value = (n) => (argv.includes(n) ? argv[argv.indexOf(n) + 1] : undefined);
const llmOnly = flag('--llm-only');
const site = argv.find((a, i) => !a.startsWith('--') && argv[i - 1] !== '--base' && argv[i - 1] !== '--origin');
if (!llmOnly && !site) {
  console.error('usage: node deploy/smoke.mjs <site> [--base url] [--chat] [--ratelimit]   |   --llm-only --base <url>');
  process.exit(2);
}
const base = (value('--base') ?? prodOrigins(ROOT)[site] ?? '').replace(/\/$/, '');
if (!/^https?:\/\//.test(base)) {
  console.error('no base URL: pass --base <url>');
  process.exit(2);
}
if (new URL(base).protocol !== 'https:' && !/^(localhost|127\.0\.0\.1)$/.test(new URL(base).hostname)) {
  console.error('refusing a plain-http base');
  process.exit(2);
}

const callOrigin = value('--origin') ?? base;
let failures = 0;
const result = (ok, name, why = '') => {
  if (!ok) failures += 1;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok || !why ? '' : `: ${why}`}`);
};
const sha = (bytes) => createHash('sha256').update(bytes).digest('hex');
const chatBody = JSON.stringify({ model: 'ss-concierge', messages: [{ role: 'user', content: 'Reply with the single word ok.' }], stream: true });
const chat = (cookie, origin = callOrigin) =>
  fetch(`${base}/llm/v1/chat/completions`, {
    method: 'POST', redirect: 'manual', body: chatBody,
    headers: { 'Content-Type': 'application/json', Origin: origin, ...(cookie ? { Cookie: cookie } : {}) },
  });

async function pool(items, work) {
  const queue = [...items];
  await Promise.all(Array.from({ length: POOL }, async () => { for (let item = queue.shift(); item !== undefined; item = queue.shift()) await work(item); }));
}

async function checkFiles() {
  const dir = join(ROOT, 'dist', 'deploy', site, 'site');
  const rules = parseHeaders(readFileSync(join(dir, '_headers'), 'utf8'));
  const files = walk(dir).filter((f) => f !== '_headers' && f !== '_routes.json');
  const bad = { status: [], bytes: [], headers: [], devOrigin: [] };
  await pool(files, async (f) => {
    const isPage = f.endsWith('.html');
    const res = await fetch(base + urlPath(f), { redirect: 'manual', headers: { Accept: isPage ? 'text/html' : '*/*' } });
    const body = Buffer.from(await res.arrayBuffer());
    if (res.status !== 200) return void bad.status.push(`${f} ${res.status}`);
    const local = readFileSync(join(dir, f));
    if (sha(body) !== sha(local)) bad.bytes.push(f);
    // A page's Cache-Control is the middleware's (it sets ss_sid, so the page is private, no-cache), not a _headers rule's: checked on the home page below.
    for (const [name, want] of expectedHeaders(rules, urlPath(f))) if (!(isPage && name === 'cache-control') && res.headers.get(name) !== want) bad.headers.push(`${f} ${name}`);
    if (!isPinnedFile(f) && isTextFile(f) && DEV_ORIGIN.test(body.toString('utf8'))) bad.devOrigin.push(f);
  });
  const list = (a) => `${a.length}: ${a.slice(0, 5).join(', ')}`;
  result(bad.status.length === 0, `files served with 200 (${files.length})`, list(bad.status));
  result(bad.bytes.length === 0, 'served bytes equal the uploaded bytes (nothing injected, e.g. an analytics script)', list(bad.bytes));
  result(bad.headers.length === 0, 'every file carries the headers its _headers rule sets (CSP, ACAO, ...)', list(bad.headers));
  result(bad.devOrigin.length === 0, 'no served file names localhost or another development origin', list(bad.devOrigin));
}

// A bootstrap cookie for the chat checks. The cookie value stays in memory.
async function session() {
  const res = await fetch(`${base}/llm/v1/session`, { method: 'POST', redirect: 'manual', headers: { Origin: callOrigin } });
  const set = res.headers.getSetCookie().find((c) => c.startsWith('ss_sid=')) ?? '';
  return { res, set, cookie: set.split(';')[0] };
}

async function checkLlm() {
  if (!llmOnly) {
    // The listing relay forwards only chat/completions and session, so /llm/health is checked on the Pages projects only.
    const health = await fetch(`${base}/llm/health`).catch(() => null);
    const body = health ? await health.json().catch(() => null) : null;
    result(health?.status === 200 && body !== null && JSON.stringify(body) === '{"ok":true}', '/llm/health is 200 {"ok":true} and nothing else (proves LIMITER and a provider are set)', `status ${health?.status}`);
  }
  const evil = await chat(undefined, 'https://evil.example');
  result(evil.status === 403, 'chat from an unlisted Origin is refused (403)', `status ${evil.status}`);
  const bare = await chat(undefined);
  result(bare.status === 401, 'chat with the right Origin and no cookie is refused (401)', `status ${bare.status}`);
  const s = await session();
  const attrs = ['HttpOnly', 'Secure', 'SameSite=Strict'].filter((a) => !s.set.includes(a));
  result(s.res.status === 204 && s.cookie !== '' && attrs.length === 0, 'POST /llm/v1/session answers 204 with an ss_sid cookie (HttpOnly, Secure, SameSite=Strict)', `status ${s.res.status}, missing ${attrs.join(' ') || 'cookie'}`);
  const relayHeaders = [...s.res.headers.keys()].filter((k) => k.startsWith('x-ss-'));
  result(relayHeaders.length === 0, 'no x-ss-* header comes back to the browser', relayHeaders.join(', '));
  if (!llmOnly) {
    const page = await fetch(`${base}/`, { headers: { Accept: 'text/html' }, redirect: 'manual' });
    result(page.headers.getSetCookie().some((c) => c.startsWith('ss_sid=')) && /private/.test(page.headers.get('cache-control') ?? ''), 'the home page sets ss_sid with Cache-Control private (Pages middleware)');
  }
  return s.cookie;
}

async function checkChat(cookie) {
  const res = await chat(cookie);
  const type = res.headers.get('content-type') ?? '';
  let text = '';
  if (res.status === 200 && res.body) {
    const stop = AbortSignal.timeout(SSE_MS);
    const reader = res.body.getReader();
    const dec = new TextDecoder();
    try {
      for (;;) {
        const r = await Promise.race([reader.read(), new Promise((_, no) => stop.addEventListener('abort', () => no(new Error('timeout'))))]);
        if (r.done) break;
        text += dec.decode(r.value, { stream: true });
        if (text.includes('[DONE]')) break;
      }
    } catch {
      await reader.cancel().catch(() => undefined);
    }
  }
  const route = res.headers.get('x-nsdeploy-llm-route');
  result(res.status === 200 && type.startsWith('text/event-stream') && /^data:/m.test(text) && text.includes('[DONE]'), 'chat round trip: 200, an event stream with data lines, ends with [DONE]', `status ${res.status}, type ${type}, ${text.length} bytes`);
  result(route !== 'mock', 'the answer is not a mock (X-Nsdeploy-LLM-Route is not "mock")', `route ${route}`);
}

async function checkRate() {
  const { cookie } = await session();
  for (let i = 1; i <= MAX_TRIES; i += 1) {
    const res = await chat(cookie);
    await res.body?.cancel().catch(() => undefined);
    if (res.status === 429) {
      result(/text\/plain/.test(res.headers.get('content-type') ?? ''), `rate limit: first 429 on call ${i} (default is call 7: 6 a minute), text/plain body`);
      return;
    }
    if (res.status !== 200) return result(false, `rate limit: call ${i} answered ${res.status}, expected 200 or 429`);
  }
  result(false, `rate limit: no 429 in ${MAX_TRIES} calls`);
}

// Stage 1 (competition-rules.md 12D1): a fresh browser has no cookie, so ss_sid must come from the first PAGE response (a Pages site) or
// from POST /session (the relay), and the page's first POST must then answer 200, not 401 (no cookie), 403 (origin not listed) or 429 (cap).
async function checkStage1(fallback) {
  let ck = fallback;
  if (!llmOnly) {
    const page = await fetch(`${base}/`, { headers: { Accept: 'text/html' }, redirect: 'manual' });
    const set = page.headers.getSetCookie().find((c) => c.startsWith('ss_sid=')) ?? '';
    result(page.status === 200 && set !== '', 'stage 1: the first page response sets ss_sid, before any POST', `status ${page.status}, cookie ${set ? 'yes' : 'no'}`);
    ck = set.split(';')[0];
  }
  if (!llmOnly) await runStage1Public({ base, site, root: ROOT, result });
  await checkChat(ck); // one real call, from the listed origin: 401 = no cookie, 403 = origin not listed, 429 = cap or visitor limit
}

if (!llmOnly) await checkFiles();
const cookie = await checkLlm();
if (flag('--stage1')) await checkStage1(cookie);
else if (flag('--chat')) await checkChat(cookie);
if (flag('--ratelimit')) await checkRate();
console.log(failures === 0 ? `smoke: PASS (${base})` : `smoke: ${failures} FAILED (${base})`);
process.exit(failures === 0 ? 0 : 1);
