/**
 * Steps for the Harbour Taxis original pages (sites/taxi: index.html, quote.html, booking.html), reached by
 * address and by what a visitor does: fill the details, press Book, answer the dialog. Located by role and
 * accessible name (the words are sites/taxi/copy/en.json). The taxi has its own origin (SITE_URLS.taxi); its demo
 * backend keeps bookings in that origin's localStorage, so a booking made in a test is there on the next page.
 */
import { expect } from '@playwright/test';
import type { Page } from '@playwright/test';
import { waitDialogArmed } from './armed';
import { TODAY } from './hotel';
import { SITE_URLS } from './sites';

export { TODAY };
const BASE = SITE_URLS.taxi;
/** A ride the site accepts on TODAY (2026-12-21 09:00 in Asia/Kolkata): a standard car, a fortnight away, two passengers. */
export const RIDE = 'pickup=seabreeze&dropoff=airport&pickupDate=2027-01-05&pickupTime=10:30&passengers=2';
export const PASSENGER = { name: 'Asha Verma', phone: '98765 43210' } as const;

/** Open a taxi page with today set; the pages fill in from JSON their module scripts load, so wait for the network. */
export async function openTaxi(page: Page, path: string): Promise<void> {
  await page.clock.setFixedTime(new Date(TODAY));
  await page.goto(`${BASE}/${path}`, { waitUntil: 'networkidle' });
}

export async function openQuote(page: Page, extra = ''): Promise<void> {
  await openTaxi(page, `quote.html?${RIDE}${extra}`);
  await expect(page.getByRole('heading', { name: 'The fare' })).toBeVisible();
}

export async function fillPassenger(page: Page): Promise<void> {
  await page.getByLabel('Your full name').fill(PASSENGER.name);
  await page.getByLabel('Your phone number').fill(PASSENGER.phone);
}

/** Book the standard ride through the page: details, Book, "Yes". Ends on the booking page, "new". */
export async function bookRide(page: Page): Promise<void> {
  await openQuote(page);
  await fillPassenger(page);
  await page.getByRole('button', { name: 'Book this ride' }).click();
  await waitDialogArmed(page);
  await page.getByRole('dialog').getByRole('button', { name: 'Yes, book it' }).click();
  await expect(page.getByRole('heading', { name: 'Your booking', level: 1 })).toBeVisible();
  await expect(page.getByText('Your ride is booked')).toBeVisible();
}
