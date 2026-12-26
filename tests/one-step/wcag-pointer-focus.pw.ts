/**
 * Two WCAG checks that need real input, over the composite screen of the one-step features:
 *   2.5.2 Pointer Cancellation (T-228): a press does nothing on the way down; moving off the control and letting go cancels it;
 *         a press and release on the control acts once.
 *   2.4.11 Focus Not Obscured (T-194): in a short window every control the keyboard reaches is wholly in view and is the
 *         element at its own centre (nothing covers it), and the screen sets scroll padding so a scrolled-to control
 *         clears the top edge.
 */
import { expect, test } from '@playwright/test';
import type { FixtureSpec } from '../../packages/core/test/catalog/fixture/entry';
import { MODES, openFixture } from '../../packages/core/test/catalog/harness';

test.describe.configure({ timeout: 120_000 });

const BUTTON: readonly FixtureSpec[] = [
  { tag: 'ss-heading', attrs: { level: '1', text: 'Your details' } },
  { tag: 'ss-button', attrs: { label: 'Continue', variant: 'primary' } },
  { tag: 'ss-button', attrs: { label: 'Back' } },
];

test('2.5.2: nothing happens on press, moving off cancels, release on the control acts once', async ({ page }, testInfo) => {
  await openFixture(page, testInfo, { mode: 'large-simple', theme: 'light', specs: BUTTON });
  const target = page.getByRole('button', { name: 'Continue' });
  const box = await target.boundingBox();
  if (box === null) throw new Error('the button has no box');
  const centre = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  const clicks = (): Promise<number> => page.evaluate(() => window.ssFixture.clicks);
  const before = await clicks();

  // Down alone: no action yet.
  await page.mouse.move(centre.x, centre.y);
  await page.mouse.down();
  expect(await clicks(), 'an action fired on the way down').toBe(before);
  // Slide off the control and let go: cancelled.
  await page.mouse.move(box.x + box.width + 120, centre.y, { steps: 4 });
  await page.mouse.up();
  expect(await clicks(), 'a release off the control still acted').toBe(before);
  // Down and up on the control: one action.
  await page.mouse.move(centre.x, centre.y);
  await page.mouse.down();
  await page.mouse.up();
  expect(await clicks()).toBe(before + 1);
});

// Enough controls to scroll in a short window.
const LONG: readonly FixtureSpec[] = [
  { tag: 'div', attrs: { 'data-ss-screen': '', lang: 'en' }, children: [
    { tag: 'ss-heading', attrs: { level: '1', text: 'Your details' } },
    ...Array.from({ length: 8 }, (_, i): FixtureSpec => ({ tag: 'ss-text', attrs: { label: `Field ${i + 1}`, name: `f${i}` } })),
    { tag: 'ss-stepper', attrs: { label: 'Nights', name: 'nights', value: '2', min: '1', max: '6' } },
    { tag: 'ss-button', attrs: { label: 'Continue', variant: 'primary' } },
    { tag: 'ss-button', attrs: { label: 'Back' } },
  ] },
];

for (const mode of MODES) {
  test(`2.4.11 (${mode}): every control the keyboard reaches is wholly in view and not covered, in a short window`, async ({ page }, testInfo) => {
    await openFixture(page, testInfo, { mode, theme: 'light', specs: LONG, viewport: { width: 360, height: 420 } });
    const stops = await page.evaluate(() => document.querySelectorAll('#ss-fixture-root :is(input, button, select, textarea, summary)').length);
    expect(stops).toBeGreaterThan(8);
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    for (let i = 0; i < stops; i += 1) {
      await page.keyboard.press('Tab');
      // Let the browser finish scrolling the control into view (smooth scrolling would take a few frames).
      await page.evaluate(() => new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))));
      const seen = await page.evaluate(() => {
        const a = document.activeElement as HTMLElement | null;
        if (a === null || a === document.body) return null;
        const r = a.getBoundingClientRect();
        const inView = r.top >= 0 && r.bottom <= window.innerHeight && r.left >= 0 && r.right <= window.innerWidth;
        const at = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
        // The element at the control's centre is the control, something inside it, or its label (never a different box on top).
        const covered = at === null || !(a === at || a.contains(at) || at.contains(a) || (a instanceof HTMLInputElement && a.labels !== null && [...a.labels].some((l) => l.contains(at))));
        return { inView, covered, name: a.tagName.toLowerCase() };
      });
      if (seen !== null) expect(seen, `${mode}: stop ${i + 1}`).toMatchObject({ inView: true, covered: false });
    }
  });
}

test('the screen sets scroll padding, so a control scrolled to clears the top edge', async ({ page }, testInfo) => {
  await openFixture(page, testInfo, { mode: 'one-step', theme: 'light', specs: LONG });
  const padding = await page.evaluate(() => parseFloat(getComputedStyle(document.documentElement).scrollPaddingBlockStart));
  const target = await page.evaluate(() => parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--ss-target')));
  expect(padding).toBeGreaterThanOrEqual(target);
});
