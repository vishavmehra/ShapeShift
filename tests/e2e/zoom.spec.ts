/**
 * zoom (T-364): resize text and reflow, on the whole shaped booking in each mode.
 *   WCAG 1.4.4 Resize text   the text can be made twice as large (the browser's own text-size setting changes the root
 *                            font size, which the rem units follow) without losing content or function
 *   WCAG 1.4.10 Reflow       at 320 CSS px wide (a 1280 px window at 400% zoom) there is no sideways scrolling and nothing
 *                            is cut off or lies beyond the edge; also with the text at 200% on top
 * One run of the flow measures every screen and both dialogs (tests/support/reflow.ts); axe runs on each screen too.
 * The text size is set by a root font-size of 200%, which is what a browser's default text size does to rem units; it is
 * not a browser zoom. VERIFY IN BROWSER: a real Chrome "Font size: Very large" gives the same sizes (not tried: no switch in Playwright).
 */
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { answerDialog, BUTTON, bookNow, driveTo, MODES, openInMode, surface, TITLE, watchModel } from '../support/gate';
import type { Mode } from '../support/gate';
import { expectWalkMeasured } from '../support/measured';
import { problemsIn, readReflow, watchReflow } from '../support/reflow';

const NARROW = { width: 320, height: 640 } as const; // 1.4.10: 320 CSS px for vertical scrolling content

async function walk(page: Page, mode: Mode, textScale: number, window?: { width: number; height: number }): Promise<{ seen: Awaited<ReturnType<typeof readReflow>>; walked: string[] }> {
  if (window) await page.setViewportSize(window);
  await watchReflow(page, textScale);
  await watchModel(page);
  await openInMode(page, mode);
  // The site's header is outside the shaped screens and stays on show; say so first, before axe reports it as a contrast puzzle.
  const header = (await readReflow(page)).filter((s) => s.where === 'page header');
  expect(header.length, 'the page header was measured').toBeGreaterThan(0);
  expect(problemsIn(header), 'the site header').toEqual([]);
  const walked = await driveTo(page, 'book'); // every screen up to the review, and the hold dialog
  await bookNow(page); // the booking dialog (one-step: after the teach-back)
  await answerDialog(page, BUTTON.yes);
  await expect(surface(page).getByRole('heading', { level: 1, name: TITLE.booked })).toBeVisible({ timeout: 30_000 });
  return { seen: await readReflow(page), walked };
}

for (const mode of MODES) {
  test.describe(`${mode}`, () => {
    test('1.4.4: with the text at 200% every screen and dialog keeps all its content inside the window', async ({ page }) => {
      test.slow();
      const { seen, walked } = await walk(page, mode, 200);
      expectWalkMeasured(walked, seen);
      expect(problemsIn(seen)).toEqual([]);
    });

    test('1.4.4: the h1 and the buttons are twice as large with the root text size at 200% (they are in rem, not px)', async ({ page, context }) => {
      test.slow();
      const sizeAt = async (target: Page, scale: number): Promise<{ h1Px: number; buttonPx: number }> => {
        await watchReflow(target, scale);
        await watchModel(target);
        await openInMode(target, mode);
        const first = (await readReflow(target)).find((s) => s.where.startsWith('screen: ')); // the page's own header is measured first
        expect(first?.where, 'the first screen was measured').toMatch(/^screen: /);
        return { h1Px: first?.h1Px ?? 0, buttonPx: first?.buttonPx ?? 0 };
      };
      const normal = await sizeAt(page, 100);
      const large = await sizeAt(await context.newPage(), 200);
      expect(normal.h1Px).toBeGreaterThan(0);
      expect(large.h1Px / normal.h1Px, 'h1 size ratio').toBeGreaterThanOrEqual(1.95);
      expect(large.buttonPx / normal.buttonPx, 'button text size ratio').toBeGreaterThanOrEqual(1.95);
    });

    test('1.4.10: at 320 CSS px wide there is no sideways scrolling and nothing is cut off', async ({ page }) => {
      test.slow();
      const { seen, walked } = await walk(page, mode, 100, NARROW);
      expectWalkMeasured(walked, seen);
      expect(problemsIn(seen)).toEqual([]);
    });

    test('1.4.10 with 1.4.4: at 320 CSS px with the text at 200% the same holds', async ({ page }) => {
      test.slow();
      const { seen, walked } = await walk(page, mode, 200, NARROW);
      expectWalkMeasured(walked, seen);
      expect(problemsIn(seen)).toEqual([]);
    });
  });
}

test.describe('the check itself', () => {
  test('finds a page that scrolls sideways and an element that cuts its content off (negative control)', async ({ page }) => {
    await watchReflow(page, 100);
    await page.goto('index.html');
    await page.evaluate(() => {
      const root = document.createElement('main');
      root.id = 'ss-root';
      document.body.append(root);
      const h1 = document.createElement('h1');
      h1.textContent = 'Control';
      const cut = document.createElement('p');
      cut.textContent = 'A long line that does not fit in forty pixels';
      cut.style.cssText = 'width:40px;overflow:hidden;white-space:nowrap';
      const wide = document.createElement('div');
      wide.style.cssText = 'width:3000px;height:4px';
      root.replaceChildren(h1, cut, wide); // what the committer does: one change of the root's children
    });
    const seen = (await readReflow(page)).filter((s) => s.where.startsWith('screen: ')); // the page's own header is measured too, and is not the control
    expect(seen.length, 'the control screen was measured').toBe(1);
    const problems = problemsIn(seen);
    expect(problems.join(' | ')).toMatch(/scrolls sideways/);
    expect(problems.join(' | ')).toMatch(/hides part of its content/);
    expect(problems.join(' | ')).toMatch(/beyond the window/);
  });
});
