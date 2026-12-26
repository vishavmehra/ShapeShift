/**
 * originals-axe: every ORIGINAL (un-shaped) page of the Seabreeze Hotel, Harbour Taxis and Steward sites passes axe with
 * WCAG 2.2 A/AA tags, in light, dark, forced-colors and reduced-motion, and at 320 px width
 * (no horizontal scroll, WCAG 1.4.10). docs/accessibility.md §2 and §12: originals must be AA-clean
 * by automated checks before SHAPESHIFT touches them. Automated only: not a compliance claim.
 * Pages are discovered from sites/<site>/**\/*.html (not runtime/, plans/ or bridge/), in their cold
 * state: no query string, empty storage. The states that need a form filled or a booking made are in
 * taxi-states-axe.spec.ts and hotel-original-booking.spec.ts.
 */
import { readdirSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import { expectAxeClean, forcedColorsActive } from '../support/a11y';
import { resolveTargets } from '../prod-smoke/support/targets';
import { sitePresent, SITE_URLS } from '../support/sites';

// SS_ORIGINALS_BASE=https://shapeshift-hotel.pages.dev runs the same pages against the deployed sites (T-306: "originals pass axe on production"; the taxi and
// the Steward origins are derived as in tests/prod-smoke). Reads only: no booking, no model call. Unset, the pages come from the local static server.
const BASE = process.env['SS_ORIGINALS_BASE'];
const deployed = BASE === undefined || BASE === '' ? undefined : resolveTargets({ BASE_URL: BASE });
const originOf = (site: keyof typeof SITE_URLS): string => deployed?.[site] ?? SITE_URLS[site];

// bridge/ is a hidden-frame helper that build_network.mjs copies in (not a page a visitor sees).
const EXCLUDED_DIRS = new Set(['runtime', 'plans', 'bridge']);
// The Steward is our own site, not a demo owner's, but it meets the same floor (docs/accessibility.md 9E): index.html and privacy.html.
const SITES = ['hotel', 'taxi', 'steward'] as const;

// [site, page] pairs, each site on its own origin (tests/support/sites.ts). A site that is not in the checkout is left out.
const PAGES = SITES.filter(sitePresent).flatMap((site) =>
  readdirSync(new URL(`../../sites/${site}/`, import.meta.url), { recursive: true })
    .map((p) => p.replaceAll('\\', '/'))
    .filter((p) => p.endsWith('.html') && !EXCLUDED_DIRS.has(p.split('/')[0] ?? ''))
    .sort()
    .map((p) => ({ site, path: p })),
);

const CONDITIONS = [
  { name: 'light', use: { colorScheme: 'light' } },
  { name: 'dark', use: { colorScheme: 'dark' } },
  { name: 'forced-colors', use: { forcedColors: 'active' } },
  { name: 'reduced-motion', use: { reducedMotion: 'reduce' } },
  { name: '320px', use: { viewport: { width: 320, height: 640 } } },
] as const;

if (PAGES.length === 0) {
  test('originals-axe: no pages found', () => {
    test.skip(true, 'No sites/*/**/*.html found (excluding runtime/, plans/, bridge/): nothing was verified.');
  });
}

for (const condition of CONDITIONS) {
  test.describe(`originals-axe ${condition.name}`, () => {
    test.use(condition.use);
    for (const { site, path } of PAGES) {
      test(`${site}/${path}`, async ({ page }) => {
        // networkidle: the pages fill in from JSON loaded by module scripts, so wait for those.
        await page.goto(`${originOf(site)}/${path}`, { waitUntil: 'networkidle' });
        if (condition.name === 'forced-colors') {
          // Guard: if a browser ignored the emulation this condition would silently test nothing.
          expect(await forcedColorsActive(page), 'forced-colors emulation is active').toBe(true);
        }
        if (condition.name === '320px') {
          const overflow = await page.evaluate(
            () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
          );
          expect.soft(overflow, `horizontal scroll at 320 px on ${site}/${path} (px beyond viewport)`).toBeLessThanOrEqual(0);
        }
        await expectAxeClean(page, `${site}/${path} [${condition.name}]`);
      });
    }
  });
}
