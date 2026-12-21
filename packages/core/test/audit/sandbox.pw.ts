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

// a11y S2: the frame is laid out with the visitor's tokens, so the target-size floor (I5) is judged
// on the screen the visitor sees. The real catalog stylesheet is linked, as on the page. The
// catalog's elements are not defined in the frame's realm yet, so a screen is the same light DOM
// they draw (`ss-button > button`), which is what the catalog CSS styles. host.css stands for the
// site's own paint behind the screen: the catalog does not paint a page background, and every
// contrast pair in tokens.css is measured against --ss-bg, so a host must paint it (see report).
const catalogScreen: NodeSpec[] = [
  h1,
  { tag: 'p', text: 'Three rooms are free.' },
  { tag: 'ss-button', attrs: { variant: 'primary' }, children: [{ tag: 'button', attrs: { type: 'button' }, text: 'Choose Garden room' }] },
  { tag: 'ss-button', children: [{ tag: 'button', attrs: { type: 'button' }, text: 'Back' }] },
];
const withCatalog = (over: Partial<RunSpec>): RunSpec => ({ nodes: catalogScreen, stylesheets: ['./dist/css/catalog.css', './host.css'], ...over });
const MODES = [['lean', 44], ['large-simple', 64], ['one-step', 64]] as const;
const THEMES = [['light', false], ['dark', false], ['high-contrast', true]] as const;

for (const [mode, floor] of MODES) {
  for (const [theme, highContrast] of THEMES) {
    test(`audit frame carries the ${mode} tokens in the ${theme} theme: buttons are at least ${floor}px and the screen passes`, async ({ page }, info) => {
      await page.emulateMedia({ colorScheme: theme === 'dark' ? 'dark' : 'light' });
      const r = await run(page, info, withCatalog({ mode, highContrast }));
      expect(r.during?.buttonHeights.length).toBe(2);
      for (const h of r.during?.buttonHeights ?? []) expect(h).toBeGreaterThanOrEqual(floor);
      expect(r.outcome.rules).toEqual([]);
      expect(r.outcome.result).toBe('pass');
    });
  }
}

test('without the tokens the large-simple floor is judged against a lean-sized frame (the S2 false fail)', async ({ page }, info) => {
  const r = await run(page, info, withCatalog({ mode: 'large-simple', skipTokens: true }));
  expect(Math.min(...(r.during?.buttonHeights ?? [0]))).toBeLessThan(64);
  expect(r.outcome.rules).toContain('target-size');
  expect(r.outcome.result).toBe('fail');
});

// D-77: the frame may run the engine bundle (and only it, besides audit-axe.js) so the catalog is
// defined in the frame's own window. Under the hotel CSP (script-src 'self', Trusted Types required)
// the module script goes through the ss-audit-axe policy; the console-error guard above is where a
// refusal would show. The host page never defines the catalog here.
test('with catalogUrl the frame runs the engine bundle: the catalog is defined in the frame and not in the host', async ({ page }, info) => {
  const r = await run(page, info, { ...clean, catalog: true });
  expect(r.during?.definedInFrame).toEqual(['ss-button', 'ss-dialog-presenter']);
  expect(r.during?.definedInHost).toEqual([]);
  expect(r.during?.probeUpgraded).toBe(true); // a real ss-button drew its native button in the frame
  expect(r.outcome.result).toBe('pass');
  expect(r.framesAfter).toBe(0);
});

test('a port built without catalogUrl leaves the frame without the catalog', async ({ page }, info) => {
  const r = await run(page, info, clean);
  expect(r.during?.definedInFrame).toEqual([]);
  expect(r.during?.definedInHost).toEqual([]);
  expect(r.during?.probeUpgraded).toBe(false);
});

test('the port refuses a catalogUrl that is not the same-origin shapeshift.js', async ({ page }) => {
  await page.goto(url());
  const r = await page.evaluate(
    ({ origin }) => ({
      good: window.ssAudit.tryPort('./dist/audit-axe.js', './dist/shapeshift.js'),
      bad: [
        'https://evil.example/shapeshift.js',
        `${origin}/dist/shapeshift.js?x=1`,
        `${origin}/dist/audit-axe.js`,
        `${origin}/dist/other.js`,
        'javascript:alert(1)',
      ].map((u) => window.ssAudit.tryPort('./dist/audit-axe.js', u)),
    }),
    { origin: process.env['SS_AUDIT_ORIGIN'] ?? '' },
  );
  expect(r.good).toBe('ok');
  expect(r.bad).toEqual(Array(5).fill('catalogUrl must be the same-origin shapeshift.js'));
});

// The frame is another realm: its elements are not instances of the host's HTMLInputElement, so a
// name read behind `instanceof` is lost and the audit refuses a screen with a labelled field (the
// nights and guests steppers of the booking flow).
const big = 'min-width:48px;min-height:48px';
const fields: NodeSpec[] = [
  { tag: 'label', attrs: { for: 'n' }, text: 'Nights' },
  { tag: 'input', attrs: { id: 'n', type: 'number', min: '1', max: '9', style: big } },
  { tag: 'label', attrs: { for: 't' }, text: 'Room type' },
  { tag: 'select', attrs: { id: 't', style: big }, children: [{ tag: 'option', text: 'Garden' }] },
  { tag: 'label', attrs: { for: 'm' }, text: 'Notes' },
  { tag: 'textarea', attrs: { id: 'm', style: big } },
  { tag: 'label', text: 'Guests ', children: [{ tag: 'input', attrs: { type: 'number', min: '1', max: '4', style: big } }] },
  { tag: 'input', attrs: { type: 'submit', value: 'Pay now', style: big } },
];

test('a field in the frame keeps the name its label gives it (the frame is another realm)', async ({ page }, info) => {
  const r = await run(page, info, { ...clean, minTargetPx: 24, nodes: [h1, ...fields] });
  expect(r.during?.realmShared, 'the premise: the frame has its own HTMLInputElement').toBe(false);
  expect(r.during?.controlNames).toEqual(['Nights', 'Room type', 'Notes', 'Guests', 'Pay now']);
  expect(r.outcome.rules).not.toContain('control-name');
  expect(r.outcome.result).toBe('pass');
});

test('a field with no label still fails by name, in the other realm too', async ({ page }, info) => {
  const bare = { tag: 'input', attrs: { type: 'number', style: big } };
  const r = await run(page, info, { ...clean, minTargetPx: 24, nodes: [h1, bare] });
  expect(r.during?.controlNames).toEqual(['']);
  expect(r.outcome.rules).toContain('control-name');
  expect(r.outcome.result).toBe('fail');
});

test('the real ss-stepper in the frame is named: its input by its label, its buttons by their aria-label', async ({ page }, info) => {
  const stepper = { tag: 'ss-stepper', attrs: { label: 'Nights', name: 'nights', min: '1', max: '9', value: '2', required: '' } };
  const r = await run(page, info, { ...clean, catalog: true, nodes: [h1, stepper] });
  expect(r.during?.controlNames).toEqual(['Decrease Nights', 'Nights', 'Increase Nights']);
  expect(r.outcome.rules).not.toContain('control-name');
});
