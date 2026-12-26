/**
 * PF-25 (performance.md §9D, gap T-496): the searched layouts a site ships are small and cached for five minutes. No browser: it reads the files
 * a visitor downloads (`attest/build.json` for which niche each plan serves, `attest/plans.json` for the plans) and the site's `_headers`.
 *   - the two files together, gzip level 9 (what a CDN sends), are at most PLAN_BUNDLE_MAX_BYTES, for the hotel and for the taxi;
 *   - `/attest/*` is served `Cache-Control: public, max-age=300` (and no other rule matches it, so the value is not joined with another);
 *   - for the record, the plans of the largest single class, gzip: what a per-class bundle would weigh. Today all classes are one file.
 */
import { readFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { expect, test } from '@playwright/test';
import { ATTEST_MAX_AGE_S, PLAN_BUNDLE_MAX_BYTES } from './support/budgets';
import { writeResult } from './support/results';

const SITES = ['hotel', 'taxi'] as const;
const read = (site: string, file: string): Uint8Array => readFileSync(new URL(`../../sites/${site}/${file}`, import.meta.url));
const gz = (bytes: Uint8Array): number => gzipSync(bytes, { level: 9 }).length;
const text = (bytes: Uint8Array): string => new TextDecoder().decode(bytes);

/** Every `Cache-Control` value of every `_headers` rule whose pattern would match `path` (a trailing `*` is a prefix match). */
function cacheControlFor(headers: string, path: string): string[] {
  const out: string[] = [];
  let matches = false;
  for (const line of headers.split(/\r?\n/)) {
    if (line.trim() === '' || line.trimStart().startsWith('#')) continue;
    if (!/^\s/.test(line)) {
      const pattern = line.trim();
      matches = pattern.endsWith('*') ? path.startsWith(pattern.slice(0, -1)) : pattern === path;
    } else if (matches && /^\s*Cache-Control\s*:/i.test(line)) out.push(line.replace(/^\s*Cache-Control\s*:\s*/i, '').trim());
  }
  return out;
}

for (const site of SITES) {
  test(`PF-25 ${site}: the shipped plans a visitor downloads fit the bundle budget and are cached for five minutes`, () => {
    const build = read(site, 'attest/build.json');
    const plansFile = read(site, 'attest/plans.json');
    const total = gz(build) + gz(plansFile);
    const byClass = new Map<string, unknown[]>();
    const plans = (JSON.parse(text(plansFile)) as { plans: Record<string, { class: string }> }).plans;
    for (const plan of Object.values(plans)) byClass.set(plan.class, [...(byClass.get(plan.class) ?? []), plan]);
    const largestClass = Math.max(0, ...[...byClass.values()].map((list) => gz(new TextEncoder().encode(JSON.stringify(list)))));
    const cache = cacheControlFor(text(read(site, '_headers')), '/attest/plans.json');
    const ok = total <= PLAN_BUNDLE_MAX_BYTES && cache.length === 1 && cache[0] === `public, max-age=${ATTEST_MAX_AGE_S}`;
    writeResult({
      id: `PF-25-${site}`, title: `Shipped plans of the ${site}: gzip size of build.json + plans.json and their Cache-Control`, budget: `<= ${PLAN_BUNDLE_MAX_BYTES / 1024} KB gzip; Cache-Control max-age=${ATTEST_MAX_AGE_S}`,
      unit: 'bytes', status: ok ? 'pass' : 'fail', n: Object.keys(plans).length, p95: total, max: total, budgetBytes: PLAN_BUNDLE_MAX_BYTES, classes: byClass.size, largestClassGzipBytes: largestClass, cacheControl: cache,
      note: 'static: reads the files and _headers, no browser',
    });
    expect(Object.keys(plans).length, 'plans shipped').toBeGreaterThan(0);
    expect(total, 'gzip bytes of build.json + plans.json').toBeLessThanOrEqual(PLAN_BUNDLE_MAX_BYTES);
    expect(cache, '/attest/* Cache-Control rules that match (exactly one, so values are not joined)').toEqual([`public, max-age=${ATTEST_MAX_AGE_S}`]);
  });
}

test('PF-25 negative: the header reader finds a missing rule, a different value and two rules that both match', () => {
  expect(cacheControlFor('/shapeshift/*\n  Cache-Control: no-cache\n', '/attest/plans.json')).toEqual([]);
  expect(cacheControlFor('/attest/*\n  Cache-Control: public, max-age=60\n', '/attest/plans.json')).toEqual(['public, max-age=60']);
  expect(cacheControlFor('/*\n  Cache-Control: no-cache\n/attest/*\n  Cache-Control: public, max-age=300\n', '/attest/plans.json')).toHaveLength(2);
  expect(cacheControlFor('# /attest/*\n/other\n  Cache-Control: x\n', '/attest/plans.json')).toEqual([]);
});
