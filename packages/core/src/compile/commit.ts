// BROWSER ONLY. compile/commit (architecture §8): swap a rendered screen into `<main id="ss-root">`
// and move focus. The original `<main>` is hidden, never mutated (D-09). This is the ONLY code that
// moves focus (bugs.md rule AB-01), and it does it once per commit, to the new step's h1
// (flow.md §14 "New step"/"Mode change"), or to the error summary after a failed submit ("Error on
// submit", via commit-errors.ts), or back to the same control when the same page is drawn again (More time,
// D-145b); the one ss-status stays empty, so nothing is announced
// twice. Every commit carries a generation: a screen finished after a newer one (a slow solve, a
// double tap) is dropped (CB-02, CB-03).
import type { SafeText } from '../types';
import { showFieldErrors, type FieldErrorView } from './commit-errors';
import { observeLanguageRuns } from './render/language-runs';
import type { MountedScreen } from './render/mount';

export interface CommitTargets {
  /** `<main id="ss-root" hidden>`, a sibling of the original `<main>`. */
  readonly root: HTMLElement;
  /** The page's own `<main>`. */
  readonly original: HTMLElement;
}

export type CommitOutcome = 'committed' | 'stale' | 'rejected';

export interface Committer {
  /**
   * `stale`: an older generation, nothing touched. `rejected`: not one h1 and one status, nothing touched.
   * With `errors` (a failed submit) the fields get their messages and focus goes to the error summary's
   * heading; if none can be shown, to the h1 as for any new screen. With `keepFocusOn` (the same page drawn again,
   * for example after More time) focus goes to the `ss-button` bound to that action instead of the h1 (D-117, D-145b).
   */
  commit(screen: MountedScreen, generation: number, errors?: readonly FieldErrorView[], keepFocusOn?: string): CommitOutcome;
  /** Pause, fail-open or "show original" (flow.md §14): hide the shaped screen, focus the original h1. */
  showOriginal(generation: number): void;
  /** Sets the one ss-status region. Takes SafeText, so only resolved copy can be announced. */
  announce(text: SafeText): void;
}

/** Focuses an h1 that may not be focusable, without leaving a mark on a page we do not own. */
function focusHeading(h: HTMLElement | null): void {
  if (h === null) return;
  if (!h.hasAttribute('tabindex')) {
    h.setAttribute('tabindex', '-1');
    h.addEventListener('blur', () => h.removeAttribute('tabindex'), { once: true });
  }
  h.focus();
}

export function createCommitter(t: CommitTargets): Committer {
  let latest = -Infinity;
  // English runs inside a Hindi screen say so (WCAG 3.1.2): marked once the screen is in the page, and again when a component redraws.
  let stopRuns: () => void = () => undefined;
  return {
    commit(screen, generation, errors, keepFocusOn) {
      if (generation < latest) return 'stale';
      // `mountScreen` vouched for one heading and one status; the h1 itself is drawn on connect, so
      // it can only be checked after the swap, and a screen without one is put back out.
      const before = [...t.root.childNodes];
      t.root.replaceChildren(screen.root);
      const h1 = screen.heading.querySelectorAll('h1');
      if (h1.length !== 1 || screen.root.querySelectorAll('h1').length !== 1) {
        t.root.replaceChildren(...before);
        return 'rejected';
      }
      latest = generation;
      t.root.hidden = false;
      t.original.hidden = true;
      // Proven in test/compile/render.pw.ts (Chromium, Firefox, WebKit): the h1 of a freshly connected
      // ss-heading (tabindex -1) takes focus when its screen is swapped in.
      const kept = keepFocusOn === undefined ? null : screen.root.querySelector<HTMLElement>(`ss-button[data-ss-action="${keepFocusOn}"] button`);
      if (kept !== null) kept.focus();
      else if (errors === undefined || !showFieldErrors(screen.root, errors)) focusHeading(h1[0] ?? null);
      stopRuns();
      stopRuns = observeLanguageRuns(screen.root); // after focus: the pass only splits text nodes, so the focused h1 stays focused
      return 'committed';
    },
    showOriginal(generation) {
      latest = Math.max(latest, generation); // a screen still being built must not come back
      stopRuns();
      stopRuns = () => undefined;
      t.root.hidden = true;
      t.root.replaceChildren();
      t.original.hidden = false;
      focusHeading(t.original.querySelector('h1'));
    },
    announce(text) {
      const status = t.root.querySelector('ss-status');
      if (status !== null) Reflect.set(status, 'message', text);
    },
  };
}
