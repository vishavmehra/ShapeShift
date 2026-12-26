import type { Page } from '@playwright/test';
import { TODAY } from './hotel';

/**
 * Set the page's clock to the day the hotel's dates are written for, and let it keep running.
 * VERIFY IN WEBKIT: with Playwright's fake clock installed the sandbox's live audit fails there and no shaped screen is shown
 * (the same finding as in gate.ts openInMode; repro: scratchpad/integration/b9/webkit-audit.txt). WebKit runs on the machine's own clock.
 */
export const isWebkit = (page: Page): boolean => page.context().browser()?.browserType().name() === 'webkit';

export async function installToday(page: Page): Promise<void> {
  if (isWebkit(page)) return;
  await page.clock.install({ time: new Date(TODAY) });
}
