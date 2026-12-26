/**
 * A taxi booking against the deployed (or local) taxi site: fare page, passenger details, "Book this ride", the irreversible-action dialog,
 * the booking page. The ride is the one the e2e suite uses; the booking lands in the taxi origin's demo store of this browser only.
 * Words are sites/taxi/copy/en.json (the same steps as tests/support/taxi.ts, with the taxi origin from the target and not from the e2e ports).
 */
import { expect, test } from '@playwright/test';
import { waitDialogArmed } from '../support/armed';
import { PASSENGER, RIDE, TODAY } from '../support/taxi';
import { startTestSession } from './support/session';
import { targets } from './support/targets';

test.describe.configure({ timeout: 90_000 });

test('taxi: quote, passenger details, book, confirmed', async ({ page }) => {
  const problems: string[] = [];
  page.on('pageerror', (error) => problems.push(error.message.slice(0, 120)));
  await startTestSession(page, targets.taxi);
  await page.clock.setFixedTime(new Date(TODAY)); // the ride's date is inside the booking window on this day
  await page.goto(`${targets.taxi}/quote.html?${RIDE}`, { waitUntil: 'networkidle' });
  await expect(page.getByRole('heading', { name: 'The fare' })).toBeVisible();
  await page.getByLabel('Your full name').fill(PASSENGER.name);
  await page.getByLabel('Your phone number').fill(PASSENGER.phone);
  await page.getByRole('button', { name: 'Book this ride' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  await waitDialogArmed(page);
  await dialog.getByRole('button', { name: 'Yes, book it' }).click();
  await expect(page.getByRole('heading', { name: 'Your booking', level: 1 })).toBeVisible();
  await expect(page.getByText('Your ride is booked')).toBeVisible();
  expect(problems).toEqual([]);
});
