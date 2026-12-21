/**
 * Shared helpers for the catalog component specs (*.pw.ts). No Node built-ins: the core
 * tsconfig has `types: []`, so paths are built from testInfo strings.
 */
import { expect, test } from '@playwright/test';
import type { Locator, Page, TestInfo } from '@playwright/test';
import type { FixtureSpec } from './fixture/entry';

export const MODES = ['lean', 'large-simple', 'one-step'] as const;
export type Mode = (typeof MODES)[number];
export const THEMES = ['light', 'dark', 'high-contrast'] as const;
export type Theme = (typeof THEMES)[number];

/**
 * Oracle values copied from docs/config-and-thresholds.md §5 and docs/assets.md §9A (not read
 * from the CSS, so a wrong token fails here). Pixels at the browser default 16 px root.
 */
export const EXPECTED = {
  lean: { target: 44, ring: 3, gap: 8, textPx: 16, lineHeight: 1.5, h1Px: 24 },
  'large-simple': { target: 64, ring: 4, gap: 16, textPx: 18, lineHeight: 1.6, h1Px: 28 },
  'one-step': { target: 64, ring: 4, gap: 24, textPx: 18, lineHeight: 1.6, h1Px: 32 },
} as const satisfies Record<
  Mode,
  { target: number; ring: number; gap: number; textPx: number; lineHeight: number; h1Px: number }
>;

export function fixtureUrl(testInfo: TestInfo): string {
  const dir = testInfo.project.testDir.replaceAll('\\', '/');
  return encodeURI(`file://${dir.startsWith('/') ? '' : '/'}${dir}/fixture/index.html`);
}

export interface OpenOptions {
  readonly mode: Mode;
  /** Omitted: no data-ss-theme attribute, so the OS colour-scheme preference decides. */
  readonly theme?: Theme;
  readonly specs: readonly FixtureSpec[];
  readonly viewport?: { readonly width: number; readonly height: number };
}

export async function openFixture(page: Page, testInfo: TestInfo, o: OpenOptions): Promise<void> {
  if (o.viewport !== undefined) {
    await page.setViewportSize({ width: o.viewport.width, height: o.viewport.height });
  }
  await page.goto(fixtureUrl(testInfo));
  await page.evaluate(
    ({ mode, theme, specs }) => {
      const root = document.documentElement;
      root.setAttribute('data-ss-mode', mode);
      if (theme !== null) root.setAttribute('data-ss-theme', theme);
      window.ssFixture.mount(specs);
    },
    { mode: o.mode, theme: o.theme ?? null, specs: o.specs },
  );
  // Two frames: components that defer work until the browser has seen them in the tree
  // (ss-status initial message, D-53) have finished before a test looks.
  await page.evaluate(
    () => new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))),
  );
}

/** axe-core with WCAG 2.x A/AA, 2.2 AA and best-practice tags: no violations, nothing incomplete. */
export async function expectAxeClean(page: Page): Promise<void> {
  const result = await page.evaluate(() => window.ssFixture.runAxe());
  expect({ violations: result.violations, incomplete: result.incomplete }).toEqual({
    violations: [],
    incomplete: [],
  });
}

export async function rootToken(page: Page, name: string): Promise<string> {
  return page.evaluate(
    (token) => getComputedStyle(document.documentElement).getPropertyValue(token).trim(),
    name,
  );
}

/** Computed outline of a focused element next to the colour --ss-focus-color resolves to. */
export async function readFocusRing(locator: Locator): Promise<{
  style: string;
  width: string;
  color: string;
  expectedColor: string;
  focusVisible: boolean;
}> {
  return locator.evaluate((el) => {
    const cs = getComputedStyle(el);
    const probe = document.createElement('span');
    probe.style.color = cs.getPropertyValue('--ss-focus-color').trim();
    document.body.append(probe);
    const expectedColor = getComputedStyle(probe).color;
    probe.remove();
    return {
      style: cs.outlineStyle,
      width: cs.outlineWidth,
      color: cs.outlineColor,
      expectedColor,
      focusVisible: el.matches(':focus-visible'),
    };
  });
}

/** A step run after the fixture is mounted (for example: open a dialog). */
export type AfterMount = (page: Page) => Promise<void>;

/**
 * axe in every mode x theme, plus OS-dark (no explicit theme) and forced colours.
 * `afterMount` runs after the nodes are mounted and before axe runs. `label` keeps titles unique
 * when one file calls the matrix for more than one state (for example closed and open).
 */
export function axeMatrix(specs: readonly FixtureSpec[], afterMount?: AfterMount, label?: string): void {
  const suffix = label === undefined ? '' : ` [${label}]`;
  for (const mode of MODES) {
    for (const theme of THEMES) {
      test(`axe: 0 violations, 0 incomplete (${mode}, ${theme})${suffix}`, async ({ page }, testInfo) => {
        await openFixture(page, testInfo, { mode, theme, specs });
        await afterMount?.(page);
        await expectAxeClean(page);
      });
    }
    test(`axe: OS dark preference without explicit theme (${mode})${suffix}`, async ({ page }, testInfo) => {
      await page.emulateMedia({ colorScheme: 'dark' });
      await openFixture(page, testInfo, { mode, specs });
      await afterMount?.(page);
      expect(await rootToken(page, '--ss-bg')).toBe('#121417'); // AS 4.1 dark --ss-bg
      await expectAxeClean(page);
    });
    test(`axe: forced colours (${mode})${suffix}`, async ({ page }, testInfo) => {
      await page.emulateMedia({ forcedColors: 'active' });
      await openFixture(page, testInfo, { mode, specs });
      await afterMount?.(page);
      expect(await rootToken(page, '--ss-bg')).toBe('Canvas');
      await expectAxeClean(page);
    });
  }
}

/** WCAG 1.4.10 (320 px reflow) and 1.4.12 (text spacing): no sideways scroll, nothing clipped. */
export function reflowMatrix(specs: readonly FixtureSpec[], afterMount?: AfterMount, label?: string): void {
  const suffix = label === undefined ? '' : ` [${label}]`;
  for (const mode of MODES) {
    test(`reflow at 320 px and text spacing (${mode})${suffix}`, async ({ page }, testInfo) => {
      await openFixture(page, testInfo, {
        mode,
        theme: 'light',
        specs,
        viewport: { width: 320, height: 640 },
      });
      await afterMount?.(page);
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
