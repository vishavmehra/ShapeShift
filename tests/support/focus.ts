/**
 * Focus assertion for screen changes (docs/flow.md §14): focus moves to the new screen's h1,
 * which carries tabindex="-1". Located by role and accessible name only (docs/testing.md §6.2).
 * Call it after every transition in a flow spec. Several h1s on one screen fail Playwright's strict mode.
 */
import { expect } from '@playwright/test';
import type { Page } from '@playwright/test';

export interface ScreenFocusOptions {
  /** Accessible name (string = substring, case-insensitive; RegExp = as given). */
  name?: string | RegExp;
  /** Per-assertion timeout in ms. Only the helper's own self-check uses it. */
  timeout?: number;
}

export async function expectFocusOnScreenHeading(page: Page, { name, timeout }: ScreenFocusOptions = {}): Promise<void> {
  const h1 = page.getByRole('heading', { level: 1, ...(name === undefined ? {} : { name }) });
  const options = timeout === undefined ? {} : { timeout };
  await expect(h1).toBeFocused(options);
  await expect(h1).toHaveAttribute('tabindex', '-1', options);
}
