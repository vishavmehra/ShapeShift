/**
 * ss-button hover (components.css). Hover is feedback for a pointer, so these tests prove three
 * things: it changes something you can see, it never lowers the label contrast (WCAG 1.4.3; 7:1 in
 * the high-contrast theme, 1.4.6), and it stays out of the way where the system owns the colours
 * (forced colours) or the button is unavailable (aria-disabled). The unit under test is only the
 * pointer state; the resting look and the focus ring are in ss-button.pw.ts.
 */
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import type { FixtureSpec } from './fixture/entry';
import { openFixture, THEMES } from './harness';

const SPECS: readonly FixtureSpec[] = [
  { tag: 'ss-heading', attrs: { level: '1', text: 'Your booking' } },
  { tag: 'ss-button', attrs: { label: 'Continue', variant: 'primary' } },
  { tag: 'ss-button', attrs: { label: 'Back' } },
  { tag: 'ss-button', attrs: { label: 'Not yet', variant: 'primary', disabled: '' } },
];

interface Look {
  readonly background: readonly number[];
  readonly color: readonly number[];
  readonly border: readonly number[];
}

/** Resolves any CSS colour (rgb(), color(srgb ...), a keyword) to [r, g, b] through a canvas pixel. */
async function look(page: Page, name: string): Promise<Look> {
  return page.getByRole('button', { name }).evaluate((el) => {
    const toRgb = (css: string): number[] => {
      const canvas = document.createElement('canvas');
      canvas.width = 1;
      canvas.height = 1;
      const ctx = canvas.getContext('2d');
      if (ctx === null) throw new Error('no 2d canvas');
      ctx.fillStyle = css;
      ctx.fillRect(0, 0, 1, 1);
      const px = ctx.getImageData(0, 0, 1, 1).data;
      return [px[0] ?? 0, px[1] ?? 0, px[2] ?? 0];
    };
    const cs = getComputedStyle(el);
    return { background: toRgb(cs.backgroundColor), color: toRgb(cs.color), border: toRgb(cs.borderTopColor) };
  });
}

function luminance([r, g, b]: readonly number[]): number {
  const lin = (c: number): number => {
    const v = c / 255;
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * lin(r ?? 0) + 0.7152 * lin(g ?? 0) + 0.0722 * lin(b ?? 0);
}

function contrast(a: readonly number[], b: readonly number[]): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return ((hi ?? 0) + 0.05) / ((lo ?? 0) + 0.05);
}

const same = (a: readonly number[], b: readonly number[]): boolean => a.join() === b.join();

for (const theme of THEMES) {
  const floor = theme === 'high-contrast' ? 7 : 4.5;

  test(`primary deepens on hover and keeps its label above ${floor}:1 (${theme})`, async ({ page }, testInfo) => {
    await openFixture(page, testInfo, { mode: 'lean', theme, specs: SPECS });
    const resting = await look(page, 'Continue');
    await page.getByRole('button', { name: 'Continue' }).hover();
    const hovered = await look(page, 'Continue');
    expect(same(hovered.background, resting.background), 'the fill changes').toBe(false);
    expect(contrast(hovered.color, hovered.background)).toBeGreaterThanOrEqual(floor);
    expect(contrast(hovered.color, hovered.background)).toBeGreaterThanOrEqual(
      contrast(resting.color, resting.background) - 0.01, // never lower than at rest
    );
  });

  test(`the outline button takes the accent as its border on hover (${theme})`, async ({ page }, testInfo) => {
    await openFixture(page, testInfo, { mode: 'lean', theme, specs: SPECS });
    const accent = await page.evaluate(() => {
      const probe = document.createElement('span');
      probe.style.color = getComputedStyle(document.documentElement).getPropertyValue('--ss-accent');
      document.body.append(probe);
      const c = getComputedStyle(probe).color;
      probe.remove();
      return c;
    });
    const resting = await look(page, 'Back');
    await page.getByRole('button', { name: 'Back' }).hover();
    const hovered = await look(page, 'Back');
    expect(same(hovered.border, resting.border), 'the border changes').toBe(false);
    const expected = (accent.match(/\d+(\.\d+)?/g) ?? []).slice(0, 3).map(Number);
    expect(hovered.border.map(Math.round)).toEqual(expected.map(Math.round));
    // A border change is never the only cue that this is a button: the label and the box remain.
    expect(contrast(hovered.border, hovered.background)).toBeGreaterThanOrEqual(3);
  });
}

test('an unavailable button does not react to hover', async ({ page }, testInfo) => {
  await openFixture(page, testInfo, { mode: 'lean', theme: 'light', specs: SPECS });
  const resting = await look(page, 'Not yet');
  await page.getByRole('button', { name: 'Not yet' }).hover();
  expect(await look(page, 'Not yet')).toEqual(resting);
});

test('forced colours: hover leaves the system colours alone', async ({ page }, testInfo) => {
  await page.emulateMedia({ forcedColors: 'active' });
  await openFixture(page, testInfo, { mode: 'lean', theme: 'light', specs: SPECS });
  for (const name of ['Continue', 'Back']) {
    const resting = await look(page, name);
    await page.getByRole('button', { name }).hover();
    expect(await look(page, name), name).toEqual(resting);
  }
});

test('hover adds no motion: no transition, so nothing to gate on reduced motion', async ({ page }, testInfo) => {
  await openFixture(page, testInfo, { mode: 'lean', theme: 'light', specs: SPECS });
  await page.getByRole('button', { name: 'Continue' }).hover();
  expect(
    await page.getByRole('button', { name: 'Continue' }).evaluate((el) => getComputedStyle(el).transitionDuration),
  ).toBe('0s');
});
