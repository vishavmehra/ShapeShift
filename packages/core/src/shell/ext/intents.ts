// The two spoken commands that press nothing and have no other owner: "help" and "pause" (flow.md S-22: closed commands act; technical-doc §4.3).
// `say` is the Concierge's (shell/ext/concierge.ts) and `repeat` is speech's (shell/speech-extension.ts). `next` and `previous` (a cursor move) have no
// source today: no keyboard, voice, head or switch adapter emits them, so there is nothing to act on (T-056 note in scratchpad/integration/ports-b).
//   help   moves focus to the first control of the screen's Help group (`ss-help`), the one place help always is (WCAG 3.2.6). A person asked for it, so
//          this is not a screen change: nothing is announced and no live region is written. A screen without a Help group does nothing.
//   pause  "show original" (S-51): it is the strip's own "Show original" press, so the controller does what it does for a tap (hides the shaped page,
//          says so, offers "Back to my version"). The strip's event is the way in; the shell never hides the page behind the controller's back, since the
//          visitor would be left on the original page with a strip that still says the shaped one is on. No strip, or a strip not showing the shaped
//          page (state is not `active`): nothing happens.
// The element modules are not imported (they extend HTMLElement at load and the shell tests have no DOM): the names below are pinned to the catalog
// sources by test/shell/ext/intents.test.ts. No text, value or storage is touched (R4, R6).
import type { ShellExtension } from '../extensions';

/** catalog/ss-help.ts tag, and what a person can press inside it (`focus()` of an `ss-button` or `ss-trust` goes to its real button). */
const HELP_TAG = 'ss-help';
const HELP_CONTROLS = 'ss-trust, ss-button, button, a[href]';
/** catalog/ss-personalise-button.ts: the control strip, its state attribute and its one event (`detail: { action }`). */
const STRIP_TAG = 'ss-personalise-button';
const STRIP_STATE = 'state';
const STRIP_SHOWS_SHAPED = 'active';
const STRIP_EVENT = 'ss-personalise-action';
const SHOW_ORIGINAL = 'original';

export const intentsExtension: ShellExtension = (() => {
  let root: HTMLElement | null = null;
  return {
    onBoot(ctx) {
      root = ctx.root;
      return () => {
        root = null;
      };
    },
    onIntent(intent) {
      if (root === null) return;
      if (intent.kind === 'help') root.querySelector(HELP_TAG)?.querySelector<HTMLElement>(HELP_CONTROLS)?.focus();
      else if (intent.kind === 'pause') {
        const strip = root.ownerDocument.querySelector(STRIP_TAG);
        if (strip?.getAttribute(STRIP_STATE) === STRIP_SHOWS_SHAPED) {
          strip.dispatchEvent(new CustomEvent(STRIP_EVENT, { detail: { action: SHOW_ORIGINAL }, bubbles: true }));
        }
      }
    },
  };
})();
