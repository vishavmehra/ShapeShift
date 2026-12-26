#!/usr/bin/env node
// Try-it links check (gap T-316; submission section 2 and 6C, D-94).
//   node tools/check-try-links.mjs            order only, offline: README "Try it" leads with the listing, the
//                                             Devpost text (scratchpad/integration/b8/devpost.txt) leads with the hotel
//   node tools/check-try-links.mjs --live     also asks each address for its home page (GET, 10 s) and reports the
//                                             status. Run it after the deploy and before submitting. It prints
//                                             addresses and numbers only.
// The Stage 1 check reads the FIRST site address on the entry, so the order is part of the submission.
import { readFileSync, existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const URL_RE = /https:\/\/[a-z0-9-]+\.(?:pages\.dev|vercel\.app)\b/g;

/** First-seen order of the demo addresses in a text (pure; tests call it). */
export function addressesIn(text) {
  return [...new Set(text.match(URL_RE) ?? [])];
}

/** Section text of README under "## Try it", up to the next "## ". */
export function tryItSection(readme) {
  const m = /^## Try it\s*$([\s\S]*?)(?=^## )/m.exec(readme);
  return m ? m[1] : '';
}

const HOTEL = 'shapeshift-hotel.pages.dev';
const LISTING = 'shapeshift-listing.vercel.app';

export function orderProblems(readme, devpost) {
  const out = [];
  const r = addressesIn(tryItSection(readme));
  if (r.length === 0) out.push('README "Try it" lists no address');
  else if (!r[0].includes(LISTING)) out.push(`README "Try it" should lead with the listing, leads with ${r[0]}`);
  const d = devpost === null ? null : addressesIn(devpost.slice(devpost.indexOf('TRY IT OUT LINKS')));
  if (d !== null && d.length > 0 && !d[0].includes(HOTEL)) out.push(`Devpost links should lead with the hotel (D-94), lead with ${d[0]}`);
  return out;
}

async function live(urls) {
  const bad = [];
  for (const u of urls) {
    try {
      // VERIFY IN NODE: global fetch with AbortSignal.timeout (Node 22)
      const res = await fetch(u, { signal: AbortSignal.timeout(10_000), redirect: 'follow' });
      console.log(`${res.status}  ${u}`);
      if (res.status !== 200) bad.push(u);
    } catch {
      console.log(`none  ${u}`);
      bad.push(u);
    }
  }
  return bad;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const readme = readFileSync(join(root, 'README.md'), 'utf8');
  const dp = join(root, 'scratchpad/integration/b8/devpost.txt');
  const problems = orderProblems(readme, existsSync(dp) ? readFileSync(dp, 'utf8') : null);
  for (const p of problems) console.log(`order: ${p}`);
  let bad = [];
  if (process.argv.includes('--live')) bad = await live(addressesIn(tryItSection(readme)));
  if (problems.length === 0 && bad.length === 0) console.log('ok try-it links in the right order' + (process.argv.includes('--live') ? ' and all answer 200' : ' (offline: addresses not asked)'));
  process.exit(problems.length + bad.length === 0 ? 0 : 1);
}
