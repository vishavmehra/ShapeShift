/**
 * gate, accessibility of the shaped booking (scratchpad/reports/a11y-2026-12-21b.txt, D-109, D-115). Each
 * test names the finding it proves. The shaped pages run (LANDED); the hold watch has its own spec (hold-watch.spec.ts).
 *   refused Continue   3.3.1 and 3.3.3: an empty name or email shows an error summary, and focus goes to it.
 *   dialog buttons   2.5.8 and the large mode's identity: dialog buttons are at least LARGE_MODE_MIN_TARGET_PX, in
 *                    large-simple and one-step, and stacked (catalog 2c96a61).
 *   D-115   a second Continue before the next screen commits advances one step, not two.
 * Time is moved with page.clock (installed by openInMode, so it flows), never by waiting.
 */
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { LARGE_MODE_MIN_TARGET_PX } from '../../packages/core/src/config/thresholds';
import { expectAxeClean } from '../support/a11y';
import { toFields } from '../support/fields';
import { answerDialog, BUTTON, bookNow, driveTo, fillVisible, MODES, openInMode, surface, TITLE, watchModel } from '../support/gate';

test.describe.configure({ timeout: 90_000 }); // each test drives a whole flow, and Firefox and WebKit are slower than Chromium on a busy machine

const LANDED = true;
/** D-115's fix has landed (80f96f9: every tap goes through the intent bus, which refuses the stale press). */
const D115_FIXED = true;

const WAITING = (what: string) => ({ type: 'waiting-on', description: `G3 mode chooser, G6 boot, G7 bundle; and ${what}` }) as const;
type Body = (args: { page: Page }) => Promise<void>;
function gated(title: string, what: string, body: Body): void {
  if (LANDED) test(title, body);
  else test.fixme(title, { annotation: WAITING(what) }, body);
}

test.describe('a refused Continue says why (3.3.1, 3.3.3)', () => {
  // Lean and large-simple ask for the name and the email on one screen; one-step asks for the name alone, then the email.
  const EMPTY_FIELDS = { lean: 2, 'large-simple': 2, 'one-step': 1 } as const;
  for (const mode of MODES) {
    gated(`${mode}: Continue with nothing typed shows an error summary with a link for each empty field, and focus goes to it`,
      'the error summary on a refused tap (shell/taps.ts, dom-surface.ts; a11y finding S2)', async ({ page }) => {
        await watchModel(page);
        await openInMode(page, mode);
        await toFields(page);
        const here = await page.getByRole('heading', { level: 1 }).textContent();
        await surface(page).getByRole('button', { name: BUTTON.primary }).click(); // nothing typed
        const summary = page.locator('ss-error-summary'); // the catalog's element: its name is the contract
        await expect(summary).toBeVisible();
        await expect(summary.getByRole('heading', { level: 2 }), 'focus is on the summary\'s heading (flow.md §14)').toBeFocused();
        const fields = surface(page).getByRole('textbox');
        expect(await fields.count(), `the ${mode} details screen asks for ${EMPTY_FIELDS[mode]} field(s)`).toBe(EMPTY_FIELDS[mode]);
        await expect(summary.getByRole('link'), 'one link for each empty field').toHaveCount(EMPTY_FIELDS[mode]);
        await expect(page.getByRole('heading', { level: 1 })).toHaveText(here ?? ''); // refused: still on the same screen
        for (const field of await fields.all()) await expect(field).toHaveAttribute('aria-invalid', 'true');
        await expectAxeClean(page, `gate: refused Continue, ${mode}`);
        await fillVisible(page); // the error clears once it can be acted on
      });
  }
});

test.describe('dialog buttons in the large and one-step modes (2.5.8)', () => {
  /** Open the hold dialog, measure its buttons, answer yes; then the booking dialog. Returns every button's box. */
  async function measureBothDialogs(page: Page, mode: 'large-simple' | 'one-step'): Promise<{ dialog: string; name: string; x: number; y: number; width: number; height: number }[]> {
    await watchModel(page);
    await openInMode(page, mode);
    await driveTo(page, 'hold');
    await surface(page).getByRole('button', { name: BUTTON.hold }).click();
    const boxes: { dialog: string; name: string; x: number; y: number; width: number; height: number }[] = [];
    const measure = async (label: string): Promise<void> => {
      await expect(page.getByRole('dialog')).toBeVisible();
      for (const button of await page.getByRole('dialog').getByRole('button').all()) {
        const box = await button.boundingBox();
        boxes.push({ dialog: label, name: (await button.textContent()) ?? '', x: box?.x ?? 0, y: box?.y ?? 0, width: box?.width ?? 0, height: box?.height ?? 0 });
      }
    };
    await measure('hold');
    await answerDialog(page, BUTTON.yes);
    // The quote is read before the next screen: driveTo would otherwise read the room's heading again and press Hold twice.
    await expect(page.getByRole('heading', { level: 1, name: TITLE.details })).toBeVisible();
    await driveTo(page, 'book');
    await bookNow(page); // one-step: the teach-back first
    await measure('book');
    return boxes;
  }
  for (const mode of ['large-simple', 'one-step'] as const) {
    gated(`${mode}: both dialogs have buttons at least the large mode's target size`, 'the mode look on the dialog host (80f96f9; shell/boot-site.ts look())', async ({ page }) => {
      for (const b of await measureBothDialogs(page, mode)) {
        expect(b.height, `${b.dialog} dialog, "${b.name}" height`).toBeGreaterThanOrEqual(LARGE_MODE_MIN_TARGET_PX);
        expect(b.width, `${b.dialog} dialog, "${b.name}" width`).toBeGreaterThanOrEqual(LARGE_MODE_MIN_TARGET_PX);
      }
    });

    const stacking: Body = async ({ page }) => {
      const boxes = await measureBothDialogs(page, mode);
      for (const dialog of ['hold', 'book']) {
        const [first, second] = boxes.filter((x) => x.dialog === dialog);
        expect(first && second, `${dialog} dialog has two buttons`).toBeTruthy();
        expect(Math.abs((first?.x ?? 0) - (second?.x ?? 99)), `${dialog}: the buttons share a left edge`).toBeLessThan(2);
        expect((second?.y ?? 0) - ((first?.y ?? 0) + (first?.height ?? 0)), `${dialog}: the second is below the first`).toBeGreaterThanOrEqual(0);
      }
    };
    gated(`${mode}: dialog buttons stack, one under the other (catalog 2c96a61)`, 'the shaped pages', stacking);
  }
});

test.describe('D-115: a stale-screen tap', () => {
  const title = 'Continue pressed twice before the next screen commits advances one step only';
  const body: Body = async ({ page }) => {
    await watchModel(page);
    await openInMode(page, 'one-step');
    await expect(page.getByRole('heading', { level: 1, name: TITLE.dates })).toBeVisible();
    await fillVisible(page);
    await surface(page).getByRole('button', { name: BUTTON.primary }).dblclick(); // the second tap arrives from the screen that just went away
    await expect(page.getByRole('heading', { level: 1, name: TITLE.nights })).toBeVisible(); // one step on, not two
    await expect(page.getByRole('heading', { level: 1, name: TITLE.guests })).toHaveCount(0);
  };
  if (!LANDED) test.fixme(title, { annotation: WAITING('ports: bus.submit with a fresh check (D-115); then drop D115_FIXED to true') }, body);
  else if (D115_FIXED) test(title, body);
  else test.fail(title, { annotation: { type: 'waiting-on', description: 'ports: bus.submit with a fresh check (D-115)' } }, body);

  // A step that was left and is walked again is a new screen with the same title: the stale tap must still be refused.
  gated('a step walked a second time (Back, then Continue twice) advances one step only',
    'the intent bus refuses a tap from a screen that has gone (D-115), including after Back', async ({ page }) => {
      await watchModel(page);
      await openInMode(page, 'one-step');
      await expect(page.getByRole('heading', { level: 1, name: TITLE.dates })).toBeVisible();
      await fillVisible(page);
      await surface(page).getByRole('button', { name: BUTTON.primary }).click();
      await expect(page.getByRole('heading', { level: 1, name: TITLE.nights })).toBeVisible();
      await surface(page).getByRole('button', { name: BUTTON.back }).click();
      await expect(page.getByRole('heading', { level: 1, name: TITLE.dates })).toBeVisible(); // the date step again
      await surface(page).getByRole('button', { name: BUTTON.primary }).dblclick();
      await expect(page.getByRole('heading', { level: 1, name: TITLE.nights })).toBeVisible();
      await expect(page.getByRole('heading', { level: 1, name: TITLE.guests })).toHaveCount(0);
    });
});
