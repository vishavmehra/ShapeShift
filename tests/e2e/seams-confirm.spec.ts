/**
 * seams (2 of 3): confirmation and consent. Same page and runtime as seams.spec.ts (see its header).
 * (b) the runtime asks before it runs a write, and "no" runs nothing; (h) with SHAPESHIFT attached
 * there is one dialog per write (D-47). Consent is in seams-consent.spec.ts.
 */
import { expect, test } from '@playwright/test';
import { waitDialogArmed } from '../support/armed';
import { countDialogOpens, dialogOpens, stubModel } from '../support/assistant';
import { answer, dialog, HOLD_ARGS, holdAndBook, logTypes, modelMayWrite, openSeams } from '../support/seams';

const HOLD = { tool: 'hold_room', args: HOLD_ARGS } as const;
const NOW_CALLS = (page: import('@playwright/test').Page) => page.evaluate(() => window.__seams.log);
const holds = (page: import('@playwright/test').Page) => page.evaluate(() => window.__seams.holdCount());

test.describe('(b) the runtime asks before it runs; "no" runs nothing', () => {
  const raw = (page: import('@playwright/test').Page, yes: boolean) =>
    page.evaluate(
      async ({ yes: answerYes, args }) => {
        const s = window.__seams;
        const entry = [...s.engine.actions.entries.values()].find((e) => e.name === 'hold_room');
        const plan = s.engine.actions.prepare({ kind: 'action', action: entry?.ref ?? '', arguments: args });
        const receipts = await s.engine.actions.execute(
          plan,
          async (items) => {
            if (answerYes) s.ledger.note(items); // what SHAPESHIFT's onConfirmed hand-off does
            return answerYes;
          },
          'seam-b',
        );
        return { statuses: receipts?.map((r) => r.status) ?? null, log: s.log, holds: s.holdCount() };
      },
      { yes, args: HOLD_ARGS },
    );

  test('the raw runtime: confirm(items) is called first; yes runs the action, no returns null and runs nothing', async ({ page }) => {
    await openSeams(page);
    const no = await raw(page, false);
    expect(no).toMatchObject({ statuses: null, holds: 0 });
    expect(logTypes(no.log)).toEqual(['confirm']);
    expect(no.log[0]).toMatchObject({
      actions: ['hold_room:write'],
      itemKeys: ['action', 'arguments', 'description', 'effect', 'origin'],
    });

    const yes = await raw(page, true);
    expect(yes).toMatchObject({ statuses: ['succeeded'], holds: 1 });
    expect(logTypes(yes.log)).toEqual(['confirm', 'confirm', 'execute']); // the earlier refusal is still in the log
  });

  test('a tap on a write: nothing runs while the dialog is open; yes holds the room', async ({ page }) => {
    await countDialogOpens(page);
    await openSeams(page);
    await page.evaluate(() => window.__seams.attach());
    const run = page.evaluate((args) => window.__seams.ports.runDirect('hold_room', args), HOLD_ARGS);
    const box = dialog(page, 'Hold this room?');
    await expect(box).toBeVisible();
    await expect(box).toContainText('2027-03-14, 2 nights'); // what the visitor is confirming
    expect(logTypes(await NOW_CALLS(page))).toEqual(['confirm']); // asked, and the action has not started
    expect(await holds(page)).toBe(0);
    await answer(page, 'Hold this room?', 'Yes, hold it');
    const { receipt } = await run;
    expect(receipt.status).toBe('succeeded');
    expect(String(receipt.output?.['holdId'])).toMatch(/^H-\d+$/);
    expect(logTypes(await NOW_CALLS(page))).toEqual(['confirm', 'execute']);
    expect(await holds(page)).toBe(1);
    expect(await dialogOpens(page)).toBe(1);
  });

  for (const [how, press] of [
    ['"Not now"', (p: import('@playwright/test').Page) => answer(p, 'Hold this room?', 'Not now')],
    ['Esc', async (p: import('@playwright/test').Page) => { await expect(dialog(p, 'Hold this room?')).toBeVisible(); await p.keyboard.press('Escape'); }],
  ] as const) {
    test(`a tap on a write, declined with ${how}: the action never starts and no approval is left`, async ({ page }) => {
      await countDialogOpens(page);
      await openSeams(page);
      await page.evaluate(() => window.__seams.attach());
      const run = page.evaluate((args) => window.__seams.ports.runDirect('hold_room', args), HOLD_ARGS);
      await press(page);
      expect((await run).receipt.status).toBe('cancelled');
      expect(logTypes(await NOW_CALLS(page))).toEqual(['confirm']);
      expect(await holds(page)).toBe(0);
      expect(await page.evaluate((args) => window.__seams.ledger.take('hold_room', args), HOLD_ARGS)).toBe(false);
      expect(await dialogOpens(page)).toBe(1);
    });
  }

  test('a read asks nothing; an irreversible action asks, and a "no" runs nothing', async ({ page }) => {
    await countDialogOpens(page);
    await openSeams(page);
    await page.evaluate(() => window.__seams.attach());
    const read = await page.evaluate(() => window.__seams.ports.runDirect('get_policies', {}));
    expect(read.receipt.status).toBe('succeeded');
    expect(await dialogOpens(page)).toBe(0);
    const run = page.evaluate((args) => window.__seams.ports.runDirect('book_room', args), { ...HOLD_ARGS, holdId: 'H-1001' });
    await answer(page, 'Book this room?', 'No, go back');
    expect((await run).receipt.status).toBe('cancelled');
    expect((await NOW_CALLS(page)).filter((e) => e.type === 'execute').map((e) => e.type === 'execute' && e.action)).toEqual(['get_policies']);
  });
});

test.describe('(h) with SHAPESHIFT attached: one dialog per write (D-47)', () => {
  test('a write the model asks for: the site asks through our dialog, so it is still one dialog', async ({ page }) => {
    await countDialogOpens(page);
    await modelMayWrite(page); // D-158: see its note
    await openSeams(page);
    const model = await stubModel(page, [HOLD]);
    await page.evaluate(() => window.__seams.attach());
    const turn = page.evaluate(() => window.__seams.ports.turn.run('Hold the garden room'));
    const box = dialog(page, 'Hold this room?');
    await expect(box).toBeVisible();
    await expect(box.getByRole('heading', { name: 'Hold this room?' })).toBeFocused(); // flow.md §14: focus goes to the dialog's heading
    expect(await holds(page)).toBe(0); // the site's action has started and is waiting for the yes
    await waitDialogArmed(page); // the buttons ignore presses for DIALOG_ARM_MS (NEW-16)
    await box.getByRole('button', { name: 'Yes, hold it', exact: true }).click();
    expect((await turn).status).toBe('completed');
    expect(model.toolResults[0]?.['result']).toMatchObject({ holdId: expect.stringMatching(/^H-\d+$/) });
    expect(await holds(page)).toBe(1);
    expect(await dialogOpens(page)).toBe(1);
  });

  test('a write the model asks for, refused: one dialog, nothing held, the model is told it was declined', async ({ page }) => {
    await countDialogOpens(page);
    await modelMayWrite(page); // D-158: see its note
    await openSeams(page);
    const model = await stubModel(page, [HOLD]);
    await page.evaluate(() => window.__seams.attach());
    const turn = page.evaluate(() => window.__seams.ports.turn.run('Hold the garden room'));
    await answer(page, 'Hold this room?', 'Not now');
    expect((await turn).status).toBe('completed');
    expect(model.toolResults[0]?.['result']).toMatchObject({ code: 'DECLINED' });
    expect(await holds(page)).toBe(0);
    expect(await dialogOpens(page)).toBe(1);
  });

  test('a booking the model asks for: the runtime confirms only the irreversible action, and it gets its sly_data from the engine', async ({ page }) => {
    await countDialogOpens(page);
    await modelMayWrite(page); // D-158: see its note
    await openSeams(page);
    const model = await stubModel(page, [HOLD, { tool: 'book_room', args: (hold) => ({ ...HOLD_ARGS, holdId: hold['holdId'] }) }]);
    await page.evaluate(() => {
      window.__seams.engine.keepSlyData({ guestName: 'Asha Verma', guestEmail: 'asha@example.com' });
      window.__seams.attach();
    });
    const turn = page.evaluate(() => window.__seams.ports.turn.run('Book the garden room'));
    await answer(page, 'Hold this room?', 'Yes, hold it'); // the site asked, through ours
    await answer(page, 'Book this room?', 'Yes, book it'); // the runtime asked, as it does for an irreversible action
    expect((await turn).status).toBe('completed');
    expect(model.toolResults[1]?.['result']).toMatchObject({ bookingId: expect.stringMatching(/^SB-\d{4}$/) });
    // runner.js:551-552: a write is not confirmed by the runtime on the model-tool path; an irreversible action is.
    expect(await page.evaluate(() => window.__seams.confirmed)).toEqual([['book_room']]);
    const slyKeys = await page.evaluate(() => window.__seams.log.flatMap((e) => (e.type === 'execute' && e.action === 'book_room' ? [e.slyKeys] : [])));
    expect(slyKeys).toEqual([['guestEmail', 'guestName']]);
    expect(await page.evaluate(() => window.__seams.bookingCount())).toBe(1);
    expect(await dialogOpens(page)).toBe(2);
  });

  test('a hold then a booking from taps: one dialog each, two in all', async ({ page }) => {
    await countDialogOpens(page);
    await openSeams(page);
    await page.evaluate(() => window.__seams.attach());
    const { held, booked } = await holdAndBook(page);
    expect([held.receipt.status, booked.receipt.status]).toEqual(['succeeded', 'succeeded']);
    expect(String(booked.receipt.output?.['bookingId'])).toMatch(/^SB-/);
    expect(await dialogOpens(page)).toBe(2);
    expect(await holds(page)).toBe(1);
  });
});
