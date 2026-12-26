/**
 * seams (ports gap list, 2026-12-21): what seams-confirm and seams-consent do not already pin down. Same page
 * and runtime as seams.spec.ts (see its header).
 *   guards   a confirm for a foreign origin, or from a turn nobody is waiting for, is declined and shows no dialog;
 *            an allowed peer's item gets the generic words and a "Site:" line, never the site's own wording (D-76).
 *   quote    a peer's text is shown by code: U+202E is spelled out, never silently applied (D-78).
 *   undo     an undo that runs first shares the one dialog (D-67, D-91); if it refuses, the main action never starts.
 */
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { waitDialogArmed } from '../support/armed';
import { countDialogOpens, dialogOpens } from '../support/assistant';
import type { ConfirmItem, ConsentInfo, Outcome } from '../support/seams';
import { answer, dialog, HOLD_ARGS, openSeams } from '../support/seams';

const PEER_ORIGIN = 'https://peer.test';
const confirmOf = (page: Page, item: Omit<ConfirmItem, 'origin'> & { origin?: string }): Promise<boolean> =>
  page.evaluate((i) => {
    const { engine } = window.__seams;
    const own = new URL(engine.top?.base ?? location.href).origin;
    return engine.onActionConfirm([{ ...i, origin: i.origin ?? own }]);
  }, item);
const WRITE = { action: 'hold_room', description: 'Hold a room', effect: 'write', arguments: HOLD_ARGS } as const;
const BOOK = { action: 'book_room', description: 'Book a room', effect: 'irreversible', arguments: { holdId: 'H-1' } } as const;

test.describe('guards before any dialog', () => {
  test('a write for a foreign origin is declined and nothing is shown (D-76)', async ({ page }) => {
    await countDialogOpens(page);
    await openSeams(page);
    await page.evaluate(() => window.__seams.attach());
    expect(await confirmOf(page, { ...WRITE, origin: 'https://evil.test' })).toBe(false);
    expect(await confirmOf(page, { ...BOOK, origin: 'https://evil.test' })).toBe(false);
    expect(await dialogOpens(page)).toBe(0);
    expect(await page.evaluate(() => window.__seams.holdCount())).toBe(0);
  });

  test('a turn nobody is waiting for is declined and nothing is shown; with untracked turns the same confirm is asked (D-79)', async ({ page }) => {
    await countDialogOpens(page);
    await openSeams(page);
    await page.evaluate(() => window.__seams.attach());
    expect(await confirmOf(page, WRITE), 'no tap and no turn in flight').toBe(false);
    expect(await dialogOpens(page)).toBe(0);

    await page.evaluate(() => { window.__seams.ports.detach(); window.__seams.attach({ untrackedTurns: true }); });
    const asked = confirmOf(page, WRITE); // the site's own chat started this turn, so it cannot be told apart from a live one
    await expect(dialog(page, 'Hold this room?')).toBeVisible();
    await answer(page, 'Hold this room?', 'Not now');
    expect(await asked).toBe(false);
    expect(await dialogOpens(page)).toBe(1);
  });

  test('an allowed peer\'s irreversible item gets the generic words and a "Site:" line, not the site\'s own "Book this room?"', async ({ page }) => {
    await countDialogOpens(page);
    await openSeams(page);
    await page.evaluate((peer) => { window.__seams.attach({ allowedPeers: [peer], untrackedTurns: true }); }, PEER_ORIGIN);
    const asked = confirmOf(page, { ...BOOK, origin: PEER_ORIGIN });
    const box = dialog(page, 'Confirm this action?');
    await expect(box).toBeVisible();
    await expect(box).toContainText('It cannot be undone from here.');
    await expect(box).toContainText('Site: peer.test'); // confirm.host
    await expect(box).not.toContainText('Room'); // none of the site's own review lines
    await expect(page.getByRole('dialog', { name: 'Book this room?' })).toHaveCount(0);
    await answer(page, 'Confirm this action?', 'No, go back');
    expect(await asked).toBe(false);
  });
});

test.describe('a peer\'s text is shown by code (D-78)', () => {
  test('U+202E in the quote and in the peer\'s name is spelled out; the raw character is not in the dialog', async ({ page }) => {
    await openSeams(page);
    await page.evaluate(() => window.__seams.attach());
    const info: ConsentInfo = {
      kind: 'network', phase: 'call', peerLabel: 'Taxi\u202EEvil', peerOrigin: 'taxi.example',
      requestText: 'Please pay \u202Edrawer the 5000 total', est: { totalTokens: 10, costText: 'free' },
    };
    const decision = page.evaluate((i) => window.__seams.engine.requestConsent(i), info);
    const box = page.getByRole('dialog');
    await expect(box).toBeVisible();
    await expect(box).toContainText('[U+202E]');
    expect(await box.textContent(), 'the dialog holds no raw bidi override').not.toContain('\u202e');
    await waitDialogArmed(page);
    await box.getByRole('button', { name: "Don't allow" }).click();
    expect(await decision).toBe('decline');
  });
});

test.describe('an undo that runs first shares the one dialog (D-67, D-91)', () => {
  const FIRST = (holdId: string) => ({ action: 'release_hold', args: { holdId } });
  const hold = (page: Page, args: object, first?: { action: string; args: object }): Promise<Outcome> =>
    page.evaluate(({ a, f }) => window.__seams.ports.runDirect('hold_room', a, {}, f), { a: args, f: first });

  test('a new hold over a live one is one confirm of two items and one visible dialog; the old hold is released first', async ({ page }) => {
    await countDialogOpens(page);
    await openSeams(page);
    await page.evaluate(() => window.__seams.attach());
    const firstHold = hold(page, HOLD_ARGS);
    await answer(page, 'Hold this room?', 'Yes, hold it');
    const held = await firstHold;
    const holdId = String(held.receipt.output?.['holdId']);
    expect(holdId).toMatch(/^H-\d+$/);

    const second = hold(page, { ...HOLD_ARGS, nights: 3 }, FIRST(holdId));
    const box = dialog(page, 'Hold this room?');
    await expect(box).toBeVisible();
    await expect(page.getByRole('dialog')).toHaveCount(1); // one dialog, not one for the undo and one for the hold
    await expect(box).toContainText('First, this undoes an earlier step you made on this site.'); // confirm.disclose
    await answer(page, 'Hold this room?', 'Yes, hold it');
    await expect(page.getByRole('dialog'), 'a second dialog for the same hold').toHaveCount(0, { timeout: 3_000 });
    const outcome = await second;
    expect([outcome.first?.receipt.status, outcome.receipt.status]).toEqual(['succeeded', 'succeeded']);
    const log = await page.evaluate(() => window.__seams.log);
    const confirms = log.flatMap((e) => (e.type === 'confirm' ? [e.actions] : []));
    expect(confirms, 'one confirm call per tap, the second with the undo and the hold').toEqual([['hold_room:write'], ['release_hold:write', 'hold_room:write']]);
    expect(log.flatMap((e) => (e.type === 'execute' ? [e.action] : []))).toEqual(['hold_room', 'release_hold', 'hold_room']);
    expect(await page.evaluate(() => window.__seams.holdCount()), 'the old hold is gone, the new one stands').toBe(1);
    expect(await dialogOpens(page)).toBe(2); // one per tap
  });

  test('a refused undo blocks the main action: it never starts and the visitor is told so', async ({ page }) => {
    await openSeams(page);
    await page.evaluate(() => window.__seams.attach());
    const run = hold(page, HOLD_ARGS, FIRST('H-0000')); // no such hold: the undo is refused by the site
    await answer(page, 'Hold this room?', 'Yes, hold it');
    const outcome = await run;
    expect(outcome.receipt.code).toBe('FIRST_FAILED');
    // The spy in page.mjs sits outside the port's guard, so its log shows the main action too; the store shows it never ran.
    expect(await page.evaluate(() => window.__seams.holdCount()), 'no new hold').toBe(0);
    expect(outcome.first?.receipt.status, 'the undo ran and was refused by the site').toBe('succeeded');
    expect(outcome.first?.receipt.output).toMatchObject({ ok: false });
  });
});
