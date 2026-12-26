/**
 * Pillar P4, "work with people's own tools" (docs/design-doc.md §4; T-888). Its test for "broken" is that a screen-reader transcript changes
 * because of our key handling. Two things are checked here, on the hotel's shaped screens in each mode, on the first screen, the room, the
 * review and the result:
 *   1. NATIVE ELEMENTS. Every interactive thing is a native element: no div or span (or ss-* host) that takes an interactive ARIA role, no
 *      positive tabindex, no focusable heading-like block, no shadow root on a catalog element (light DOM, R4).
 *   2. NO KEY HIJACKING. With focus on the screen's heading, the keys of a screen reader's browse mode and its modifier chords (tests/support/keys.ts)
 *      are pressed: no page script prevents any of them, and focus has not moved. (What the page does take is the table in
 *      packages/core/src/input/keyboard/decide.ts: digits inside a choice group, a repeated Enter or Space; neither is in the battery.)
 * The transcript half, "the screen reads the same after the keys", is tests/sr/virtual-keys.spec.ts (virtual reader) and the VoiceOver specs on a Mac.
 * Chromium only: the markup and the key handlers are the same code in all three engines. Tags, roles and key names only are recorded (R6).
 */
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { driveTo, MODES, openInMode } from '../support/gate';
import { focusedTag, keyHits, pressBattery, watchKeys } from '../support/keys';

test.skip(({ browserName }) => browserName !== 'chromium', 'one engine: the markup and the key handlers are the same code in all three');
test.describe.configure({ timeout: 180_000 });

/** ARIA roles that make an element something a person operates. Structural roles (group, list, status, dialog, ...) are not here. */
const OPERABLE = ['button', 'link', 'checkbox', 'radio', 'textbox', 'combobox', 'spinbutton', 'slider', 'switch', 'searchbox', 'tab', 'menuitem', 'option'];
/** Elements that are operable by themselves. */
const NATIVE = ['a', 'button', 'input', 'select', 'textarea', 'option', 'summary'];
/** Elements that are never focusable by themselves: a tabindex of 0 on one of these makes a custom control. */
const INERT = ['div', 'span', 'p', 'li', 'ul', 'ol', 'section', 'article', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6'];

/** What on the page that is up is not native, as "tag role=..." lines. Tags, roles and numbers only. */
function notNative(page: Page): Promise<string[]> {
  return page.evaluate(
    ({ operable, native, inert }) => {
      const out: string[] = [];
      const visible = (el: Element): boolean => el.closest('[hidden], [inert], [aria-hidden="true"]') === null;
      for (const el of Array.from(document.querySelectorAll('*'))) {
        if (!visible(el)) continue;
        const tag = el.localName;
        const role = el.getAttribute('role');
        if (role !== null && operable.includes(role) && !native.includes(tag)) out.push(`<${tag}> takes role=${role}`);
        const index = el.getAttribute('tabindex');
        if (index !== null && Number(index) > 0) out.push(`<${tag}> has tabindex=${index}`);
        if (index === '0' && inert.includes(tag) && el.scrollHeight <= el.clientHeight && el.scrollWidth <= el.clientWidth) out.push(`<${tag}> is focusable but not scrollable`);
        if (tag.startsWith('ss-') && (el as HTMLElement).shadowRoot !== null) out.push(`<${tag}> has a shadow root`);
      }
      return out;
    },
    { operable: OPERABLE, native: NATIVE, inert: INERT },
  );
}

for (const mode of MODES) {
  test(`${mode}: native elements only, and the keys of someone's own tools are left alone`, async ({ page }) => {
    await watchKeys(page);
    await openInMode(page, mode);

    const stages: { name: string; go: () => Promise<unknown> }[] = [
      { name: 'first screen', go: async () => undefined },
      { name: 'room', go: () => driveTo(page, 'hold') },
      { name: 'review', go: () => driveTo(page, 'book') },
      { name: 'booked', go: () => driveTo(page, 'result') },
    ];
    for (const { name, go } of stages) {
      await go();
      expect(await notNative(page), `${mode}, ${name}: nothing operable is a custom element`).toEqual([]);
      await pressBattery(page);
      expect(await focusedTag(page), `${mode}, ${name}: no key moved focus off the heading`).toBe('h1');
      expect(await keyHits(page), `${mode}, ${name}: no page script prevented a key`).toEqual([]);
    }
  });
}
