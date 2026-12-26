/**
 * Whole-screen semantics in three engines, on one screen drawn from every kind of catalog control (support/screen.ts),
 * in every mode: T-390 labels equal accessible names, T-402 the order in the page is the order on the screen, T-364 text
 * that follows the browser's text size (rem units; 200% loses nothing), T-462 no orientation lock, T-463 a change is not
 * a submit. The booking itself, screen by screen, is in booking.pw.ts; tests/e2e/dom-order.spec.ts and zoom.spec.ts walk the
 * real hotel for T-402 and T-364 and this file is the per-control side of the same two rules.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import { MODES, openFixture } from '../../packages/core/test/catalog/harness';
import { nameProblems } from './support/names';
import { orderOf } from './support/order';
import { SCREEN } from './support/screen';

for (const mode of MODES) {
  test(`T-390 (${mode}): every control's accessible name is its visible text (a stepper button's extends it, and says which field)`, async ({ page }, testInfo) => {
    await openFixture(page, testInfo, { mode, theme: 'light', specs: SCREEN });
    const { checked, problems } = await nameProblems(page, '#ss-fixture-root');
    expect(checked, 'the screen has controls to name').toBeGreaterThanOrEqual(15);
    expect(problems).toEqual([]);
  });
}

for (const mode of MODES) {
  for (const viewport of [{ width: 1280, height: 800 }, { width: 320, height: 640 }]) {
    test(`T-402 (${mode}, ${viewport.width} px): Tab order is reading order on the screen, nothing is moved by CSS order or a reversed flow`, async ({ page }, testInfo) => {
      await openFixture(page, testInfo, { mode, theme: 'light', specs: SCREEN, viewport });
      const found = await orderOf(page, '#ss-fixture-root');
      expect(found.count, 'units compared').toBeGreaterThanOrEqual(15);
      expect(found.out).toEqual([]);
      expect(found.moved).toEqual([]);
      // and Tab itself walks the same list: the first stop is the first control drawn
      await page.keyboard.press('Tab');
      expect(await page.evaluate(() => document.activeElement?.closest('ss-date') !== null)).toBe(true);
    });
  }
}

test.describe('negative controls: the checks above see what they are there to see', () => {
  test('T-402: a button moved by CSS order, and a reversed flex row, are both reported', async ({ page }, testInfo) => {
    await openFixture(page, testInfo, { mode: 'lean', theme: 'light', specs: SCREEN, viewport: { width: 1280, height: 800 } });
    expect(await orderOf(page, '#ss-fixture-root')).toMatchObject({ out: [], moved: [] });
    await page.addStyleTag({ content: 'ss-text input { order: -1; } ss-stepper > div:last-of-type { flex-direction: row-reverse; }' });
    const broken = await orderOf(page, '#ss-fixture-root');
    expect(broken.moved.length).toBeGreaterThan(0);
  });

  test('T-390: a button whose accessible name is not its visible text is reported', async ({ page }, testInfo) => {
    await openFixture(page, testInfo, { mode: 'lean', theme: 'light', specs: SCREEN });
    expect((await nameProblems(page, '#ss-fixture-root')).problems).toEqual([]);
    await page.getByRole('button', { name: 'Continue' }).evaluate((el) => el.setAttribute('aria-label', 'Go on'));
    const broken = await nameProblems(page, '#ss-fixture-root');
    expect(broken.problems.length).toBeGreaterThan(0);
  });
});

const FONT_SIZED = 'h1, h2, p, label, legend, button, input:not([type="radio"]):not([type="checkbox"]), select, summary, .ss-error, .ss-hint'; // a radio draws no text
test.describe('T-364 text follows the browser\'s text size', () => {
  for (const mode of MODES) {
    test(`${mode}: at a root text size of 200% every text doubles, nothing is cut off and nothing scrolls sideways`, async ({ page }, testInfo) => {
      await openFixture(page, testInfo, { mode, theme: 'light', specs: SCREEN, viewport: { width: 1280, height: 800 } });
      const sizes = (): Promise<Record<string, number>> => page.evaluate((selector) => {
        const out: Record<string, number> = {};
        document.querySelectorAll<HTMLElement>(`#ss-fixture-root :is(${selector})`).forEach((el, i) => {
          if (el.getBoundingClientRect().width > 0) out[`${el.tagName.toLowerCase()}#${i}`] = parseFloat(getComputedStyle(el).fontSize);
        });
        return out;
      }, FONT_SIZED);
      const base = await sizes();
      await page.addStyleTag({ content: 'html { font-size: 200% !important; }' });
      const big = await sizes();
      expect(Object.keys(base).length, 'text elements measured').toBeGreaterThanOrEqual(15);
      const stuck = Object.entries(base).filter(([k, px]) => Math.abs((big[k] ?? 0) - 2 * px) > 0.5).map(([k, px]) => `${k}: ${px}px became ${big[k] ?? 'gone'}px`);
      expect(stuck, 'a text size set in px does not follow the browser').toEqual([]);
      const lost = await page.evaluate(() => ({
        sideways: document.documentElement.scrollWidth > document.documentElement.clientWidth,
        clipped: [...document.querySelectorAll<HTMLElement>('#ss-fixture-root *')]
          .filter((el) => getComputedStyle(el).overflow !== 'visible' && (el.scrollHeight > el.clientHeight + 1 || el.scrollWidth > el.clientWidth + 1))
          .map((el) => el.tagName.toLowerCase()),
      }));
      expect(lost).toEqual({ sideways: false, clipped: [] });
      await expect(page.getByRole('button', { name: 'Continue' })).toBeVisible();
    });
  }

  test('no catalog stylesheet sets a font size in px or pt', () => {
    const dir = new URL('../../packages/core/src/catalog/', import.meta.url);
    const css = readdirSync(dir, { recursive: true }).filter((f) => f.endsWith('.css'));
    expect(css.length).toBeGreaterThan(5);
    const bad = css.flatMap((f) => readFileSync(new URL(f, dir), 'utf8').split('\n')
      .map((line, i) => ({ f, i: i + 1, line }))
      .filter(({ line }) => /font-size\s*:[^;]*\b\d*\.?\d+(px|pt)\b/.test(line))
      .map(({ f: file, i, line }) => `${file}:${i} ${line.trim()}`));
    expect(bad).toEqual([]);
  });
});

test.describe('T-462 nothing locks the orientation', () => {
  /** Every file under `dir` with one of the extensions, leaving out vendored code, the runtime, built bundles and tests. */
  const walk = (dir: URL, exts: readonly string[], skip: readonly string[]): URL[] =>
    readdirSync(dir, { recursive: true })
      .map((rel) => rel.replaceAll('\\', '/'))
      .filter((rel) => exts.some((x) => rel.endsWith(x)) && !rel.split('/').some((part) => skip.includes(part)))
      .map((rel) => new URL(rel, dir));

  test('no source locks it, no manifest asks for one, no media query on orientation hides or blocks anything', () => {
    const SKIP = ['node_modules', 'runtime', 'shapeshift', 'dist', 'test', 'models', '.well-known'];
    const files = [
      ...walk(new URL('../../packages/core/src/', import.meta.url), ['.ts', '.css'], SKIP),
      ...walk(new URL('../../sites/', import.meta.url), ['.js', '.html', '.css', '.json', '.webmanifest'], SKIP),
    ];
    expect(files.length, 'files scanned').toBeGreaterThan(100);
    const bad = files.flatMap((url) => {
      const text = readFileSync(url, 'utf8');
      const found: string[] = [];
      if (/orientation\s*\.\s*lock\b|lockOrientation/.test(text)) found.push('locks the orientation from script');
      if (/"orientation"\s*:\s*"(portrait|landscape|natural|portrait-primary|landscape-primary|portrait-secondary|landscape-secondary)"/.test(text)) found.push('a manifest fixes the orientation');
      if (/@media[^{]*\borientation\b/.test(text)) found.push('a media query on orientation');
      return found.map((what) => `${url.pathname.split('/').slice(-3).join('/')}: ${what}`);
    });
    expect(bad).toEqual([]);
  });

  for (const mode of MODES) {
    test(`${mode}: the same controls with the same names in portrait and in landscape, nothing asks the visitor to turn the device`, async ({ page }, testInfo) => {
      await page.addInitScript(() => {
        const calls: string[] = [];
        Reflect.set(window, 'lockCalls', calls);
        const orientation = (screen as Screen & { orientation?: { lock?: (o: string) => Promise<void> } }).orientation;
        if (orientation !== undefined && typeof orientation.lock === 'function') orientation.lock = (o: string) => { calls.push(o); return Promise.resolve(); };
      });
      const names = async (): Promise<string[]> => page.evaluate(() => [...document.querySelectorAll<HTMLElement>('#ss-fixture-root :is(button, input, select, summary)')]
        .filter((el) => el.getBoundingClientRect().width > 0).map((el) => `${el.tagName.toLowerCase()} ${el.getAttribute('aria-label') ?? el.textContent ?? el.getAttribute('name') ?? ''}`.trim()));
      await openFixture(page, testInfo, { mode, theme: 'light', specs: SCREEN, viewport: { width: 390, height: 844 } });
      const portrait = await names();
      await page.setViewportSize({ width: 844, height: 390 });
      const landscape = await names();
      expect(portrait.length, 'controls compared').toBeGreaterThanOrEqual(10);
      expect(landscape).toEqual(portrait);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
      expect(await page.evaluate(() => document.body.innerText)).not.toMatch(/\b(rotate|turn) (your|the) (device|phone|screen)\b|\bplease use (portrait|landscape)\b/i);
      expect(await page.evaluate(() => Reflect.get(window, 'lockCalls') as string[])).toEqual([]);
    });
  }
});

test.describe('T-463 changing a value is not sending it', () => {
  test('typing, choosing, stepping and picking a date change values only: no submit, no choice event, no press, no navigation, focus stays', async ({ page }, testInfo) => {
    await openFixture(page, testInfo, { mode: 'lean', theme: 'light', specs: SCREEN });
    const url = page.url();
    await page.evaluate(() => {
      window.ssFixture.listen('ss-choose');
      const seen: string[] = [];
      Reflect.set(window, 'seen', seen);
      for (const type of ['submit', 'beforeunload', 'pagehide']) window.addEventListener(type, () => seen.push(type), true);
    });
    const clicksBefore = await page.evaluate(() => window.ssFixture.clicks);
    const focusedIs = (expected: string): Promise<boolean> => page.evaluate((e) => document.activeElement?.matches(e) ?? false, expected);

    await page.getByRole('textbox', { name: 'Your name' }).focus();
    await page.keyboard.type('Asha');
    expect(await focusedIs('ss-text input')).toBe(true);

    await page.getByRole('combobox', { name: 'Month' }).focus();
    await page.keyboard.press('ArrowDown');
    expect(await focusedIs('ss-date select')).toBe(true);

    await page.getByRole('radio', { name: 'Floor 1' }).focus();
    await page.keyboard.press('ArrowDown');
    await expect(page.getByRole('radio', { name: 'Floor 2' })).toBeChecked();
    expect(await focusedIs('ss-choice-list input')).toBe(true);

    await page.getByRole('spinbutton', { name: 'Nights' }).focus();
    await page.keyboard.press('ArrowUp');
    await expect(page.getByRole('spinbutton', { name: 'Nights' })).toHaveValue('3');
    expect(await focusedIs('ss-stepper input')).toBe(true);

    expect(await page.evaluate(() => window.ssFixture.events), 'no choice was made').toEqual([]);
    expect(await page.evaluate(() => Reflect.get(window, 'seen') as string[]), 'nothing was submitted or left').toEqual([]);
    expect(await page.evaluate(() => window.ssFixture.clicks), 'no button was pressed').toBe(clicksBefore);
    expect(page.url()).toBe(url);

    // only a press does anything: Enter on a card's button is the choice, and then it is announced as one event
    await page.getByRole('button', { name: 'Choose room 2' }).focus();
    await page.keyboard.press('Enter');
    expect(await page.evaluate(() => window.ssFixture.events)).toEqual(['ss-choose:{"value":"r2"}']);
  });
});
