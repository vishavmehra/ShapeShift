/**
 * dom-order (T-402, T-357): the structure of the shaped screens.
 *   T-402  WCAG 1.3.2 Meaningful Sequence and 2.4.3 Focus Order: on every screen and both dialogs of the booking, in all
 *          three modes, each reading unit comes after the one before it on the page too (top to bottom, then left to right),
 *          and Tab visits the controls in that order. Located by the geometry the browser draws, not by what the CSS says.
 *   T-357  architecture §4.3, B:AR-05: no engine module writes the page's own markup. The original <main> is hidden, nothing
 *          in it changes, and nothing that was on the page is moved or removed. The site's own mode chooser and assistant
 *          (the site's code, not the engine) are left out of the comparison.
 * Both have a negative control that does what the rule forbids and must be seen.
 */
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { expectFocusOnScreenHeading } from '../support/focus';
import { answerDialog, BUTTON, bookNow, chooserButton, driveTo, MODES, openInMode, START_PATH, surface, TITLE, watchModel } from '../support/gate';
import { installToday } from '../support/clock';
import { toFields } from '../support/fields';
import { expectWalkMeasured } from '../support/measured';
import { readOrder, watchOrder, watchOriginal } from '../support/order';

/** The shaped surface starts after the audit sandbox has run: slow in Firefox and WebKit on a busy machine (the same 20 s as the e2e helpers). */
const SURFACE_MS = 20_000;

const FOCUSABLE = 'a[href], button:not([disabled]), input:not([type=hidden]):not([disabled]), select:not([disabled]), textarea:not([disabled]), summary, [tabindex]:not([tabindex="-1"])';

/** From the review to the result: both of the booking's dialogs are measured on the way. */
async function finishBooking(page: Page): Promise<string[]> {
  const walked = await driveTo(page, 'book');
  await bookNow(page);
  await answerDialog(page, BUTTON.yes);
  await expect(surface(page).getByRole('heading', { level: 1, name: TITLE.booked })).toBeVisible({ timeout: 30_000 });
  return walked;
}

test.describe('T-402 DOM order is visual order', () => {
  for (const mode of MODES) {
    test(`${mode}: on every screen and dialog each unit is drawn after the one before it`, async ({ page }) => {
      test.slow();
      await watchOrder(page);
      await watchModel(page);
      await openInMode(page, mode);
      const walked = await finishBooking(page);
      const seen = await readOrder(page);
      expectWalkMeasured(walked, seen);
      expect(seen.every((s) => s.units >= 3), 'each screen has units to compare').toBe(true);
      expect(seen.flatMap((s) => s.problems.map((p) => `${s.where}: ${p}`))).toEqual([]);
    });

    test(`${mode}: Tab visits the controls of the details and the review in DOM order, each one after the last on the page`, async ({ page }) => {
      test.slow();
      await watchModel(page);
      await openInMode(page, mode);
      for (const phase of ['details', 'review'] as const) {
        if (phase === 'details') await toFields(page); // the screen with the name and email, wherever the mode puts it
        else await driveTo(page, phase);
        await expectFocusOnScreenHeading(page);
        // ponytail: the next driveTo checks that the screen's h1 has focus again, so give it back after the Tab walk below.
        const stops = await surface(page).locator(FOCUSABLE).evaluateAll((els) =>
          els.filter((el) => { const r = el.getBoundingClientRect(); return r.width > 1 && r.height > 1; }).map((el, i) => ({ i, tag: el.tagName.toLowerCase(), top: Math.round(el.getBoundingClientRect().top + window.scrollY), left: Math.round(el.getBoundingClientRect().left) })));
        expect(stops.length, `${phase}: controls on the screen`).toBeGreaterThanOrEqual(2);
        for (const stop of stops) {
          await page.keyboard.press('Tab');
          const at = await page.evaluate((selector) => {
            const list = [...document.querySelector('#ss-root')?.querySelectorAll(selector) ?? []].filter((el) => { const r = el.getBoundingClientRect(); return r.width > 1 && r.height > 1; });
            return list.indexOf(document.activeElement as Element);
          }, FOCUSABLE);
          expect(at, `${phase}: Tab ${stop.i + 1} lands on control ${stop.i + 1} in DOM order`).toBe(stop.i);
        }
        for (let i = 1; i < stops.length; i += 1) {
          const a = stops[i - 1];
          const b = stops[i];
          if (!a || !b) continue;
          expect(b.top > a.top - 2 || (Math.abs(b.top - a.top) <= 2 && b.left >= a.left), `${phase}: control ${i + 1} (${b.tag}) is not drawn above control ${i} (${a.tag})`).toBe(true);
        }
        await surface(page).getByRole('heading', { level: 1 }).focus();
      }
    });
  }

  test('negative control: a screen whose CSS draws the last unit first is reported', async ({ page }) => {
    await watchOrder(page);
    await page.goto(START_PATH);
    await page.evaluate(() => {
      const root = document.createElement('main');
      root.id = 'ss-root';
      root.style.cssText = 'display:flex;flex-direction:column';
      document.body.append(root);
      const make = (tag: string, text: string, order: string): HTMLElement => {
        const el = document.createElement(tag);
        el.textContent = text;
        el.style.order = order;
        return el;
      };
      root.replaceChildren(make('h1', 'Control', '0'), make('p', 'first in the DOM', '2'), make('p', 'second in the DOM', '1'), make('p', 'third', '3'));
    });
    const [seen] = await readOrder(page);
    expect(seen?.problems.length, 'the reversed pair was found').toBeGreaterThan(0);
  });
});

test.describe('T-357 the original page is never written to', () => {
  /** The page's <main> as the site made it, without the site's own widgets and the `hidden` the engine sets. */
  const originalMarkup = (page: Page): Promise<string> =>
    page.evaluate(() => {
      const copy = document.querySelector('#main')?.cloneNode(true) as HTMLElement;
      copy.querySelectorAll('#shaped, #assistant').forEach((el) => el.remove());
      copy.removeAttribute('hidden');
      return copy.outerHTML;
    });

  for (const mode of MODES) {
    test(`${mode}: a whole booking changes nothing in the original <main> but its hidden attribute`, async ({ page }) => {
      test.slow();
      const original = await watchOriginal(page);
      await watchModel(page);
      await installToday(page);
      await page.goto(START_PATH, { waitUntil: 'networkidle' });
      await expect(page.getByText('The assistant is connected to this page.')).toBeVisible({ timeout: 20_000 }); // the site's own start-up is over
      const before = await originalMarkup(page);
      await original.arm();
      await chooserButton(page, mode).click();
      await expect(surface(page).getByRole('heading', { level: 1 })).toBeVisible({ timeout: SURFACE_MS });
      await finishBooking(page);
      expect(await page.locator('#main').evaluate((el) => (el as HTMLElement).hidden), 'the original <main> is hidden while the shaped screens show').toBe(true);
      expect(await originalMarkup(page), 'the original <main> is the same markup').toBe(before);
      expect(await original.writes(), 'writes to what was on the page').toEqual([]);
    });
  }

  test('negative control: a script that changes the page is reported', async ({ page }) => {
    const original = await watchOriginal(page);
    await page.goto(START_PATH);
    await original.arm();
    await page.evaluate(() => {
      const h1 = document.querySelector('#main h1');
      if (h1) h1.textContent = 'changed';
      document.querySelector('#main p')?.remove();
      document.querySelector('#main')?.setAttribute('data-x', '1');
      document.documentElement.setAttribute('style', 'color: red'); // not one of the two documented custom properties
      document.documentElement.setAttribute('data-ss-mood', 'x'); // not one of the three documented attributes
    });
    const writes = await original.writes();
    expect(writes.length, 'the three writes and the two undocumented writes on <html> were seen').toBeGreaterThanOrEqual(5);
    expect(writes.join(' | ')).toMatch(/characterData|childList/);
  });
});
