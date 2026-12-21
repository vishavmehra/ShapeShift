/**
 * The real sandbox audit in Chromium: aria-hidden offscreen iframe, self-hosted axe-core,
 * analytic checks. Run: npx playwright test -c packages/core/test/audit/playwright.config.ts
 * --project=chromium. Firefox and WebKit are still to run (VERIFY IN BROWSER).
 */
import { expect, test } from '@playwright/test';
import type { Page, TestInfo } from '@playwright/test';
import type { NodeSpec, RunResult, RunSpec } from './fixture/entry';

const url = (info: TestInfo): string => {
  const dir = info.project.testDir.replaceAll('\\', '/');
  return encodeURI(`file://${dir.startsWith('/') ? '' : '/'}${dir}/fixture/index.html`);
};

async function run(page: Page, info: TestInfo, spec: RunSpec): Promise<RunResult> {
  await page.goto(url(info));
  return page.evaluate((s) => window.ssAudit.run(s), spec);
}

const h1: NodeSpec = { tag: 'h1', text: 'Choose a room' };
const goButton: NodeSpec = { tag: 'button', attrs: { type: 'button' }, text: 'Choose Garden room' };
const clean: RunSpec = { nodes: [h1, { tag: 'p', text: 'Three rooms are free.' }, goButton], stylesheets: ['./frame.css'], minTargetPx: 64 };

test('a clean screen passes axe and the analytic checks', async ({ page }, info) => {
  const r = await run(page, info, clean);
  expect(r.outcome.rules).toEqual([]);
  expect(r.outcome.checks).toMatchObject({ axe: { violations: 0, incomplete: 0 }, analytic: 'pass' });
  expect(r.outcome.checks.axe.rulesVersion).toMatch(/^4\.\d+\.\d+/);
  expect(r.outcome.result).toBe('pass');
});

test('the frame is aria-hidden, out of the tab order, past the right edge, then removed', async ({ page }, info) => {
  const r = await run(page, info, clean);
  expect(r.during).toMatchObject({ ariaHidden: 'true', tabIndex: -1, innerWidth: 390, lang: 'en-IN', dir: 'ltr' });
  expect(r.during?.left).toBeGreaterThanOrEqual(r.during?.hostWidth ?? Infinity);
  expect(r.framesAfter).toBe(0);
});

test('the host page is untouched by an audit', async ({ page }, info) => {
  await page.goto(url(info));
  const before = await page.evaluate(() => document.getElementById('host')?.innerHTML);
  const r = await page.evaluate((s) => window.ssAudit.run(s), clean);
  expect(r.hostHtmlAfter).toBe(before);
});

test('lang and dir come from the plan locale', async ({ page }, info) => {
  const r = await run(page, info, { ...clean, lang: 'hi-IN', dir: 'rtl' });
  expect(r.during).toMatchObject({ lang: 'hi-IN', dir: 'rtl' });
});

test('an axe violation fails the audit and names the rule', async ({ page }, info) => {
  const r = await run(page, info, { ...clean, nodes: [h1, { tag: 'img', attrs: { src: 'data:image/gif;base64,R0lGODlhAQABAAAAACw=' } }, goButton] });
  expect(r.outcome.result).toBe('fail');
  expect(r.outcome.checks.axe.violations).toBeGreaterThan(0);
  expect(r.outcome.rules).toContain('image-alt');
});

test('an unnamed button fails', async ({ page }, info) => {
  const r = await run(page, info, { ...clean, nodes: [h1, { tag: 'button', attrs: { type: 'button' } }] });
  expect(r.outcome.result).toBe('fail');
  expect(r.outcome.rules).toContain('button-name');
});

test('axe "incomplete" counts as a failure (text over a gradient cannot be decided)', async ({ page }, info) => {
  const grad = { tag: 'p', attrs: { style: 'background-image: linear-gradient(90deg, #fff, #000); color: #777' }, text: 'Total for your stay' };
  const r = await run(page, info, { ...clean, nodes: [h1, grad, goButton] });
  expect(r.outcome.checks.axe.incomplete).toBeGreaterThan(0);
  expect(r.outcome.result).toBe('fail');
});

test('a target under the mode floor fails the analytic check even though axe passes', async ({ page }, info) => {
  const small = { tag: 'button', attrs: { type: 'button', style: 'min-width:0;min-height:0;width:30px;height:30px' }, text: 'Go' };
  const r = await run(page, info, { ...clean, nodes: [h1, small] });
  expect(r.outcome.checks.analytic).toBe('fail');
  expect(r.outcome.rules).toContain('target-size');
});

test('a second h1 fails the analytic check', async ({ page }, info) => {
  const r = await run(page, info, { ...clean, nodes: [h1, { tag: 'h1', text: 'Another' }, goButton] });
  expect(r.outcome.rules).toContain('heading-one');
  expect(r.outcome.result).toBe('fail');
});

test('an empty frame is a failure, never a vacuous pass', async ({ page }, info) => {
  const r = await run(page, info, { ...clean, nodes: [] });
  expect(r.outcome.result).toBe('fail');
});

test('a missing stylesheet fails closed and still removes the frame', async ({ page }, info) => {
  const r = await run(page, info, { ...clean, stylesheets: ['./does-not-exist.css'] });
  expect(r.outcome.result).toBe('fail');
  expect(r.outcome.rules).toEqual(['error']);
  expect(r.framesAfter).toBe(0);
});

