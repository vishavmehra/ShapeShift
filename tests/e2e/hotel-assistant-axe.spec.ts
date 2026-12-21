/**
 * hotel-assistant-axe: axe on index.html with the runtime's chat mounted, in the states a visitor
 * can reach, under light, dark and forced colours (D-40: in forced colours axe color-contrast is
 * replaced by the explicit check in tests/support/a11y.ts). Findings inside #agent-app are tagged
 * "[runtime UI]" by the helper (printed and annotated, not asserted); findings on the site's own
 * markup, including its confirmation dialog, fail. The model is stubbed (tests/support/assistant.ts).
 */
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { expectAxeClean, forcedColorsActive } from '../support/a11y';
import { ask, noProxy, openAssistant, stubModel } from '../support/assistant';
import { STAY, TODAY } from '../support/hotel';

const CONDITIONS = [
  { name: 'light', use: { colorScheme: 'light' } },
  { name: 'dark', use: { colorScheme: 'dark' } },
  { name: 'forced-colors', use: { forcedColors: 'active' } },
] as const;

const HOLD = {
  tool: 'hold_room',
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
    name: 'the hold dialog open',
    reach: async (page) => {
      await stubModel(page, [HOLD]);
      await openAssistant(page);
      await ask(page, 'Hold the garden room for two nights from 14 March');
      await expect(page.getByRole('dialog', { name: 'Hold this room?' })).toBeVisible();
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
