/**
 * Component L0, checks 3 to 8 over every row of packages/core/test/catalog/l0-components.ts (testing.md §1, §5).
 * Checks 1 and 2 (axe in every mode and theme, reflow at 320 px and text spacing) are each component's own suite, named
 * in the row and verified by l0-coverage.test.ts. Each check runs in the three modes:
 *   3 keyboard     Tab reaches every control once, in order, and leaves the fixture: no trap (WCAG 2.1.2, 2.4.3)
 *   4 target size  every control, or its label, is at least the mode's target (WCAG 2.5.8 and the project floor)
 *   5 names        every control in the accessibility tree has a name (WCAG 4.1.2)
 *   6 focus ring   a keyboard-focused control shows an outline at least the mode's ring wide (WCAG 2.4.7, 2.4.11)
 *   7 on hover     hover and focus add no content and change nothing (WCAG 1.4.13, 3.2.1)
 *   8 motion       nothing animates, nothing is draggable, nothing is fixed or sticky (WCAG 2.2.2, 2.3.1, 2.5.7)
 */
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { L0 } from '../../packages/core/test/catalog/l0-components';
import { EXPECTED, MODES, openFixture } from '../../packages/core/test/catalog/harness';
import type { Mode } from '../../packages/core/test/catalog/harness';

test.describe.configure({ timeout: 120_000 });

/** What a person can reach with the keyboard inside the fixture root. */
const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]):not([type=hidden]), select:not([disabled]), textarea:not([disabled]), summary, [tabindex]:not([tabindex="-1"])';

async function focusOrder(page: Page): Promise<string[]> {
  return page.evaluate((selector) => {
    const root = document.getElementById('ss-fixture-root') as HTMLElement;
    const groups = new Set<string>();
    return [...root.querySelectorAll<HTMLElement>(selector)]
      .filter((e) => e.getClientRects().length > 0)
      .filter((e) => {
        // A radio group is one Tab stop: only its first member counts.
        if (!(e instanceof HTMLInputElement) || e.type !== 'radio' || e.name === '') return true;
        const seen = groups.has(e.name);
        groups.add(e.name);
        return !seen;
      })
      .map((e) => e.tagName.toLowerCase());
  }, FOCUSABLE);
}

for (const row of L0) {
  test.describe(row.tag, () => {
    const open = (page: Page, testInfo: Parameters<typeof openFixture>[1], mode: Mode) => openFixture(page, testInfo, { mode, theme: 'light', specs: row.specs });

    test('3 keyboard: Tab visits each control once and leaves the screen (no trap)', async ({ page }, testInfo) => {
      for (const mode of MODES) {
        await open(page, testInfo, mode);
        const want = await focusOrder(page);
        await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
        const visited: string[] = [];
        for (let i = 0; i < want.length; i += 1) {
          await page.keyboard.press('Tab');
          visited.push(
            await page.evaluate(() => {
              const a = document.activeElement;
              const inRoot = a !== null && document.getElementById('ss-fixture-root')?.contains(a) === true;
              return inRoot ? (a as HTMLElement).tagName.toLowerCase() : 'outside';
            }),
          );
        }
        // Each Tab stop once, in order (a radio group is one stop).
        expect(visited, mode).toEqual(want);
        // No trap: nothing cancels Tab or Shift+Tab, including the Tab that leaves the last control (a trap works by cancelling the
        // key; where focus goes after that is the browser's, and differs between engines).
        await page.evaluate(() => {
          Reflect.set(window, '__tabCancelled', 0);
          window.addEventListener('keydown', (e) => {
            if (e.key === 'Tab' && e.defaultPrevented) Reflect.set(window, '__tabCancelled', Number(Reflect.get(window, '__tabCancelled')) + 1);
          });
        });
        await page.keyboard.press('Tab');
        await page.keyboard.press('Shift+Tab');
        expect(await page.evaluate(() => Reflect.get(window, '__tabCancelled')), `${mode}: something cancelled Tab`).toBe(0);
      }
    });

    test('4 target size: each control is at least the mode target', async ({ page }, testInfo) => {
      for (const mode of MODES) {
        await open(page, testInfo, mode);
        const small = await page.evaluate(
          ({ selector, min }) => {
            const root = document.getElementById('ss-fixture-root') as HTMLElement;
            const out: string[] = [];
            for (const el of root.querySelectorAll<HTMLElement>(selector)) {
              if (el.getClientRects().length === 0) continue;
              // A radio or checkbox is pressed through its label or the whole row, whichever is larger.
              const box = (e: Element | null | undefined): number => e?.getBoundingClientRect().height ?? 0;
              const radio = el instanceof HTMLInputElement && (el.type === 'radio' || el.type === 'checkbox');
              const height = radio ? Math.max(box(el), box(el.labels?.[0]), box(el.closest('label')), box(el.closest('[class*="option"], [class*="row"], li'))) : box(el);
              if (height + 0.5 < min) out.push(`${el.tagName.toLowerCase()} ${Math.round(height)}px`);
            }
            return out;
          },
          { selector: FOCUSABLE, min: EXPECTED[mode].target },
        );
        expect(small, `${mode}: smaller than ${EXPECTED[mode].target}px`).toEqual([]);
      }
    });

    test('5 names: every control in the accessibility tree has one', async ({ page }, testInfo) => {
      for (const mode of MODES) {
        await open(page, testInfo, mode);
        const tree = await page.locator('main').ariaSnapshot();
        const unnamed = tree.split('\n').filter((l) => /^\s*- (button|textbox|combobox|radio|checkbox|spinbutton|link|group|radiogroup)(\s*\[[^\]]*\])*\s*:?\s*$/.test(l));
        expect(unnamed, `${mode}: ${tree}`).toEqual([]);
      }
    });

    test('6 focus ring: a focused control shows an outline as wide as the mode says', async ({ page }, testInfo) => {
      for (const mode of MODES) {
        await open(page, testInfo, mode);
        const count = (await focusOrder(page)).length;
        await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
        for (let i = 0; i < count; i += 1) {
          await page.keyboard.press('Tab');
          const ring = await page.evaluate(() => {
            const a = document.activeElement as HTMLElement | null;
            if (a === null || a === document.body) return null;
            // The ring may sit on the control, on its label, or on the host that wraps it (:has, :focus-within); the widest counts
            // (a native control also has a 1 px default outline of its own).
            const label = a instanceof HTMLInputElement ? (a.labels?.[0] ?? a.closest('label')) : a.closest('label');
            let widest = 0;
            for (const el of [a, label, a.closest('ss-button, ss-choice-cards, ss-more-details, ss-trust, [class*="option"], [class*="row"], li')]) {
              if (el === null) continue;
              const cs = getComputedStyle(el);
              if (cs.outlineStyle !== 'none') widest = Math.max(widest, parseFloat(cs.outlineWidth));
            }
            return widest;
          });
          if (ring !== null) expect(ring, `${mode}: a control without a visible ring`).toBeGreaterThanOrEqual(EXPECTED[mode].ring - 0.5);
        }
      }
    });

    test('7 on hover and focus: no content appears and nothing changes', async ({ page }, testInfo) => {
      for (const mode of MODES) {
        await open(page, testInfo, mode);
        const before = await page.evaluate(() => ({ html: document.getElementById('ss-fixture-root')?.innerHTML ?? '', url: location.href, count: document.getElementById('ss-fixture-root')?.querySelectorAll('*').length ?? 0 }));
        const controls = page.locator(`#ss-fixture-root :is(${FOCUSABLE})`);
        const n = await controls.count();
        for (let i = 0; i < n; i += 1) {
          const c = controls.nth(i);
          if (!(await c.isVisible())) continue;
          await c.hover();
          await c.focus();
        }
        const after = await page.evaluate(() => ({
          url: location.href,
          count: document.getElementById('ss-fixture-root')?.querySelectorAll('*').length ?? 0,
          tips: document.querySelectorAll('[title], [role=tooltip], [popover]').length,
        }));
        expect(after.url, `${mode}: focus or hover navigated`).toBe(before.url);
        expect(after.count, `${mode}: hover or focus added or removed elements`).toBe(before.count);
        expect(after.tips, `${mode}: a tooltip or title`).toBe(0);
      }
    });

    test('8 motion: no animation, no drag, nothing fixed or sticky', async ({ page }, testInfo) => {
      for (const mode of MODES) {
        await open(page, testInfo, mode);
        await page.waitForTimeout(300);
        const found = await page.evaluate(() => {
          const root = document.getElementById('ss-fixture-root') as HTMLElement;
          const out: string[] = [];
          if (document.getAnimations().length > 0) out.push('a running animation');
          for (const el of root.querySelectorAll<HTMLElement>('*')) {
            // Only an explicit draggable="true" counts: a link is draggable by default in the browser, and nothing depends on it.
            if (el.getAttribute('draggable') === 'true') out.push(`draggable ${el.tagName.toLowerCase()}`);
            const cs = getComputedStyle(el);
            if (cs.position === 'fixed' || cs.position === 'sticky') out.push(`${cs.position} ${el.tagName.toLowerCase()}`);
            if (cs.animationName !== 'none' && parseFloat(cs.animationDuration) > 0) out.push(`animation on ${el.tagName.toLowerCase()}`);
          }
          return out;
        });
        expect(found, mode).toEqual([]);
      }
    });
  });
}
