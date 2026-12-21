/**
 * hotel-original-booking: the ORIGINAL Seabreeze Hotel path, no SHAPESHIFT. home -> search ->
 * results -> room -> hold -> details (error state first) -> review -> confirm dialog -> booked ->
 * find the booking again. It is the baseline the shaped flows must match (same prices, same words)
 * and proves the originals are usable and AA-clean by automated checks (docs/accessibility.md §12).
 *
 * Worked example, docs/content.md §6.3: Garden room, 2 nights, 2 guests = 2 x ₹4,200 = ₹8,400,
 * plus ₹600 cleaning fee = ₹9,000, Non-refundable. Demo guest: docs/testing.md §12.
 * Axe runs on every screen and state (tests/support/a11y.ts); findings inside the runtime's own
 * UI (#agent-app) are tagged "[runtime UI]" there and do not fail these assertions.
 * Focus is asserted only where the original page moves it: the error summary and the dialog heading.
 * Controls are located by role and accessible name; the date input has no ARIA role, so it is found
 * by its label.
 */
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { expectAxeClean } from '../support/a11y';

const STAY = { checkIn: '2027-03-14', nights: '2', guests: '2' } as const;
const GUEST = { name: 'Asha Verma', email: 'asha@example.com' } as const;
const TODAY = '2026-12-21T09:00:00+05:30'; // fixed clock: 2027-03-14 is inside the 180-day window

const firstMatch = (text: string | null, pattern: RegExp): string => {
  const found = text?.match(pattern)?.[0];
  if (!found) throw new Error(`Expected ${pattern} in ${JSON.stringify(text)}`);
  return found;
};

/** The page's own JSON and scripts have loaded and nothing more is in flight. */
const settled = (page: Page) => page.waitForLoadState('networkidle');

test('original path: book the Garden room for 2 nights and find the booking again', async ({ page }) => {
  test.setTimeout(120_000); // ten page loads plus an axe run on each screen, in three engines
  await page.clock.setFixedTime(TODAY);

  await test.step('home: search form', async () => {
    await page.goto('index.html', { waitUntil: 'networkidle' });
    await expect(page.getByRole('heading', { level: 1, name: 'Seabreeze Hotel' })).toBeVisible();
    await expectAxeClean(page, 'home');
    await page.getByLabel('When do you arrive?').fill(STAY.checkIn);
    await page.getByRole('combobox', { name: 'How many nights?' }).selectOption(STAY.nights);
    await page.getByRole('combobox', { name: 'How many guests?' }).selectOption(STAY.guests);
    await page.getByRole('button', { name: 'Show free rooms' }).click();
  });

  await test.step('rooms: results for the stay, with totals', async () => {
    await expect(page).toHaveURL(/rooms\.html\?checkIn=2027-03-14&nights=2&guests=2/);
    await expect(page.getByRole('heading', { level: 1, name: '3 rooms are free' })).toBeVisible();
    const garden = page.getByRole('listitem').filter({ has: page.getByRole('heading', { name: 'Garden room' }) });
    await expect(garden.getByText('Total for 2 nights: ₹9,000. This includes a ₹600 cleaning fee.')).toBeVisible();
    // The Courtyard single sleeps 1, so it must not be offered to 2 guests.
    await expect(page.getByRole('link', { name: 'Choose Courtyard single' })).toBeHidden();
    await settled(page);
    await expectAxeClean(page, 'rooms results');
    await page.getByRole('link', { name: 'Choose Garden room' }).click();
  });

  await test.step('room: dates carried over, hold the room', async () => {
    await expect(page.getByRole('heading', { level: 1, name: 'Garden room' })).toBeVisible();
    await expect(page.getByLabel('When do you arrive?')).toHaveValue(STAY.checkIn);
    await expect(page.getByRole('combobox', { name: 'How many nights?' })).toHaveValue(STAY.nights);
    await expect(page.getByRole('combobox', { name: 'How many guests?' })).toHaveValue(STAY.guests);
    await expect(page.getByText('Cleaning fee: ₹600 for the whole stay')).toBeVisible();
    await settled(page);
    await expectAxeClean(page, 'room detail');
    await page.getByRole('button', { name: 'Hold this room' }).click();
  });

  let holdId = '';
  await test.step('details: error summary first', async () => {
    await expect(page.getByRole('heading', { level: 1, name: 'Your details' })).toBeVisible();
    holdId = firstMatch(await page.getByText(/^Hold reference: H-\d+$/).textContent(), /H-\d+/);
    await expect(page.getByText(/^Held until \d{2}:\d{2} \(hotel time\)\.$/)).toBeVisible();
    await expectAxeClean(page, 'details (empty form)');

    await page.getByRole('button', { name: 'Check your booking' }).click();
    const summary = page.getByRole('region', { name: 'There is a problem' });
    await expect(summary).toBeFocused(); // the original page focuses the summary, not a field
    await expect(summary.getByRole('link', { name: 'Enter your full name.' })).toBeVisible();
    await expect(summary.getByRole('link', { name: 'Enter your email.' })).toBeVisible();
    const name = page.getByRole('textbox', { name: 'Your full name' });
    const email = page.getByRole('textbox', { name: 'Your email' });
    await expect(name).toHaveAttribute('aria-invalid', 'true');
    await expect(email).toHaveAttribute('aria-invalid', 'true');
    await expect(name).toHaveAccessibleDescription(/Error: Enter your full name\./);
    await expect(email).toHaveAccessibleDescription(/Error: Enter your email\./);
    await expect(email).toHaveAccessibleDescription(/We send the booking confirmation here\./); // hint kept
    await expectAxeClean(page, 'details (error summary)');

    await summary.getByRole('link', { name: 'Enter your full name.' }).click();
    await expect(name).toBeFocused();
    await name.fill(GUEST.name);
    await email.fill(GUEST.email);
    await page.getByRole('button', { name: 'Check your booking' }).click();
  });

  await test.step('review: every cost and the cancellation term are visible text', async () => {
    await expect(page.getByRole('heading', { level: 1, name: 'Check everything' })).toBeVisible();
    for (const line of [
      'Room: Garden room',
      '14 March 2027 to 16 March 2027, 2 nights',
      'Guests: 2',
      'Room: ₹8,400', // 2 x ₹4,200
      'Cleaning fee: ₹600',
      'Total: ₹9,000', // ₹8,400 + ₹600
      'Taxes included',
      'Cancellation: Non-refundable',
      `Name: ${GUEST.name}`,
      `Email: ${GUEST.email}`,
    ]) {
      await expect(page.getByText(line, { exact: true })).toBeVisible();
    }
    await settled(page);
    await expectAxeClean(page, 'review');
  });

  await test.step('confirm dialog: heading focused, Esc cancels, Yes books', async () => {
    const bookButton = page.getByRole('button', { name: 'Book Garden room' });
    const dialog = page.getByRole('dialog', { name: 'Book this room?' });

    // Opened from the keyboard: WebKit does not focus a button on mouse click, so a click leaves no
    // focused opener for the dialog to return to. Keyboard users are who flow.md §14 protects.
    await bookButton.focus();
    await page.keyboard.press('Enter');
    await expect(dialog).toBeVisible();
    await expect(dialog.getByRole('heading', { name: 'Book this room?' })).toBeFocused(); // not "Yes"
    await expect(dialog).toContainText('Garden room, 2 nights, ₹9,000. Non-refundable.');
    await expectAxeClean(page, 'confirm dialog open');

    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    await expect(page).toHaveURL(/review\.html/);
    await expect(page.getByRole('heading', { level: 1, name: 'Check everything' })).toBeVisible();
    await expect(bookButton).toBeFocused(); // flow.md §14: closing returns focus to the opener
    await expectAxeClean(page, 'review after Esc');

    await bookButton.click();
    await dialog.getByRole('button', { name: 'Yes, book it' }).click();
  });

  let bookingRef = '';
  await test.step('confirmation: booking reference and receipt', async () => {
    await expect(page).toHaveURL(/confirmation\.html/);
    await expect(page.getByRole('heading', { level: 1, name: 'Booked' })).toBeVisible();
    bookingRef = firstMatch(await page.getByText(/^Your reference is SB-\d{4}\.$/).textContent(), /SB-\d{4}/);
    await expect(page.getByText('Total: ₹9,000', { exact: true })).toBeVisible();
    await expect(page.getByText('Cancellation: Non-refundable', { exact: true })).toBeVisible();
    await settled(page);
    await expectAxeClean(page, 'confirmation');
  });

  await test.step('find a booking: the hold reference returns the booking', async () => {
    await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Find a booking' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Find a booking' })).toBeVisible();
    await expectAxeClean(page, 'find a booking');
    await page.getByRole('textbox', { name: 'Hold reference' }).fill(holdId);
    await page.getByRole('button', { name: 'Find booking' }).click();
    await expect(page.getByRole('status').filter({ hasText: `Your reference is ${bookingRef}.` })).toBeVisible();
    await expectAxeClean(page, 'find a booking (result)');
  });
});
