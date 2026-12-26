// BROWSER ONLY. Reads what the pointer can land on from the shown screen, as `HeadTarget`s.
// A target is a native control (the catalog's `ss-button` has no box of its own, it holds one real
// <button>, so the button is the target, as it is for a mouse). It is:
//   enabled  not disabled, not aria-disabled, not inert, and not under `[data-ss-no-dwell]`: the dialog's
//            accept button must never be reached by dwell (D-48). The shell may add
//            more selectors to keep out (`block`), for example a control that starts a write.
//   visible  has area, lies in the viewport, is not under `[hidden]`, and is what the browser hits at its
//            middle (so a modal dialog's backdrop hides everything behind it).
// Identity is the element, not its position in the list, so a dwell never moves to another control when
// the list changes. Structural types keep this testable without a DOM.
// Proven in Chromium (tests/head/head.pw.ts): a host with display:contents, inert, disabled, aria-disabled and
// [data-ss-no-dwell] controls, and a modal <dialog> over the page, give the targets this file assumes.
// VERIFY IN BROWSER: a radio that ss-choice-list styles (visually hidden input, visible label) is hit at its own
// middle (needs the real catalog), and the same in Firefox and Safari.
import type { HeadTarget, Viewport } from './types';

export interface HeadEl {
  getBoundingClientRect(): { readonly left: number; readonly top: number; readonly width: number; readonly height: number };
  closest(selector: string): unknown;
  contains(other: unknown): boolean;
  click(): void;
}

export interface HeadRoot {
  querySelectorAll(selector: string): ArrayLike<HeadEl>;
}

export interface HeadDoc {
  elementFromPoint(x: number, y: number): unknown;
}

/** The controls a head can press. Text fields and selects are left to the keyboard and voice (P0). */
export const TARGET_SELECTOR = 'button, input[type="radio"], input[type="checkbox"], a[href]';
// [data-ss-real-gesture] and a link that opens another window: a browser opens a window only for a real click or tap, and a
// dwell is a script's click (B-02), so the press would be blocked and the visitor left waiting. Partner windows are for
// OS head pointers and touch, never for this one (design-doc 5.3, constraints B-02).
const NOT_ENABLED = '[disabled], [aria-disabled="true"], [inert], [data-ss-no-dwell], [data-ss-real-gesture], a[target="_blank"]';
const NOT_SHOWN = '[hidden]';

export interface TargetIndex {
  /** Reads the screen now. */
  collect(): readonly HeadTarget[];
  /** Clicks the control, as a click on it would. False when it is gone. */
  press(id: string): boolean;
}

export interface TargetIndexOptions {
  readonly root: HeadRoot;
  readonly doc: HeadDoc;
  readonly viewport: () => Viewport;
  /** Extra selectors that must never be a target, joined with the built-in ones. */
  readonly block?: string;
}

export function createTargetIndex(o: TargetIndexOptions): TargetIndex {
  const ids = new WeakMap<HeadEl, string>();
  let live = new Map<string, HeadEl>();
  let next = 0;
  const notEnabled = o.block === undefined || o.block === '' ? NOT_ENABLED : `${NOT_ENABLED}, ${o.block}`;

  const idOf = (el: HeadEl): string => {
    let id = ids.get(el);
    if (id === undefined) {
      next += 1;
      id = `head-${next}`;
      ids.set(el, id);
    }
    return id;
  };

  function shown(el: HeadEl, x: number, y: number, w: number, h: number, vp: Viewport): boolean {
    if (!(w > 0 && h > 0) || el.closest(NOT_SHOWN) !== null) return false;
    // The middle of the part that is inside the viewport: what a pointer there would hit.
    const left = Math.max(0, x);
    const top = Math.max(0, y);
    const right = Math.min(vp.w, x + w);
    const bottom = Math.min(vp.h, y + h);
    if (!(right > left && bottom > top)) return false;
    const hit = o.doc.elementFromPoint((left + right) / 2, (top + bottom) / 2);
    return hit !== null && hit !== undefined && el.contains(hit);
  }

  return {
    collect() {
      const vp = o.viewport();
      const found = new Map<string, HeadEl>();
      const list: HeadTarget[] = [];
      // An SVG anchor has no click(); it cannot be pressed, so it is not offered.
      for (const el of Array.from(o.root.querySelectorAll(TARGET_SELECTOR)).filter((e) => typeof e.click === 'function')) {
        const r = el.getBoundingClientRect();
        const id = idOf(el);
        found.set(id, el);
        list.push({
          id,
          rect: { x: r.left, y: r.top, w: r.width, h: r.height },
          enabled: el.closest(notEnabled) === null,
          visible: shown(el, r.left, r.top, r.width, r.height, vp),
        });
      }
      live = found;
      return list;
    },
    press(id) {
      const el = live.get(id);
      if (el === undefined) return false;
      el.click();
      return true;
    },
  };
}
