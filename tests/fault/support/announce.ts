/** Records what the page says in its status and alert regions, for the fault specs. */
import type { Page } from '@playwright/test';

/** Every text that ever sits in a status or alert region, so a message that is spoken and then cleared is still seen. Call before the first goto. */
export async function recordAnnouncements(page: Page): Promise<() => Promise<string[]>> {
  await page.addInitScript(() => {
    const said = new Set<string>();
    (window as unknown as { __said: Set<string> }).__said = said;
    const live = '[role="status"], [role="alert"], [data-ss-alert]';
    const read = (): void => { for (const el of document.querySelectorAll(live)) { const text = el.textContent?.trim(); if (text) said.add(text); } };
    const start = (): void => { new MutationObserver(read).observe(document.documentElement, { subtree: true, childList: true, characterData: true }); read(); };
    if (document.documentElement) start(); else document.addEventListener('DOMContentLoaded', start);
  });
  return () => page.evaluate(() => [...(window as unknown as { __said: Set<string> }).__said]);
}
