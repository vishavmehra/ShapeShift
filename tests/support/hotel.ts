/**
 * Shared facts and steps for the original Seabreeze Hotel specs. Worked example: docs/content.md §6.3
 * (Garden room, 2 nights, 2 guests = ₹9,000). Demo guest: docs/testing.md §12.
 */
import { expect } from '@playwright/test';
import type { Page } from '@playwright/test';

/** Fixed "today" (hotel time): 2027-03-14 is inside the 180-day booking window. */
export const TODAY = '2026-12-21T09:00:00+05:30';
export const STAY = { checkIn: '2027-03-14', nights: '2', guests: '2' } as const;
export const GUEST = { name: 'Asha Verma', email: 'asha@example.com' } as const;

/** Hold the Garden room for STAY from its page (the stay form arrives pre-filled from the query). */
export async function holdGardenRoom(page: Page): Promise<void> {
  const { checkIn, nights, guests } = STAY;
  await page.goto(`room-garden.html?checkIn=${checkIn}&nights=${nights}&guests=${guests}`, {
    waitUntil: 'networkidle',
  });
  await page.getByRole('button', { name: 'Hold this room' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Your details' })).toBeVisible();
}

/** On the details page: type the demo guest's name and email, then go on to the review. */
export async function submitDetails(page: Page): Promise<void> {
  await page.getByRole('textbox', { name: 'Your full name' }).fill(GUEST.name);
  await page.getByRole('textbox', { name: 'Your email' }).fill(GUEST.email);
  await page.getByRole('button', { name: 'Check your booking' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Check your booking' })).toBeVisible();
}
