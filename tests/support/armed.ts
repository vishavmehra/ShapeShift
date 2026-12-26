import type { Page } from '@playwright/test';

/**
 * Wait until the open dialog answers presses (or has no arming window): its buttons ignore them for DIALOG_ARM_MS after it opens (NEW-16). Call it right
 * before a Yes or No click. A wait on the element's own state, never a sleep. Not for a test of the arming window itself.
 */
export const waitDialogArmed = (page: Page): Promise<unknown> =>
  // `!== false`: waits while our presenter says "not yet"; a page with the runtime's own dialog (the taxi originals) has no arming window.
  page.waitForFunction(() => (document.querySelector('ss-dialog-presenter') as { armed?: boolean } | null)?.armed !== false);
