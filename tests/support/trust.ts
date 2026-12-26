/**
 * "Ask someone I trust" on the real hotel (docs/flow.md S-53, docs/accessibility.md §5.20 and §5.21), for tests/e2e/states.spec.ts and
 * tests/e2e/george-persona.spec.ts (T-206, T-214, T-237, T-208; b6b, written 2026-12-25, not run).
 *   stubShare            a stand-in share sheet and clipboard that record what they are given (a real sheet cannot be driven)
 *   expectHelpFooter     the Help group is on the screen once, holds the button, and comes after every control the plan drew (WCAG 3.2.6)
 *   askOnEveryReviewPart press the button on each part of the review, from the first part to the one with Book, and keep what was shared
 *   linesNotOnScreen     the summary names only what the screen says (a "term: value" line whose halves are not on it)
 */
import { expect } from '@playwright/test';
import type { Page } from '@playwright/test';
import { BUTTON, surface } from './gate';

export const ASK = 'Ask someone I trust';
export const AREA = 'A summary you can send to someone you trust'; // packages/core/src/copy/en.json trust.area
export const INTRO = /^I would like your help with this:/; // trust.intro
/** What must never reach the summary: the guest's typed words (tests/support/hotel.ts GUEST) and anything that names the look (R6). */
export const PERSONAL = /Asha|Verma|asha@example\.com/;
export const PRESET = /preset|large-simple|one-step|\blean\b/i;

/** Before the page loads: `navigator.share` records each text (`works`) or is absent (`missing`); the clipboard records what it is given. */
export async function stubShare(page: Page, sheet: 'works' | 'missing'): Promise<void> {
  await page.addInitScript((how) => {
    const shared: string[] = [];
    const copied: string[] = [];
    Reflect.set(window, '__shared', shared);
    Reflect.set(window, '__copied', copied);
    Object.defineProperty(navigator, 'share', { value: how === 'missing' ? undefined : async (data: ShareData) => void shared.push(String(data.text)), configurable: true });
    Object.defineProperty(navigator, 'clipboard', { value: { writeText: async (text: string) => void copied.push(text) }, configurable: true });
  }, sheet);
}
export const sharedTexts = (page: Page): Promise<string[]> => page.evaluate(() => Reflect.get(window, '__shared') as string[]);
export const copiedTexts = (page: Page): Promise<string[]> => page.evaluate(() => Reflect.get(window, '__copied') as string[]);

/** WCAG 3.2.6: one Help group, last on the screen, holding the button. No button, undo or link of the plan follows it. */
export async function expectHelpFooter(page: Page): Promise<void> {
  const screen = surface(page);
  const help = screen.getByRole('group', { name: 'Help' });
  await expect(help, 'one Help group on the screen').toHaveCount(1);
  await expect(help.getByRole('button', { name: ASK })).toBeVisible();
  const after = await screen.evaluate((root) => {
    const group = root.querySelector('ss-help');
    if (group === null) return ['no ss-help'];
    return Array.from(root.querySelectorAll('ss-button, ss-undo'))
      .filter((el) => !group.contains(el) && (group.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0)
      .map((el) => el.tagName.toLowerCase());
  });
  expect(after, 'a control of the screen comes after the Help group').toEqual([]);
}

/** The "Part n/m" mark of the screen shown, '' when the step is not split. */
export const partOf = (page: Page): Promise<string> =>
  surface(page).evaluate((root) => (root.matches('[data-ss-page]') ? root : root.querySelector('[data-ss-page]'))?.getAttribute('data-ss-page') ?? '');

export interface ReviewPart {
  readonly h1: string;
  readonly screen: string;
  readonly summary: string;
}

/**
 * From the first review part, press "Ask someone I trust" on each part (Next in between) until the part with Book, and return the
 * screen text and the text shared on each. The share sheet is the stand-in of `stubShare(page, 'works')`. Nothing is booked.
 */
export async function askOnEveryReviewPart(page: Page): Promise<ReviewPart[]> {
  const parts: ReviewPart[] = [];
  const screen = surface(page);
  for (let guard = 0; guard < 8; guard += 1) {
    await expectHelpFooter(page);
    const at = await partOf(page);
    await screen.getByRole('button', { name: ASK }).click();
    await expect.poll(async () => (await sharedTexts(page)).length, { message: 'the share sheet was offered the summary' }).toBe(parts.length + 1);
    const summary = (await sharedTexts(page)).at(-1) ?? '';
    parts.push({ h1: (await screen.getByRole('heading', { level: 1 }).first().innerText()).trim(), screen: await screen.innerText(), summary });
    if ((await screen.getByRole('button', { name: BUTTON.book }).count()) > 0) return parts;
    await screen.getByRole('button', { name: BUTTON.primary }).click();
    await expect.poll(() => partOf(page), { message: 'the next part of the review' }).not.toBe(at);
  }
  throw new Error('the review has no Book button after 8 parts');
}

/** The lines after the intro and the heading are "term: value" in the screen's own words: each half must be on the screen. */
export function linesNotOnScreen(summary: string, screen: string): string[] {
  return summary
    .split('\n')
    .slice(2)
    .filter((line) => line.split(': ').some((half) => half.trim() !== '' && !screen.includes(half.trim())));
}
