/**
 * What the perf specs share: the 4x CPU throttle, the in-page probe that times "tap to focused heading", and the
 * audit timer. Nothing here knows a product number: budgets come from packages/core/src/config/thresholds.ts (R9).
 *
 * The probe stands in for the product's own marks (packages/core/src/obs/perf.ts, `ss:intent` to `ss:focused`) until the
 * shell calls them (scratchpad/integration/b9/shell-hook.txt): it listens for the click that starts a change and for the
 * focus that lands on the new screen's h1 inside #ss-root, and keeps the difference of their event times. Content-free:
 * numbers only. When the product marks exist, `productMeasures` in the result files shows them next to the probe's.
 */
import { readFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import type { Page } from '@playwright/test';

/** performance.md §9.2: "CI applies 4x CPU throttling to approximate the reference device." */
export const CPU_THROTTLE_RATE = 4;
/** How many fresh page loads PF-01 times, and how many whole bookings PF-02 to PF-04 time (about nine screen changes each). A test choice, not a product number. */
export const RUNS = { loads: 20, bookings: 3, questions: 5 } as const;
/** How long a load may take to show its first shaped screen before it is counted as having fallen back to the original page (a test choice). */
export const SHOWN_TIMEOUT_MS = 20_000;

/** Chromium only (CDP). Call before the first goto. */
export async function throttle(page: Page, rate: number = CPU_THROTTLE_RATE): Promise<void> {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Emulation.setCPUThrottlingRate', { rate });
}

export interface Change {
  /** Tap to focused h1, ms. */
  ms: number;
  /** When the heading took focus, ms after the page's time origin. */
  at: number;
}

/** Call before the first goto. Top frame only. */
export async function installProbe(page: Page): Promise<void> {
  await page.addInitScript(() => {
    if (window.top !== window) return;
    const probe = { tap: null as number | null, changes: [] as { ms: number; at: number }[], long: [] as { start: number; ms: number }[] };
    (window as unknown as { __ssProbe: typeof probe }).__ssProbe = probe;
    document.addEventListener('click', (e) => { probe.tap = e.timeStamp; }, true);
    document.addEventListener('focusin', (e) => {
      const t = e.target;
      if (!(t instanceof HTMLElement) || t.tagName !== 'H1' || t.closest('#ss-root') === null || probe.tap === null) return;
      probe.changes.push({ ms: e.timeStamp - probe.tap, at: e.timeStamp });
      probe.tap = null; // one tap, one change
    }, true);
    // VERIFY IN CHROMIUM: 'longtask' entries (tasks of 50 ms or more, own frame and same-origin frames, so the audit frame counts)
    try {
      new PerformanceObserver((list) => { for (const e of list.getEntries()) probe.long.push({ start: e.startTime, ms: e.duration }); }).observe({ type: 'longtask', buffered: true });
    } catch { /* the engine has no longtask entries: the list stays empty and the result says so */ }
  });
}

export interface Probe {
  changes: Change[];
  /** Tasks of 50 ms or more, start time (ms after the time origin) and duration. */
  longTasks: { start: number; ms: number }[];
  /** The product's own `ss:change:*` measures (rounded ms), once the shell writes them. */
  productMeasures: number[];
  /** ms from the time origin to the end of DOMContentLoaded. */
  domContentLoaded: number;
}
export const readProbe = (page: Page): Promise<Probe> =>
  page.evaluate(() => {
    const probe = (window as unknown as { __ssProbe?: { changes: { ms: number; at: number }[]; long: { start: number; ms: number }[] } }).__ssProbe;
    const nav = performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined;
    return {
      changes: probe?.changes ?? [],
      longTasks: probe?.long ?? [],
      productMeasures: performance.getEntriesByType('measure').filter((m) => m.name.startsWith('ss:change:')).map((m) => Math.round(m.duration)),
      domContentLoaded: nav?.domContentLoadedEventEnd ?? 0,
    };
  });

/**
 * Times every screen's audit from inside the page: the hotel's own start file wraps the sandbox's axe run and the
 * surface's `show` (render, audit and swap); the served copy gets a stopwatch around each, the file on disk does not
 * change (the same technique as tests/fault/support/inject.ts). Returns the problems found (empty when it worked).
 * Call before the first goto.
 */
export async function timeAudits(page: Page): Promise<{ problems: string[] }> {
  const problems: string[] = [];
  const AXE = 'const results = await runAxe(frame);';
  const SHOW = 'await show(plan, io);';
  await page.route('**/js/shaped-start.js', async (route) => {
    const response = await route.fetch();
    const source = await response.text();
    if (!source.includes(AXE) || !source.includes(SHOW)) {
      problems.push('sites/hotel/js/shaped-start.js no longer holds the two lines the audit timer wraps');
      return route.fulfill({ response, body: source });
    }
    const timed = source
      .replace(AXE, 'const __t0 = performance.now(); const results = await runAxe(frame); (globalThis.__ssAxeMs ??= []).push(performance.now() - __t0);')
      .replace(SHOW, 'const __s0 = performance.now(); await show(plan, io); (globalThis.__ssShowMs ??= []).push(performance.now() - __s0);');
    return route.fulfill({ response, body: timed });
  });
  return { problems };
}
export const readAudits = (page: Page): Promise<{ axeMs: number[]; showMs: number[] }> =>
  page.evaluate(() => {
    const w = globalThis as unknown as { __ssAxeMs?: number[]; __ssShowMs?: number[] };
    return { axeMs: [...(w.__ssAxeMs ?? [])], showMs: [...(w.__ssShowMs ?? [])] };
  });

/**
 * What each change asked the network for: the paths (no query, no body) of every resource that started between the tap and
 * the focused h1. A tap that needs nothing from the network has an empty list. Same time origin as the probe's numbers.
 */
export const readWindows = (page: Page): Promise<{ ms: number; at: number; paths: string[] }[]> =>
  page.evaluate(() => {
    const probe = (window as unknown as { __ssProbe?: { changes: { ms: number; at: number }[] } }).__ssProbe;
    const resources = performance.getEntriesByType('resource').map((e) => ({ start: e.startTime, path: new URL(e.name).pathname }));
    return (probe?.changes ?? []).map((c) => ({ ...c, paths: resources.filter((r) => r.start >= c.at - c.ms && r.start <= c.at).map((r) => r.path) }));
  });

export interface Fetched {
  path: string;
  type: string;
  /** Bytes a CDN would send for this file: gzip level 9 of the file on disk (the test server does not compress), else what went over the wire. */
  bytes: number;
}
const SITE_DIRS = {
  hotel: new URL('../../../sites/hotel/', import.meta.url),
  taxi: new URL('../../../sites/taxi/', import.meta.url),
  steward: new URL('../../../sites/steward/', import.meta.url),
} as const;
export type PerfSite = keyof typeof SITE_DIRS;
function cdnBytes(path: string, wire: number, site: PerfSite): number {
  try {
    return gzipSync(readFileSync(new URL(`.${path === '/' ? '/index.html' : path}`, SITE_DIRS[site])), { level: 9 }).length;
  } catch {
    return wire; // not a file of the site (an API answer, a 404)
  }
}
/**
 * Records every finished request from now on (call before the first goto). `settle()` waits for the sizes to be read. Bodies are
 * not read: asking for every body through the protocol made a booking take a minute instead of five seconds.
 */
export function watchFetched(page: Page, site: PerfSite = 'hotel'): { list: Fetched[]; settle(): Promise<Fetched[]> } {
  const list: Fetched[] = [];
  const reading: Promise<void>[] = [];
  page.on('requestfinished', (request) => {
    reading.push((async () => {
      const wire = (await request.sizes()).responseBodySize;
      const { pathname } = new URL(request.url());
      list.push({ path: pathname, type: request.resourceType(), bytes: cdnBytes(pathname, wire, site) });
    })().catch(() => undefined));
  });
  return { list, settle: async () => { await Promise.all(reading); return [...list]; } };
}
