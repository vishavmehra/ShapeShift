// Every number the README (or the Devpost text) states about the code is read back from the code, so a number that drifts fails a
// check instead of reaching a judge. Each row says where the claim is written (a pattern over the text), where the true value is
// read from (a file), and what the two give. A number that is not about the code (a date, an outside figure) is not here: those
// are in the numbers register kept with the submission notes, each with the page it came from.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { regressionFacts, siteFacts } from './site-facts.mjs';

const WORDS = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12 };
const NUM = '(?:one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|\\d+)';
/** "seven" or "7" to 7; anything else to NaN so a row fails loudly. */
export const toNumber = (s) => (/^\d+$/.test(s) ? Number(s) : (WORDS[s.toLowerCase()] ?? Number.NaN));
const numbersBefore = (text, tail) => [...text.matchAll(new RegExp(`\\b(${NUM}) ${tail}`, 'gi'))].map((m) => toNumber(m[1]));

const read = (root, rel) => readFileSync(join(root, rel), 'utf8');

/** Distinct AI provider origins in each page policy's connect-src (the Steward's own peer sites, on pages.dev or vercel.app, are not providers); the answer is the count when every site that names any agrees. */
function providerOrigins(root) {
  const counts = new Set();
  for (const site of ['hotel', 'taxi', 'steward']) {
    const file = join(root, 'sites', site, '_headers');
    if (!existsSync(file)) continue;
    for (const line of readFileSync(file, 'utf8').split(/\r?\n/)) {
      const m = /connect-src([^;]*)/.exec(line);
      const origins = new Set((m ? (m[1].match(/https:\/\/[^\s;]+/g) ?? []) : []).filter((o) => !/\.(?:pages\.dev|vercel\.app)$/.test(o)));
      if (origins.size) counts.add(origins.size);
    }
  }
  return counts.size === 1 ? [...counts][0] : `mixed:${[...counts].join(',')}`;
}

const invariantCount = (root) =>
  readdirSync(join(root, 'packages/core/src/compile/invariants')).filter((f) => f.endsWith('.ts') && f !== 'index.ts').length;

function screenshotSizes(root) {
  const m = /SIZES = \{ \d+: \{ width: (\d+), height: (\d+) \}, \d+: \{ width: (\d+), height: (\d+) \}/.exec(read(root, 'tools/make-assets.mjs'));
  return m ? m.slice(1).map(Number) : 'SIZES not found in tools/make-assets.mjs';
}

const browserEngines = (root) => new Set([...read(root, 'playwright.config.ts').matchAll(/name: 'e2e-(\w+)'/g)].map((m) => m[1])).size;

const actionCount = async (root, id) => (await siteFacts(root)).find((s) => s.id === id)?.actions.length;

/** `find(text)` lists what the text states; `truth(root)` is what the code says (a number, a string, or an array that is compared whole). */
const ROWS = [
  { id: 'provider-addresses', source: 'sites/*/_headers connect-src', find: (t) => numbersBefore(t, '(?:AI )?provider addresses'), truth: providerOrigins },
  { id: 'invariants', source: 'packages/core/src/compile/invariants/*.ts', find: (t) => numbersBefore(t, '(?:compiler |safety )?invariants'), truth: invariantCount },
  { id: 'cookie-days-local', source: 'sites/hotel/runtime/byok.js COOKIE_MAX_AGE', find: (t) => [...t.matchAll(/cookie for (\d+) days/g)].map((m) => Number(m[1])), truth: (r) => Number(/COOKIE_MAX_AGE = 60 \* 60 \* 24 \* (\d+)/.exec(read(r, 'sites/hotel/runtime/byok.js'))?.[1]) },
  { id: 'session-cookie-one-day', source: 'packages/proxy/src/config.ts sidTtlS', find: (t) => (/`ss_sid`[\s\S]{0,200}ends after a day/.test(t) ? [1] : []), truth: (r) => Number(/sidTtlS: ([\d_]+)/.exec(read(r, 'packages/proxy/src/config.ts'))?.[1]?.replace(/_/g, '')) / 86400 },
  { id: 'runtime-pin', source: 'tools/runtime-integrity.json commit', find: (t) => [...t.matchAll(/\(`?([0-9a-f]{7})`?\)/g)].map((m) => m[1]), truth: (r) => JSON.parse(read(r, 'tools/runtime-integrity.json')).commit.slice(0, 7) },
  { id: 'dev-port', source: 'packages/proxy/scripts/dev-mock.mjs', find: (t) => [...t.matchAll(/localhost:(\d{4})/g)].map((m) => Number(m[1])), truth: (r) => Number(/port (\d{4});/.exec(read(r, 'packages/proxy/scripts/dev-mock.mjs'))?.[1]) },
  { id: 'screenshot-sizes', source: 'tools/make-assets.mjs SIZES', find: (t) => { const m = /at (\d+) by (\d+) and at (\d+) by (\d+)/.exec(t); return m ? [m.slice(1).map(Number)] : []; }, truth: screenshotSizes },
  { id: 'hotel-actions', source: 'sites/hotel/backend/contracts.js', find: (t) => [...t.matchAll(new RegExp(`Seabreeze Hotel, (${NUM}) typed actions`, 'g'))].map((m) => toNumber(m[1])), truth: (r) => actionCount(r, 'hotel') },
  { id: 'taxi-actions', source: 'sites/taxi/backend/contracts.js', find: (t) => [...t.matchAll(new RegExp(`Harbour Taxis, (${NUM}) typed actions`, 'g'))].map((m) => toNumber(m[1])), truth: (r) => actionCount(r, 'taxi') },
  { id: 'browser-engines', source: 'playwright.config.ts e2e projects', find: (t) => numbersBefore(t, 'browser engines'), truth: browserEngines },
  { id: 'regression-agents', source: 'sites/hotel/attest/regression.json', find: (t) => numbersBefore(t, 'agents walk'), truth: (r) => regressionFacts(r)?.agents.length },
];

const same = (a, b) => (Array.isArray(a) ? Array.isArray(b) && a.length === b.length && a.every((x, i) => x === b[i]) : a === b);

/** @returns {Promise<Array<{id, file, stated, truth, ok, source}>>} one entry per statement per file (a row a file does not state is left out). */
export async function claimNumbers(root, files = ['README.md']) {
  const out = [];
  for (const file of files) {
    const text = read(root, file);
    for (const row of ROWS) {
      const stated = row.find(text);
      if (!stated.length) continue;
      const truth = await row.truth(root);
      for (const s of stated) out.push({ id: row.id, file, stated: s, truth, ok: same(s, truth), source: row.source });
    }
  }
  return out;
}

export const CLAIM_ROW_IDS = ROWS.map((r) => r.id);
