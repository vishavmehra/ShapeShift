/**
 * B-054 / T-234: a stepper press reaches assistive technology only through the engine's one status line. The
 * listener (dom/stepper-status.ts) turns each bubbling `change` into one line, "<label>: <value>", written to the
 * screen's ss-status. One press is one line; a press at a limit (no change) says nothing; the stepper itself adds
 * no live region. How soon a screen reader speaks the line (D-53) is not proven here: see the VERIFY marker in
 * the module and the SR matrix.
 */
import { expect, test } from '@playwright/test';
import type { FixtureSpec } from '../../packages/core/test/catalog/fixture/entry';
import { MODES, openFixture } from '../../packages/core/test/catalog/harness';

const SPECS: readonly FixtureSpec[] = [
  { tag: 'ss-heading', attrs: { level: '1', text: 'Your stay' } },
  { tag: 'ss-stepper', attrs: { label: 'Number of nights', name: 'nights', value: '2', min: '1', max: '3', required: '' } },
  { tag: 'ss-status', attrs: { message: '' } },
];

declare global {
  interface Window {
    ssStepperStatus: { bind(): void; said(): number };
  }
}

for (const mode of MODES) {
  test(`${mode}: one press, one status line; a press at a limit says nothing; the stepper has no live region of its own`, async ({ page }, testInfo) => {
    await openFixture(page, testInfo, { mode, theme: 'light', specs: SPECS });
    await page.evaluate(() => window.ssStepperStatus.bind());
    const said = (): Promise<number> => page.evaluate(() => window.ssStepperStatus.said());
    const line = page.locator('ss-status [role="status"]');

    await expect(page.locator('ss-stepper [aria-live], ss-stepper [role="status"], ss-stepper [role="alert"]')).toHaveCount(0);
    expect(await said()).toBe(0);

    await page.getByRole('button', { name: 'Increase Number of nights' }).click();
    await expect(line).toHaveText('Number of nights: 3');
    expect(await said()).toBe(1);

    // At the maximum the button is aria-disabled (still focusable, so Playwright calls it not enabled): force the press; nothing changes, nothing is said.
    await page.getByRole('button', { name: 'Increase Number of nights' }).click({ force: true });
    await page.waitForTimeout(300);
    expect(await said()).toBe(1);
    await expect(line).toHaveText('Number of nights: 3');

    await page.getByRole('button', { name: 'Decrease Number of nights' }).click();
    await expect(line).toHaveText('Number of nights: 2');
    expect(await said()).toBe(2);
  });
}

test('typing a number and leaving the field says it once, with the same words', async ({ page }, testInfo) => {
  await openFixture(page, testInfo, { mode: 'lean', theme: 'light', specs: SPECS });
  await page.evaluate(() => window.ssStepperStatus.bind());
  const input = page.getByRole('spinbutton', { name: /Number of nights/ });
  await input.fill('1');
  await input.blur();
  await expect(page.locator('ss-status [role="status"]')).toHaveText('Number of nights: 1');
  expect(await page.evaluate(() => window.ssStepperStatus.said())).toBe(1);
});

// T-234 / B-054 S3 (b6b, written 2026-12-25, not run): the two-frame rule of ss-status (D-53) holds for the stepper's line, in the browser's own frames.
// What a browser can prove is the order of writes into the one region. Whether NVDA, JAWS or VoiceOver then speak it is VERIFY IN SCREEN READER (SR matrix).
test('a press in the first two frames after the screen is drawn is held, then written once: the region is never filled before it was seen', async ({ page }, testInfo) => {
  await openFixture(page, testInfo, { mode: 'one-step', theme: 'light', specs: [] });
  await page.evaluate(() => window.ssStepperStatus.bind());
  const seen = await page.evaluate(async (specs) => {
    const root = document.getElementById('ss-fixture-root') as HTMLElement;
    const writes: string[] = [];
    const watch = new MutationObserver(() => {
      const region = document.querySelector('ss-status [role="status"]');
      if (region) writes.push(region.textContent ?? '');
    });
    watch.observe(root, { childList: true, characterData: true, subtree: true });
    window.ssFixture.mount(specs); // the screen is drawn: the region is in the tree, empty, and has not been seen for two frames
    const region = (): string => document.querySelector('ss-status [role="status"]')?.textContent ?? 'no region';
    const increase = Array.from(document.querySelectorAll<HTMLButtonElement>('ss-stepper button')).find((b) => (b.getAttribute('aria-label') ?? '').startsWith('Increase'));
    increase?.click(); // the same task: the visitor's press arrives before the region could have been seen
    const atPress = region();
    const frames: string[] = [];
    await new Promise<void>((done) =>
      requestAnimationFrame(() => {
        frames.push(region());
        requestAnimationFrame(() =>
          setTimeout(() => {
            frames.push(region());
            done();
          }, 0),
        );
      }),
    );
    watch.disconnect();
    return { atPress, frames, texts: writes.filter((t) => t !== '') };
  }, SPECS);
  expect(seen.atPress, 'nothing is written into a region that has not been seen').toBe('');
  expect(seen.frames, 'still empty after the first frame, the line after the second').toEqual(['', 'Number of nights: 3']);
  expect(seen.texts, 'one write, not a stale one and then a new one').toEqual(['Number of nights: 3']);
});

test('quick presses on a seen region end on the value the stepper shows: every write is one of its lines, in order, none repeated', async ({ page }, testInfo) => {
  await openFixture(page, testInfo, { mode: 'lean', theme: 'light', specs: SPECS });
  await page.evaluate(() => window.ssStepperStatus.bind());
  await page.evaluate(() => new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(done, 0))))); // the region has been seen
  await page.evaluate(() => {
    const writes: string[] = [];
    Reflect.set(window, '__writes', writes);
    const region = document.querySelector('ss-status [role="status"]');
    if (region) new MutationObserver(() => writes.push(region.textContent ?? '')).observe(region, { childList: true, characterData: true, subtree: true });
  });
  await page.evaluate(() => {
    const find = (word: string): HTMLButtonElement | undefined => Array.from(document.querySelectorAll<HTMLButtonElement>('ss-stepper button')).find((b) => (b.getAttribute('aria-label') ?? '').startsWith(word));
    find('Increase')?.click(); // 2 to 3
    find('Decrease')?.click(); // 3 to 2
    find('Decrease')?.click(); // 2 to 1: three presses inside one throttle gap
  });
  await expect(page.locator('ss-status [role="status"]')).toHaveText('Number of nights: 1');
  await expect(page.getByRole('spinbutton', { name: /Number of nights/ })).toHaveValue('1'); // the line and the stepper agree
  const writes = await page.evaluate(() => Reflect.get(window, '__writes') as string[]);
  const order = ['Number of nights: 3', 'Number of nights: 2', 'Number of nights: 1'];
  expect(writes.length, 'at least the first and the last line').toBeGreaterThanOrEqual(2);
  expect(writes.every((w) => order.includes(w)), 'only the stepper\'s own lines').toBe(true);
  expect(writes.map((w) => order.indexOf(w)), 'in the order of the presses, none twice').toEqual([...new Set(writes.map((w) => order.indexOf(w)))].sort((a, b) => a - b));
  expect(writes.at(0), 'the first press after a quiet gap is written at once').toBe('Number of nights: 3');
});
