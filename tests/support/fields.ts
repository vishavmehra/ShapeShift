/**
 * To the screen that asks for the name and email, whatever the flow calls it. Lean asks for them on the room's own screen after the
 * hold, the large and one-step modes on a screen of their own; so this goes by what is on the screen, not by a title: press Hold, say
 * yes, wait for the fields. (gate.ts `driveTo(page, 'details')` waits for a title that lean no longer shows.)
 */
import { expect } from '@playwright/test';
import type { Page } from '@playwright/test';
import { answerDialog, BUTTON, driveTo, surface } from './gate';

export async function toFields(page: Page): Promise<void> {
  await driveTo(page, 'hold');
  await surface(page).getByRole('button', { name: BUTTON.hold }).click();
  await answerDialog(page, BUTTON.yes);
  await expect(surface(page).getByRole('textbox').first()).toBeVisible({ timeout: 20_000 });
}
