#!/usr/bin/env node
// T-834 (cr §1A, B-062): can a page on one of OUR origins call the Otari router from the browser? The runtime's BYOK panel
// sends `POST <router>/chat/completions` with Authorization and Content-Type headers, and "Connect with Otari" POSTs to
// <issuer>/api/v1/oauth/apps/token. A browser asks first with an OPTIONS preflight; if the answer lacks the right CORS headers the
// call is blocked and the BYOK panel looks broken. This script sends ONLY that preflight: no key, no body, no model call, nothing is spent.
//   node deploy/check-otari-cors.mjs [--origin https://shapeshift-hotel.pages.dev ...] [--router https://api.otari.ai/api/v1 ...]
// Default origins: every production origin in deploy/pages/*.toml. Default routers: the US and the EU Otari hosts in the runtime
// (sites/hotel/runtime/otari-connect.js). Exit 0 only when every origin passes on every router. Prints hosts and header names only.
// VERIFY IN PROVIDER: a preflight that passes is strong evidence, not proof, that the real POST works (the POST can still be refused by
// the router for another reason); the proof is one visitor-key call from the deployed page (tests/redteam/byok-*.spec.ts).
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const ROUTERS = ['https://api.otari.ai/api/v1', 'https://eu.api.otari.ai/api/v1'];
export const PATHS = ['/chat/completions', '/oauth/apps/token'];
export const NEEDED_HEADERS = ['authorization', 'content-type']; // what the runtime's fetch adds; Authorization makes the request non-simple

/** Pure judgement of one preflight answer. Returns a list of problems; empty means the browser would go ahead. */
export function judgePreflight({ status, headers }, origin, needed = NEEDED_HEADERS) {
  const problems = [];
  if (status < 200 || status >= 300) problems.push(`status ${status}`);
  const allow = headers.get('access-control-allow-origin');
  if (allow !== origin && allow !== '*') problems.push(allow ? 'allow-origin names another origin' : 'no allow-origin');
  const methods = (headers.get('access-control-allow-methods') ?? '').toUpperCase().split(/\s*,\s*/);
  if (!methods.includes('POST') && !methods.includes('*')) problems.push('POST not allowed');
  const allowed = (headers.get('access-control-allow-headers') ?? '').toLowerCase().split(/\s*,\s*/);
  for (const h of needed) if (!allowed.includes(h) && !allowed.includes('*')) problems.push(`header ${h} not allowed`);
  if (allow === '*' && headers.get('access-control-allow-credentials') === 'true') problems.push('wildcard origin with credentials (browsers refuse it)');
  return problems;
}

/** One preflight: OPTIONS with the three request headers a browser sends. */
export async function preflight(fetchFn, url, origin) {
  const res = await fetchFn(url, {
    method: 'OPTIONS', redirect: 'manual',
    headers: { Origin: origin, 'Access-Control-Request-Method': 'POST', 'Access-Control-Request-Headers': NEEDED_HEADERS.join(',') },
  });
  return { status: res.status, headers: res.headers };
}

export function productionOrigins(root) {
  const dir = join(root, 'deploy', 'pages');
  const found = new Set();
  for (const f of readdirSync(dir).filter((n) => n.endsWith('.toml'))) {
    const m = /^SS_SITE_ORIGINS\s*=\s*"([^"]+)"/m.exec(readFileSync(join(dir, f), 'utf8'));
    for (const o of (m?.[1] ?? '').split(',')) if (o.startsWith('https://')) found.add(o);
  }
  return [...found];
}

export async function run({ origins, routers, fetchFn = fetch, log = console.log }) {
  let bad = 0;
  for (const router of routers) {
    for (const path of PATHS) {
      const url = router + path;
      for (const origin of origins) {
        let problems;
        try {
          problems = judgePreflight(await preflight(fetchFn, url, origin), origin);
        } catch (e) {
          problems = [`no answer (${e instanceof Error ? e.name : 'error'})`];
        }
        if (problems.length > 0) bad += 1;
        log(`${problems.length === 0 ? 'ok  ' : 'FAIL'} ${new URL(url).host}${new URL(url).pathname}  from ${origin}${problems.length ? '  ' + problems.join('; ') : ''}`);
      }
    }
  }
  return bad;
}

async function main(args) {
  const all = (flag) => args.flatMap((a, i) => (a === flag && args[i + 1] ? [args[i + 1]] : []));
  const root = join(dirname(fileURLToPath(import.meta.url)), '..');
  const origins = all('--origin').length ? all('--origin') : productionOrigins(root);
  const routers = all('--router').length ? all('--router') : ROUTERS;
  const bad = await run({ origins, routers });
  console.log(bad === 0 ? 'every preflight passed' : `${bad} preflight(s) failed: the BYOK panel would be blocked from those origins`);
  return bad === 0 ? 0 : 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) process.exit(await main(process.argv.slice(2)));
