/**
 * "More rooms" on the real hotel page (T-737; design-doc §28 and §4A.4: large and simple shows up to three cards and the rest under a count).
 * The gate path searches for two guests, so three rooms are free and nothing is hidden. With one guest all four rooms are free: the
 * fourth (the budget room, which sleeps one) is under "More rooms (1)". The engine side is packages/core/test/flow/room-more.test.ts;
 * this is the browser leg. Not run when written (build-now rule).
 */
import { expect, test } from '@playwright/test';
import { COPY } from '../fault/support/copy';
import { fillVisible, openInMode, surface, TITLE, watchModel } from '../support/gate';
import { STAY } from '../support/hotel';

// One "Choose <room>" button per room (hotel copy action.room.choose.label). gate.ts BUTTON.choose names the one room the gate books (the Garden room), so it counts one.
const ANY_ROOM = /^Choose \S/;

test('large-simple, one guest: three room cards and "More rooms (1)" holding the fourth', async ({ page }) => {
  test.slow();
  await watchModel(page);
  await openInMode(page, 'large-simple');
  const screen = surface(page);
  const heading = screen.getByRole('heading', { level: 1 });
  const cards = screen.getByRole('button', { name: ANY_ROOM }); // Playwright leaves out what is hidden: a closed disclosure's buttons are not counted
  for (let step = 0; step < 6 && (await cards.count()) === 0; step += 1) {
    const before = (await heading.first().textContent()) ?? '';
    await fillVisible(page, STAY.checkIn, '1');
    await screen.getByRole('button', { name: COPY.primary }).click();
    await expect(heading.first(), 'the next screen').not.toHaveText(before, { timeout: 15_000 });
  }
  await expect(heading).toHaveText(TITLE.rooms);
  await expect(cards, 'three cards').toHaveCount(3);
  const more = screen.locator('ss-more-details summary');
  await expect(more, 'the count of the rooms kept back').toHaveText('More rooms (1)');
  await more.click();
  await expect(cards, 'the fourth room is one press away').toHaveCount(4);
});
