/**
 * PF-24 (performance.md §9C network budgets per page): the pages PF-12 does not read. The taxi and the steward landing page, each loaded
 * cold and left to go quiet (nothing chosen, no mode, no model opted in), against its transfer and request budget. Bytes are what a CDN
 * would send (gzip level 9 of the file, tests/perf/support/page.ts); a path fetched twice counts once for bytes and every time for requests,
 * the way PF-12 counts. The hotel is PF-12. The config serves the taxi on SS_PERF_PORT + 1 and the steward on + 2.
 */
import { expect, test } from '@playwright/test';
import { MODEL_BYTES_BEFORE_OPT_IN, MODEL_PATH, OTHER_PAGES } from './support/budgets';
import { watchFetched } from './support/page';
import type { PerfSite } from './support/page';
import { writeResult } from './support/results';

const origin = (baseURL: string, offset: number): string => {
  const url = new URL(baseURL);
  url.port = String(Number(url.port) + offset);
  return url.origin;
};

const SITES: readonly { site: Exclude<PerfSite, 'hotel'>; offset: number }[] = [
  { site: 'taxi', offset: 1 },
  { site: 'steward', offset: 2 },
];

for (const { site, offset } of SITES) {
  test(`PF-24 ${site}: the first load stays inside its transfer and request budget, and no model is fetched`, async ({ browser, baseURL }) => {
    const context = await browser.newContext();
    const page = await context.newPage();
    const net = watchFetched(page, site);
    await page.goto(`${origin(baseURL ?? '', offset)}/index.html`, { waitUntil: 'networkidle' });
    const list = await net.settle();
    await context.close();
    const seen = new Set<string>();
    const once = list.filter((f) => !seen.has(f.path) && seen.add(f.path));
    const bytes = once.reduce((n, f) => n + f.bytes, 0);
    const modelBytes = once.filter((f) => MODEL_PATH.test(f.path)).reduce((n, f) => n + f.bytes, 0);
    const budget = OTHER_PAGES[site];
    const ok = bytes <= budget.bytes && list.length <= budget.requests && modelBytes === MODEL_BYTES_BEFORE_OPT_IN;
    writeResult({
      id: `PF-24-${site}`, title: `First load of the ${site} page (no mode, no profile): transfer and requests`, budget: `<= ${budget.bytes / 1024} KB and <= ${budget.requests} requests, models excluded`,
      unit: 'bytes', status: ok ? 'pass' : 'fail', n: 1, p95: bytes, max: bytes, budgetBytes: budget.bytes, requests: list.length, budgetRequests: budget.requests, modelBytes, throttle: 1,
      note: 'cold load to network idle; a repeated path counts once for bytes and every time for requests; fonts, images and models are listed in PF-12',
    });
    expect(list.length, `requests of the ${site} first load`).toBeGreaterThan(0);
    expect(modelBytes, 'model bytes before an opt-in').toBe(MODEL_BYTES_BEFORE_OPT_IN);
    expect(bytes, `transfer bytes of the ${site} first load`).toBeLessThanOrEqual(budget.bytes);
    expect(list.length, `requests of the ${site} first load`).toBeLessThanOrEqual(budget.requests);
  });
}
