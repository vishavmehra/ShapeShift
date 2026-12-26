/**
 * The head pointer's opt-in control in a real browser (tests/head/fixture/control.html, served with the hotel's page
 * policy). Real: the catalog, <ss-head-control>, its controller, the dialog presenter and the built chunk with the fake camera
 * (Chromium's --use-fake-device-for-media-stream). Stand-in (?fake=1): a chunk that only reports the statuses a spec tells it,
 * so every state can be walked with axe in every mode. Dwell only: nothing here makes a gesture accept.
 *   - nothing is fetched or opened until the visitor taps; the second tap, not the first, downloads and asks for the camera;
 *   - "Not now" leaves everything closed; stop ends the camera's tracks and takes the calibration mark away;
 *   - the dialog's accept (the real presenter's markup) is never a dwell target, its decline is;
 *   - axe: no violation and nothing incomplete in every state, in 3 modes x (3 themes, OS dark, forced colours).
 */
import { existsSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';

const MODES = ['lean', 'large-simple', 'one-step'] as const;
const THEMES = ['light', 'dark', 'high-contrast'] as const;
const NO_MODELS = 'models/head is empty: run `node tools/fetch-models.mjs` once (it needs the network for the first download)';

const control = (page: Page): Locator => page.locator('ss-head-control');
const button = (page: Page, name: string): Locator => control(page).getByRole('button', { name, exact: true });
const status = (page: Page): Locator => control(page).getByRole('status');
const mark = (page: Page): Locator => page.locator('[data-ss-calibration]');

declare global {
  interface Window {
    __cam: { calls: number; tracks: MediaStreamTrack[] };
  }
}

async function open(page: Page, o: { query?: string; mode?: (typeof MODES)[number]; theme?: (typeof THEMES)[number] } = {}): Promise<void> {
  await page.addInitScript(() => {
    window.__cam = { calls: 0, tracks: [] };
    const devices = navigator.mediaDevices;
    const real = devices.getUserMedia.bind(devices);
    devices.getUserMedia = async (c) => {
      window.__cam.calls += 1;
      const stream = await real(c);
      window.__cam.tracks.push(...stream.getTracks());
      return stream;
    };
  });
  await page.goto(`/control.html${o.query ?? ''}`);
  await page.evaluate(
    ({ mode, theme }) => {
      document.documentElement.setAttribute('data-ss-mode', mode);
      if (theme !== null) document.documentElement.setAttribute('data-ss-theme', theme);
    },
    { mode: o.mode ?? 'lean', theme: o.theme ?? null },
  );
  await expect(button(page, 'Turn on head pointer')).toBeVisible();
}

const cam = (page: Page) => page.evaluate(() => ({ calls: window.__cam.calls, live: window.__cam.tracks.filter((t) => t.readyState === 'live').length }));

test.describe('opt-in, with the real chunk and the fake camera', () => {
  test.beforeEach(({ browserName }, info) => {
    test.skip(browserName !== 'chromium', 'Chromium only: --use-fake-device-for-media-stream is a Chromium switch');
    test.skip(!existsSync(`${info.project.testDir}/dist/shapeshift/shapeshift-head.js`), 'the head chunk is not built (see tests/head/global-setup.ts)');
    test.skip(!existsSync(`${info.project.testDir}/../../models/head/face_landmarker.task`), NO_MODELS);
  });

  test('off by default: one button, and nothing fetched, downloaded or opened', async ({ page }) => {
    const seen: string[] = [];
    page.on('request', (r) => seen.push(new URL(r.url()).pathname));
    await open(page);
    await page.waitForTimeout(500);
    await expect(status(page)).toBeHidden(); // no status line while it is off: the one button says what it is
    expect(seen.filter((p) => p.startsWith('/shapeshift/') && !p.endsWith('.css'))).toEqual([]);
    expect(await cam(page)).toEqual({ calls: 0, live: 0 });
  });

  test('the first tap fetches only the small script and shows the question and the size; no model, no camera', async ({ page }) => {
    const seen: string[] = [];
    page.on('request', (r) => seen.push(new URL(r.url()).pathname));
    await open(page);
    await button(page, 'Turn on head pointer').click();
    await expect(control(page)).toContainText('Your camera is used on this device only.');
    await expect(control(page)).toContainText(/one-time download of about \d+ MB/);
    await expect(button(page, 'Download and start')).toBeVisible();
    expect(seen).toContain('/shapeshift/shapeshift-head.js');
    expect(seen.some((p) => p.includes('/models/') || p.includes('/wasm/'))).toBe(false);
    expect(await cam(page)).toEqual({ calls: 0, live: 0 });
    await button(page, 'Not now').click(); // declining leaves everything closed
    await expect(button(page, 'Turn on head pointer')).toBeVisible();
    expect(await cam(page)).toEqual({ calls: 0, live: 0 });
  });

  test('the second tap downloads and asks for the camera once; the centre mark is up while calibrating; stop ends the tracks and clears the mark', async ({ page }) => {
    await open(page);
    await button(page, 'Turn on head pointer').click();
    await button(page, 'Download and start').click();
    await expect(status(page)).toHaveText('Look at the middle of the screen and keep your head still.', { timeout: 60_000 });
    await expect(mark(page)).toHaveCount(1);
    await expect(mark(page)).toHaveAttribute('aria-hidden', 'true');
    await expect.poll(() => cam(page), { timeout: 30_000 }).toEqual({ calls: 1, live: 1 });
    await button(page, 'Turn off head pointer').click();
    await expect(button(page, 'Turn on head pointer')).toBeVisible();
    await expect(mark(page)).toHaveCount(0);
    await expect.poll(() => cam(page)).toEqual({ calls: 1, live: 0 });
  });
});

test.describe('flags, partner windows and the keyboard', () => {
  test('with ss.head off the control is hidden and paints nothing; on again, it is back', async ({ page }) => {
    await open(page, { query: '?fake=1' });
    await page.evaluate(() => window.ssCtl.setFlags({ 'ss.head': false }));
    await expect(control(page)).toBeHidden();
    await expect(control(page).getByRole('button')).toHaveCount(0);
    await page.evaluate(() => window.ssCtl.setFlags({}));
    await expect(button(page, 'Turn on head pointer')).toBeVisible();
  });

  test('a link that opens a window and a prompt marked for a real tap are never dwell targets; a plain button is', async ({ page }) => {
    await open(page, { query: '?fake=1' });
    const by = Object.fromEntries((await page.evaluate(() => window.ssCtl.windowTargets())).map((t) => [t.label, t]));
    expect(by['Plain button']).toMatchObject({ enabled: true, visible: true });
    expect(by['Partner link']).toMatchObject({ enabled: false, visible: true }); // a script's click cannot open a window (B-02)
    expect(by['Partner prompt']).toMatchObject({ enabled: false, visible: true });
  });

  // accessibility.md 8E: the pause "shortcut" is the visible button reached by Tab, so no key is bound (2.1.4).
  for (const key of ['Enter', 'Space'] as const) {
    test(`Pause is a real button: Tab to it, ${key} pauses, the same place says Resume and keeps focus, ${key} resumes`, async ({ page }) => {
      await open(page, { query: '?fake=1' });
      await button(page, 'Turn on head pointer').click();
      await button(page, 'Download and start').click();
      await page.evaluate(() => window.ssCtl.fakeStatus('tracking'));
      await expect(button(page, 'Pause head pointer')).toBeVisible();
      await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
      for (let i = 0; i < 6 && !(await button(page, 'Pause head pointer').evaluate((el) => el === document.activeElement)); i++) await page.keyboard.press('Tab');
      await expect(button(page, 'Pause head pointer')).toBeFocused(); // reached by Tab alone
      await page.keyboard.press(key);
      await expect(status(page)).toHaveText('Head pointer is paused.');
      await expect(button(page, 'Resume head pointer')).toBeFocused();
      await page.keyboard.press(key);
      await expect(button(page, 'Pause head pointer')).toBeVisible();
    });
  }
});

test.describe('the dialog and the pointer', () => {
  test('the real dialog presenter: its accept is never a dwell target, its decline is', async ({ page }) => {
    await open(page, { query: '?fake=1' });
    const targets = await page.evaluate(() => window.ssCtl.dialogTargets());
    const by = Object.fromEntries(targets.map((t) => [t.label, t]));
    expect(by['No, go back']).toMatchObject({ enabled: true, visible: true });
    expect(by['Yes, book it']).toMatchObject({ enabled: false, visible: true }); // data-ss-no-dwell: a rest on it never accepts
    await page.evaluate(() => window.ssCtl.closeDialog());
  });
});

test.describe('accessibility', () => {
  test('the failure path is words: a script that cannot be had says so, and the same button offers it again', async ({ page }) => {
    await open(page, { query: '?fail=1' });
    await button(page, 'Turn on head pointer').click();
    await expect(status(page)).toHaveText('The head pointer is not available on this device.');
    await expect(button(page, 'Turn on head pointer')).toBeVisible();
  });

  test('the status line is a polite status; the buttons carry their visible names; the mark is hidden from assistive technology', async ({ page }) => {
    await open(page, { query: '?fake=1' });
    await button(page, 'Turn on head pointer').click();
    await button(page, 'Download and start').click();
    await expect(status(page)).toHaveText('Look at the middle of the screen and keep your head still.');
    expect(await status(page).evaluate((el) => el.tagName)).toBe('P');
    await expect(control(page)).toMatchAriaSnapshot(`
      - status: Look at the middle of the screen and keep your head still.
      - button "Turn off head pointer"
    `);
    await expect(mark(page)).toHaveAttribute('aria-hidden', 'true');
  });

  // Every state of the control: off, the question, calibrating, ready, lost, paused, denied, unavailable.
  const STATES: ReadonlyArray<readonly [string, (page: Page) => Promise<void>]> = [
    ['off', async () => undefined],
    ['the question', async (page) => void (await button(page, 'Turn on head pointer').click(), await expect(button(page, 'Download and start')).toBeVisible())],
    ['calibrating', async (page) => void (await button(page, 'Download and start').click(), await expect(mark(page)).toHaveCount(1))],
    ['ready', async (page) => void (await page.evaluate(() => window.ssCtl.fakeStatus('tracking')), await expect(button(page, 'Pause head pointer')).toBeVisible())],
    ['lost', async (page) => void (await page.evaluate(() => window.ssCtl.fakeStatus('lost')), await expect(status(page)).toContainText("Can't see your face"))],
    ['paused', async (page) => void (await page.evaluate(() => window.ssCtl.fakeStatus('paused')), await expect(button(page, 'Resume head pointer')).toBeVisible())],
    ['denied', async (page) => void (await page.evaluate(() => window.ssCtl.fakeStatus('denied')), await expect(status(page)).toContainText('Camera not allowed'))],
    ['unavailable', async (page) => void (await page.evaluate(() => window.ssCtl.fakeStatus('unavailable')), await expect(status(page)).toContainText('not available'))],
  ];
  const clean = async (page: Page, name: string): Promise<void> => {
    await page.evaluate(() => new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))));
    const result = await page.evaluate(() => window.ssCtl.runAxe());
    expect({ state: name, ...result }).toEqual({ state: name, violations: [], incomplete: [] });
  };
  const walk = async (page: Page): Promise<void> => {
    for (const [name, to] of STATES) {
      await to(page);
      await clean(page, name);
    }
  };
  for (const mode of MODES) {
    for (const theme of THEMES) {
      test(`axe in every state (${mode}, ${theme})`, async ({ page }) => {
        await open(page, { query: '?fake=1', mode, theme });
        await walk(page);
      });
    }
    test(`axe in every state (${mode}, OS dark preference)`, async ({ page }) => {
      await page.emulateMedia({ colorScheme: 'dark' });
      await open(page, { query: '?fake=1', mode });
      await walk(page);
    });
    test(`axe in every state (${mode}, forced colours)`, async ({ page }) => {
      await page.emulateMedia({ forcedColors: 'active' });
      await open(page, { query: '?fake=1', mode });
      await walk(page);
    });
  }
});
