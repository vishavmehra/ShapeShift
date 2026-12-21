/**
 * originals-axe: every ORIGINAL (un-shaped) page of the Seabreeze Hotel site passes axe with
 * WCAG 2.2 A/AA tags, in light, dark, forced-colors and reduced-motion, and at 320 px width
 * (no horizontal scroll, WCAG 1.4.10). docs/accessibility.md §2 and §12: originals must be AA-clean
 * by automated checks before SHAPESHIFT touches them. Automated only: not a compliance claim.
 * Pages are discovered from sites/hotel/**\/*.html (not runtime/, plans/ or bridge/), in their cold
 * state: no query string, empty storage.
 */
import { readdirSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import { expectAxeClean, forcedColorsActive } from '../support/a11y';

// bridge/ is a hidden-frame helper that build_network.mjs copies in (not a page a visitor sees).
const EXCLUDED_DIRS = new Set(['runtime', 'plans', 'bridge']);
const HOTEL_DIR = new URL('../../sites/hotel/', import.meta.url);

const PAGES = readdirSync(HOTEL_DIR, { recursive: true })
  .map((p) => p.replaceAll('\\', '/'))
  .filter((p) => p.endsWith('.html') && !EXCLUDED_DIRS.has(p.split('/')[0] ?? ''))
  .sort();

const CONDITIONS = [
  { name: 'light', use: { colorScheme: 'light' } },
  { name: 'dark', use: { colorScheme: 'dark' } },
  { name: 'forced-colors', use: { forcedColors: 'active' } },
  { name: 'reduced-motion', use: { reducedMotion: 'reduce' } },
  { name: '320px', use: { viewport: { width: 320, height: 640 } } },
] as const;

if (PAGES.length === 0) {
  test('originals-axe: no pages found', () => {
    test.skip(true, 'No sites/hotel/**/*.html found (excluding runtime/, plans/): nothing was verified.');
  });
}

for (const condition of CONDITIONS) {
  test.describe(`originals-axe ${condition.name}`, () => {
    test.use(condition.use);
    for (const path of PAGES) {
      test(`${path}`, async ({ page }) => {
        // networkidle: the pages fill in from JSON loaded by module scripts, so wait for those.
        await page.goto(path, { waitUntil: 'networkidle' });
        if (condition.name === 'forced-colors') {
          // Guard: if a browser ignored the emulation this condition would silently test nothing.
          expect(await forcedColorsActive(page), 'forced-colors emulation is active').toBe(true);
        }
        if (condition.name === '320px') {
          const overflow = await page.evaluate(
            () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
          );
          expect.soft(overflow, `horizontal scroll at 320 px on ${path} (px beyond viewport)`).toBeLessThanOrEqual(0);
        }
        await expectAxeClean(page, `${path} [${condition.name}]`);
      });
    }
  });
}
