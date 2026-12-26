/**
 * One whole hotel booking in a fresh context, timed with the probe in page.ts: what PF-13 to PF-15 read. Driven by
 * tests/fault/support/hotel-flow.ts like PF-02 to PF-04. Numbers and request paths only (R6): no screen text, no typed value.
 */
import { expect } from '@playwright/test';
import type { Browser } from '@playwright/test';
import { driveTo, h1Of, watchModel } from '../../fault/support/hotel-flow';
import { installProbe, readProbe, readWindows, throttle } from './page';

export type BookingMode = 'large-simple' | 'one-step';
export interface Booking {
  mode: BookingMode;
  rate: number;
  /** Tap on the mode button to the first shaped h1 (the engine and its data load inside it). */
  firstScreenMs: number;
  /** Every change after the first: tap to focused h1, when it landed, and the paths asked for in between. */
  changes: { ms: number; at: number; paths: string[] }[];
  longTasks: { start: number; ms: number }[];
  /** Requests to the model proxy during the whole visit (R2: a tap never makes one). */
  modelCalls: number;
  reachedResult: boolean;
}

export async function runBooking(browser: Browser, baseURL: string, mode: BookingMode, rate: number): Promise<Booking> {
  const context = await browser.newContext({ baseURL });
  const page = await context.newPage();
  await throttle(page, rate);
  await installProbe(page);
  const model = watchModel(page);
  await page.goto('index.html', { waitUntil: 'networkidle' });
  await page.locator(`[data-shaped-mode="${mode}"]`).click();
  await expect(h1Of(page)).toBeVisible();
  const reachedResult = await driveTo(page, 'result').then(() => true, () => false);
  const [first, ...changes] = await readWindows(page);
  const probe = await readProbe(page);
  await context.close();
  return { mode, rate, firstScreenMs: first?.ms ?? Number.NaN, changes, longTasks: probe.longTasks, modelCalls: model.paths().length, reachedResult };
}
