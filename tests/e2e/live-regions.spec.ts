/**
 * live regions (F11, decided; docs/accessibility.md, docs/flow.md §14 "Announcement"): on the fully wired hotel page, with the
 * voice and head controls offered (flags on by default), across every screen change of a whole booking in each mode:
 *   - the chrome status regions (ss-personalise-button, ss-voice-control, ss-head-control, and those in the ss-preferences and
 *     ss-dialog-talk modals) hold no text when the screen comes up and write none while it does;
 *   - no more than MAX_LIVE_REGIONS_PER_SCREEN plan live regions change on one screen.
 * The spy is tests/support/regions.ts. A negative control proves it sees a chrome write and a third plan region.
 */
import { expect, test } from '@playwright/test';
import { MAX_LIVE_REGIONS_PER_SCREEN } from '../../packages/core/src/config/thresholds';
import { driveTo, MODES, openInMode, watchModel } from '../support/gate';
import { CHROME, LIVE, watchRegions } from '../support/regions';

test.describe.configure({ timeout: 120_000 }); // each test drives a whole booking, slower in Firefox and WebKit on a busy machine

/** Stay, room, review and the booking's result: the fewest screens a whole booking shows in any mode. */
const LEAST_SCREENS = 4;
const DIALOG = 'dialog: ';

test.describe('live regions: the chrome stays silent and a screen changes at most two plan regions (F11)', () => {
  for (const mode of MODES) {
    test(`${mode}: on every screen of a booking`, async ({ page }) => {
      test.slow();
      const regions = await watchRegions(page);
      await watchModel(page);
      await openInMode(page, mode);
      // The controls are offered: without them this test would measure a page that has nothing to keep quiet.
      await expect(page.locator('ss-voice-control'), 'the voice control is on the page (flag ss.voice)').toHaveCount(1);
      await expect(page.locator('ss-head-control'), 'the head control is on the page (flag ss.head)').toHaveCount(1);
      await regions.arm();
      const walked = await driveTo(page, 'result');
      const epochs = await regions.epochs();
      const screens = epochs.map((e) => e.screen);

      expect(epochs.length, `the walk showed at least ${LEAST_SCREENS} screens`).toBeGreaterThanOrEqual(LEAST_SCREENS);
      for (const title of walked.filter((t) => !t.startsWith(DIALOG))) expect(screens, `the screen "${title}" was measured`).toContain(title);
      expect(epochs.some((e) => e.planWrites.length > 0), 'the spy saw at least one plan region written (the busy line while a read runs)').toBe(true);

      for (const e of epochs) {
        const where = `${mode}, screen "${e.screen}"`;
        expect.soft(e.chromeAtStart, `${where}: the chrome status regions are empty when the screen comes up`).toEqual([]);
        expect.soft(e.chromeWrites, `${where}: the chrome status regions write nothing on a screen change`).toEqual([]);
        const changed = new Set(e.planWrites.map((w) => w.split(': ')[0]));
        expect.soft(changed.size, `${where}: at most ${MAX_LIVE_REGIONS_PER_SCREEN} plan live regions change (changed: ${[...changed].join(', ')})`).toBeLessThanOrEqual(MAX_LIVE_REGIONS_PER_SCREEN);
      }
      expect.soft(await regions.chromeNow(), `${mode}: the chrome status regions are empty at the end of the booking`).toEqual([]);
    });
  }
});

test.describe('the check itself', () => {
  test('negative control: a chrome write and a third plan region are both reported, a rewrite of the same words and a clearing are not', async ({ page }) => {
    const regions = await watchRegions(page);
    await page.goto('about:blank');
    await page.evaluate(
      ({ chrome }) => {
        const host = chrome.split(', ')[1] ?? 'ss-voice-control';
        document.body.innerHTML = `<main id="ss-root"><h1>One</h1><p id="a" role="status">kept</p></main><${host}><p id="c" role="status"></p></${host}>`;
      },
      { chrome: CHROME },
    );
    await regions.arm();
    await page.evaluate(() => {
      const root = document.querySelector('#ss-root') as HTMLElement;
      (root.querySelector('h1') as HTMLElement).textContent = 'Two';
      (root.querySelector('#a') as HTMLElement).textContent = 'kept'; // the same words again: not a change
      for (const id of ['x', 'y', 'z']) {
        const p = document.createElement('p');
        p.setAttribute('role', 'status');
        p.id = id;
        p.textContent = id; // three new plan regions with text
        root.append(p);
      }
      (document.querySelector('#c') as HTMLElement).textContent = 'Voice is on.'; // a chrome write
    });
    await expect.poll(async () => (await regions.epochs()).length).toBe(2);
    const second = (await regions.epochs())[1];
    expect(second?.screen).toBe('Two');
    expect(new Set(second?.planWrites.map((w) => w.split(': ')[0])).size, 'three plan regions changed').toBe(3);
    expect(second?.chromeWrites, 'the chrome write was seen').toEqual(['p#c: Voice is on.']);
    await page.evaluate(() => void ((document.querySelector('#c') as HTMLElement).textContent = ''));
    expect(await regions.chromeNow(), 'a cleared chrome region holds nothing').toEqual([]);
    expect(LIVE.includes('[role="status"]'), 'the spy looks for role=status').toBe(true);
  });
});
