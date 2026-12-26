/**
 * English words inside Hindi text carry their own language (roadmap T-620, T-625; WCAG 3.1.2 Language of Parts,
 * AA). A room called "Garden room", a fact such as "Breakfast included", a booking reference "SB-1234" or the
 * brand "SHAPESHIFT" inside a Hindi screen is read by a screen reader with the Hindi voice, letter by letter or
 * wrongly, unless the run is marked `lang="en"`. The rule this spec holds: on a Hindi screen, every piece of
 * text that has Latin letters and no Devanagari sits in an element whose language is English.
 *
 * WIRED (2026-12-22): the render hook (shell-hook.txt J, owner compile/render, B6) marks the runs, and both tests hold the rule.
 * While the hook was missing, WIRED was false and the tests asserted that the gap was real (unmarked texts exist), so they were green
 * and honest; flip WIRED to false again only if the hook is removed on purpose.
 * Real hotel, Hindi, Large and simple, keyboard to the screens; same set-up as hindi-persona.spec.ts.
 */
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { surface, watchModel } from '../support/gate';
import { CHOOSE, press, startHindi, toRooms } from '../support/hindi';

/** Set to true when the render hook (shell-hook.txt J) has landed. */
const WIRED = true;

test.describe.configure({ timeout: 240_000 });

interface Unmarked { readonly text: string; readonly lang: string }

/**
 * Every text of the screen that has Latin letters and no Devanagari, whose nearest `lang` is not English.
 * A text with both scripts counts as unmarked as well: the English run in it has no element of its own.
 * Option texts and form values are read by the browser, not by a span, so an option counts when its own `lang` is English.
 */
const unmarked = (page: Page): Promise<Unmarked[]> =>
  surface(page).evaluate((root) => {
    const found: { text: string; lang: string }[] = [];
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
      const text = (node.textContent ?? '').trim();
      if (!/[A-Za-z]{2,}/.test(text)) continue;
      const owner = node.parentElement;
      if (owner === null || owner.closest('script, style, [hidden]') !== null) continue;
      const lang = owner.closest('[lang]')?.getAttribute('lang') ?? '';
      const mixed = /\p{Script=Devanagari}/u.test(text);
      if (mixed || !/^en(-|$)/i.test(lang)) found.push({ text: text.slice(0, 40), lang });
    }
    return found;
  });

/** The rule, or (until WIRED) the fact that it is not met yet. */
async function expectMarked(page: Page): Promise<void> {
  const found = await unmarked(page);
  if (WIRED) expect(found, 'text with Latin letters outside an English element').toEqual([]);
  else expect(found.length, 'T-620/T-625 is wired now: set WIRED = true so this spec holds the rule').toBeGreaterThan(0);
}

test.describe('English runs in Hindi screens', () => {
  test.beforeEach(async ({ page }) => {
    await watchModel(page);
    await startHindi(page, 'large-simple');
    await toRooms(page);
  });

  test('the list of rooms: room names are English runs', async ({ page }) => {
    await expect(surface(page).getByRole('button', { name: CHOOSE })).toBeVisible();
    await expectMarked(page);
  });

  test('a room: its facts are English runs', async ({ page }) => {
    await press(page, surface(page).getByRole('button', { name: CHOOSE }));
    await expect(surface(page).getByRole('heading', { level: 1, name: 'Garden room' })).toBeVisible();
    await expectMarked(page);
  });
});
