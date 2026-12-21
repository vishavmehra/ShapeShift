/**
 * Icons in the browser: docs/assets.md §2.2 (decorative, currentColor, 24 px grid, 3:1) and
 * the pure checks in icons.test.ts. Each icon is shown next to its name as visible text.
 */
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { EXPECTED, expectAxeClean, MODES, openFixture, THEMES } from './harness';

const SHOWN = ['check', 'alert', 'info', 'back', 'help', 'calendar', 'people', 'bed', 'car', 'lock', 'share', 'mic', 'speaker', 'head', 'undo', 'external', 'eye', 'settings'];

async function show(page: Page): Promise<void> {
  await page.evaluate(() => window.ssFixture.showIcons());
}

for (const mode of MODES) {
  for (const theme of THEMES) {
    test(`axe: icons beside text are clean (${mode}, ${theme})`, async ({ page }, testInfo) => {
      await openFixture(page, testInfo, { mode, theme, specs: [] });
      await show(page);
      await expectAxeClean(page);
    });
  }
}

test('every icon is decorative: aria-hidden, not focusable, no title, no role', async ({ page }, testInfo) => {
  await openFixture(page, testInfo, { mode: 'lean', theme: 'light', specs: [] });
  await show(page);
  const rows = await page.locator('main p').evaluateAll((ps) =>
    ps.map((p) => {
      const svg = p.querySelector('svg');
      return {
        name: p.getAttribute('data-icon'),
        hidden: svg?.getAttribute('aria-hidden'),
        focusable: svg?.getAttribute('focusable'),
        title: svg?.querySelector('title') !== null,
        role: svg?.getAttribute('role') ?? null,
        pathCount: svg?.querySelectorAll('path').length,
      };
    }),
  );
  expect(rows.map((r) => r.name)).toEqual(SHOWN);
  for (const row of rows) {
    expect(row, String(row.name)).toMatchObject({ hidden: 'true', focusable: 'false', title: false, role: null, pathCount: 1 });
  }
  // The accessibility tree carries the visible names only, so nothing is announced twice.
  await expect(page.locator('main')).toMatchAriaSnapshot(['- heading "Icons" [level=1]', ...SHOWN.map((n) => `- paragraph: ${n}`)].join('\n'));
});

test('every icon draws inside the 24 px grid and is not empty', async ({ page }, testInfo) => {
  await openFixture(page, testInfo, { mode: 'lean', theme: 'light', specs: [] });
  await show(page);
  const boxes = await page.locator('main p svg path').evaluateAll((paths) =>
    paths.map((path) => {
      const b = (path as SVGPathElement).getBBox();
      return { x: b.x, y: b.y, r: b.x + b.width, b: b.y + b.height, w: b.width, h: b.height };
    }),
  );
  expect(boxes).toHaveLength(SHOWN.length);
  boxes.forEach((box, i) => {
    const name = SHOWN[i];
    // The 2 px stroke adds 1 px each side, so the geometry must sit within 1..23 to stay inside the grid.
    expect(box.x, `${name} left`).toBeGreaterThanOrEqual(1);
    expect(box.y, `${name} top`).toBeGreaterThanOrEqual(1);
    expect(box.r, `${name} right`).toBeLessThanOrEqual(23);
    expect(box.b, `${name} bottom`).toBeLessThanOrEqual(23);
    expect(box.w, `${name} width`).toBeGreaterThanOrEqual(6);
    expect(box.h, `${name} height`).toBeGreaterThanOrEqual(6);
  });
});

for (const theme of THEMES) {
  test(`stroke is currentColor and meets 3:1 on the background (${theme})`, async ({ page }, testInfo) => {
    await openFixture(page, testInfo, { mode: 'lean', theme, specs: [] });
    await show(page);
    const facts = await page.locator('main p svg').first().evaluate((svg) => {
      const cs = getComputedStyle(svg);
      const channels = (c: string): number[] => (c.match(/[\d.]+/g) ?? []).slice(0, 3).map(Number);
      const lum = (c: string): number => {
        const [r = 0, g = 0, b = 0] = channels(c).map((v) => {
          const s = v / 255;
          return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
        });
        return 0.2126 * r + 0.7152 * g + 0.0722 * b;
      };
      const bg = getComputedStyle(document.body).backgroundColor;
      const [hi, lo] = [lum(cs.stroke), lum(bg)].sort((a, b) => b - a) as [number, number];
      return { stroke: cs.stroke, color: cs.color, ratio: (hi + 0.05) / (lo + 0.05), width: cs.strokeWidth };
    });
    expect(facts.stroke).toBe(facts.color);
    expect(facts.ratio).toBeGreaterThanOrEqual(3);
    expect(facts.width).toBe('2px');
  });
}

test('icons scale with the text size (24 px grid at 16 px text, larger in large modes)', async ({ page }, testInfo) => {
  for (const mode of MODES) {
    await openFixture(page, testInfo, { mode, theme: 'light', specs: [] });
    await show(page);
    const box = await page.locator('main p svg').first().boundingBox();
    expect(box?.width).toBeCloseTo(EXPECTED[mode].textPx * 1.5, 1);
  }
});

test('forced colours: strokes follow the system text colour', async ({ page }, testInfo) => {
  await page.emulateMedia({ forcedColors: 'active' });
  await openFixture(page, testInfo, { mode: 'lean', theme: 'light', specs: [] });
  await show(page);
  const facts = await page.locator('main p svg').first().evaluate((svg) => {
    const cs = getComputedStyle(svg);
    return { stroke: cs.stroke, color: cs.color };
  });
  expect(facts.stroke).toBe(facts.color);
});
