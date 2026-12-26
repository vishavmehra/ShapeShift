/**
 * T-362 (performance.md §9.1): a screen change leaves one `ss:change:<step>` measure on the page's own timeline, made by the
 * shell extension (packages/core/src/shell/ext/perf.ts, registered in shell/start.ts). The names carry a step id and nothing the
 * visitor typed (R6), and no mark is left behind. Chromium only: the measure is the same code in every engine.
 */
import { expect, test } from '@playwright/test';
import { BUTTON, driveTo, openInMode, surface, watchModel } from '../support/gate';
import { GUEST } from '../support/hotel';

test.skip(({ browserName }) => browserName !== 'chromium', 'one engine: the marks are made by the same code in all three');
test.describe.configure({ timeout: 120_000 });

const NAME = /^ss:change:([a-z][a-z0-9_-]{0,63}|other)$/;

test('every shaped screen change is measured as ss:change:<step>, with no typed text in a name and no mark left behind', async ({ page }) => {
  await watchModel(page);
  await openInMode(page, 'lean', { clock: false }); // the fake clock stubs out performance.mark and measure
  await driveTo(page, 'hold');
  await surface(page).getByRole('button', { name: BUTTON.hold }).click();
  await expect(page.getByRole('dialog')).toBeVisible();
  const name = surface(page).getByRole('textbox', { name: /full name/i });
  if (await name.count()) await name.fill(GUEST.name); // typed text exists on the page; it must not reach a mark name
  const timeline = await page.evaluate(() => ({
    measures: performance.getEntriesByType('measure').map((m) => ({ name: m.name, ms: m.duration })),
    marks: performance.getEntriesByType('mark').map((m) => m.name),
  }));
  const ours = timeline.measures.filter((m) => m.name.startsWith('ss:'));
  expect(ours.length, 'a measure for each screen shown').toBeGreaterThanOrEqual(2);
  for (const m of ours) {
    expect(m.name, 'a closed set of names').toMatch(NAME);
    expect(Number.isFinite(m.ms) && m.ms >= 0, `a real duration for ${m.name}`).toBe(true);
  }
  expect(JSON.stringify(timeline)).not.toMatch(new RegExp(`${GUEST.name}|${GUEST.email}`, 'i'));
  expect(timeline.marks.filter((n) => n.startsWith('ss:')).length, 'at most the screen still being built').toBeLessThanOrEqual(1);
});
