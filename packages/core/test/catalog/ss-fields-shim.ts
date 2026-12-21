/**
 * Test plumbing for the five form components until catalog-ui #1 wires them into the shared
 * fixture (register.ts, fixture/index.html). It changes no shared file:
 *   - bundles ss-fields-entry.ts in memory (esbuild, no file written, so parallel workers
 *     cannot race) and injects it as an init script, so the elements are defined before mount;
 *   - injects <link> tags for the component CSS after DOMContentLoaded (the page's own
 *     tokens.css and components.css are already linked by fixture/index.html);
 *   - provides axe and reflow matrices that, unlike harness.ts, can run a setup step after
 *     mount (ss-choice-cards and ss-choice-list receive `items` as a property).
 * Remove useFieldComponents() from each spec when the fixture includes the five.
 */
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { build } from 'esbuild';
import type { FixtureSpec } from './fixture/entry';
import { expectAxeClean, MODES, openFixture, rootToken, THEMES } from './harness';

export const FIELD_CSS = [
  'field.css',
  'ss-choice-cards.css',
  'ss-choice-list.css',
  'ss-date.css',
  'ss-stepper.css',
] as const;

export type Setup = (page: Page) => Promise<void>;

let bundle: Promise<string> | undefined;

function bundleText(dir: string): Promise<string> {
  bundle ??= build({
    entryPoints: [`${dir}/ss-fields-entry.ts`],
    bundle: true,
    format: 'iife',
    target: 'es2022',
    write: false,
    logLevel: 'warning',
  }).then((result) => {
    const file = result.outputFiles[0];
    if (file === undefined) throw new Error('esbuild produced no output for ss-fields-entry.ts');
    return file.text;
  });
  return bundle;
}

export function useFieldComponents(): void {
  test.beforeEach(async ({ page }, testInfo) => {
    const dir = testInfo.project.testDir.replaceAll('\\', '/');
    await page.addInitScript({ content: await bundleText(dir) });
    const root = `file://${dir.startsWith('/') ? '' : '/'}${dir}/../../src/catalog`;
    const hrefs = FIELD_CSS.map((file) => encodeURI(`${root}/${file}`));
    await page.addInitScript((urls) => {
      document.addEventListener('DOMContentLoaded', () => {
        for (const href of urls) {
          const link = document.createElement('link');
          link.rel = 'stylesheet';
          link.href = href;
          document.head.append(link);
        }
      });
    }, hrefs);
  });
}

/** axe in every mode x theme, plus OS dark and forced colours, after an optional setup step. */
export function fieldsAxeMatrix(specs: readonly FixtureSpec[], setup?: Setup): void {
  for (const mode of MODES) {
    for (const theme of THEMES) {
      test(`axe: 0 violations, 0 incomplete (${mode}, ${theme})`, async ({ page }, testInfo) => {
        await openFixture(page, testInfo, { mode, theme, specs });
        await setup?.(page);
        await expectAxeClean(page);
      });
    }
    test(`axe: OS dark preference without explicit theme (${mode})`, async ({ page }, testInfo) => {
      await page.emulateMedia({ colorScheme: 'dark' });
      await openFixture(page, testInfo, { mode, specs });
      await setup?.(page);
      expect(await rootToken(page, '--ss-bg')).toBe('#121417'); // AS 4.1 dark --ss-bg
      await expectAxeClean(page);
    });
    test(`axe: forced colours (${mode})`, async ({ page }, testInfo) => {
      await page.emulateMedia({ forcedColors: 'active' });
      await openFixture(page, testInfo, { mode, specs });
      await setup?.(page);
      expect(await rootToken(page, '--ss-bg')).toBe('Canvas');
      await expectAxeClean(page);
    });
  }
}

/** WCAG 1.4.10 (320 px reflow) and 1.4.12 (text spacing): no sideways scroll, nothing clipped. */
export function fieldsReflowMatrix(specs: readonly FixtureSpec[], setup?: Setup): void {
  for (const mode of MODES) {
    test(`reflow at 320 px and text spacing (${mode})`, async ({ page }, testInfo) => {
      await openFixture(page, testInfo, {
        mode,
        theme: 'light',
        specs,
        viewport: { width: 320, height: 640 },
      });
      await setup?.(page);
      const measure = (): Promise<{ sideways: boolean; overflowing: string[] }> =>
        page.evaluate(() => {
          const doc = document.documentElement;
          const overflowing = [...document.querySelectorAll('main *')]
            .filter((el) => el.scrollHeight > el.clientHeight + 1 || el.scrollWidth > el.clientWidth + 1)
            .map((el) => el.tagName.toLowerCase());
          return { sideways: doc.scrollWidth > doc.clientWidth, overflowing };
        });
      expect(await measure()).toEqual({ sideways: false, overflowing: [] });
      // WCAG 1.4.12 minimum values.
      await page.addStyleTag({
        content:
          '* { line-height: 1.5 !important; letter-spacing: 0.12em !important; word-spacing: 0.16em !important; } p { margin-block-end: 2em !important; }',
      });
      expect(await measure()).toEqual({ sideways: false, overflowing: [] });
    });
  }
}
