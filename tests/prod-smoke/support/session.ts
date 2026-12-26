/**
 * The test-session link (docs/user-testing.md §3.1, §7P; T-356, T-708). A page opened with `?ss_session=Pn` makes the proxy issue a test cookie, and
 * the proxy then holds that browser to the separate lower daily pool (packages/proxy/src/config.ts TEST_SESSION_CAP), so a smoke run cannot use up
 * the judges' share of the model cap. The label is never stored. In a local or preview build the shell also shows the banner "Test session ..."
 * (packages/core/src/shell/ext/session-banner.ts) once Site mode has booted; a production build does not (AC-06). So the banner is asserted only
 * when SS_SMOKE_EXPECT_BANNER=1 (a local or preview target built with the extension registered, scratchpad/integration/b16-proxy/register.txt), and
 * only by the spec that boots Site mode (booking-modes), after its first shaped screen.
 */
import { expect } from '@playwright/test';
import type { Page } from '@playwright/test';

const LABEL = 'P1';
const COOKIE = 'ss_sid';
const BANNER = '[data-ss-session-banner]'; // BANNER_ATTR in the core module

/** Open the site's home page as a test session. Call before anything else in the test, in a fresh context; the cookie then lasts for the test. */
export async function startTestSession(page: Page, origin: string): Promise<void> {
  await page.goto(`${origin}/?ss_session=${LABEL}`, { waitUntil: 'domcontentloaded' });
  const names = (await page.context().cookies(origin)).map((c) => c.name);
  expect(names, 'the first page response sets the session cookie').toContain(COOKIE);
}

/** With SS_SMOKE_EXPECT_BANNER=1: the banner is on the page, once, and shows no participant label. Call after Site mode has booted. */
export async function expectBannerIfAsked(page: Page): Promise<void> {
  if (process.env['SS_SMOKE_EXPECT_BANNER'] !== '1') return;
  await expect(page.locator(BANNER)).toHaveCount(1);
  await expect(page.locator(BANNER)).toBeVisible();
  expect(await page.locator(BANNER).innerText()).not.toContain(LABEL);
}
