/**
 * hotel-assistant-axe: axe on index.html with the runtime's chat mounted, in the states a visitor
 * can reach, under light, dark and forced colours (D-40: in forced colours axe color-contrast is
 * replaced by the explicit check in tests/support/a11y.ts). Findings inside #agent-app are tagged
 * "[runtime UI]" by the helper (printed and annotated, not asserted); findings on the site's own
 * markup, including its confirmation dialog, fail. The model is stubbed (tests/support/assistant.ts).
 */
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { expectAxeClean, expectAxeCleanWithin, forcedColorsActive } from '../support/a11y';
import { ask, noProxy, openAssistant, stubModel, stubWriteProposal } from '../support/assistant';
import { STAY, TODAY } from '../support/hotel';

const CONDITIONS = [
  { name: 'light', use: { colorScheme: 'light' } },
  { name: 'dark', use: { colorScheme: 'dark' } },
  { name: 'forced-colors', use: { forcedColors: 'active' } },
] as const;

// D-158: a write is never a tool of the Concierge; a model can only propose a button, and the site declines it.
const HOLD = {
  action: 'hold_room',
  label: 'Hold the room',
  args: { room: 'garden', checkIn: STAY.checkIn, nights: Number(STAY.nights), guests: Number(STAY.guests) },
};

interface State {
  name: string;
  /** Set up the stub before the page opens, then bring the page to the state. */
  reach(page: Page): Promise<void>;
}
const STATES: State[] = [
  { name: 'idle', reach: (page) => openAssistant(page) },
  {
    name: 'a reply in the chat',
    reach: async (page) => {
      await stubModel(page, [], 'A Garden room is ₹4,200 a night.');
      await openAssistant(page);
      await ask(page, 'How much is the garden room?');
      await expect(page.getByText('A Garden room is ₹4,200 a night.')).toBeVisible();
    },
  },
  {
    name: 'an error message in the chat',
    reach: async (page) => {
      await noProxy(page);
      await openAssistant(page);
      await ask(page, 'hello');
      await expect(page.getByText(/⚠️/)).toBeVisible();
    },
  },
  {
    name: 'a write proposed in chat, declined with the pointer to the booking steps',
    reach: async (page) => {
      await stubWriteProposal(page, HOLD);
      await openAssistant(page);
      await ask(page, 'Hold the garden room for two nights from 14 March');
      await page.getByRole('button', { name: HOLD.label }).click();
      await expect(page.getByText('This chat cannot hold or book a room.')).toBeVisible();
      await expect(page.getByRole('dialog')).toHaveCount(0);
    },
  },
  {
    name: 'the developer panel open',
    reach: async (page) => {
      await openAssistant(page);
      await page.getByRole('button', { name: /Developer/ }).click();
      await expect(page.getByRole('heading', { name: 'Execution log' })).toBeVisible();
    },
  },
  {
    name: 'AI model settings open',
    reach: async (page) => {
      await openAssistant(page);
      await page.getByText('⚙ AI model settings').click();
      await expect(page.getByRole('textbox', { name: 'API key' })).toBeVisible();
    },
  },
];

for (const condition of CONDITIONS) {
  test.describe(`assistant axe ${condition.name}`, () => {
    test.use(condition.use);
    for (const state of STATES) {
      test(state.name, async ({ page }) => {
        await page.clock.setFixedTime(TODAY);
        await state.reach(page);
        if (condition.name === 'forced-colors') {
          expect(await forcedColorsActive(page), 'forced-colors emulation is active').toBe(true);
        }
        await expectAxeClean(page, `index.html assistant: ${state.name} [${condition.name}]`);
      });
    }
  });
}

// The panel's warning after "Save and start" with no key. We own its CSS (sites/*/css, under #agent-app),
// so findings inside the settings panel are asserted here and not tagged "[runtime UI]": the warning's contrast
// in dark (`#agent-app .ns-hint.warn`), the status role, and the aria-describedby link on the key field.
test.describe('assistant: key error shown [dark]', () => {
  test.use({ colorScheme: 'dark' });

  async function showKeyError(page: Page): Promise<void> {
    await page.clock.setFixedTime(TODAY);
    await openAssistant(page);
    await page.getByText('⚙ AI model settings').click();
    await page.getByRole('button', { name: 'Save and start' }).click(); // empty key: the panel warns and stays
    await expect(page.getByText(/API key is required/)).toBeVisible();
  }

  test('the warning in the settings panel passes axe, contrast included', async ({ page }) => {
    await showKeyError(page);
    await expectAxeCleanWithin(page, '.ns-settings', 'key error shown [dark]');
  });

  test('the warning is a status, and the key field is described by it while it shows', async ({ page }) => {
    await showKeyError(page);
    await expect(page.getByRole('status').filter({ hasText: /API key is required/ })).toBeVisible();
    const key = page.getByLabel(/^API key/);
    const described = await key.getAttribute('aria-describedby');
    expect(described, 'the key field points at the warning').toBeTruthy();
    const text = await page.evaluate((ids) => ids.split(' ').map((id) => document.getElementById(id)?.textContent ?? '').join(' '), described ?? '');
    expect(text).toMatch(/API key is required/);
  });
});
