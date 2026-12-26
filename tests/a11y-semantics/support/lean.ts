/**
 * Lean since D-156: the rooms page holds the room that is ticked and then asks the guest's details under the same heading
 * ("Your room", copy key step.room.title.hold). The shared driver (tests/fault/support) looks for the heading "Garden room"
 * before it presses "Hold this room", so on this page it would wait for a Continue that is not there. This presses the hold
 * itself; the driver carries on from the details form.
 */
import { expect } from '@playwright/test';
import type { Page } from '@playwright/test';
import { COPY } from '../../fault/support/copy';
import { answerDialog, screenOf } from '../../fault/support/hotel-flow';

/** On a page that offers "Hold this room": tick the first room, hold it, answer the dialog, wait for the form that follows. False when there is no such button. */
export async function holdOnRoomsPage(page: Page): Promise<boolean> {
  const screen = screenOf(page);
  const hold = screen.getByRole('button', { name: COPY.hold });
  if ((await hold.count()) === 0) return false;
  const room = screen.getByRole('radio', { name: COPY.roomRadio }).first();
  if ((await room.count()) > 0) await room.check();
  await hold.click();
  await answerDialog(page, COPY.yesHold);
  await expect(screen.getByRole('button', { name: COPY.primary })).toBeVisible();
  return true;
}
