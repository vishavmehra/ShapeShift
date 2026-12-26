/**
 * T-483 (docs/testing.md §8.5 item 1, D-53): ss-status is a live region that announces on insert and on update.
 * A script cannot hear an announcement, so this proves the three things a screen reader needs from the page:
 *   - the region is in the tree, empty, BEFORE any text (a region that arrives holding text is not announced by most readers)
 *   - the text is written after the browser has drawn the region (two frames: D-53), once
 *   - an update is a change of text inside the SAME region element, never a new region (a new element is not announced)
 * It is a role=status region (implicit aria-live=polite, aria-atomic=true) that is never display:none or aria-hidden.
 * Whether NVDA, VoiceOver and TalkBack then speak it is VERIFY IN SCREEN READER (item 1; the two-frame delay is item 14).
 */
import { expect, test } from '@playwright/test';
import type { Page, TestInfo } from '@playwright/test';
import { fixtureUrl } from '../../packages/core/test/catalog/harness';

interface Write {
  readonly frame: number;
  readonly text: string;
  readonly sameRegion: boolean;
}

/** Opens the fixture with a recorder that logs, per mutation of a status region: the frame count and the text it then holds. */
async function openRecording(page: Page, testInfo: TestInfo): Promise<void> {
  await page.goto(fixtureUrl(testInfo));
  await page.evaluate(() => {
    const log: { frame: number; text: string; sameRegion: boolean }[] = [];
    let frame = 0;
    let first: Element | null = null;
    const tick = (): void => { frame += 1; requestAnimationFrame(tick); };
    requestAnimationFrame(tick);
    new MutationObserver(() => {
      const region = document.querySelector('ss-status [role="status"]');
      if (region === null) return;
      first ??= region;
      const last = log.at(-1);
      const text = region.textContent ?? '';
      if (last === undefined || last.text !== text) log.push({ frame, text, sameRegion: region === first });
    }).observe(document.getElementById('ss-fixture-root') as HTMLElement, { subtree: true, childList: true, characterData: true });
    Reflect.set(window, 'writes', log);
    Reflect.set(window, 'frameNow', () => frame);
    document.documentElement.setAttribute('data-ss-mode', 'lean');
  });
}
const writes = (page: Page): Promise<Write[]> => page.evaluate(() => Reflect.get(window, 'writes') as Write[]);
const frameNow = (page: Page): Promise<number> => page.evaluate(() => (Reflect.get(window, 'frameNow') as () => number)());

test('insert: the region arrives in the tree empty, and the message is written once, after two frames', async ({ page }, testInfo) => {
  await openRecording(page, testInfo);
  const insertedAt = await page.evaluate(() => {
    const at = (Reflect.get(window, 'frameNow') as () => number)();
    window.ssFixture.mount([{ tag: 'ss-status', attrs: { message: 'Garden room chosen' } }]);
    return at;
  });
  await expect(page.getByRole('status')).toHaveText('Garden room chosen');
  const log = await writes(page);
  expect(log.map((w) => w.text), 'empty first, then the one message').toEqual(['', 'Garden room chosen']);
  expect(log[1]!.frame - insertedAt, 'the text follows the draw of the region by at least two frames').toBeGreaterThanOrEqual(2);
  expect(log.every((w) => w.sameRegion)).toBe(true);
});

test('update: new text goes into the same region element, rapid updates collapse to the newest, the same text is not written twice', async ({ page }, testInfo) => {
  await openRecording(page, testInfo);
  await page.evaluate(() => window.ssFixture.mount([{ tag: 'ss-status', attrs: { message: 'One' } }]));
  await expect(page.getByRole('status')).toHaveText('One');
  await page.evaluate(() => {
    const el = document.querySelector('ss-status') as HTMLElement & { message: string };
    el.message = 'Two';
    el.message = 'Three';
    el.message = 'Four';
  });
  await expect(page.getByRole('status')).toHaveText('Four', { timeout: 5_000 });
  const settled = (await writes(page)).length;
  await page.evaluate(() => { (document.querySelector('ss-status') as HTMLElement & { message: string }).message = 'Four'; });
  await page.waitForTimeout(600);
  const log = await writes(page);
  expect(log.length, 'the same text again touches nothing').toBe(settled);
  expect(log.map((w) => w.text).slice(-1)).toEqual(['Four']);
  expect(log.every((w) => w.sameRegion), 'one region element for the whole life of the component').toBe(true);
  expect(log.map((w) => w.text), 'the value in the middle of a burst is folded away (the first goes at once, the last after the gap)').not.toContain('Three');
});

test('the region is a polite status in the tree: role=status, no aria-live override, not hidden, one per component, clear() empties it', async ({ page }, testInfo) => {
  await openRecording(page, testInfo);
  await page.evaluate(() => window.ssFixture.mount([{ tag: 'ss-heading', attrs: { level: '1', text: 'Your stay' } }, { tag: 'ss-status', attrs: { message: 'Saved' } }]));
  await expect(page.getByRole('status')).toHaveText('Saved');
  const region = page.locator('ss-status [role="status"]');
  await expect(region).toHaveCount(1);
  expect(await region.evaluate((el) => ({
    live: el.getAttribute('aria-live'), atomic: el.getAttribute('aria-atomic'), display: getComputedStyle(el).display, visibility: getComputedStyle(el).visibility,
    hidden: !!el.closest('[hidden], [aria-hidden="true"], [inert]'),
  }))).toEqual({ live: null, atomic: null, display: expect.not.stringMatching(/^none$/) as unknown as string, visibility: 'visible', hidden: false });
  await expect(page.locator('ss-status')).toMatchAriaSnapshot('- status: Saved');
  await page.evaluate(() => (document.querySelector('ss-status') as HTMLElement & { clear(): void }).clear());
  await expect(page.getByRole('status')).toHaveText('');
  await expect(page.getByRole('status')).toHaveCount(1); // emptied, not removed: the next message is an update, not an insert
  expect(await frameNow(page)).toBeGreaterThan(0);
});
