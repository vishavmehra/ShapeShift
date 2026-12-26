// The shell's side of `ss-mode-switch` (accessibility.md §5.17; T-698): a page that puts the catalog's mode switch on it gets its choice applied. The
// element fires ONE `ss-mode-change` (bubbles, `detail: { mode }`) when a person chooses; this listens for it on the page and calls `site.setMode(mode)`,
// which applies the preset, derives, sets the tokens and draws the current step again with every answer kept (focus on its h1). It adds no control of
// its own: the page owns the switch.
// The switches inside onboarding and My settings stop their own event (`ss-onboard`, `ss-preferences` call stopPropagation: "the choice is the
// settings', not the page's own mode switch"), so those paths keep saving the choice themselves and are not applied twice.
// After every screen, each page-level switch is set to the mode really in force (a value set from code fires nothing), so a switch never shows a mode
// that another route (My settings) has changed. The element's module is not imported here: it extends HTMLElement at load and the shell tests have no
// DOM; test/shell/ext/mode-switch.test.ts pins the event name to the catalog source instead. No value, label or storage is touched (R4, R6).
import { PRESET_FAMILIES } from '../../types/profile';
import type { ShellExtension } from '../extensions';
import type { Mode } from '../modes';

/** The catalog's event (catalog/ss-mode-switch.ts MODE_CHANGE_EVENT). */
const MODE_CHANGE_EVENT = 'ss-mode-change';
const SWITCH_TAG = 'ss-mode-switch';

const isMode = (value: unknown): value is Mode => typeof value === 'string' && (PRESET_FAMILIES as readonly string[]).includes(value);

/** The mode a `ss-mode-change` carries, or null for anything else (a custom event of that name from elsewhere changes nothing). */
function modeOf(event: Event): Mode | null {
  const detail: unknown = Reflect.get(event, 'detail');
  const mode: unknown = typeof detail === 'object' && detail !== null ? Reflect.get(detail, 'mode') : undefined;
  return isMode(mode) ? mode : null;
}

export const modeSwitchExtension: ShellExtension = {
  onBoot(ctx) {
    const doc = ctx.root.ownerDocument;
    const onChange = (event: Event): void => {
      const mode = modeOf(event);
      if (mode === null || mode === ctx.site.mode()) return;
      // The shell fails open by itself when a screen cannot be drawn; a rejection here has nothing more to say.
      void ctx.site.setMode(mode).catch(() => undefined);
    };
    doc.addEventListener(MODE_CHANGE_EVENT, onChange);
    return () => doc.removeEventListener(MODE_CHANGE_EVENT, onChange);
  },
  onScreen(screen) {
    for (const el of screen.root.ownerDocument.querySelectorAll<HTMLElement & { value: string }>(SWITCH_TAG)) {
      if (el.value !== screen.mode) el.value = screen.mode;
    }
  },
};
