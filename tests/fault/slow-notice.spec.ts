/**
 * The "Slow" state (design-doc §18, flow.md S-11; T-215, written by B6 2026-12-25, not run): an action that has no answer says
 * "Working on it" at once, the slow words after SLOW_NOTICE_MS, and the still-working words after STILL_WORKING_MS. The call is
 * made once and never repeated (R3), and no model is asked (R2). The clock is installed, as in fx01: the test moves it.
 * The skeleton (T-505, packages/core/src/shell/skeleton.ts, performance.md 4.2): while a screen is laid out and audited live, a block with the new screen's heading is
 * shown after SKELETON_AFTER_MS. The audit is held by a fake axe the test lets go of, so the draw is slow on purpose; the hold must stay under AUDIT_TIMEOUT_MS. Written, not run.
 */
import { expect, test } from '@playwright/test';
import { ANNOUNCE_MIN_GAP_MS, SKELETON_AFTER_MS, SLOW_NOTICE_MS, STILL_WORKING_MS } from '../../packages/core/src/config/thresholds';
import { expectAxeClean } from '../support/a11y';
import { isWebkit } from '../support/clock';
import { COPY } from './support/copy';
import { bookAndConfirm, driveTo, expectFocusKept, fillVisible, h1Of, openInMode, screenOf, statusOf, waitsOnLeanRooms, watchModel } from './support/hotel-flow';
import { calls, injectFaults } from './support/inject';
import { auditLive } from './support/live-audit';

// packages/core/src/copy/en.json status.slow and status.still
const SLOW = 'Still working on it. Please wait.';
const STILL = 'Still working. This is taking longer than usual. Please keep this page open.';

test('Slow: "Working on it", then the slow words, then the still-working words; one try, no model', async ({ page, browserName }) => {
  test.fixme(browserName === 'webkit', 'fake clock slows axe in WebKit (B5)');
  waitsOnLeanRooms('lean');
  const model = watchModel(page);
  await injectFaults(page, { book_room: { before: 'hang' } });
  await openInMode(page, 'lean');
  await driveTo(page, 'book');
  await bookAndConfirm(page);

  await expect(statusOf(page)).toHaveText(COPY.working);
  await page.clock.runFor(SLOW_NOTICE_MS + ANNOUNCE_MIN_GAP_MS); // the status line is throttled: it needs the gap to say the next words
  await expect(statusOf(page)).toHaveText(SLOW);
  await expectAxeClean(page, 'slow: first notice');

  await page.clock.runFor(STILL_WORKING_MS - SLOW_NOTICE_MS);
  await expect(statusOf(page)).toHaveText(STILL);
  await expectFocusKept(page);
  await expectAxeClean(page, 'slow: still working');

  expect(await calls(page)).toMatchObject({ book_room: 1 }); // R3: one try
  expect(model.paths()).toEqual([]);
});

/** The audit frame's axe, held until the test lets go: an audit that takes as long as the test wants (the sandbox's own hard stop, AUDIT_TIMEOUT_MS, still applies). */
const HELD_AXE = "window.axe = { run: async () => { await window.top.__axeGate; return { violations: [], incomplete: [], passes: [{ id: 'held-axe' }], testEngine: { version: 'held' } }; } };"; // an audit that decided nothing counts as a failure (axe-runner.ts): one rule passes
interface Watched { focusedInside: boolean; atFocus: boolean | null; afterTurn: boolean | null }
type Held = { __axeGate: Promise<void>; __axeRelease?: () => void; __skeleton: Watched };

test('Slow: while a screen is laid out and audited a skeleton with its heading is up: aria-hidden, never focused, gone once the h1 has focus (T-505)', async ({ page }) => {
  await auditLive(page); // the hotel ships signed records: a screen with one is not audited, so the held axe would never be asked
  await page.route('**/shapeshift/audit-axe.js', (route) => route.fulfill({ contentType: 'text/javascript', body: HELD_AXE }));
  await page.addInitScript(() => {
    if (window.top !== window) return; // the audit frame has its own copy of this script; only the page keeps the record
    const w = window as unknown as Held;
    w.__axeGate = Promise.resolve();
    w.__skeleton = { focusedInside: false, atFocus: null, afterTurn: null };
    const present = (): boolean => document.querySelector('[data-ss-skeleton]') !== null;
    document.addEventListener('focusin', (e) => {
      const t = e.target;
      if (t instanceof Element && t.closest('[data-ss-skeleton]') !== null) w.__skeleton.focusedInside = true;
      if (t instanceof HTMLElement && t.tagName === 'H1' && t.closest('#ss-root') !== null) {
        w.__skeleton.atFocus = present(); // at the instant of the event
        setTimeout(() => { w.__skeleton.afterTurn = present(); }, 0); // and once the draw's own continuation has run
      }
    }, true);
  });
  await openInMode(page, 'large-simple'); // the first screen is audited with the gate open
  await page.evaluate(() => {
    const w = window as unknown as Held;
    w.__axeGate = new Promise<void>((resolve) => { w.__axeRelease = resolve; }); // the next audit waits here
    w.__skeleton = { focusedInside: false, atFocus: null, afterTurn: null };
  });

  await fillVisible(page);
  await screenOf(page).getByRole('button', { name: COPY.primary }).click();
  if (!isWebkit(page)) await page.clock.runFor(SKELETON_AFTER_MS); // WebKit has no fake clock here (clock.ts): its own time passes

  // The skeleton is aria-hidden, so it has no role or name: this is the one place a test finds a thing by an attribute (the hook the product puts on it).
  const box = page.locator('[data-ss-skeleton]');
  await expect(box, 'a skeleton while the screen is being audited').toBeVisible();
  await expect(box).toHaveAttribute('aria-hidden', 'true');
  const words = await box.evaluate((el) => el.firstElementChild?.textContent?.trim() ?? '');
  expect(words.length, 'the skeleton shows the new screen\'s heading').toBeGreaterThan(0);
  await expect(page.getByRole('heading', { name: words }), 'the heading of the skeleton is not in the accessibility tree').toHaveCount(0);
  expect(await box.evaluate((el) => ({ tab: el.tabIndex, focusables: el.querySelectorAll('a[href],button,input,select,textarea,[tabindex]').length, holdsFocus: el.contains(document.activeElement) })),
    'nothing in the skeleton can take focus, and none has it').toEqual({ tab: -1, focusables: 0, holdsFocus: false });

  await page.evaluate(() => (window as unknown as Held).__axeRelease?.());
  await expect(h1Of(page), 'the new screen\'s h1 takes focus once, when the screen commits').toBeFocused();
  await expect(box, 'the skeleton is gone with the screen').toHaveCount(0);
  await expect.poll(() => page.evaluate(() => (window as unknown as Held).__skeleton.afterTurn), { message: 'the draw finished: no skeleton left' }).toBe(false);
  const seen = await page.evaluate(() => (window as unknown as Held).__skeleton);
  expect(seen.focusedInside, 'the skeleton never had focus').toBe(false);
  // At the instant of the focus event the skeleton may still be in the page (the surface focuses, then the draw returns and ends it); it is aria-hidden, so nothing is read twice.
  test.info().annotations.push({ type: 'skeleton-at-focus-event', description: String(seen.atFocus) });
});
