/**
 * F-01 to F-03 the screen cannot be made or shown (docs/bugs.md §4B `audit_fail`, `engine_throw`, `audit_fail_peer`; docs/flow.md §12 F-01, F-03).
 * The rule is fail open (CLAUDE.md 12): the original page, which already passes the checks, is what the visitor gets, with a plain status
 * line, and nothing the engine was making is left half on the page.
 *   [audit_fail]      the live audit finds a violation in every screen: no shaped screen is shown; the original page is, and it says so
 *   [audit_fail]      only the first screen's audit fails: the next candidate is shown (flow.md F-03), or the original page, never a broken screen
 *   [sig_bad]         a record whose signature is wrong is not believed: the screen is audited live and still shows (flow.md F-02; every forgery is in tests/redteam/rt-10)
 *   [engine_throw]    the engine throws while it draws: the original page is back, the shell says so, focus is on the original h1
 * Until `?ss_fault=` is wired (scratchpad/integration/b9/shell-hook.txt) the fault is made by serving the hotel's shaped-start.js with one
 * line replaced; no file on disk changes (the same technique as support/inject.ts).
 */
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { countLiveAudits, learnDigests, serveRecords } from '../redteam/support/forge';
import { recordAnnouncements } from './support/announce';
import { COPY } from './support/copy';
import { counts, h1Of, openInMode, screenOf } from './support/hotel-flow';
import { auditLive } from './support/live-audit';

const AXE = 'const results = await runAxe(frame);';
const SHOW = 'await show(plan, io);';
const VIOLATION = "{ violations: [{ id: 'color-contrast', impact: 'serious', nodes: [{ target: ['#ss-root'] }] }], incomplete: [], passes: [] }";

/** Serve shaped-start.js with `from` replaced by `to`. Fails the test when the line it replaces has moved (so a refactor cannot make it vacuous). */
async function replaceLine(page: Page, from: string, to: string): Promise<void> {
  await page.route('**/js/shaped-start.js', async (route) => {
    const response = await route.fetch();
    const source = await response.text();
    expect(source, `sites/hotel/js/shaped-start.js still holds: ${from}`).toContain(from);
    await route.fulfill({ response, body: source.replace(from, to) });
  });
}

async function chooseLean(page: Page): Promise<void> {
  await page.goto('index.html', { waitUntil: 'networkidle' });
  await page.locator('[data-shaped-mode="lean"]').click();
}

async function expectOriginalPage(page: Page): Promise<void> {
  await expect(page.getByRole('heading', { level: 1, name: 'Seabreeze Hotel' })).toBeVisible();
  await expect(screenOf(page), 'shaped screens on the page').toHaveCount(0);
  await expect(page.locator('#ss-root').getByRole('heading')).toHaveCount(0);
  expect(await counts(page), 'nothing was held or booked').toEqual({ holds: 0, bookings: 0 });
}

test('F-03 [audit_fail]: every screen fails its live audit; the visitor gets the original page and the shell says so in its own words', async ({ page }) => {
  const said = await recordAnnouncements(page);
  await auditLive(page);
  await replaceLine(page, AXE, `const results = ${VIOLATION};`);
  await chooseLean(page);
  await expect.poll(said, { timeout: 20_000, message: 'the shell says it put the original page back' }).toContain(COPY.failOpen);
  await expectOriginalPage(page);
});

test('F-03 [audit_fail]: only the first screen fails its audit; the visitor gets another screen or the original page, never the failed one', async ({ page }) => {
  const said = await recordAnnouncements(page);
  await auditLive(page);
  await replaceLine(page, AXE, `const results = (globalThis.__ssAudits = (globalThis.__ssAudits ?? 0) + 1) === 1 ? ${VIOLATION} : await runAxe(frame);`);
  await chooseLean(page);
  const shaped = screenOf(page).getByRole('heading', { level: 1 });
  await expect.poll(async () => (await shaped.isVisible()) || (await said()).includes(COPY.failOpen), { timeout: 20_000, message: 'a shaped screen, or the original page with a message' }).toBe(true);
  const audits = await page.evaluate(() => (globalThis as unknown as { __ssAudits?: number }).__ssAudits ?? 0);
  expect(audits, 'live audits (the first one failed, so there is a next candidate or a stop)').toBeGreaterThanOrEqual(1);
  if (await shaped.isVisible()) await expect(shaped, 'a shaped screen that was shown has its heading').not.toHaveText('');
  else expect(await said(), 'the original page came back with a message').toContain(COPY.failOpen);
});

test('F-01 [engine_throw]: the engine throws while it draws; the original page is back, the shell says so, focus is on the original h1', async ({ page }) => {
  const said = await recordAnnouncements(page);
  await replaceLine(page, SHOW, "throw new Error('forced engine_throw');");
  await chooseLean(page);
  await expect.poll(said, { timeout: 20_000, message: 'the shell says it put the original page back' }).toContain(COPY.failOpen);
  await expectOriginalPage(page);
  expect(await page.evaluate(() => document.activeElement?.tagName), 'the focused element after the fail-open').toBe('H1');
  expect(await page.evaluate(() => document.activeElement?.textContent?.trim()), 'it is the original page heading').toBe('Seabreeze Hotel');
});

// F-03 [audit_fail_peer] (a peer screen that fails its audit stays in the chat as plain text) is tests/fault/fx11-audit-fail-peer.spec.ts: it needs the Steward, which this file's hotel-only helpers do not drive.

test.describe('F-02 [sig_bad]', () => {
  test.use({ viewport: { width: 1440, height: 900 } });
  for (const [how, skipsAudit] of [['valid', true], ['bit-flip', false]] as const) {
    test(`F-02 [sig_bad] ${how}: ${skipsAudit ? 'a correct signature is believed, so the audit is skipped (the control)' : 'one flipped bit is not believed: the screen is audited live and still shows'}`, async ({ page }) => {
      const learned = await learnDigests(page);
      await openInMode(page, 'lean');
      const hashes = await learned();
      await serveRecords(page, how, hashes);
      const live = countLiveAudits(page);
      await openInMode(page, 'lean');
      await expect(h1Of(page)).toBeVisible();
      if (skipsAudit) expect(live(), 'live audits for the first screen').toBe(0);
      else expect(live(), 'live audits for the first screen').toBeGreaterThanOrEqual(1);
    });
  }
});
