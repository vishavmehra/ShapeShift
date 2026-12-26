/**
 * The Concierge on the shaped hotel page (the shell extension, packages/core/src/shell/ext/concierge.ts; flow.md S-20, D-171).
 *
 * What this proves in the real page, in three engines, with the model scripted at the network edge (no provider is called):
 *   - the question box is part of Site mode only: the original page has none, the shaped page has one after its first screen
 *   - a question goes through the real turn port and the real runtime, streams into the log, and each sentence is checked
 *     against what the page and the site said (the site's name from the page is evidence; an invented price is not)
 *   - the suggestion button carries the flow generation read when the question was sent: a turn abandoned while the answer
 *     was on its way gives a proposal the flow refuses (stale); one asked after an abandon carries the new number
 *   - a tap on the button goes through the flow's own door: a step that is not open yet stays closed and says so
 *   - taps and screens make no model call; a question holds nothing the visitor typed into the booking (R6)
 *   - every screen of a whole drive keeps its h1 focus (the panel does not take it) and passes axe with the panel on the page
 *   - a busy model (HTTP 429, T-385) is told in the panel's own words (conv.busy), asked once, and the booking goes on
 *
 * Until the shell registers the extension itself (scratchpad/integration/b2/register.txt) the page gets it at the network edge
 * (tests/support/concierge-ext.ts): the engine bundle and the page glue are served with it; nothing on disk changes.
 */
import { expect, test } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';
import { BOOT_MS, MODEL_PATH } from '../support/assistant';
import { putConciergeOnPage } from '../support/concierge-ext';
import { answerDialog, BUTTON, bookNow, chooserButton, driveTo, START_PATH, surface, TITLE } from '../support/gate';
import { installToday } from '../support/clock';
import { GUEST } from '../support/hotel';

/** A question goes through the runtime's two model round trips at most; Firefox and WebKit are slow to boot under load. */
const SLOW = { timeout: 25_000 };
/** The first shaped screen waits for the live audit (B-126, NEW-12): twice BOOT_MS, as Firefox is slow to reach it when the machine is busy. */
const FIRST_SCREEN = { timeout: BOOT_MS * 2 };
const COULD_NOT_SAY = "I couldn't say that clearly.";
const NOT_OPEN = 'That step is not open yet.';
const BUSY = 'Questions are busy right now. You can keep booking.';
const UNAVAILABLE = 'Questions are unavailable right now. You can still book.';
const QUESTION = 'Is there a lift?';
/** The site's own name is on the page (its title): evidence. The price is nowhere: it must not reach the log. */
const REPLY = ['Seabreeze Hotel has a lift to every floor.', 'A night costs ₹9,999.', 'SUGGEST: review'].join('\n');

const panel = (page: Page): Locator => page.locator('[data-ss-footer] [data-ss-concierge]');
const questionBox = (page: Page): Locator => panel(page).getByRole('textbox', { name: 'Ask a question' });
const answers = (page: Page): Locator => panel(page).getByRole('log');
const heading = (page: Page): Locator => surface(page).getByRole('heading', { level: 1 });

/** One OpenAI-style event stream in small pieces, as a provider streams it (the format runtime/llm.js reads). */
function streamed(text: string): string {
  const piece = (content: string, finish: string | null): string => `data: ${JSON.stringify({ choices: [{ delta: content === '' ? {} : { content }, finish_reason: finish }] })}\n\n`;
  const parts = text.match(/[\s\S]{1,9}/gu) ?? [];
  return `${parts.map((p) => piece(p, null)).join('')}${piece('', 'stop')}data: [DONE]\n\n`;
}

/** Answers every model request with `reply` (after `hold`, when a test wants the answer to be late); keeps what the page sent. */
async function scriptModel(page: Page, reply: string, hold?: Promise<void>): Promise<{ bodies: string[] }> {
  const bodies: string[] = [];
  await page.route(`**${MODEL_PATH}`, async (route) => {
    bodies.push(route.request().postData() ?? '');
    await hold;
    await route.fulfill({ status: 200, contentType: 'text/event-stream', body: streamed(reply) });
  });
  return { bodies };
}

/** The original page, then Site mode with the first screen up. Returns how many question boxes the original page had. */
async function openShaped(page: Page, mode: 'lean' | 'large-simple' | 'one-step' = 'lean'): Promise<number> {
  await installToday(page);
  await page.goto(START_PATH, { waitUntil: 'networkidle' });
  const before = await page.locator('[data-ss-concierge]').count();
  await chooserButton(page, mode).click();
  await expect(heading(page)).toBeVisible(FIRST_SCREEN);
  await expect(panel(page)).toBeVisible(FIRST_SCREEN);
  return before;
}

const ask = async (page: Page, question: string): Promise<void> => {
  await questionBox(page).fill(question);
  await questionBox(page).press('Enter');
};
const proposals = (page: Page): Promise<{ stepId: string | undefined; gen: number | undefined }[]> =>
  page.evaluate(() => (window.__conciergeShell?.site.store.events() ?? []).filter((e) => e.type === 'ConciergeProposed').map((e) => ({ stepId: e.stepId, gen: e.gen })));
const gen = (page: Page): Promise<number> => page.evaluate(() => window.__conciergeShell?.site.store.state().gen ?? -1);
const proposed = (page: Page): Promise<string | null | undefined> => page.evaluate(() => window.__conciergeShell?.site.store.state().proposed);
/** The turn is abandoned (the flow's own event): the generation moves on, as it will when a visitor leaves a question behind. */
const abandon = (page: Page): Promise<boolean> =>
  page.evaluate(() => {
    const store = window.__conciergeShell?.site.store;
    return store?.dispatch({ type: 'TurnAbandoned', gen: store.state().gen, reason: 'user' }).ok ?? false;
  });

test.describe('the Concierge in Site mode on the hotel', () => {
  // Booting the engine, the audit frame and the runtime, then a scripted turn, is slow in Firefox and WebKit under load.
  test.describe.configure({ timeout: 120_000 });
  test.use({ actionTimeout: 20_000 });

  test('the panel is only in Site mode; a question streams; the suggestion carries the generation taken when it was sent', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.name));
    await putConciergeOnPage(page);
    const model = await scriptModel(page, REPLY);

    expect(await openShaped(page), 'the original page has no question box').toBe(0);
    await expect(panel(page).getByRole('heading', { name: 'Questions' })).toBeVisible();
    await expect(page.locator('[data-ss-footer] [data-ss-concierge]'), 'one panel, not one per screen').toHaveCount(1);
    await expect(answers(page).getByRole('article')).toHaveCount(0);

    // A visitor who left a question behind before (the flow's generation is no longer 0): the proposal must carry the new number.
    expect(await abandon(page)).toBe(true);
    expect(await gen(page)).toBe(1);

    await ask(page, QUESTION);
    await expect(answers(page).getByText('Seabreeze Hotel has a lift to every floor.')).toBeVisible(SLOW); // the name is on the page: evidence
    await expect(answers(page).getByText(COULD_NOT_SAY)).toHaveCount(1, SLOW); // the invented price is not
    expect(await page.locator('body').innerText(), 'the invented price is nowhere on the page').not.toContain('9,999');
    const button = panel(page).getByRole('button', { name: 'Check your booking' });
    await expect(button).toBeVisible(SLOW);

    expect(model.bodies, 'one question, one request').toHaveLength(1);
    expect(model.bodies[0]).toContain(QUESTION);
    expect(await proposals(page), 'the proposal carries the generation read when the question was sent').toEqual([{ stepId: 'review', gen: 1 }]);
    expect(await proposed(page)).toBe('review');

    // A tap goes through the flow's own door. The review is not open on the first screen: it stays closed, and says so.
    const where = await heading(page).textContent();
    await button.click();
    await expect(page.getByText(NOT_OPEN)).toBeVisible();
    await expect(heading(page)).toHaveText(where ?? '');
    expect(errors, 'errors thrown by the page').toEqual([]);
  });

  test('an answer that arrives after the turn was abandoned proposes with the old generation: the flow refuses it', async ({ page }) => {
    await putConciergeOnPage(page);
    let release: () => void = () => undefined;
    const model = await scriptModel(page, REPLY, new Promise<void>((resolve) => (release = resolve)));
    await openShaped(page);

    const before = await gen(page);
    await ask(page, QUESTION);
    await expect.poll(() => model.bodies.length, SLOW).toBe(1); // sent: the generation was read now
    expect(await abandon(page)).toBe(true);
    expect(await gen(page)).toBe(before + 1);
    release();

    await expect(answers(page).getByText('Seabreeze Hotel has a lift to every floor.')).toBeVisible(SLOW);
    await expect(panel(page).getByRole('button', { name: 'Check your booking' })).toBeVisible(SLOW);
    expect(await proposals(page), 'no proposal was accepted: it carried the number from before the abandon').toEqual([]);
    expect(await proposed(page) ?? null).toBeNull();
  });

  test('taps and screens make no model call; a question holds nothing the visitor typed; every screen keeps its h1 focus and passes axe', async ({ page }) => {
    test.setTimeout(240_000);
    await putConciergeOnPage(page);
    const model = await scriptModel(page, 'The hotel is by the sea.');
    await openShaped(page);
    await page.locator('[data-ss-footer] [data-ss-concierge]').evaluate((el) => el.setAttribute('data-test-mark', 'first'));

    // The booking up to the review: driveTo checks focus on the h1 and axe (the panel is on the page) at every screen.
    // The guest's name and email were typed on the way and are on the review screen: the model must still never see them.
    await driveTo(page, 'review');
    await expect(surface(page).getByText(GUEST.email).first(), 'control: the review does show the guest').toBeVisible();
    await expect(panel(page), 'the same panel all the way: it is made once, not once per screen').toHaveAttribute('data-test-mark', 'first');
    expect(model.bodies, 'the screens, the hold and the quote made no model call').toHaveLength(0);

    await ask(page, 'What time is breakfast?');
    await expect(answers(page).getByText('The hotel is by the sea.')).toBeVisible(SLOW);
    expect(model.bodies).toHaveLength(1);
    for (const word of [GUEST.name, 'Asha', GUEST.email, 'asha@', 'guestName', 'guestEmail', 'ss.profile']) {
      expect(model.bodies[0], `the request holds "${word}"`).not.toContain(word);
    }
    await expect(heading(page), 'the question did not move the visitor').toBeVisible();
  });

  // T-385 (bugs.md 4B proxy_429): the proxy answers 429 with the plain text "Questions are busy" (api-contracts §8.1; the
  // publisher-funded runtime shows it as it is); a provider's own 429 says "HTTP 429". Either way the panel says conv.busy, never the error.
  for (const refusal of [
    { name: "the proxy's plain-text 429", type: 'text/plain', body: 'Questions are busy' },
    { name: "a provider's JSON 429", type: 'application/json', body: '{"error":"busy"}' },
  ]) {
    test(`a busy model (${refusal.name}) is told in the panel's words, asked once, and the booking goes on`, async ({ page }) => {
      test.setTimeout(240_000);
      await putConciergeOnPage(page);
      const asked: string[] = [];
      await page.route(`**${MODEL_PATH}`, (route) => {
        asked.push(route.request().method());
        return route.fulfill({ status: 429, contentType: refusal.type, headers: { 'retry-after': '30' }, body: refusal.body });
      });
      await openShaped(page);
      // The question comes after the screens: the visitor's focus is then in the question box, and driveTo checks that each screen it
      // meets has the h1 focus (flow.md §14), which is true of a screen the visitor has not typed on yet.
      await driveTo(page, 'book');
      expect(asked, 'the screens made no model request').toHaveLength(0);

      await ask(page, QUESTION);
      await expect(answers(page).getByText(BUSY)).toBeVisible(SLOW);
      await expect(answers(page).getByText(UNAVAILABLE), 'busy is not "unavailable"').toHaveCount(0);
      // On screen, not in the page: the runtime keeps its own trace rows (#ns-log, 'Questions are busy' and 'HTTP 429') in the DOM
      // behind its closed Developer panel (spec6-stops.spec.ts opens it on purpose); the visitor reads the panel's words only.
      await expect(page.getByText(/HTTP 429|Questions are busy$/u).filter({ visible: true }), 'the error text itself is never shown').toHaveCount(0);
      await expect(questionBox(page), 'the box stays usable').toBeEnabled();
      await page.waitForTimeout(1_500); // a retry loop would have sent a second request by now
      expect(asked, 'one question, one request').toEqual(['POST']);

      // The booking goes on: Book, the one dialog, the confirmation. Nothing in it asks the model.
      await bookNow(page);
      await answerDialog(page, BUTTON.yes);
      await expect(surface(page).getByRole('heading', { level: 1 })).toHaveText(TITLE.booked, { timeout: 45_000 });
      expect(asked, 'the booking made no model request of its own').toHaveLength(1);
    });
  }
});
