/**
 * T-498 (performance.md §9F rendering): a screen is built apart and swapped in ONE operation, so the page never shows half a screen and the
 * browser lays out once. The commit does `root.replaceChildren(screen.root)` (packages/core/src/compile/commit.ts), which the DOM reports as a single
 * mutation record that removes the old screen and adds the new one. This watches #ss-root's direct children for a whole booking and checks that every
 * change after the first is exactly that: one added node (never a clear followed by an append, never a piecemeal build).
 * Not asserted: "no layout reads between writes" (performance.md says so too): nothing in a browser reports a forced layout to a page, so it stays a
 * review rule for commit.ts. Chromium only: the commit is the same code in all three engines.
 */
import { expect, test } from '@playwright/test';
import { driveTo, openInMode, surface, watchModel } from '../support/gate';

test.skip(({ browserName }) => browserName !== 'chromium', 'one engine: the commit is the same code in all three');
test.describe.configure({ timeout: 120_000 });

interface Swap {
  added: number;
  removed: number;
}
declare global {
  interface Window {
    __ssSwaps: Swap[];
  }
}

test('every screen change is one replace of #ss-root: one node added in one record, the old one taken out in the same record', async ({ page }) => {
  await watchModel(page);
  await page.addInitScript(() => {
    window.__ssSwaps = [];
    const seen = new WeakSet<Element>();
    const watch = (root: Element): void => {
      if (seen.has(root)) return;
      seen.add(root);
      new MutationObserver((records) => {
        for (const r of records) window.__ssSwaps.push({ added: r.addedNodes.length, removed: r.removedNodes.length });
      }).observe(root, { childList: true }); // direct children only: what the commit replaces
    };
    // #ss-root may be made by the shell after load: look for it as the document grows, and take the records from the moment it exists
    new MutationObserver(() => {
      const root = document.getElementById('ss-root');
      if (root !== null) watch(root);
    }).observe(document, { childList: true, subtree: true });
  });
  await openInMode(page, 'lean', { clock: false });
  await driveTo(page, 'hold');
  await expect(surface(page).getByRole('heading', { level: 1 })).toBeVisible();
  const swaps = await page.evaluate(() => window.__ssSwaps);
  expect(swaps.length, 'screens drawn (the first, then each change)').toBeGreaterThanOrEqual(2);
  swaps.forEach((s, i) => {
    expect(s.added, `record ${i}: one screen added`).toBe(1);
    if (i > 0) expect(s.removed, `record ${i}: the previous screen taken out in the same record`).toBeGreaterThanOrEqual(1);
  });
});
