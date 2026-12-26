/**
 * taxi-states-axe: the Harbour Taxis original pages in every state a visitor reaches, axe with WCAG 2.2 A/AA
 * tags, in light, dark, forced-colors and at 320 px width (no horizontal scroll, WCAG 1.4.10). The plain pages
 * (home, quote and booking in their cold state) are in originals-axe.spec.ts; this file is the states that need
 * a form filled, a button pressed or a booking made. Automated only: not a compliance claim.
 * Today is fixed (TODAY) so the pickup rules (notice, 60-day window) give the same answer on every run.
 */
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { expectAxeClean, forcedColorsActive } from '../support/a11y';
import { waitDialogArmed } from '../support/armed';
import { sitePresent } from '../support/sites';
import { bookRide, fillPassenger, openQuote, openTaxi } from '../support/taxi';

test.skip(!sitePresent('taxi'), 'sites/taxi is not in this checkout');

const CONDITIONS = [
  { name: 'light', use: { colorScheme: 'light' } },
  { name: 'dark', use: { colorScheme: 'dark' } },
  { name: 'forced-colors', use: { forcedColors: 'active' } },
  { name: '320px', use: { viewport: { width: 320, height: 640 } } },
] as const;

const problem = (page: Page) => expect(page.getByRole('heading', { name: 'There is a problem' })).toBeVisible();

interface State {
  name: string;
  reach(page: Page): Promise<void>;
}
const STATES: State[] = [
  { name: 'home', reach: async (page) => { await openTaxi(page, 'index.html'); await expect(page.getByRole('heading', { level: 1 })).toBeVisible(); } },
  {
    name: 'home errors',
    reach: async (page) => {
      await openTaxi(page, 'index.html');
      await page.getByRole('button', { name: 'Show the fare' }).click();
      await problem(page);
    },
  },
  { name: 'quote', reach: (page) => openQuote(page) },
  {
    name: 'step-free quote',
    reach: async (page) => {
      await openQuote(page, '&stepFree=1');
      await expect(page.getByText('Wheelchair-accessible vehicle', { exact: true })).toBeVisible();
    },
  },
  {
    name: 'refused quote', // a pickup 10 minutes from now: the site wants 30
    reach: async (page) => {
      await openTaxi(page, `quote.html?pickup=seabreeze&dropoff=airport&pickupDate=2026-12-21&pickupTime=09:10&passengers=2`);
      await problem(page);
    },
  },
  {
    name: 'details errors',
    reach: async (page) => {
      await openQuote(page);
      await page.getByRole('button', { name: 'Book this ride' }).click(); // name and phone empty
      await problem(page);
    },
  },
  {
    name: 'booking dialog',
    reach: async (page) => {
      await openQuote(page);
      await fillPassenger(page);
      await page.getByRole('button', { name: 'Book this ride' }).click();
      await expect(page.getByRole('dialog', { name: 'Book this ride?' })).toBeVisible();
    },
  },
  {
    name: 'find',
    reach: async (page) => {
      await openTaxi(page, 'booking.html');
      await expect(page.getByRole('heading', { name: 'Find a booking' })).toBeVisible();
    },
  },
  {
    name: 'missing',
    reach: async (page) => {
      await openTaxi(page, 'booking.html?booking=HT-0000');
      await expect(page.getByText('No booking has that reference.')).toBeVisible();
    },
  },
  { name: 'confirmed', reach: (page) => bookRide(page) },
  {
    name: 'cancel dialog',
    reach: async (page) => {
      await bookRide(page);
      await page.getByRole('button', { name: 'Cancel this ride' }).click();
      await expect(page.getByRole('dialog', { name: 'Cancel this ride?' })).toBeVisible();
    },
  },
  {
    name: 'cancelled',
    reach: async (page) => {
      await bookRide(page);
      await page.getByRole('button', { name: 'Cancel this ride' }).click();
      await waitDialogArmed(page);
      await page.getByRole('dialog').getByRole('button', { name: 'Yes, cancel the ride' }).click();
      await expect(page.getByText('This ride is cancelled.')).toBeVisible();
    },
  },
];

for (const condition of CONDITIONS) {
  test.describe(`taxi states ${condition.name}`, () => {
    test.use(condition.use);
    for (const state of STATES) {
      test(state.name, async ({ page }) => {
        await state.reach(page);
        if (condition.name === 'forced-colors') {
          expect(await forcedColorsActive(page), 'forced-colors emulation is active').toBe(true);
        }
        if (condition.name === '320px') {
          const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
          expect.soft(overflow, `horizontal scroll at 320 px in "${state.name}" (px beyond viewport)`).toBeLessThanOrEqual(0);
        }
        await expectAxeClean(page, `taxi: ${state.name} [${condition.name}]`);
      });
    }
  });
}
