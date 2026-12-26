/** Shared steps for the control-surface specs (page loading, driving onboarding, setting the page's own look). */
import { expect } from '@playwright/test';
import type { Page } from '@playwright/test';
import { CALIBRATION_MIN_TRIAL_MS, CALIBRATION_TARGETS, CALIBRATION_WARMUP_TARGETS } from '../../packages/core/src/config/thresholds';

export const MODES = ['lean', 'large-simple', 'one-step'] as const;
export type Mode = (typeof MODES)[number];
export const THEMES = ['light', 'dark', 'high-contrast'] as const;
/** What the fixture's stand-in for the shaped page titles itself. */
export const SHAPED: Record<Mode, string> = {
  lean: 'Shaped page (lean)',
  'large-simple': 'Shaped page (large-simple)',
  'one-step': 'Shaped page (one-step)',
};

export async function load(page: Page, query = ''): Promise<void> {
  await page.goto(`/index.html${query}`);
  await page.evaluate(() => window.ssTest.ready);
}

export const press = (page: Page, name: string | RegExp): Promise<void> => page.getByRole('button', { name }).click();

/** The movement time model the pointing check is scripted with: MT = a + b * log2(D / W + 1), in ms. */
export interface Pointer {
  readonly a: number;
  readonly b: number;
}
/** A pointer the fit can recover (steward/calibration/fit.ts), and one that gives it nothing to fit. */
export const GOOD_POINTER: Pointer = { a: 120, b: 80 };
export const FLAT_POINTER: Pointer = { a: 400, b: 0 };

/**
 * Plays the pointing check from "Start" to the last circle with scripted times: the page's clock is set so each tap
 * takes exactly a + b * log2(D / W + 1) ms, and every tap lands on the circle's centre (so D and W are the plan's own).
 * Leaves the page on whatever screen follows the last circle.
 */
export async function playTapCheck(page: Page, pointer: Pointer): Promise<void> {
  let now = 10_000;
  await page.evaluate((t) => window.ssTest.setNow(t), now);
  await press(page, 'Start');
  let from: { fx: number; fy: number } | null = null;
  for (let i = 0; i < CALIBRATION_WARMUP_TARGETS + CALIBRATION_TARGETS; i += 1) {
    const target = await page.evaluate(() => window.ssTest.nextTarget());
    expect(target, `circle ${i + 1} is on show`).not.toBeNull();
    if (target === null) return;
    const distance = from === null ? 0 : Math.hypot(target.fx - from.fx, target.fy - from.fy);
    // The practice circle has no start point (distance 0), so its time would be only `a`; a tap sooner than the bounce guard is ignored.
    now += Math.max(CALIBRATION_MIN_TRIAL_MS + 1, Math.round(pointer.a + pointer.b * Math.log2(distance / target.width + 1)));
    await page.evaluate((t) => window.ssTest.setNow(t), now);
    await page.mouse.click(target.x, target.y);
    from = target;
  }
  await page.evaluate(() => window.ssTest.setNow(null));
}

/** Opens onboarding, answers for `mode`, passes the pointing check (skipped unless `pointer` is given), stops on the summary. */
export async function toSummary(page: Page, mode: Mode, pointer?: Pointer): Promise<void> {
  await press(page, 'Personalise this site');
  if (mode === 'lean') await press(page, /^Standard/);
  else {
    await press(page, /^Large and simple/);
    await press(page, mode === 'one-step' ? /^One step at a time/ : /^Large and simple/);
  }
  await expect(page.getByRole('heading', { name: 'Check how you tap' })).toBeFocused();
  if (pointer === undefined) await press(page, 'Skip');
  else {
    await playTapCheck(page, pointer);
    await expect(page.getByRole('heading', { name: 'Your tap check is done' })).toBeFocused();
    await press(page, 'Continue');
  }
  await expect(page.getByRole('heading', { name: 'Check your settings' })).toBeFocused();
}

/** Onboarding to the end: the shaped page is showing in `mode`, and the profile is saved. */
export async function finish(page: Page, mode: Mode = 'lean'): Promise<void> {
  await toSummary(page, mode);
  await press(page, 'Use these settings');
  await expect(page.getByRole('heading', { name: SHAPED[mode] })).toBeFocused();
}

export const state = (page: Page): Promise<string> => page.evaluate(() => window.ssTest.state());
export const dbExists = (page: Page): Promise<boolean> => page.evaluate(() => window.ssTest.dbExists());

/** The page's own look, the way the shell sets it on the render root; here on <html> so every screen inherits it. */
export const setLook = (page: Page, mode: Mode, theme: string | null): Promise<void> =>
  page.evaluate(
    ({ mode: m, theme: t }) => {
      document.documentElement.setAttribute('data-ss-mode', m);
      if (t !== null) document.documentElement.setAttribute('data-ss-theme', t);
    },
    { mode, theme },
  );
