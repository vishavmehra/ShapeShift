/**
 * Driving the hotel in Site mode while VoiceOver listens. The page is driven by Playwright (the same steps as
 * tests/support/gate.ts, which these reuse); VoiceOver only listens and is walked with VO+Right where a spec
 * says so. Every step that changes the screen is wrapped in `hear`, so the spoken log belongs to that step.
 */
import { expect } from '@playwright/test';
import type { Page } from '@playwright/test';
import { expectFocusOnScreenHeading } from '../../support/focus';
import { BUTTON, chooserButton, fillVisible, START_PATH, TITLE } from '../../support/gate';
import type { Mode } from '../../support/gate';
import { TODAY } from '../../support/hotel';
import { glossaryName } from './copy';
import { escapeRe, hear } from './speech';
import type { VoiceOver } from './vo';

/** The two modes the screen-reader checks cover (one-step is the same code with one question per screen). */
export const SR_MODES = ['lean', 'large-simple'] as const satisfies readonly Mode[];

/** One screen change: the new h1, what VoiceOver said because of it, and any text a live region held afterwards. */
export interface Heard {
  readonly title: string;
  readonly phrases: string[];
  readonly live: string[];
}

const heading = (page: Page) => page.getByRole('heading', { level: 1 });
export const titleOf = async (page: Page): Promise<string> => ((await heading(page).first().textContent()) ?? '').trim();
const partOf = async (page: Page): Promise<string> => {
  const part = page.getByText(/^Part \d+ of \d+$/);
  return (await part.count()) > 0 ? ((await part.first().textContent()) ?? '').trim() : '';
};
const keyOf = async (page: Page): Promise<string> => `${await titleOf(page)}|${await partOf(page)}`;

/**
 * Today pinned (the clock still runs, so page.clock can move it), the hotel open, VoiceOver in the page, and
 * the mode chosen. Returns the first shaped screen and what VoiceOver said when it arrived.
 */
export async function openShaped(page: Page, vo: VoiceOver, mode: Mode): Promise<Heard> {
  await page.clock.install({ time: new Date(TODAY) });
  await page.goto(START_PATH, { waitUntil: 'networkidle' });
  await vo.navigateToWebContent();
  const phrases = await hear(vo, async () => {
    await chooserButton(page, mode).click();
    await expect(heading(page)).toBeVisible();
    await expectFocusOnScreenHeading(page);
  });
  return { title: await titleOf(page), phrases, live: await liveText(page) };
}

/**
 * Answer what this screen asks, press its one forward button, and report the next screen. The room list is a
 * radio group with Continue (or, in an earlier build, one "Choose <room>" button per room): the Garden room is taken.
 */
export async function nextScreen(page: Page, vo: VoiceOver): Promise<Heard> {
  const before = await keyOf(page);
  const garden = new RegExp(`^${escapeRe(glossaryName('garden'))}`);
  let forward = page.getByRole('button', { name: BUTTON.primary });
  if (TITLE.rooms.test(await titleOf(page))) {
    const choose = page.getByRole('button', { name: BUTTON.choose });
    if ((await choose.count()) > 0) forward = choose;
    else await page.getByRole('radio', { name: garden }).check();
  } else await fillVisible(page);
  const phrases = await hear(vo, async () => {
    await forward.click();
    await expect.poll(() => keyOf(page), { message: `the screen "${before}" never moved on` }).not.toBe(before);
    await expectFocusOnScreenHeading(page);
  });
  return { title: await titleOf(page), phrases, live: await liveText(page) };
}

/** Walk the screens from the current one until the h1 matches `until` (not pressing anything on that screen). */
export async function walkTo(page: Page, vo: VoiceOver, first: Heard, until: RegExp): Promise<Heard[]> {
  const screens = [first];
  for (let guard = 0; guard < 20 && !until.test(screens.at(-1)?.title ?? ''); guard += 1) screens.push(await nextScreen(page, vo));
  return screens;
}

/**
 * Text of every live region of the shaped surface and its alert (an alert, a status, anything aria-live): none may
 * speak on a screen change. Only the shaped root and the alert region are looked at: the page's own hidden content and
 * the reference runtime's chat UI (R1, not ours to change) are not part of what this surface says.
 */
export const liveText = (page: Page): Promise<string[]> =>
  page.evaluate(() =>
    [...document.querySelectorAll('[data-ss-alert], #ss-root :is([role="alert"], [role="status"], [aria-live]:not([aria-live="off"]), ss-status)')]
      .map((el) => (el.textContent ?? '').trim())
      .filter((text) => text !== ''),
  );
