// Pure. What one keydown means to a shaped screen. NATIVE FIRST: the keyboard already works on the
// catalog's native buttons, radios, selects and inputs (Tab, Shift+Tab, Enter, Space, arrows, Esc).
// This file never takes any of that over. It adds three small things, and this table is the whole
// list; a key not in it always passes (property test: keyboard-decide.test.ts).
//
//   Key / when                              Decision   What it does                      Why it is safe
//   --------------------------------------  ---------  --------------------------------  ----------------------------------------
//   Enter or Space, held (event.repeat),    hold-off   preventDefault on the REPEATED    The first press is untouched. A held
//   focus on a button-like control,                    keydown only, so a held key       Enter otherwise clicks again and again
//   no Ctrl, Alt or Meta                               does not click again and again    on a screen that is still being replaced.
//   Enter or Space, first press,            note       tells the bus the last input      A label for the flow log (`via`). No
//   no Ctrl, Alt or Meta                               was the keyboard                  preventDefault, no behaviour change.
//   1 to 9 alone, focus inside a choice     jump       moves FOCUS to option n, never    WCAG 2.1.4 Character Key Shortcuts: it is
//   group (ss-choice-cards or               (n)        presses it: Enter or Space        active only while that component has
//   ss-choice-list), not in a text field,              still decides                     focus. Bare digits have no browser
//   no Ctrl, Alt, Meta or Shift                                                          binding on a button or radio. Screen
//                                                                                        readers keep digits for headings in
//                                                                                        browse mode, so the page only sees them in
//                                                                                        focus mode. Nothing is chosen by accident.
//
// Not bound on purpose: letters (single-character shortcuts need an off switch, WCAG 2.1.4); Alt+Arrow
// and Ctrl+[ (browser history); Alt+letter, AltGr and Option+letter (accesskeys, and they type
// characters on macOS and European layouts); Escape (it closes dialogs, and NVDA uses it to leave
// forms mode); Insert, CapsLock and VO keys (screen readers); Ctrl+Shift+letter (browser tools).
// No assistive-technology detection happens here: the keys are the same for everyone (R7).
// VERIFY IN NVDA / JAWS / VOICEOVER: a digit pressed in forms or focus mode on a radio or button
// reaches the page and nothing else answers it (not testable without a real screen reader).
// VERIFY IN SAFARI: held Enter makes one click on a real Safari. Proven in Playwright's Chromium,
// Firefox and WebKit (test/input/keyboard.pw.ts); Playwright's WebKit on Windows is a weaker match.

export interface KeyFacts {
  readonly key: string;
  readonly repeat: boolean;
  /** An input method editor is composing text: never a shortcut. */
  readonly composing: boolean;
  readonly ctrl: boolean;
  readonly alt: boolean;
  readonly meta: boolean;
  readonly shift: boolean;
}

/** Where the key landed, as three yes-or-no facts read from the DOM by attach.ts. */
export interface KeyScene {
  /** Focus is on a button, link, radio, checkbox or other control that Enter or Space presses. */
  readonly activator: boolean;
  /** Focus is in something the visitor types or selects into. */
  readonly textEntry: boolean;
  /** Focus is inside ss-choice-cards or ss-choice-list. */
  readonly choiceGroup: boolean;
}

export type KeyDecision =
  | { readonly do: 'pass' }
  | { readonly do: 'hold-off' }
  | { readonly do: 'note' }
  | { readonly do: 'jump'; readonly n: number };

const PASS: KeyDecision = { do: 'pass' };
const DIGIT = /^[1-9]$/;

export function decideKey(k: KeyFacts, scene: KeyScene): KeyDecision {
  if (k.composing) return PASS;
  const bare = !k.ctrl && !k.alt && !k.meta;
  if (bare && (k.key === 'Enter' || k.key === ' ')) {
    if (!k.repeat) return { do: 'note' };
    return scene.activator ? { do: 'hold-off' } : PASS;
  }
  if (bare && !k.shift && !k.repeat && DIGIT.test(k.key) && scene.choiceGroup && !scene.textEntry) {
    return { do: 'jump', n: Number(k.key) };
  }
  return PASS;
}
