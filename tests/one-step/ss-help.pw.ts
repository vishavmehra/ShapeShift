/**
 * ss-help with ss-trust: the Help footer with "Ask someone I trust" (A-083, WCAG 3.2.6, flow.md S-53). axe in every
 * mode and theme (also with the copy fallback open), the accessibility tree, the keyboard path, and the three share
 * outcomes: the share sheet takes the text, the visitor closes it, or the device has none (a text box and Copy).
 * The share sheet and the clipboard are stubbed in the page: a real one cannot be driven from a test.
 */
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import type { FixtureSpec } from '../../packages/core/test/catalog/fixture/entry';
import { axeMatrix, openFixture, reflowMatrix } from '../../packages/core/test/catalog/harness';
import type { AfterMount } from '../../packages/core/test/catalog/harness';

const SUMMARY = 'I would like your help with this:\nCheck everything\nRoom: Garden room\nTotal: ₹9,000';
const SPECS: readonly FixtureSpec[] = [
  { tag: 'ss-heading', attrs: { level: '1', text: 'Check everything' } },
  { tag: 'p', text: 'Room: Garden room' },
  {
    tag: 'ss-help',
    attrs: { label: 'Help', text: 'Not sure? Ask someone you trust.' },
    children: [
      {
        tag: 'ss-trust',
        attrs: { label: 'Ask someone I trust', 'copy-label': 'Copy', 'area-label': 'A summary you can send to someone you trust', copied: 'Copied.' },
        props: { summary: SUMMARY },
      },
    ],
  },
];

type Share = 'works' | 'cancelled' | 'missing';

/** Replaces navigator.share (and the clipboard) with stand-ins that record what they were given. */
async function stub(page: Page, share: Share): Promise<void> {
  await page.evaluate((how) => {
    const log: string[] = [];
    Reflect.set(window, 'shared', log);
    const value =
      how === 'missing'
        ? undefined
        : async (data: ShareData) => {
            log.push(String(data.text));
            if (how === 'cancelled') throw new DOMException('closed', 'AbortError');
          };
    Object.defineProperty(navigator, 'share', { value, configurable: true });
    Object.defineProperty(navigator, 'clipboard', { value: { writeText: async (t: string) => void log.push(`copied:${t}`) }, configurable: true });
    window.ssFixture.listen('ss-trust-copied');
  }, share);
}
const shared = (page: Page): Promise<string[]> => page.evaluate(() => Reflect.get(window, 'shared') as string[]);

const fallbackOpen: AfterMount = async (page) => {
  await stub(page, 'missing');
  await page.getByRole('button', { name: 'Ask someone I trust' }).click();
  await expect(page.getByRole('textbox')).toBeVisible();
};

axeMatrix(SPECS, undefined, 'closed');
axeMatrix(SPECS, fallbackOpen, 'text box open');
reflowMatrix(SPECS, fallbackOpen, 'text box open');

test('accessibility tree: a group named Help holding the sentence and the button', async ({ page }, testInfo) => {
  await openFixture(page, testInfo, { mode: 'lean', theme: 'light', specs: SPECS });
  await expect(page.locator('ss-help')).toMatchAriaSnapshot(`
    - group "Help":
      - paragraph: Not sure? Ask someone you trust.
      - button "Ask someone I trust"
  `);
});

test('share sheet available: it is given the summary text and nothing else, and no text box appears', async ({ page }, testInfo) => {
  await openFixture(page, testInfo, { mode: 'one-step', theme: 'light', specs: SPECS });
  await stub(page, 'works');
  await page.getByRole('button', { name: 'Ask someone I trust' }).click();
  await expect.poll(() => shared(page)).toEqual([SUMMARY]);
  await expect(page.getByRole('textbox')).toBeHidden();
});

test('the visitor closes the share sheet: nothing is sent, nothing is shown, focus stays on the button', async ({ page }, testInfo) => {
  await openFixture(page, testInfo, { mode: 'lean', theme: 'light', specs: SPECS });
  await stub(page, 'cancelled');
  const button = page.getByRole('button', { name: 'Ask someone I trust' });
  await button.click();
  await expect.poll(() => shared(page)).toEqual([SUMMARY]); // the sheet was offered the text once; the visitor chose not to send
  await expect(page.getByRole('textbox')).toBeHidden();
  await expect(button).toBeFocused();
});

// T-206 (b6b, written 2026-12-25, not run): a second press while the sheet is open must not call share() again (the browser rejects a
// second call) and must not open the fallback text under the sheet. The stand-in sheet stays open until the test closes it.
test('a second press while the share sheet is open does nothing: one share call, no text box', async ({ page }, testInfo) => {
  await openFixture(page, testInfo, { mode: 'one-step', theme: 'light', specs: SPECS });
  await page.evaluate(() => {
    const log: string[] = [];
    Reflect.set(window, 'shared', log);
    let close: () => void = () => undefined;
    Reflect.set(window, 'closeSheet', () => close());
    Object.defineProperty(navigator, 'share', {
      value: (data: ShareData) => {
        log.push(String(data.text));
        return new Promise<void>((resolve) => (close = resolve));
      },
      configurable: true,
    });
  });
  const button = page.getByRole('button', { name: 'Ask someone I trust' });
  await button.click();
  await button.click();
  await button.click();
  await expect.poll(() => shared(page)).toEqual([SUMMARY]); // one call, however many presses
  await expect(page.getByRole('textbox')).toBeHidden();
  await page.evaluate(() => (Reflect.get(window, 'closeSheet') as () => void)()); // the visitor sends it, and the sheet closes
  await button.click(); // a sheet that is closed can be opened again
  await expect.poll(() => shared(page)).toEqual([SUMMARY, SUMMARY]);
});

test('no share sheet: the same text is in a labelled read-only box that has focus, and Copy copies it', async ({ page }, testInfo) => {
  await openFixture(page, testInfo, { mode: 'lean', theme: 'light', specs: SPECS });
  await stub(page, 'missing');
  await page.getByRole('button', { name: 'Ask someone I trust' }).click();
  const box = page.getByRole('textbox', { name: 'A summary you can send to someone you trust' });
  await expect(box).toBeFocused();
  await expect(box).toHaveValue(SUMMARY);
  expect(await box.evaluate((el) => (el as HTMLTextAreaElement).readOnly)).toBe(true);
  await page.getByRole('button', { name: 'Copy' }).click();
  await expect.poll(() => shared(page)).toEqual([`copied:${SUMMARY}`]);
  await expect(page.getByText('Copied.')).toBeVisible();
  expect(await page.evaluate(() => window.ssFixture.events)).toEqual(['ss-trust-copied:{"text":"Copied."}']);
});

test('keyboard: Tab reaches the button, Enter opens the box, Tab reaches Copy, Enter copies', async ({ page }, testInfo) => {
  await openFixture(page, testInfo, { mode: 'lean', theme: 'light', specs: SPECS });
  await stub(page, 'missing');
  await page.keyboard.press('Tab');
  await expect(page.getByRole('button', { name: 'Ask someone I trust' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('textbox')).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(page.getByRole('button', { name: 'Copy' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect.poll(() => shared(page)).toEqual([`copied:${SUMMARY}`]);
});

test('Help is the last thing on the screen, so it is in the same place on every screen (3.2.6)', async ({ page }, testInfo) => {
  await openFixture(page, testInfo, { mode: 'lean', theme: 'light', specs: SPECS });
  const last = await page.locator('#ss-fixture-root').evaluate((root) => root.lastElementChild?.tagName.toLowerCase());
  expect(last).toBe('ss-help');
});
