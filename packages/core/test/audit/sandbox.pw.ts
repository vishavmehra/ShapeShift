/**
 * The real sandbox audit in Chromium, Firefox and WebKit: aria-hidden offscreen iframe,
 * self-hosted axe-core, analytic checks, over http under the hotel's CSP (script-src 'self',
 * Trusted Types required, policy ss-audit-axe). Run: npx playwright test
 * -c packages/core/test/audit/playwright.config.ts [--project=chromium|firefox|webkit].
 * Every test also fails on a console error or page error, which is where a CSP or Trusted Types
 * refusal shows up.
 */
import { expect, test as base } from '@playwright/test';
import type { Page, TestInfo } from '@playwright/test';
import type { NodeSpec, RunResult, RunSpec } from './fixture/entry';

const url = (): string => `${process.env['SS_AUDIT_ORIGIN'] ?? ''}/index.html`;

// A CSP or Trusted Types refusal is reported as a console error (and a thrown error in the page),
// so every test also asserts the page logged none. The one deliberate network failure is allowed.
const test = base.extend<{ allowed: RegExp[]; pageErrors: string[] }>({
  // A function fixture, because an array value would be read by Playwright as [value, options].
  allowed: async ({}, use) => use([/does-not-exist\.css/iu, /Failed to load resource/iu]),
  pageErrors: [
    async ({ page, allowed }, use) => {
      const seen: string[] = [];
      page.on('console', (m) => m.type() === 'error' && seen.push(m.text()));
      page.on('pageerror', (e) => seen.push(e.message));
      await use(seen);
      expect(seen.filter((t) => !allowed.some((re) => re.test(t))), 'console or page errors').toEqual([]);
    },
    { auto: true },
  ],
});

async function run(page: Page, _info: TestInfo, spec: RunSpec): Promise<RunResult> {
  await page.goto(url());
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

test('the host page is untouched by an audit', async ({ page }) => {
  await page.goto(url());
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


test('the page really runs under the hotel CSP: a hostile inline script is refused', async ({ page, allowed }) => {
  allowed.push(/TrustedScript|Content Security Policy|Trusted Type/iu); // the refusal this test provokes
  await page.goto(url());
  const csp = process.env['SS_AUDIT_CSP'] ?? '';
  expect(csp).toContain("script-src 'self'");
  expect(csp).toContain("require-trusted-types-for 'script'");
  expect(csp).toMatch(/trusted-types [^;]*\bss-audit-axe\b/);
  // Trusted Types refuses the string assignment (it throws); where an engine does not enforce
  // Trusted Types yet, script-src 'self' still refuses the inline script (a violation event).
  const refusedBy = await page.evaluate(
    () =>
      new Promise<string>((resolve) => {
        document.addEventListener('securitypolicyviolation', () => resolve('csp'), { once: true });
        try {
          const s = document.createElement('script');
          s.textContent = 'window.__ran = 1';
          document.head.append(s);
        } catch {
          resolve('trusted-types');
          return;
        }
        setTimeout(() => resolve((window as unknown as { __ran?: number }).__ran === 1 ? 'ran' : 'silent'), 500);
      }),
  );
  test.info().annotations.push({ type: 'inline script refused by', description: refusedBy });
  expect(['trusted-types', 'csp']).toContain(refusedBy);
});

test('the sandbox port refuses any axeUrl that is not the same-origin audit-axe.js (D-77)', async ({ page }) => {
  await page.goto(url());
  const origin = process.env['SS_AUDIT_ORIGIN'] ?? '';
  const results = await page.evaluate(
    ([good, ...bad]) => ({
      good: window.ssAudit.tryPort(good as string),
      bad: (bad as string[]).map((u) => window.ssAudit.tryPort(u)),
    }),
    [`${origin}/dist/audit-axe.js`, 'https://evil.example/audit-axe.js', `${origin}/dist/audit.js`, `${origin}/dist/audit-axe.js?x=1`, 'data:text/javascript,1'],
  );
  expect(results.good).toBe('ok');
  expect(results.bad.every((m) => m === 'axeUrl must be the same-origin audit-axe.js')).toBe(true);
});
