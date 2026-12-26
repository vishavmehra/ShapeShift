/**
 * Persona Amara (docs/design-doc.md §4, T-663): blind, a screen-reader power user who moves by heading. Lean mode, a screen reader, the whole
 * hotel booking to its "Booked" screen. The virtual screen reader (any OS, no Mac) reads each screen of the booking:
 *   - her first move, the jump to the next level-1 heading, lands on the screen's own title;
 *   - the title is read once, as a heading; no control is read without a name;
 *   - the action she needs on that screen is read as a button she can find by name (Continue, Hold this room, Book this room);
 *   - the last screen is the booked one and says the booking reference.
 * The booking itself is operated through the same accessibility tree (role and name), and tests/support/gate.ts checks on every screen that
 * focus is on the new h1 and that axe finds nothing. No model call is made.
 *
 * This is an approximation, NOT evidence (docs/testing.md §3): it says nothing about VoiceOver, NVDA or JAWS. The real VoiceOver half is
 * tests/sr/*.vo.spec.ts on a Mac (T-895); it stays with the user.
 */
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { BUTTON, driveTo, openInMode, surface, TITLE, watchModel } from '../support/gate';
import { escapeRe, timesSaid } from './lib/speech';
import { bundleVirtual, installed, listen, NAMELESS, NOT_INSTALLED } from './lib/virtual';

test.skip(!installed, NOT_INSTALLED);
test.describe.configure({ timeout: 180_000 });

const REFERENCE = /SB-\d+/; // the demo hotel's booking reference ("SB-nnnn", docs/flow.md S-12)

let script = '';
test.beforeAll(async () => {
  script = await bundleVirtual();
});

/**
 * The name in a spoken button phrase, or null when the phrase is not a button.
 * VERIFY IN VIRTUAL-SCREEN-READER: a button is spoken "button, <name>" (the form virtual.spec.ts's NAMELESS pattern takes) or "<name>, button".
 */
function buttonName(phrase: string): string | null {
  const said = phrase.trim();
  if (/^button\b/i.test(said)) return said.replace(/^button[,\s]*/i, '').trim();
  if (/,\s*button$/i.test(said)) return said.replace(/,\s*button$/i, '').trim();
  return null;
}

/** Amara reads the screen that is up and checks what she needs to go on. `action` is the button she must find, or null on the last screen. */
async function readScreen(page: Page, screen: string, action: RegExp | null): Promise<void> {
  const title = (await surface(page).getByRole('heading', { level: 1 }).first().textContent())?.trim() ?? '';
  const heard = await listen(page);
  expect(heard.afterHeadingJump, `${screen}: the jump to the next heading lands on the screen's title`).toContain(title);
  expect(timesSaid(heard.log, new RegExp(`heading.*${escapeRe(title)}|${escapeRe(title)}.*heading`)), `${screen}: the title is read once, as a heading`).toBe(1);
  expect(heard.log.filter((phrase) => NAMELESS.test(phrase.trim())), `${screen}: no control is read without a name`).toEqual([]);
  if (action !== null) {
    const buttons = heard.log.map(buttonName).filter((name): name is string => name !== null);
    expect(buttons.some((name) => action.test(name)), `${screen}: a button she can find by name (read: ${buttons.join(' | ') || 'none'})`).toBe(true);
  } else {
    expect(heard.log.some((phrase) => REFERENCE.test(phrase)), `${screen}: the booking reference is read`).toBe(true);
  }
}

test('Amara, lean mode and a screen reader: every screen is read with a title and a named action, and she reaches the booked screen', async ({ page }) => {
  await page.addInitScript({ content: script });
  const model = await watchModel(page);
  await openInMode(page, 'lean');

  await readScreen(page, 'your stay', BUTTON.primary);
  await driveTo(page, 'hold');
  await readScreen(page, 'your room', BUTTON.hold);
  await driveTo(page, 'book', true); // the room's screen was checked on the way in; the reader's pass over it has moved focus since
  await readScreen(page, 'review', BUTTON.book);
  await driveTo(page, 'result', true); // likewise for the review
  await expect(surface(page).getByRole('heading', { level: 1, name: TITLE.booked })).toBeFocused();
  await readScreen(page, 'booked', null);

  expect(model.calls(), 'a screen reader user\'s booking makes no model call').toBe(0);
});
