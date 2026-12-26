/**
 * FX-08 the network goes away, then comes back (docs/testing.md §7; R2, R3).
 *   a. The assistant is the only part that needs the network for words. Offline, a question gets a plain notice that names
 *      what failed (the runtime's own message), the box stays usable, and nothing is lost; back online the same box answers.
 *      The model route answers or aborts by a switch, because a route-fulfilled request bypasses setOffline.
 *   b. A booking that is under way when the network drops: the next shaped screen cannot be audited (the audit frame loads
 *      its styles from the site; I5 "no screen without an audit"), so the shaped screens stop and the ORIGINAL page is
 *      shown, with focus on its h1 (flow.md §14, fail-open), the room still held, nothing booked, no second hold. Back
 *      online the visitor opens the booking again and completes it: ONE booking.
 * No request to /llm/* from the booking in either case.
 */
import { expect, test } from '@playwright/test';
import { ask, chat, MODEL_PATH, openAssistant, sse } from '../support/assistant';
import { expectFocusOnScreenHeading } from '../support/focus';
import { TITLE } from './support/copy';
import { counts, driveTo, h1Of, openInMode, readStore, screenOf, answerDialog, watchModel } from './support/hotel-flow';
import { COPY } from './support/copy';
import { auditLive } from './support/live-audit';

test('FX-08a: offline, a question gets a plain notice and the box stays usable; back online it answers', async ({ page, context }) => {
  let online = false;
  await page.route(`**${MODEL_PATH}`, (route) =>
    online
      ? route.fulfill({ status: 200, contentType: 'text/event-stream', body: sse({ content: 'Back online reply.' }, 'stop') })
      : route.abort('internetdisconnected'));
  await openAssistant(page);

  await context.setOffline(true);
  await ask(page, 'Are you there?');
  await expect(page.getByText(/Couldn.t connect to the AI router/).first()).toBeVisible();
  await expect(chat(page).input).toBeEnabled();

  await context.setOffline(false);
  online = true;
  await ask(page, 'And now?');
  await expect(page.getByText('Back online reply.').first()).toBeVisible();
});

test('FX-08b large-simple: the network drops mid-booking; the original page takes over, and the booking completes once when it is back', async ({ page, context }) => {
  const model = watchModel(page);
  await auditLive(page); // a screen with a signed record is shown without an audit, so offline it would still show; the claim is about the live audit
  await openInMode(page, 'large-simple');
  await driveTo(page, 'hold');
  await context.setOffline(true);
  await screenOf(page).getByRole('button', { name: COPY.hold }).click();
  await answerDialog(page, COPY.yesHold); // the hold is the hotel's own, in the page: it is made
  await expect(screenOf(page)).toHaveCount(0); // the next screen cannot be audited offline, so no shaped screen is left
  await expect(page.getByRole('heading', { level: 1, name: 'Seabreeze Hotel' })).toBeVisible();
  await expectFocusOnScreenHeading(page, { name: 'Seabreeze Hotel' });
  expect(await counts(page)).toEqual({ holds: 1, bookings: 0 });

  await context.setOffline(false);
  await openInMode(page, 'large-simple'); // reload online and choose the mode again
  await driveTo(page, 'result');
  await expect(h1Of(page)).toHaveText(TITLE.booked);
  const store = await readStore(page);
  expect(Object.keys(store.bookings)).toHaveLength(1);
  expect(model.paths()).toEqual([]);
});
