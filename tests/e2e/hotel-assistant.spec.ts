/**
 * hotel-assistant: the runtime's chat on the home page (phase B). The model is stubbed at the network
 * edge (tests/support/assistant.ts), so no model, proxy or key is needed. Assertions describe what a
 * visitor and the judges' conformance check see, not how the site wires it, so they hold when the
 * dialog hand-off changes (D-47).
 */
import { expect, test } from '@playwright/test';
import { ask, chat, countDialogOpens, dialogOpens, focusInChat, MODEL_PATH, noProxy, openAssistant, stubModel } from '../support/assistant';
import type { ToolStep } from '../support/assistant';
import { STAY, TODAY } from '../support/hotel';

const HOLD: ToolStep = {
  tool: 'hold_room',
  args: { room: 'garden', checkIn: STAY.checkIn, nights: Number(STAY.nights), guests: Number(STAY.guests) },
};
const BOOK: ToolStep = {
  tool: 'book_room',
  args: (hold) => ({ ...HOLD.args, holdId: hold.holdId }),
};

test.describe('assistant boots', () => {
  test('the chat box and Send are reachable, as the judges\' check expects (#ns-input, #ns-send)', async ({ page }) => {
    await openAssistant(page);
    const { input, send } = chat(page);
    await expect(page.getByRole('status').filter({ hasText: 'The assistant is connected to this page.' })).toBeVisible();
    await expect(page.getByText(/\d+ website actions connected/)).toBeVisible();
    await expect(page.getByText(/I can look up rooms, fees and times/)).toBeVisible(); // the site's greeting
    // The two ids the judges' check_site.mjs looks for; the roles above are what a visitor uses.
    await expect(input).toHaveAttribute('id', 'ns-input');
    await expect(send).toHaveAttribute('id', 'ns-send');
    await input.scrollIntoViewIfNeeded();
    await expect(input).toBeInViewport();
    await expect(input).toBeEditable();
    await expect(send).toBeEnabled();
    await input.fill('hello');
    await expect(input).toHaveValue('hello');
  });

  test('with no proxy: /llm/v1 is the same origin, the error is a chat message, the page keeps working', async ({ page }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (error) => pageErrors.push(error.message));
    await noProxy(page);
    await openAssistant(page);
    const sent = page.waitForRequest((r) => r.method() === 'POST' && new URL(r.url()).pathname === MODEL_PATH);
    await ask(page, 'hello');
    expect(new URL((await sent).url()).origin).toBe(new URL(page.url()).origin);
    await expect(page.getByText(/⚠️/)).toBeVisible();
    await expect(chat(page).input).toBeEnabled();
    await expect(chat(page).send).toBeEnabled();
    await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Rooms' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Rooms' })).toBeVisible();
    expect(pageErrors).toEqual([]);
  });
});

test.describe('a write asked for in chat (model stubbed)', () => {
  test.beforeEach(async ({ page }) => {
    await page.clock.setFixedTime(TODAY);
    await countDialogOpens(page);
  });

  test('hold: one dialog, focus on its heading, Esc declines and nothing is held', async ({ page }) => {
    const model = await stubModel(page, [HOLD]);
    await openAssistant(page);
    await ask(page, 'Hold the garden room for two nights from 14 March');
    const dialog = page.getByRole('dialog', { name: 'Hold this room?' });
    await expect(dialog).toBeVisible();
    await expect(dialog.getByRole('heading', { name: 'Hold this room?' })).toBeFocused(); // not a button
    await expect(dialog).toContainText('Garden room');
    await expect(dialog).toContainText('14 March 2027');
    expect(await dialogOpens(page)).toBe(1);

    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    await expect.poll(() => focusInChat(page)).toBe(true);
    await expect.poll(() => model.calls()).toBe(2); // the runtime reported back to the model
    expect(model.toolResults[0]).toMatchObject({ result: { ok: false, code: 'DECLINED' } });
    expect(await dialogOpens(page)).toBe(1); // declining did not raise another one

    await page.goto('book.html', { waitUntil: 'networkidle' });
    await expect(page.getByText('No room is held. Choose a room first.')).toBeVisible();
  });

  test('hold: confirming holds the room, returns focus to the chat and carries on to the details page', async ({ page }) => {
    const model = await stubModel(page, [HOLD], 'Your room is held.');
    await openAssistant(page);
    await ask(page, 'Hold the garden room for two nights from 14 March');
    const dialog = page.getByRole('dialog', { name: 'Hold this room?' });
    await expect(dialog.getByRole('heading', { name: 'Hold this room?' })).toBeFocused();
    await dialog.getByRole('button', { name: 'Hold the room' }).click();
    await expect(dialog).toBeHidden();
    await expect.poll(() => focusInChat(page)).toBe(true);
    await expect(page.getByText('Your room is held.')).toBeVisible();
    expect(await dialogOpens(page)).toBe(1);

    // The hold made in chat is the hold on the details page.
    const holdId = String((model.toolResults[0]?.result as { holdId?: string }).holdId);
    expect(holdId).toMatch(/^H-\d+$/);
    await page.goto('book.html', { waitUntil: 'networkidle' });
    await expect(page.getByRole('heading', { level: 1, name: 'Your details' })).toBeVisible();
    await expect(page.getByText(`Hold reference: ${holdId}`)).toBeVisible();
    await expect(page.getByText(/Garden room/).first()).toBeVisible();
  });

  test('hold with the pointer: after the dialog closes, focus is back in the chat', async ({ page }) => {
    // FINDING (WebKit): clicking Send leaves focus on <main tabindex=-1>, and the site only repairs
    // focus that is on <body> (js/assistant.js keepFocusInChat). Passes with the keyboard (above).
    await stubModel(page, [HOLD]);
    await openAssistant(page);
    await ask(page, 'Hold the garden room for two nights from 14 March', 'pointer');
    const dialog = page.getByRole('dialog', { name: 'Hold this room?' });
    await dialog.getByRole('button', { name: 'Hold the room' }).click();
    await expect(dialog).toBeHidden();
    await expect.poll(() => focusInChat(page)).toBe(true);
  });

  test('book: one dialog for the irreversible step, and nothing is booked without the guest\'s details', async ({ page }) => {
    const model = await stubModel(page, [HOLD, BOOK], 'Finished.');
    await openAssistant(page);
    await ask(page, 'Hold the garden room, then book it');
    await page.getByRole('dialog', { name: 'Hold this room?' }).getByRole('button', { name: 'Hold the room' }).click();

    const book = page.getByRole('dialog', { name: 'Book this room?' });
    await expect(book).toBeVisible();
    await expect(book.getByRole('heading', { name: 'Book this room?' })).toBeFocused();
    await expect(book).toContainText('₹9,000');
    expect(await dialogOpens(page)).toBe(2); // one for the hold, one for the booking
    await book.getByRole('button', { name: 'Yes, book it' }).click();
    await expect(book).toBeHidden();
    await expect.poll(() => model.calls()).toBe(3);
    await expect(page.getByText('Finished.')).toBeVisible();
    expect(await dialogOpens(page)).toBe(2); // confirming did not raise a second dialog for the same write

    // The name and email are typed on the booking page, never in chat, so chat cannot complete it.
    await page.goto('confirmation.html', { waitUntil: 'networkidle' });
    await expect(page.getByText('There is no booking to show on this page.')).toBeVisible();
  });

  test.fixme(
    'with SHAPESHIFT attached, one dialog per write: its presenter, and the site gate does not ask again',
    async () => {
      // Waits on D-47 (scratchpad/decisions-batch-2.txt): ports-integrator is changing the write
      // hand-off, and no hotel page attaches SHAPESHIFT yet. When it does: attach, stub the model as
      // above, assert exactly one dialog opens (countDialogOpens), that it is ss-dialog-presenter's,
      // that its heading has focus, and that confirm returns focus to the chat.
    },
  );
});
