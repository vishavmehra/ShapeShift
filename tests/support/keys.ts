/**
 * Pillar P4 (docs/design-doc.md §4, T-888): "work with people's own tools". The keys a screen reader, a browser or a keyboard user already
 * owns are not ours to take. This is the shared half of the two specs that check it (tests/e2e/p4-own-tools.spec.ts, tests/sr/virtual-keys.spec.ts):
 * watch every keydown for a page handler that called preventDefault, and press a battery of keys with focus on a screen's heading, where no
 * control wants any of them. Names of keys and of tags only are recorded, never a typed value (R6).
 *
 * What a page may take is the table in packages/core/src/input/keyboard/decide.ts and nothing more: the digits 1 to 9 alone inside a choice
 * group (the digit jump of T-555 moves focus and presses nothing), a REPEATED Enter or Space (a held key does not click again and again), and,
 * inside an open dialog, Escape, Tab and the arrows with Home and End (the dialog's own radios and focus trap). A prevented key anywhere else,
 * or with a Control, Alt or Meta modifier, is a hijack.
 */
import { expect } from '@playwright/test';
import type { Page } from '@playwright/test';
import { surface } from './gate';

/**
 * Keys used by screen-reader browse mode (letters, digits, "?"), by reading and caret navigation, and by the screen readers' own
 * modifier chords. Not here: Tab (it moves focus by design), Enter and Space (they press), and browser chords (Alt+Left leaves the page).
 */
export const BATTERY = [
  'h', 'b', 'f', 'k', 'l', 'g', 'd', 'x', '1', '2', '3', '4', '5', '6', '?', '/', 'Home', 'End', 'PageUp', 'PageDown',
  'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Control+Home', 'Control+End', 'Alt+ArrowDown', 'Control+Alt+ArrowRight',
  'Control+Alt+ArrowLeft', 'Shift+ArrowDown', 'Escape',
] as const;

/** Before any page script: list each keydown that a page script prevented, outside what the keyboard table allows. */
export async function watchKeys(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const hits: string[] = [];
    (window as unknown as { __ssKeyHits: string[] }).__ssKeyHits = hits;
    window.addEventListener('keydown', (e) => {
      const target = e.target instanceof Element ? e.target : null;
      const inGroup = target?.closest('ss-choice-cards, ss-choice-list') != null;
      const inDialog = target?.closest('dialog, [role="dialog"], [role="alertdialog"], ss-dialog') != null;
      const modifiers = `${e.ctrlKey ? 'Control+' : ''}${e.altKey ? 'Alt+' : ''}${e.metaKey ? 'Meta+' : ''}${e.shiftKey ? 'Shift+' : ''}`;
      const plain = !e.ctrlKey && !e.altKey && !e.metaKey;
      const digitJump = inGroup && plain && !e.shiftKey && /^[1-9]$/.test(e.key);
      const heldPress = plain && e.repeat && (e.key === 'Enter' || e.key === ' ');
      const dialogKey = inDialog && plain && ['Escape', 'Tab', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key);
      const tag = target?.localName ?? 'none';
      // Read the verdict after the whole dispatch: a handler registered later on window or document may still prevent it.
      setTimeout(() => {
        if (!e.defaultPrevented) return;
        if (digitJump || heldPress || dialogKey) return;
        hits.push(`${modifiers}${e.key} on <${tag}>`);
      }, 0);
    });
  });
}

/** The keys a page script prevented so far, outside what a pattern allows. Empty is the claim. */
export const keyHits = (page: Page): Promise<string[]> => page.evaluate(() => (window as unknown as { __ssKeyHits: string[] }).__ssKeyHits.slice());

/** The element that has focus, as its tag name ("h1" on a screen's heading). */
export const focusedTag = (page: Page): Promise<string> => page.evaluate(() => document.activeElement?.localName ?? 'none');

/** Focus on the screen's own h1, then each key of the battery in turn. Where focus is afterwards is for the caller to judge. */
export async function pressBattery(page: Page): Promise<void> {
  const heading = surface(page).getByRole('heading', { level: 1 }).first();
  await heading.focus();
  await expect(heading).toBeFocused();
  for (const key of BATTERY) await page.keyboard.press(key);
}
