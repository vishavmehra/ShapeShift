/**
 * Shared helpers of the Hindi browser specs (hi.spec.ts, hi-typography.spec.ts): the fixture page's
 * address, a plan's common fields and the two calls into the page. Not a spec itself.
 */
import type { Page } from '@playwright/test';
import type { ShowResult, ShowSpec } from './fixture/entry';

/** The fixture page for the project's test folder (a file URL, so no server is needed). */
export const fixtureUrl = (dir: string): string =>
  encodeURI(`file://${dir.startsWith('/') ? '' : '/'}${dir.replaceAll('\\', '/')}/fixture/index.html`);

/** Fields every v2 plan carries. */
export const base = { v: 2, catalog: '0.4.0', moreDetails: [], source: 'live' } as const;
/** Loose JSON in, the plan type out: the compiler's own validation judges it. */
export const asPlan = (p: object): ShowSpec['plan'] => p as ShowSpec['plan'];
export const heading = (text: string, params?: object): object => ({
  c: 'ss-heading', level: 1, text, ...(params === undefined ? {} : { params }),
});

/** Shows one screen. The spec crosses to the page as JSON text: Playwright's argument typing recurses without end on ScreenPlan. */
export const run = (page: Page, spec: object): Promise<ShowResult> =>
  page.evaluate((json) => window.ssHi.show(JSON.parse(json) as ShowSpec), JSON.stringify(spec));
/** The text on the render root. */
export const rootText = (page: Page): Promise<string> =>
  page.evaluate(() => document.getElementById('ss-root')?.textContent ?? '');
