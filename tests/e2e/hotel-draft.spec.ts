/**
 * hotel-draft: the booking in progress ("the draft": the held room and the guest's name and email)
 * lives for one tab. It must be dropped by "Choose a room again" (start again) and after a
 * successful booking, so the next visitor on a shared device finds nothing of the last guest.
 * Observed through the pages only (what the details page shows), plus a scan that the guest's
 * details are in no browser storage after booking.
 */
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { expectAxeClean } from '../support/a11y';
import { GUEST, holdGardenRoom, submitDetails, TODAY } from '../support/hotel';

const NO_ROOM_HELD = 'No room is held. Choose a room first.';

/** Everything in this tab's local and session storage, as one string. */
const storedText = (page: Page): Promise<string> =>
  page.evaluate(() => JSON.stringify([{ ...localStorage }, { ...sessionStorage }]));

/** The details page shows no room held: the draft is gone. */
async function expectNoDraft(page: Page): Promise<void> {
  await page.goto('book.html', { waitUntil: 'networkidle' });
  await expect(page.getByText(NO_ROOM_HELD)).toBeVisible();
}

/** A fresh hold, to see whether the guest's details came along with the last draft. */
async function expectEmptyDetailsOnNewHold(page: Page): Promise<void> {
  await holdGardenRoom(page);
  await expect(page.getByRole('textbox', { name: 'Your full name' })).toHaveValue('');
  await expect(page.getByRole('textbox', { name: 'Your email' })).toHaveValue('');
}

/**
 * The review page used to say "No room is held" while a hold was live but the guest had not typed
 * their details, and offered "Choose a room again" from there. The site now sends that guest to the
 * details page instead, so no page offers "start again" while a hold is live and unexpired; the start
 * again tests below cover the two ways the draft is dropped that remain.
 */
test.describe('the review page before the details are typed', () => {
  test('a live hold with no details points to the details page, not to "No room is held"', async ({ page }) => {
    await page.clock.setFixedTime(TODAY);
    await holdGardenRoom(page);
    await page.goto('review.html', { waitUntil: 'networkidle' });
    await expect(page.getByText('We need your name and email before you can check your booking.')).toBeVisible();
    await expect(page.getByText(NO_ROOM_HELD)).toBeHidden();
    await expectAxeClean(page, 'review: details needed');
    await page.getByRole('link', { name: 'Go to your details' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Your details' })).toBeVisible();
    await expect(page.getByText(/^Held until /)).toBeVisible(); // the hold is still live
  });
});

test.describe('start again clears the draft', () => {
  test('after the hold ran out, with the guest\'s details already typed', async ({ page, browserName }) => {
    test.fixme(browserName === 'webkit', 'the fake clock slows axe about 3x in WebKit and the live audit (I5) fails; this test needs the clock to move (scratchpad/integration/b9/webkit-audit.txt)');
    await page.clock.install({ time: new Date(TODAY) });
    await holdGardenRoom(page);
    await submitDetails(page);
    await page.getByRole('link', { name: 'Change your details' }).click();
    await expect(page.getByRole('textbox', { name: 'Your full name' })).toHaveValue(GUEST.name);

    await page.clock.fastForward('11:00'); // holds last 10 minutes
    await expect(page.getByText('Your hold on this room has ended.')).toBeVisible();
    await page.getByRole('link', { name: 'Choose a room again' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Rooms' })).toBeVisible();
    await expectNoDraft(page);
    await expectEmptyDetailsOnNewHold(page);
  });
});

test('a successful booking clears the draft and leaves no guest details in browser storage', async ({ page }) => {
  await page.clock.setFixedTime(TODAY);
  await holdGardenRoom(page);
  await submitDetails(page);
  // Sanity: the scan below can see the guest's details while the booking is in progress (site.js keeps
  // them in sessionStorage for this tab), so an empty result after booking means they were removed.
  expect(await storedText(page)).toContain(GUEST.email);
  await page.getByRole('button', { name: 'Book Garden room' }).click();
  await page.getByRole('dialog', { name: 'Book this room?' }).getByRole('button', { name: 'Yes, book it' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Room booked' })).toBeVisible();
  await expect(page.getByText(/^Your reference is SB-\d{4}\.$/)).toBeVisible();

  // Nothing of the guest is kept: not in either storage, and not shown on the receipt.
  const stored = await storedText(page);
  expect(stored).not.toContain(GUEST.email);
  expect(stored).not.toContain(GUEST.name);
  await expect(page.getByText(GUEST.email)).toHaveCount(0);

  await expectNoDraft(page);
  await expectEmptyDetailsOnNewHold(page);
  // The receipt itself stays for the confirmation page.
  await page.goto('confirmation.html', { waitUntil: 'networkidle' });
  await expect(page.getByRole('heading', { level: 1, name: 'Room booked' })).toBeVisible();
  await expect(page.getByText(/^Your reference is SB-\d{4}\.$/)).toBeVisible();
});
