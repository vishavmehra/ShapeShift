/**
 * The real hotel booking in each mode, in three engines, with the model unreachable, driven by tests/fault/support/hotel-flow.ts
 * (clock pinned, "today" is the demo's today). Each walk looks at every screen the booking shows:
 *   T-483  exactly one status region on the screen, in the tree, and at most two live regions of any kind
 *   T-390  every control is named by its visible text
 *   T-463  changing a field, a date or a choice does not move the screen on, write to the hotel or call a model: only Continue does
 *   T-472  under forced colours the same booking completes, every screen is axe-clean (contrast measured on system colours),
 *          every control keeps a drawn edge, and the first Tab stop shows a focus ring
 *   T-462  the first screen is the same in portrait and landscape and nothing locks the device
 * What this cannot say is what a screen reader reads out: VERIFY IN SCREEN READER (docs/testing.md §8.5).
 */
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { counts, driveTo, h1Of, MODES, openInMode, screenKey, screenOf, watchModel } from '../fault/support/hotel-flow';
import { expectAxeClean, forcedColorsActive } from '../support/a11y';
import { holdOnRoomsPage } from './support/lean';
import { nameProblems } from './support/names';

type Mode = (typeof MODES)[number];
/** B-126 (docs/bugs.md): in WebKit the live audit fails, the first shaped screen is refused (I5) and the original page stays, so these walks cannot start. Kept as expected failures: when the bug is fixed they fail as "passed", and this line goes. */
const WEBKIT_REFUSES = 'B-126: WebKit refuses the first shaped screen (live audit fails, I5)';
/** The fewest screens a booking shows (docs/design-doc.md 6.3: lean about 4 since D-156, a typical booking 6 to 8, one-step 10 to 14). */
const SCREENS_IN_A_BOOKING: Record<Mode, number> = { lean: 4, 'large-simple': 6, 'one-step': 10 };

/** Change every field on the screen the way a visitor would, watch that nothing sends it, then put the values back. */
async function changeWithoutSending(page: Page, key: string, model: { paths: () => string[] }): Promise<string[]> {
  const screen = screenOf(page);
  const before = { key: await screenKey(page), store: await counts(page), url: page.url(), model: model.paths().length };
  const undo: (() => Promise<void>)[] = [];
  let changed = 0;
  for (const select of await screen.locator('select').all()) {
    const was = await select.inputValue();
    await select.selectOption({ index: 1 });
    undo.push(() => select.selectOption(was).then(() => undefined));
    changed += 1;
  }
  for (const box of await screen.locator('input[type="number"], input[type="text"], input[type="email"], input:not([type])').all()) {
    const was = await box.inputValue();
    await box.fill(was === '2' ? '3' : '2');
    undo.push(() => box.fill(was));
    changed += 1;
  }
  const radio = screen.locator('input[type="radio"]').first(); // a radio cannot be unchecked: the booking's own step chooses it again
  if ((await radio.count()) > 0 && !(await radio.isChecked())) { await radio.check(); changed += 1; }
  if (changed === 0) return [];
  await page.waitForTimeout(700); // longer than any delay a script would hide an auto-submit behind
  const after = { key: await screenKey(page), store: await counts(page), url: page.url(), model: model.paths().length };
  for (const put of undo.reverse()) await put();
  return JSON.stringify(after) === JSON.stringify(before) ? [] : [`${key}: after ${changed} change(s) the page went from ${JSON.stringify(before)} to ${JSON.stringify(after)}`];
}

for (const mode of MODES) {
  test(`${mode}: every screen of the booking has one status region, named controls, and changes that are not sends (T-483, T-390, T-463)`, async ({ page, browserName }) => {
    test.fail(browserName === 'webkit', WEBKIT_REFUSES);
    test.slow();
    const model = watchModel(page);
    await openInMode(page, mode);
    const found: Record<'T-483' | 'T-390' | 'T-463', string[]> = { 'T-483': [], 'T-390': [], 'T-463': [] };
    let controls = 0;
    let screens = 0;
    const inspect = async (key: string): Promise<void> => {
      const screen = screenOf(page);
      const status = await screen.locator('[role="status"]').count();
      const live = await screen.locator('[role="status"], [role="alert"], [role="log"], [aria-live]').count();
      if (status !== 1) found['T-483'].push(`${key}: ${status} status regions`);
      if (live > 2) found['T-483'].push(`${key}: ${live} live regions (the app shows at most two)`);
      if (status === 1 && (await screen.getByRole('status').count()) !== 1) found['T-483'].push(`${key}: the status region is not in the accessibility tree`);
      const names = await nameProblems(page, '[data-ss-screen]');
      controls += names.checked;
      found['T-390'].push(...names.problems.map((p) => `${key}: ${p}`));
      found['T-463'].push(...(await changeWithoutSending(page, key, model)));
    };
    await driveTo(page, 'result', async (key) => {
      screens += 1;
      await inspect(key);
      if (mode === 'lean' && (await holdOnRoomsPage(page))) await inspect(`${key} (held)`); // the same page, now with the guest's details
    });
    expect(screens, 'screens walked').toBeGreaterThanOrEqual(SCREENS_IN_A_BOOKING[mode]);
    expect(controls, 'controls named').toBeGreaterThan(10);
    expect(model.paths(), 'a booking asks no model').toEqual([]);
    expect.soft(found['T-483'], 'T-483 live regions').toEqual([]);
    expect.soft(found['T-390'], 'T-390 label in name').toEqual([]);
    expect.soft(found['T-463'], 'T-463 change is not send').toEqual([]);
  });

  test(`${mode}: the booking under forced colours completes; each screen is axe-clean, controls keep an edge, the first Tab stop shows a ring (T-472)`, async ({ page, browserName }) => {
    test.fail(browserName === 'webkit', WEBKIT_REFUSES);
    test.slow();
    await page.emulateMedia({ forcedColors: 'active' });
    const model = watchModel(page);
    await openInMode(page, mode);
    expect(await forcedColorsActive(page), 'this engine honours forced-colors emulation').toBe(true);
    const problems: string[] = [];
    let screens = 0;
    const inspect = async (key: string): Promise<void> => {
      await expectAxeClean(page, `forced colours, ${mode}: ${key}`);
      const edges = await screenOf(page).evaluate((screen) => {
        const bare: string[] = [];
        for (const el of screen.querySelectorAll<HTMLElement>('button, input:not([type="radio"]):not([type="checkbox"]):not([type="hidden"]), select, textarea, summary')) {
          if (el.getBoundingClientRect().width === 0) continue;
          const own = getComputedStyle(el);
          const box = el.tagName === 'SUMMARY' ? getComputedStyle(el.closest('details') ?? el) : own;
          const edge = ['Top', 'Right', 'Bottom', 'Left'].some((side) => parseFloat(box.getPropertyValue(`border-${side.toLowerCase()}-width`)) >= 1 && box.getPropertyValue(`border-${side.toLowerCase()}-style`) !== 'none');
          if (!edge) bare.push(`${el.tagName.toLowerCase()} "${(el.getAttribute('aria-label') ?? el.textContent ?? '').trim().slice(0, 30)}"`);
        }
        return bare;
      });
      problems.push(...edges.map((e) => `${key}: ${e} has no drawn edge`));
      await page.keyboard.press('Tab');
      const ring = await page.evaluate(() => {
        const el = document.activeElement;
        if (el === null || el === document.body) return null;
        const cs = getComputedStyle(el);
        const name = `${el.tagName.toLowerCase()} ${(el.getAttribute('aria-label') ?? el.textContent ?? '').trim().slice(0, 30)}`;
        return { name, inScreen: el.closest('[data-ss-screen]') !== null, style: cs.outlineStyle, width: parseFloat(cs.outlineWidth) };
      });
      if (ring !== null && ring.inScreen && (ring.style === 'none' || ring.width < 2)) problems.push(`${key}: the first Tab stop shows no focus ring (${JSON.stringify(ring)})`);
    };
    await driveTo(page, 'result', async (key) => {
      screens += 1;
      await inspect(key);
      if (mode === 'lean' && (await holdOnRoomsPage(page))) await inspect(`${key} (held)`);
    });
    expect(screens, 'screens walked').toBeGreaterThanOrEqual(SCREENS_IN_A_BOOKING[mode]);
    expect(model.paths(), 'a booking asks no model').toEqual([]);
    expect(problems).toEqual([]);
  });

  test(`${mode}: the first screen is the same in portrait and landscape, nothing asks the visitor to turn the device, nothing locks it (T-462)`, async ({ page, browserName }) => {
    test.fail(browserName === 'webkit', WEBKIT_REFUSES);
    await page.addInitScript(() => {
      const calls: string[] = [];
      Reflect.set(window, 'lockCalls', calls);
      const orientation = (screen as Screen & { orientation?: { lock?: (o: string) => Promise<void> } }).orientation;
      if (orientation !== undefined && typeof orientation.lock === 'function') orientation.lock = (o: string) => { calls.push(o); return Promise.resolve(); };
    });
    await page.setViewportSize({ width: 390, height: 844 });
    await openInMode(page, mode);
    const readScreen = (): Promise<{ h1: string; controls: string[] }> => screenOf(page).evaluate((screen) => ({
      h1: screen.querySelector('h1')?.textContent?.trim() ?? '',
      controls: [...screen.querySelectorAll<HTMLElement>('button, input, select, summary')].filter((el) => el.getBoundingClientRect().width > 0)
        .map((el) => `${el.tagName.toLowerCase()} ${(el.getAttribute('aria-label') ?? el.textContent ?? el.getAttribute('name') ?? '').trim()}`),
    }));
    const portrait = await readScreen();
    await page.setViewportSize({ width: 844, height: 390 });
    await expect(h1Of(page)).toBeVisible();
    const landscape = await readScreen();
    expect(portrait.controls.length).toBeGreaterThan(0);
    expect(landscape).toEqual(portrait);
    expect(await screenOf(page).innerText()).not.toMatch(/\b(rotate|turn) (your|the) (device|phone|screen)\b|\bplease use (portrait|landscape)\b/i);
    expect(await page.evaluate(() => Reflect.get(window, 'lockCalls') as string[])).toEqual([]);
  });
}
