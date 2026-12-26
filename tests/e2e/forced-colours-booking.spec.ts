/**
 * Forced colours booking (docs/accessibility.md §9B "Forced colours booking", the release checklist; T-899; WCAG 1.4.11, 1.4.3 under the
 * visitor's own colours): the whole shaped booking in each mode with Windows-style forced colours on. Every screen gets the gate's checks (focus
 * on the h1, axe, which under forced colours swaps its colour-contrast rule for the measured replacement in tests/support/a11y.ts), both
 * dialogs are answered, the booking is made and no model is called. Chromium only: it is the engine that emulates forced colours here
 * (Firefox does too, and is covered for the original pages in originals-axe.spec.ts; WebKit has no emulation).
 */
import { expect, test } from '@playwright/test';
import { forcedColorsActive } from '../support/a11y';
import { driveTo, MODES, openInMode, surface, TITLE, watchModel } from '../support/gate';

test.skip(({ browserName }) => browserName !== 'chromium', 'forced-colours emulation is Chromium here');
test.describe.configure({ timeout: 180_000 });

for (const mode of MODES) {
  test(`${mode}: the whole booking works with forced colours on, every screen passes the gate's checks`, async ({ page }) => {
    const model = await watchModel(page);
    await page.emulateMedia({ forcedColors: 'active' });
    await openInMode(page, mode);
    expect(await forcedColorsActive(page), 'forced colours are on for this page').toBe(true);
    const seen = await driveTo(page, 'result');
    expect(seen.some((title) => TITLE.booked.test(title)), `screens: ${seen.join(' > ')}`).toBe(true);
    await expect(surface(page).getByRole('heading', { level: 1, name: TITLE.booked })).toBeVisible();
    expect(await forcedColorsActive(page), 'still on at the end').toBe(true);
    expect(model.calls(), 'requests to /llm/').toBe(0);
  });
}
