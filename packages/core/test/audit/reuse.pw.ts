/**
 * The reused audit frame (NEW-12), in Chromium, Firefox and WebKit, over http under the hotel CSP like sandbox.pw.ts.
 * Run: npx playwright test -c packages/core/test/audit/playwright.config.ts reuse [--project=chromium|firefox|webkit].
 * Page side: fixture/reuse.ts. A console or page error fails every test (a CSP or Trusted Types refusal shows up there).
 */
import { expect, test as base } from '@playwright/test';
import type { Page } from '@playwright/test';
import { MARKS } from './fixture/marks';

const test = base.extend<{ pageErrors: string[] }>({
  pageErrors: [
    async ({ page }, use) => {
      const seen: string[] = [];
      page.on('console', (m) => m.type() === 'error' && seen.push(m.text()));
      page.on('pageerror', (e) => seen.push(e.message));
      await use(seen);
      expect(seen.filter((t) => !/does-not-exist\.css|Failed to load resource/iu.test(t)), 'console or page errors').toEqual([]);
    },
    { auto: true },
  ],
});
const open = async (page: Page): Promise<void> => void (await page.goto(`${process.env['SS_AUDIT_ORIGIN'] ?? ''}/index.html`));

test('one frame serves three audits: the same iframe, one frame between them, engine and axe loaded once', async ({ page }) => {
  await open(page);
  const r = await page.evaluate(() => window.ssReuse.rhythm());
  expect(r.results).toEqual(['pass', 'pass', 'pass']);
  expect(r.sameFrame).toBe(true);
  expect(r.framesBetween).toEqual([1, 1, 1]);
  expect(new Set(r.scripts).size).toBe(1); // no script was added by a later audit
});

test('no text, value, label, attribute, style or title of the last screen survives the wipe (R6)', async ({ page }) => {
  await open(page);
  const r = await page.evaluate(() => window.ssReuse.reset());
  // Positive control: every mark was in the frame while the messy screen was drawn, so a missing mark below means it was wiped.
  for (const m of MARKS) expect(r.during, `${m} was drawn`).toContain(m);
  for (const m of MARKS) expect(r.after, `${m} survived`).not.toContain(m);
  expect(r.after).toBe(r.fresh); // the whole document is what a frame holds right after it loads
  expect(r.title).toBe('ss-audit');
  expect(r.start).toEqual({ bodyChildren: 1, rootChildren: 0, bodyText: '' }); // the next audit begins on an empty `<main>`
  expect(r.sameFrame).toBe(true);
  expect(r.results[1]).toBe('pass'); // the messy screen may fail its audit (a verdict keeps the frame); the clean one after it passes
});

for (const kind of ['error', 'timeout'] as const) {
  test(`an audit that ends in ${kind} drops the frame and the next audit gets a new one with engine and axe`, async ({ page }) => {
    await open(page);
    const r = await page.evaluate((k) => window.ssReuse.discard(k), kind);
    expect(r.rules).toEqual([kind]);
    expect(r.oldConnected).toBe(false);
    expect(r.rebuilt).toBe(true);
    expect(r.frames).toBe(1);
    expect([r.hasAxe, r.hasCatalog]).toEqual([true, true]);
    expect(r.next).toBe('pass');
  });
}

test('dispose drops the kept frame, also one still loading, and builds nothing', async ({ page }) => {
  await open(page);
  const r = await page.evaluate(() => window.ssReuse.dispose());
  expect(r).toEqual({ afterDispose: 0, oneShotFrames: 0, oneShot: 'pass', droppedMidBuild: 0, rewarmed: 1 });
});

test('a second audit that starts while the kept frame is busy gets a frame of its own', async ({ page }) => {
  await open(page);
  const r = await page.evaluate(() => window.ssReuse.busy());
  expect(r).toEqual({ results: ['pass', 'pass'], framesAfter: 1, secondUsedOwnFrame: true });
});

test('a warm-up that fails resolves, leaves no frame, and is not tried again until a drop', async ({ page }) => {
  await open(page);
  const r = await page.evaluate(() => window.ssReuse.failedWarm());
  expect(r).toEqual({ frames: 0, framesAfterSecondWarm: 0 });
});

/** 8 screens, each audited in a new frame and twice in the kept one: WebKit took 50.7 s for this on a busy machine, past Playwright's 30 s default. A test choice, not a product number. */
const VERDICTS_TEST_MS = 180_000;

test('verdicts are the same from a fresh frame and from a kept one, in either order of screens', async ({ page }) => {
  test.setTimeout(VERDICTS_TEST_MS);
  await open(page);
  const rows = await page.evaluate(() => window.ssReuse.equal());
  expect(rows.map((r) => r.name)).toEqual(['clean', 'image-alt', 'button-name', 'gradient', 'small-target', 'second-h1', 'label', 'messy']);
  for (const row of rows) {
    expect(row.warm, `${row.name} kept`).toEqual(row.fresh);
    expect(row.warmReversed, `${row.name} kept, reversed`).toEqual(row.fresh);
  }
  const by = Object.fromEntries(rows.map((r) => [r.name, (r.fresh as { result: string }).result]));
  expect(by['clean']).toBe('pass');
  expect(by['image-alt']).toBe('fail'); // the set holds failures too: equal verdicts are not all passes
  expect(by['small-target']).toBe('fail');
});

test('offline, a kept frame is not lent: the audit fails closed like a new frame would; back online the same frame audits again (FX-08b)', async ({ page, context }) => {
  await open(page);
  await page.evaluate(() => window.ssReuse.keep());
  const before = await page.evaluate(() => window.ssReuse.auditKept());
  expect(before).toMatchObject({ result: 'pass', online: true });
  await context.setOffline(true);
  const offline = await page.evaluate(() => window.ssReuse.auditKept());
  expect(offline.online).toBe(false); // the signal the guard reads is set in this engine
  expect(offline).toMatchObject({ result: 'fail', rules: ['error'], frames: 1 }); // refused, and the kept frame is still there
  await context.setOffline(false);
  expect(await page.evaluate(() => window.ssReuse.auditKept())).toMatchObject({ result: 'pass', online: true });
});

/** Test choices, not product numbers: a stop wide enough for WebKit under the clock on a busy machine, and the test limit above it. */
const CLOCK_STOP_MS = 30_000;
const CLOCK_TEST_MS = 120_000;

// Playwright's running fake clock (page.clock.install, as the gate and e2e use) patches setTimeout in the page and in the frame. Axe yields
// to the engine with 64 `setTimeout(0)` per run: in WebKit that cost about 3 times more under the clock (1.1 s against 3.8 s measured, busy host),
// enough to pass the 4 s stop of the shipped audit, so the gate skips the clock in WebKit (tests/support/gate.ts). Nothing in the audit waits
// on a timer that never fires: with a wide stop, a warmed and an unwarmed audit both reach their verdict in every engine.
test('under Playwright\'s running fake clock the audit still reaches its verdict, warmed or not (WebKit is slower, not stuck)', async ({ page }) => {
  test.setTimeout(CLOCK_TEST_MS);
  // VERIFY IN WEBKIT: the slowdown is the clock's own timer driver (a Playwright clock detail), not a freeze; re-measure on a new Playwright version.
  await page.clock.install({ time: new Date('2026-12-21T09:00:00+05:30') });
  await open(page);
  for (const warmed of [false, true]) {
    expect(await page.evaluate(([w, ms]) => window.ssReuse.once(w as boolean, ms as number), [warmed, CLOCK_STOP_MS]), `warmed=${String(warmed)}`)
      .toMatchObject({ result: 'pass', rules: [] });
  }
});
