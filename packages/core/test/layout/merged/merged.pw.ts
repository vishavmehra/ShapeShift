/**
 * The lean screen that asks arrival, nights and guests together (D-156), as the solver writes it and the real catalog
 * renders it, in Chromium, Firefox and WebKit: one h1 with focus, three labelled fields, one primary button, and axe
 * (light, dark and, where the engine can emulate it, forced colours) finds no violation and nothing undecided.
 * Run: npx playwright test -c packages/core/test/layout/merged/playwright.config.ts
 */
import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { derive } from '../../../src/derive/derive';
import { catalogViewFromSchema } from '../../../src/layout/catalog-view';
import { solveRun } from '../../../src/layout/merge-solve';
import type { FieldSpec, StepSpec } from '../../../src/layout/spec';
import type { CopyKey, NeedsProfile, ScreenPlan } from '../../../src/types';
import type { ShowResult, ShowSpec } from '../../compile/fixture/entry';

const key = (s: string): CopyKey => s as CopyKey;
const catalog = catalogViewFromSchema(JSON.parse(readFileSync(new URL('../../../schemas/catalog.schema.json', import.meta.url), 'utf8')));
const copy = {
  'step.dates.title': { text: 'When do you arrive?' },
  'step.dates.title.run': { text: 'Your stay' },
  'step.dates.hint': { text: 'For example, 14 March' },
  'step.nights.title': { text: 'How many nights?' },
  'step.guests.title': { text: 'How many guests?' },
  'action.search.label': { text: 'Show free rooms', boundTo: 'continue' },
  'action.next.label.run': { text: 'Next', boundTo: 'next' },
};
const step = (id: string, f: FieldSpec, over: Partial<StepSpec> = {}): StepSpec => ({
  step: id,
  title: key(`step.${id}.title`),
  fields: [f],
  submit: { label: key(over.submit?.label ?? 'action.continue.label'), action: '$flow.continue' },
  advance: { label: key('action.next.label'), action: '$flow.next' },
  ...(over.secondary ? { secondary: over.secondary } : {}),
});
const field = (name: string, kind: FieldSpec['kind'], extra: Partial<FieldSpec> = {}): FieldSpec => ({ name, kind, label: key(`step.${name === 'checkIn' ? 'dates' : name}.title`), required: true, ...extra });
const specs = [
  step('dates', field('checkIn', 'date', { hint: key('step.dates.hint') })),
  step('nights', field('nights', 'number', { min: 1, max: 14 })),
  step('guests', field('guests', 'number', { min: 1, max: 6 }), { submit: { label: key('action.search.label'), action: '$flow.continue' } }),
];

function lean(): ScreenPlan {
  const profile: NeedsProfile = { v: 1, needs: {}, updated: '2027-01-02', preset: 'keyboard-fast' };
  const [first, ...rest] = specs as [StepSpec, ...StepSpec[]];
  const r = solveRun(first, { rest, title: key('step.dates.title.run') }, { derived: derive(profile), catalog, viewportHeightPx: 800 });
  if (!r.ok || r.count !== 3 || r.value.plans.length !== 1) throw new Error('the hotel run did not merge into one page');
  return r.value.plans[0] as ScreenPlan;
}

const url = (dir: string): string => encodeURI(`file://${dir.startsWith('/') ? '' : '/'}${dir.replaceAll('\\', '/')}/fixture/dist/index.html`);
const show = (page: Page, plan: ScreenPlan): Promise<ShowResult> =>
  page.evaluate((json) => window.ssRender.show(JSON.parse(json) as ShowSpec), JSON.stringify({ plan, copy, data: {}, generation: 1 }));

test.beforeEach(async ({ page }, info) => {
  await page.goto(url(info.project.testDir));
});

test('the merged screen commits with focus on its one h1 and every question labelled', async ({ page }) => {
  expect((await show(page, lean())).outcome).toBe('committed');
  await expect(page.locator('#ss-root h1')).toHaveCount(1);
  await expect(page.locator('#ss-root h1')).toHaveText('Your stay');
  expect(await page.evaluate(() => document.activeElement?.tagName)).toBe('H1');
  const screen = page.locator('#ss-root');
  await expect(screen.getByText('When do you arrive?').first()).toBeVisible();
  await expect(screen.getByRole('spinbutton', { name: /nights/i })).toBeVisible();
  await expect(screen.getByRole('spinbutton', { name: /guests/i })).toBeVisible();
  await expect(screen.getByRole('button', { name: 'Show free rooms' })).toHaveCount(1);
  await expect(screen.getByRole('button')).toHaveCount(1 + 2 * 2); // the primary, plus the two steppers' decrease and increase
});

const looks = [
  { name: 'light', use: { colorScheme: 'light' as const } },
  { name: 'dark', use: { colorScheme: 'dark' as const } },
  { name: 'forced colours', use: { forcedColors: 'active' as const } },
];
for (const look of looks) {
  test.describe(look.name, () => {
    test.use(look.use);
    test(`axe finds no violation and nothing undecided on the merged lean screen (${look.name})`, async ({ page, browserName }) => {
      test.skip(look.name === 'forced colours' && browserName === 'webkit', 'WebKit cannot emulate forced colours');
      await show(page, lean());
      await page.evaluate(() => document.getElementById('ss-root')?.setAttribute('data-ss-mode', 'lean'));
      await page.addScriptTag({ url: new URL('./axe.min.js', page.url()).href });
      const r = await page.evaluate(() =>
        (window as unknown as { axe: { run(c: Element): Promise<{ violations: { id: string }[]; incomplete: { id: string }[] }> } }).axe.run(
          document.getElementById('ss-root') as Element,
        ),
      );
      expect(r.violations.map((v) => v.id)).toEqual([]);
      expect(r.incomplete.map((v) => v.id)).toEqual([]);
    });
  });
}
