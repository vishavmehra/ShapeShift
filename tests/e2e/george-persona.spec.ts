/**
 * Persona George (T-208; docs/design-doc.md §5 personas and §26 table, A-106; flow.md S-12 and S-53): 77, early dementia. He needs one thing at a
 * time, a sense of where he is, a question that checks he understood before the money moves, and someone to ask. Written by b6b 2026-12-25, not run.
 * The whole hotel booking in one-step mode, touch only, with the model unreachable (R2):
 *   where he is        "Step n of m" in words on every screen that is a step: the same m all the way, n never goes back, none on the result
 *   no surprise        no dialog opens on a screen change; the only dialog is the booking one, after his own press of Book
 *   teach-back         after Book, "How many nights are you booking?" comes first and no dialog is open until it is answered (S-12c)
 *   someone to ask     the Help group with "Ask someone I trust" is on every screen (also the teach-back and the result), last on it; pressed on
 *                      the first question and on the review, it hands the share sheet the plain request and the heading, nothing typed (R6)
 * The three-mode walk of the same button on each review part is in tests/e2e/states.spec.ts; the teach-back's wrong answers are in
 * packages/core/test/flow/teachback.test.ts.
 */
import { expect, test } from '@playwright/test';
import { expectAxeClean } from '../support/a11y';
import { COPY, TITLE } from '../fault/support/copy';
import { answerDialog, counts, driveTo, h1Of, openInMode, screenOf, watchModel } from '../fault/support/hotel-flow';
import { STAY } from '../support/hotel';
import { ASK, expectHelpFooter, INTRO, PERSONAL, PRESET, sharedTexts, stubShare } from '../support/trust';

test.skip(({ browserName }) => browserName !== 'chromium', 'one engine here; the engines are covered by the gate');
test.describe.configure({ timeout: 180_000 });

test('George, one step at a time: progress in words, the teach-back before the dialog, and Ask someone I trust on every screen', async ({ page }) => {
  test.slow();
  await stubShare(page, 'works');
  const model = watchModel(page);
  await openInMode(page, 'one-step');
  const screen = screenOf(page);
  const steps: { n: number; m: number }[] = [];
  let pressed = 0;

  /** The plain request and the screen's heading, nothing typed and nothing that names the look (R6). */
  const expectPlainSummary = async (): Promise<void> => {
    const heading = (await h1Of(page).first().innerText()).trim();
    await screen.getByRole('button', { name: ASK }).click();
    pressed += 1;
    await expect.poll(async () => (await sharedTexts(page)).length, { message: 'the share sheet was offered the summary' }).toBe(pressed);
    const [intro = '', title = ''] = ((await sharedTexts(page)).at(-1) ?? '').split('\n');
    expect(intro, 'the plain request first').toMatch(INTRO);
    expect(title, 'then the heading of the screen he is on').toBe(heading);
    expect((await sharedTexts(page)).at(-1), 'nothing he typed').not.toMatch(PERSONAL);
    expect((await sharedTexts(page)).at(-1), 'nothing about the look').not.toMatch(PRESET);
  };

  const onScreen = async (): Promise<void> => {
    await expectHelpFooter(page);
    await expect(page.getByRole('dialog'), 'no pop-up when a screen changes').toHaveCount(0);
    const title = (await h1Of(page).first().innerText()).trim();
    const line = screen.locator('ss-progress');
    if (TITLE.booked.test(title)) {
      await expect(line, 'the result is not a step').toHaveCount(0);
      return;
    }
    await expect(line, 'where he is, in words').toHaveCount(1);
    const words = /^Step (\d+) of (\d+)$/.exec(((await line.textContent()) ?? '').trim());
    expect(words, 'the words are "Step n of m"').not.toBeNull();
    steps.push({ n: Number(words?.[1]), m: Number(words?.[2]) });
    if (steps.length === 1) await expectPlainSummary(); // someone to ask about the very first question
  };

  await driveTo(page, 'book', onScreen); // every screen up to the review's last part, Book not pressed
  expect(steps.length, 'a screen at a time: arrival, nights, guests, rooms, the room, details and the review parts').toBeGreaterThanOrEqual(7);
  expect(new Set(steps.map((s) => s.m)).size, 'the total is the same on every screen').toBe(1);
  expect(steps[0]?.n, 'he starts at step 1').toBe(1);
  expect(steps.map((s) => s.n), 'the count never goes back').toEqual([...steps.map((s) => s.n)].sort((a, b) => a - b));
  expect(Math.max(...steps.map((s) => s.n)), 'and never passes the total').toBeLessThanOrEqual(steps[0]?.m ?? 0);
  await expectPlainSummary(); // on the review, next to Book

  // The teach-back: Book first asks "How many nights are you booking?", and no dialog is open until it is answered (S-12c).
  await screen.getByRole('button', { name: COPY.book }).click();
  const asked = screen.getByRole('spinbutton', { name: COPY.teachBack }).or(screen.getByRole('radiogroup', { name: COPY.teachBack }));
  await expect(asked.first(), 'the question comes after Book').toBeVisible();
  await expect(page.getByRole('dialog'), 'and before the dialog').toBeHidden();
  await expectHelpFooter(page); // the question is a screen too: someone to ask here as well
  await expect(screen.locator('ss-progress'), 'the question is not a step').toHaveCount(0);
  const spin = screen.getByRole('spinbutton', { name: COPY.teachBack });
  if ((await spin.count()) > 0) await spin.fill(STAY.nights);
  else await screen.getByRole('radio', { name: STAY.nights, exact: true }).check();
  await screen.getByRole('button', { name: COPY.primary }).click();
  expect(await answerDialog(page, COPY.yesBook), 'the one dialog is the booking one').toBe(COPY.bookDialog);

  await expect(h1Of(page).first(), 'the booked screen').toHaveText(TITLE.booked, { timeout: 30_000 });
  await onScreen(); // Help on the result, no step words on it
  expect(await counts(page), 'one hold, one booking').toEqual({ holds: 1, bookings: 1 });
  expect(model.paths(), 'no request to the model (R2)').toEqual([]);
  await expectAxeClean(page, 'George: the booked screen');
});
