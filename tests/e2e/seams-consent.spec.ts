/**
 * seams (3 of 3): consent. Same page and runtime as seams.spec.ts (see its header). (c) a consent "no"
 * blocks a peer call, and our port never says "always"; (d) detach with no saved handler declines peers.
 *
 * A real peer call is not exercised: the hotel links to no peer. What is exercised is the engine's own
 * requestConsent(), the one function every peer call goes through. That the runner then stops on
 * "decline" is read from runner.js (lines 275, 608, 653: `decision === "decline"`), not run.
 */
import { expect, test } from '@playwright/test';
import { countDialogOpens, dialogOpens } from '../support/assistant';
import type { ConsentInfo } from '../support/seams';
import { answer, dialog, HOLD_ARGS, openSeams } from '../support/seams';

const PEER: ConsentInfo = {
  kind: 'network',
  phase: 'call',
  peerLabel: 'Taxi Co',
  peerOrigin: 'taxi.example',
  requestText: `Please book a taxi for two people to the Seabreeze Hotel on the 14th of March 2027. ${'We have two large bags. '.repeat(8)}`,
  est: { totalTokens: 120, costText: 'free' },
};
const ask = (page: import('@playwright/test').Page) => page.evaluate((info) => window.__seams.engine.requestConsent(info), PEER);

test.describe('(c) consent: "no" blocks a peer call, and our port never says "always"', () => {
  test('Don\'t allow gives "decline"; the card shows the whole request, which is longer than the runtime\'s 140-character card', async ({ page }) => {
    await openSeams(page);
    await page.evaluate(() => window.__seams.attach());
    expect(PEER.requestText.length).toBeGreaterThan(140);
    const decision = ask(page);
    await expect(dialog(page, 'Send your request to Taxi Co?')).toContainText(PEER.requestText.trim());
    await answer(page, 'Send your request to Taxi Co?', "Don't allow");
    expect(await decision).toBe('decline');
  });

  test('Esc is a "no" too', async ({ page }) => {
    await openSeams(page);
    await page.evaluate(() => window.__seams.attach());
    const decision = ask(page);
    await expect(dialog(page, 'Send your request to Taxi Co?')).toBeVisible();
    await page.keyboard.press('Escape');
    expect(await decision).toBe('decline');
  });

  test('Allow gives "allow" once: nothing is remembered, so the next call asks again', async ({ page }) => {
    await countDialogOpens(page);
    await openSeams(page);
    await page.evaluate(() => window.__seams.attach());
    for (const round of [1, 2, 3]) {
      const decision = ask(page);
      await answer(page, 'Send your request to Taxi Co?', 'Allow');
      expect(await decision, `round ${round}`).toBe('allow');
    }
    expect(await dialogOpens(page)).toBe(3);
    expect(await page.evaluate(() => window.__seams.engine.consent.size)).toBe(0); // the runtime never saw "always"
  });

  test('control: with no handler the runtime allows every peer call, with no card at all', async ({ page }) => {
    await countDialogOpens(page);
    await openSeams(page);
    await page.evaluate(() => { window.__seams.engine.onConsent = null; });
    expect(await ask(page)).toBe('allow');
    expect(await dialogOpens(page)).toBe(0);
  });
});

test.describe('(d) detach() with no saved consent handler', () => {
  test('declines every peer call instead of leaving the runtime to allow them', async ({ page }) => {
    await countDialogOpens(page);
    await openSeams(page);
    const state = await page.evaluate(() => {
      const { engine, attach } = window.__seams;
      engine.onConsent = null; // as when no UI hook was ever attached
      attach();
      const attached = typeof engine.onConsent;
      window.__seams.ports.detach();
      return { attached, detached: typeof engine.onConsent };
    });
    expect(state).toEqual({ attached: 'function', detached: 'function' });
    expect(await ask(page)).toBe('decline');
    expect(await dialogOpens(page)).toBe(0);
  });

  test('puts the runtime\'s own handlers back exactly when it had them', async ({ page }) => {
    await openSeams(page);
    const same = await page.evaluate(() => {
      const { engine, attach } = window.__seams;
      engine.onConsent = async () => 'allow';
      const consent = engine.onConsent;
      const confirm = engine.onActionConfirm;
      attach();
      const changed = engine.onConsent !== consent && engine.onActionConfirm !== confirm;
      window.__seams.ports.detach();
      return { changed, consent: engine.onConsent === consent, confirm: engine.onActionConfirm === confirm };
    });
    expect(same).toEqual({ changed: true, consent: true, confirm: true });
  });
});

test.describe('what the runtime itself does with a consent answer', () => {
  test('only the exact string "decline" refuses; "always" is remembered per origin, so a handler must never say it', async ({ page }) => {
    await openSeams(page);
    const seen = await page.evaluate(async (info) => {
      const { engine } = window.__seams;
      const decisions: Record<string, string> = {};
      for (const value of [undefined, '', 'Decline', 'decline']) {
        engine.onConsent = async () => value as string;
        decisions[JSON.stringify(value ?? null)] = await engine.requestConsent(info);
      }
      let asked = 0;
      engine.onConsent = async () => {
        asked += 1;
        return 'always';
      };
      const always = [await engine.requestConsent(info), await engine.requestConsent(info)];
      return { decisions, always, asked, remembered: engine.consent.size };
    }, PEER);
    // The runner compares with === "decline" (runner.js 275, 608, 653): "Decline" would NOT refuse there.
    expect(seen.decisions).toEqual({ null: 'allow', '""': 'allow', '"Decline"': 'Decline', '"decline"': 'decline' });
    expect(seen).toMatchObject({ always: ['allow', 'allow'], asked: 1, remembered: 1 });
  });

  test('a confirmation waits behind an open consent card: the runtime shows one prompt at a time', async ({ page }) => {
    await countDialogOpens(page);
    await openSeams(page);
    await page.evaluate(() => window.__seams.attach());
    const consent = ask(page);
    await expect(dialog(page, 'Send your request to Taxi Co?')).toBeVisible();
    const hold = page.evaluate((args) => window.__seams.ports.runDirect('hold_room', args), HOLD_ARGS);
    // The runtime has asked for the hold's confirmation, and it is queued: no second dialog yet.
    await expect.poll(() => page.evaluate(() => window.__seams.log.map((e) => e.type))).toEqual(['confirm']);
    await expect(dialog(page, 'Hold this room?')).toHaveCount(0);
    expect(await dialogOpens(page)).toBe(1);
    await answer(page, 'Send your request to Taxi Co?', 'Allow');
    expect(await consent).toBe('allow');
    await answer(page, 'Hold this room?', 'Yes, hold it'); // now it is the hold's turn
    expect((await hold).receipt.status).toBe('succeeded');
    expect(await dialogOpens(page)).toBe(2);
  });

  test('the runtime\'s own card cuts the request at 140 characters, which is why ours shows all of it', async ({ page }) => {
    await openSeams(page);
    const typeofHandler = await page.evaluate(() => typeof window.__seams.engine.onConsent);
    expect(typeofHandler, 'boot() installs the runtime\'s own consent card').toBe('function');
    const decision = ask(page); // no attach: the runtime's own card
    const shown = `“${PEER.requestText.slice(0, 140)}”`;
    await expect(page.getByText(shown, { exact: true })).toBeVisible();
    await expect(page.getByText(PEER.requestText.trim(), { exact: false })).toHaveCount(0);
    await page.locator('#agent-app').getByRole('button', { name: 'Decline', exact: true }).click();
    expect(await decision).toBe('decline');
  });
});
