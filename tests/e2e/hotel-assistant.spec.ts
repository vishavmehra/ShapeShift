/**
 * hotel-assistant: the runtime's chat on the home page (phase B). The model is stubbed at the network
 * edge (tests/support/assistant.ts), so no model, proxy or key is needed. Assertions describe what a
 * visitor and the judges' conformance check see, not how the site wires it, so they hold when the
 * dialog hand-off changes (D-47).
 */
import { expect, test } from '@playwright/test';
import { ask, chat, countDialogOpens, dialogOpens, MODEL_PATH, noProxy, openAssistant, stubWriteProposal } from '../support/assistant';
import { STAY, TODAY } from '../support/hotel';

const HOLD = {
  args: { room: 'garden', checkIn: STAY.checkIn, nights: Number(STAY.nights), guests: Number(STAY.guests) },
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

// D-158: the Concierge has no write tools. A model can only propose a write as a button; the site declines it
// with a pointer to the booking steps, and no dialog ever opens in the chat.
const POINTER = 'This chat cannot hold or book a room.';
const WRITES = ['hold_room', 'release_hold', 'extend_hold', 'book_room'];
const HOLD_PROPOSAL = { action: 'hold_room', label: 'Hold the room', args: HOLD.args };
const PROPOSALS = [
  { name: 'hold', proposal: HOLD_PROPOSAL },
  { name: 'book', proposal: { action: 'book_room', label: 'Book the room', args: { ...HOLD.args, holdId: 'H-1001' } } },
];

test.describe('a write asked for in chat (model stubbed)', () => {
  test.beforeEach(async ({ page }) => {
    await page.clock.setFixedTime(TODAY);
    await countDialogOpens(page);
  });

  test('the model is offered no write tool, so asking to hold a room starts nothing', async ({ page }) => {
    const model = await stubWriteProposal(page, HOLD_PROPOSAL, 'Use the Rooms page to hold a room.');
    await openAssistant(page);
    await ask(page, 'Hold the garden room for two nights from 14 March');
    await expect(page.getByText('Use the Rooms page to hold a room.')).toBeVisible();
    expect(model.offered.some((name) => name.startsWith('website_')), 'the read tools are offered').toBe(true);
    for (const write of WRITES) expect(model.offered, `${write} is offered as a tool`).not.toContain(`website_${write}`);
    expect(await dialogOpens(page)).toBe(0);
    await page.goto('book.html', { waitUntil: 'networkidle' });
    await expect(page.getByText('No room is held. Choose a room first.')).toBeVisible();
  });

  for (const { name, proposal } of PROPOSALS) {
    test(`${name}: a write proposed as a button gets the pointer to the booking steps, never a dialog`, async ({ page }) => {
      await stubWriteProposal(page, proposal, 'The button is above.');
      await openAssistant(page);
      await ask(page, `Please ${name} the garden room`);
      const button = page.getByRole('button', { name: proposal.label });
      await expect(button).toBeVisible();
      await button.click();
      await expect(page.getByText(POINTER)).toBeVisible();
      await expect(page.getByText('Choose a room on the Rooms page and follow the steps there.')).toBeVisible();
      expect(await dialogOpens(page)).toBe(0);
      expect(await page.getByRole('dialog').count()).toBe(0);
      await expect(chat(page).input).toBeEnabled();
      // Nothing was held or booked: the details and confirmation pages have nothing to show.
      await page.goto('book.html', { waitUntil: 'networkidle' });
      await expect(page.getByText('No room is held. Choose a room first.')).toBeVisible();
      await page.goto('confirmation.html', { waitUntil: 'networkidle' });
      await expect(page.getByText('There is no booking to show on this page.')).toBeVisible();
    });
  }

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
