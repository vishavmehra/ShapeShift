/**
 * F-10 the model proxy is down (docs/bugs.md §4B `proxy_down`; R2: a tap never calls a model). Every request to
 * /llm/* is answered 503. Two things must hold:
 *   1. The booking completes in every mode with ZERO requests to /llm/*: the page never even asks (counted by
 *      watchModel, which sees requests before the route answers them).
 *   2. Free text is the only thing that needs a model. A question to the assistant gets a plain notice naming the 503
 *      and asking to try again; the box stays usable; and the booking that follows still makes no further request.
 * Backend: one hold, one booking. Visitor: the booking's result with its reference, focus on the result h1.
 */
import { expect, test } from '@playwright/test';
import { MODEL_PATH, ask, chat, openAssistant } from '../support/assistant';
import { COPY, TITLE } from './support/copy';
import { counts, driveTo, h1Of, MODES, openInMode, waitsOnLeanRooms, watchModel } from './support/hotel-flow';
import { expectFocusOnScreenHeading } from '../support/focus';

const DOWN = { status: 503, contentType: 'application/json', body: '{"error":"proxy down"}' } as const;

for (const mode of MODES) {
  test(`F-10 ${mode}: with the proxy down, the booking completes and nothing asks the model`, async ({ page }) => {
    waitsOnLeanRooms(mode);
    const model = watchModel(page);
    await page.route('**/llm/**', (route) => route.fulfill(DOWN));
    await openInMode(page, mode);
    await driveTo(page, 'result');
    await expect(h1Of(page)).toHaveText(TITLE.booked);
    await expectFocusOnScreenHeading(page);
    await expect(page.getByText(COPY.reference)).toBeVisible();
    expect(await counts(page)).toEqual({ holds: 1, bookings: 1 });
    expect(model.paths(), 'requests to /llm/* during the whole booking').toEqual([]);
  });
}

test('F-10 large-simple: a question gets a plain notice, and the booking after it still asks nothing', async ({ page }) => {
  const model = watchModel(page);
  await page.route(`**${MODEL_PATH}`, (route) => route.fulfill(DOWN));
  await openAssistant(page);
  await ask(page, 'Is breakfast included?');
  await expect(page.getByText(/busy or unavailable \(HTTP 503\)\. Try again in a moment/).first()).toBeVisible();
  await expect(chat(page).input).toBeEnabled(); // nothing is stuck
  expect(model.paths()).toEqual([`POST ${MODEL_PATH}`]); // the question, once

  await page.locator('[data-shaped-mode="large-simple"]').click();
  await expect(h1Of(page)).toBeVisible();
  await driveTo(page, 'result');
  await expect(h1Of(page)).toHaveText(TITLE.booked);
  expect(await counts(page)).toEqual({ holds: 1, bookings: 1 });
  expect(model.paths(), 'the booking made no request of its own').toEqual([`POST ${MODEL_PATH}`]);
});
