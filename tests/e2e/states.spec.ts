/**
 * Every state of the finished product can be reached on the hotel (docs/design-doc.md §18, docs/testing.md §6.1 `states.spec.ts`). One test
 * per state, Chromium only. A state that is built is reached and its rule asserted (plain words, focus, a next step); a state that is not
 * built is `fixme` with the exact reason, so the list stays honest. The detailed behaviour of a state has its own spec: this file only
 * shows that the state is there, in the booking the visitor really makes.
 *   Error, Unknown outcome   tests/fault fx02, fx01, fx03 and tests/e2e/gate-reconcile.spec.ts
 *   Time limit               tests/e2e/hold-watch.spec.ts
 *   Slow                     tests/fault/slow-notice.spec.ts (the fault suite moves the clock; this file checks that proof is still there)
 *   Preferences, Shared computer   the hotel's header strip (My settings, "Don't remember on this device"); the steps themselves are tests/e2e/settings.spec.ts
 */
import { existsSync, readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { expectAxeClean, expectAxeCleanWithin } from '../support/a11y';
import { expectFocusOnScreenHeading } from '../support/focus';
import { injectFaults } from '../fault/support/inject';
import { COPY } from '../fault/support/copy';
import { expectFocusKept, statusOf } from '../fault/support/hotel-flow';
import { STORE_KEY } from '../support/reconcile';
import { choose, controllerState, launcher, onboarding, openHotel, openSettings, personaliseAs, profileDbExists, shapedScreenUp, strip, toSummary } from '../support/personalise';
import { answerDialog, BUTTON, bookNow, CHECKING, driveTo, fillVisible, loseTheAnswer, MODES, openInMode, QUOTE, storeCounts, surface, TITLE, watchModel } from '../support/gate';
import { GUEST } from '../support/hotel';
import { AREA, ASK, askOnEveryReviewPart, copiedTexts, expectHelpFooter, INTRO, linesNotOnScreen, PERSONAL, PRESET, sharedTexts, stubShare } from '../support/trust';

test.skip(({ browserName }) => browserName !== 'chromium', 'states are checked in one engine; the engines are covered by the gate');
test.describe.configure({ timeout: 90_000 });

const FULL_DAY = '2027-03-20'; // sites/hotel/data/hotel.json fullDates: no room is free on 20 and 21 March 2027

test('Error: a plain sentence and a next step, focus kept, never colour alone', async ({ page }) => {
  await watchModel(page);
  await injectFaults(page, { quote_stay: { before: 'throw', message: 'simulated: 503' } });
  await openInMode(page, 'large-simple');
  await driveTo(page, 'hold');
  await surface(page).getByRole('button', { name: BUTTON.hold }).click();
  await answerDialog(page, BUTTON.yes);
  await expect(statusOf(page), 'the message is words, in a status region').toHaveText(COPY.failed);
  await expectFocusKept(page);
  await expect(surface(page).getByRole('button'), 'a next step is offered').not.toHaveCount(0);
  await expectAxeClean(page, 'state: error');
  expect(await storeCounts(page)).toEqual({ holds: 1, bookings: 0 });
});

/** From the first shaped screen to the empty screen: answer the questions with the full day until the answer comes. Returns once the empty heading is up. */
async function toEmptyScreen(page: Page): Promise<void> {
  const screen = surface(page);
  const heading = screen.getByRole('heading', { level: 1 });
  for (let step = 0; step < 6; step += 1) { // the questions are one page or several, depending on the design: answer by controls until the answer comes
    if (/^(0 free rooms|No rooms are free)$/.test((await heading.first().textContent()) ?? '')) break;
    const before = (await heading.first().textContent()) ?? '';
    await fillVisible(page, FULL_DAY);
    await screen.getByRole('button', { name: COPY.primary }).click();
    await expect(heading.first(), 'the next screen').not.toHaveText(before, { timeout: 15_000 });
  }
  await expect(heading).toHaveText(/^(0 free rooms|No rooms are free)$/);
}

test('Empty: a day with no free room says so, keeps focus on the heading and offers a way out', async ({ page }) => {
  await openInMode(page, 'large-simple'); // lean asks for a room before it searches, so the empty answer comes in the other two modes
  const screen = surface(page);
  await toEmptyScreen(page);
  await expectFocusOnScreenHeading(page);
  await expect(screen.getByRole('button', { name: BUTTON.back }), 'a way back to change the answer').toBeVisible();
  await expect(screen.getByRole('radio', { name: BUTTON.room }).or(screen.getByRole('button', { name: BUTTON.choose })), 'no room is offered that is not free').toHaveCount(0);
  await expectAxeClean(page, 'state: empty');
});

test('Empty: the nearest free days are offered as one-tap choices (design-doc §18; WCAG 3.3.3 Error Suggestion)', async ({ page }) => {
  const model = await watchModel(page);
  await openInMode(page, 'large-simple');
  await toEmptyScreen(page);
  const screen = surface(page);
  // 20 and 21 March are full. The stay is two nights, so a start on 19 March would sleep through the full night of the 20th and is not offered:
  // the nearest start before is 18 March (nights of the 18th and 19th), the nearest after 22 March (hotel backend nearestFreeDates, isFree over every night).
  const days = screen.getByRole('button', { name: /^Show rooms from / });
  await expect(days, 'the nearest free start before and after').toHaveCount(2);
  await expect(days.nth(0)).toContainText('18 March');
  await expect(days.nth(1)).toContainText('22 March');
  await expectFocusOnScreenHeading(page);
  await expectAxeClean(page, 'state: empty with the nearest days');
  // One tap: no screen between, the room list for that day, no model call, focus on the new heading.
  await days.nth(1).click();
  const heading = screen.getByRole('heading', { level: 1 });
  await expect(heading, 'the room list for the new day, not the empty screen again').toHaveText(/^[1-9]\d* (free rooms?|rooms? (is|are) free)$/, { timeout: 15_000 });
  await expect(heading).toHaveText(TITLE.rooms);
  await expect(screen.getByRole('button', { name: BUTTON.choose }).first(), 'a room can be chosen').toBeVisible();
  await expect(days, 'the empty screen is gone').toHaveCount(0);
  await expectFocusOnScreenHeading(page);
  expect(model.calls(), 'a tap asks no model').toBe(0);
  // VERIFY IN BROWSER: the digit keys on the empty screen (the rooms list has its own, tests/e2e/focus.spec.ts); nights and guests stay as answered (the review shows the new day).
});

/** The lean room step, held: the details are asked on the same screen, under the hold's end time (D-156). */
async function heldRoom(page: Page): Promise<void> {
  await watchModel(page);
  await openInMode(page, 'lean');
  await driveTo(page, 'hold');
  await surface(page).getByRole('button', { name: BUTTON.hold }).click();
  await answerDialog(page, BUTTON.yes);
  await expect(surface(page).getByRole('button', { name: COPY.moreTime })).toBeVisible();
}

test('Time limit: a held room says until when, and offers More time', async ({ page }) => {
  await heldRoom(page);
  await expect(surface(page).getByText(/held until/i)).toBeVisible();
  await expectAxeClean(page, 'state: time limit');
});

test('More details: the count of hidden details, one step to show them', async ({ page }) => {
  await heldRoom(page);
  const more = surface(page).getByRole('group').filter({ hasText: /^\d+ more details/ }); // the <details>: a group, named by its summary text
  await expect(more).toBeVisible();
  await expect(more, 'closed until asked').not.toHaveAttribute('open', '');
  await more.getByText(/^\d+ more details$/).first().click();
  await expect(more, 'one press shows them').toHaveAttribute('open', '');
});

test('Help: the link is in the same place on every screen', async ({ page }) => {
  await watchModel(page);
  await openInMode(page, 'lean');
  const help = page.getByRole('link', { name: 'Help', exact: true });
  const first = await help.boundingBox();
  await driveTo(page, 'hold');
  const second = await help.boundingBox();
  expect(first, 'Help on the first screen').not.toBeNull();
  expect(second, 'Help on the room screen').toEqual(first);
});

test('Show original: the normal pages are one link away on every shaped screen', async ({ page }) => {
  await watchModel(page);
  await openInMode(page, 'lean');
  await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Rooms', exact: true }).click();
  await expect(page).toHaveURL(/\/rooms\.html$/);
  await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible();
  await expect(page.locator('#ss-root'), 'the shaped surface is not on the original page').toHaveCount(0);
});

test('Layout stability: the same step in the same mode lays out the same way, twice', async ({ page }) => {
  const layouts: string[] = [];
  for (let visit = 0; visit < 2; visit += 1) {
    await openInMode(page, 'lean');
    layouts.push(await surface(page).evaluate((root) => JSON.stringify([...root.querySelectorAll('h1, input, select, button, a')].map((el) => {
      const box = el.getBoundingClientRect();
      return [el.tagName, el.textContent?.trim().slice(0, 40), Math.round(box.x), Math.round(box.y), Math.round(box.width), Math.round(box.height)];
    }))));
  }
  expect(layouts[1]).toBe(layouts[0]);
});

test('Unknown outcome: the answer is lost, the page says it is checking and never offers "try again"', async ({ page }) => {
  await watchModel(page);
  await loseTheAnswer(page, 'committed');
  await openInMode(page, 'lean');
  await driveTo(page, 'book');
  await bookNow(page);
  await answerDialog(page, BUTTON.yes);
  await expect(surface(page).getByText(CHECKING)).toBeVisible();
  await expect(surface(page).getByRole('button', { name: /try again|book again/i }), 'a retry offered while the outcome is unknown').toHaveCount(0);
  await expect(surface(page).getByText(COPY.reference)).toBeVisible({ timeout: 20_000 }); // the check finds the booking (S-13)
  expect(await storeCounts(page)).toEqual({ holds: 1, bookings: 1 });
});

// T-205 (B6, written 2026-12-25, not run): the probe of 2026-12-22 pressed Undo and saw nothing change because it never answered the
// runtime's dialog. Undo is a write like any other (R3): it opens the dialog, and only its "Release the room" takes the hold back.
test('Undo: a held room is released with one tap and the runtime dialog, and the Undo button goes away', async ({ page }) => {
  await heldRoom(page);
  const screen = surface(page);
  expect((await storeCounts(page)).holds, 'a room is held before Undo').toBe(1);
  await screen.getByRole('button', { name: 'Undo' }).click();
  await answerDialog(page, /^Release the room$/); // sites/hotel/copy/en.json confirm.release_hold.accept
  // The hotel keeps a released hold in its store with state "released" (backend/hotel-backend.js release_hold), so count holds still in force.
  const heldNow = (): Promise<number> =>
    page.evaluate((key) => Object.values((JSON.parse(localStorage.getItem(key) ?? '{"holds":{}}') as { holds: Record<string, { state?: string }> }).holds).filter((h) => h.state === 'held').length, STORE_KEY);
  await expect.poll(heldNow, { timeout: 20_000 }).toBe(0);
  await expect(screen.getByRole('button', { name: 'Undo' }), 'Undo is offered only while there is something to undo').toHaveCount(0);
  await expectAxeClean(page, 'state: undo');
});

test('Ask someone I trust: a plain summary of the screen goes to the share sheet, never what was typed', async ({ page }) => {
  await page.addInitScript(() => {
    const shared: unknown[] = ((window as unknown as { __shared: unknown[] }).__shared = []);
    Object.defineProperty(navigator, 'share', { value: async (data: unknown) => void shared.push(data), configurable: true });
    Object.defineProperty(navigator, 'canShare', { value: () => true, configurable: true });
  });
  await heldRoom(page);
  const screen = surface(page);
  await screen.getByRole('textbox', { name: /full name/i }).fill('Asha Verma');
  await screen.getByRole('textbox', { name: /email/i }).fill('asha@example.com');
  await screen.getByRole('button', { name: 'Ask someone I trust' }).click();
  await expect.poll(() => page.evaluate(() => (window as unknown as { __shared: unknown[] }).__shared.length)).toBe(1);
  const sent = JSON.stringify(await page.evaluate(() => (window as unknown as { __shared: unknown[] }).__shared));
  expect(sent, 'the summary names the screen').toContain('Your room');
  expect(sent, 'what was typed is not in it (R6)').not.toMatch(/Asha|Verma|asha@example\.com/);
  await expectFocusKept(page);
  await expectAxeClean(page, 'state: ask someone I trust');
});

// T-206, T-214, T-237 (b6b, written 2026-12-25, not run): the S-53 contract on the review and in every mode. The test above is the lean room screen.
// Here: the Help footer with the button on each screen the walk stops at, then the button on every part of the review (the review is split in
// large-simple and one-step), where each summary holds the screen's heading, then only words the review says (from any part it holds every non-personal group of the step, flow.md S-53 "As built", T-237), and nothing typed or chosen about the look.
for (const mode of MODES) {
  test(`Ask someone I trust (${mode}): in the Help footer, and on each part of the review the summary is the review's words and nothing typed`, async ({ page }) => {
    test.slow();
    await stubShare(page, 'works');
    const model = await watchModel(page);
    await openInMode(page, mode);
    await expectHelpFooter(page);
    // lean asks for the details on the room screen, so its "details" stop would run on to the booking: the walk skips it there.
    const phases = mode === 'lean' ? (['hold', 'review'] as const) : (['hold', 'details', 'review'] as const);
    for (const [i, phase] of phases.entries()) {
      await driveTo(page, phase, i > 0 && mode === 'lean'); // lean's room is one screen: the second walk starts on it, focus on the radio the walk picked
      await expectHelpFooter(page);
    }
    const parts = await askOnEveryReviewPart(page);
    const review = parts.map((p) => p.screen).join('\n'); // a split review is one group per part; a summary holds every non-personal group of it
    for (const part of parts) {
      const [intro = '', heading = ''] = part.summary.split('\n');
      expect(intro, 'the summary opens with the plain request').toMatch(INTRO);
      expect(heading, 'then the screen\'s own heading').toBe(part.h1);
      expect(linesNotOnScreen(part.summary, review), 'a line the review does not say').toEqual([]);
      expect(part.summary, 'nothing the visitor typed (R6)').not.toMatch(PERSONAL);
      expect(part.summary, 'nothing that names the look or the preset (R6)').not.toMatch(PRESET);
    }
    expect(review, 'the name and email are on the review itself, so the check above is not empty').toContain(GUEST.name);
    expect(await storeCounts(page), 'asking books nothing').toEqual({ holds: 1, bookings: 0 });
    expect(model.calls(), 'no model call (R2)').toBe(0);
    await expectAxeClean(page, `state: ask someone I trust, review (${mode})`);
  });
}

test('Ask someone I trust (one-step review, no share sheet): the summary is in a read-only box with focus, Copy says "Copied" once, nothing is booked', async ({ page }) => {
  test.slow();
  await stubShare(page, 'missing');
  await openInMode(page, 'one-step');
  await driveTo(page, 'review');
  const screen = surface(page);
  await screen.getByRole('button', { name: ASK }).click();
  const box = screen.getByRole('textbox', { name: AREA });
  await expect(box).toBeFocused();
  await expect(box).toHaveJSProperty('readOnly', true);
  const text = await box.inputValue();
  expect(text.split('\n')[0], 'the plain request first').toMatch(INTRO);
  expect(text, 'nothing the visitor typed (R6)').not.toMatch(PERSONAL);
  await page.keyboard.press('Tab');
  await expect(screen.getByRole('button', { name: 'Copy' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect.poll(() => copiedTexts(page)).toEqual([text]);
  await expect(screen.getByRole('status').filter({ hasText: /^Copied/ }), 'said once, in the one live region').toHaveCount(1);
  expect(await sharedTexts(page), 'no share sheet, so nothing was handed to one').toEqual([]);
  expect(await storeCounts(page), 'asking books nothing').toEqual({ holds: 1, bookings: 0 });
  await expectAxeClean(page, 'state: ask someone I trust, text box (one-step review)');
});

// The gap this probe found (b6b, 2026-12-25): the summary is built per page (compile/render/chrome.ts summaryOf reads `plan.nodes`), and a split
// review is one group per page in one-step (packages/core/test/compile/trust-hotel.test.ts: the summary is exactly the page's own non-personal
// lines), so one share holds one group of the review, and the part with Book can hold only the personal guest group, whose lines are left out.
// A trusted person cannot see the whole review in one message. The render half is built (Chrome.summary, proved in packages/core/test/compile/
// trust-hotel.test.ts); the shell half is built (2026-12-26, ports-c: shell/draw-page.ts puts the step's pages in `io.chrome.summary` when the step has
// more than one page; scratchpad/integration/b6b/register.txt R1). Not run yet: the final Playwright pass runs it.
test('Ask someone I trust (one-step): from any part of the review one share holds every non-personal group, so the total is in it',
  async ({ page }) => {
    await stubShare(page, 'works');
    await openInMode(page, 'one-step');
    await driveTo(page, 'review');
    await surface(page).getByRole('button', { name: ASK }).click();
    await expect.poll(async () => (await sharedTexts(page)).length).toBe(1);
    const sent = (await sharedTexts(page))[0] ?? '';
    for (const word of [QUOTE.total, QUOTE.roomCost, QUOTE.cleaningFee]) expect(sent, `the review's ${word}`).toContain(word);
    expect(sent, 'still nothing typed').not.toMatch(PERSONAL);
  });

const repoPath = (file: string): string => decodeURIComponent(new URL(`../../${file}`, import.meta.url).pathname).replace(/^\/([A-Za-z]:)/, '$1');

test('Slow: "Working on it", the slow words at SLOW_NOTICE_MS, the still-working words at STILL_WORKING_MS and the skeleton at SKELETON_AFTER_MS have their own proof in the fault suite', () => {
  const file = 'tests/fault/slow-notice.spec.ts'; // it moves the fake clock, which is the fault suite's way (R3: one try; R2: no model)
  expect(existsSync(repoPath(file)), `${file} exists`).toBe(true);
  const text = readFileSync(repoPath(file), 'utf8');
  for (const phrase of ['Slow:', 'SLOW_NOTICE_MS', 'STILL_WORKING_MS', 'book_room: 1', 'SKELETON_AFTER_MS', 'data-ss-skeleton']) expect(text, `${file} still holds "${phrase}"`).toContain(phrase);
});

test('Preferences: one page with every value, its source, and a Change beside each', async ({ page }) => {
  await watchModel(page);
  await openHotel(page);
  await personaliseAs(page, 'lean');
  const dialog = await openSettings(page);
  await expect(dialog.getByText('This is what this site remembers about how you like it. It stays on this device.')).toBeVisible();
  for (const row of ['How this page looks', 'Language', 'Share my look', 'Remember on this device', 'Last changed']) await expect(dialog.locator('dl'), `the row "${row}"`).toContainText(row);
  await expect(dialog.locator('dl'), 'where a value comes from').toContainText('You chose this.');
  expect(await dialog.getByRole('button', { name: /^Change / }).count(), 'a Change beside the values that can change').toBeGreaterThanOrEqual(3);
  await expectAxeCleanWithin(page, 'ss-preferences', 'state: preferences');
});

test('Shared computer: "Remember on this device" off writes nothing to the device, tells the visitor, and a new visit starts from nothing', async ({ page }) => {
  const model = await watchModel(page);
  await openHotel(page);
  await toSummary(page, 'lean');
  await choose(page, 'Change Remember on this device');
  await expect(onboarding(page).locator('dl')).toContainText('Not kept. Your settings stay only while this page is open.');
  await choose(page, 'Use these settings');
  await shapedScreenUp(page);
  expect(await profileDbExists(page), 'nothing is written to the device').toBe(false);
  await expect(strip(page).getByRole('status')).toHaveText('Your settings are kept only while this page is open.');
  expect(await controllerState(page)).toBe('active');
  await page.reload({ waitUntil: 'networkidle' });
  await expect(launcher(page)).toBeVisible({ timeout: 20_000 }); // nothing was kept: the plain button, no engine yet
  expect(await profileDbExists(page)).toBe(false);
  await launcher(page).click(); // and the press offers the start again, not a saved look
  await expect(onboarding(page).getByRole('heading', { name: 'Which is easier for you?' })).toBeVisible({ timeout: 20_000 });
  expect(await controllerState(page)).toBe('none');
  expect(model.calls(), 'requests to /llm/').toBe(0);
});
