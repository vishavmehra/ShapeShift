// BROWSER ONLY. Draws the head pointer: a dot where it points and a ring around it that fills as the
// dwell runs (accessibility §8E "Dwell ring: visible, high-contrast, reduced-motion -> static fill").
// Two native <div>s in <body>, outside the screen's root, hidden from assistive technology (they carry no
// information the real control does not: the control is pressed and the screen changes). While a modal
// dialog is open they move inside it, because a modal sits in the top layer above anything in <body> and
// the pointer would vanish behind it exactly when the visitor must choose No. Built with
// createElement and the style object only; no markup string is ever parsed (R4). System colours, so
// forced-colors and dark modes get a legible ring. Never animated: the sweep is redrawn per frame, and
// under reduced motion it steps (dwell.ts `ringFraction`).
// Proven in Chromium (tests/head/head.pw.ts): the overlay takes no clicks (pointer-events:none), one in <body>
// is hidden behind an open modal <dialog>, and one inside the dialog is drawn above it.
// VERIFY IN BROWSER: the system colours give at least 3:1 against the page in the three modes (1.4.11), and the
// overlay is not read or focused by a screen reader.
import { ringFraction } from './dwell';
import type { Point } from './types';

export interface PaintEl {
  readonly style: { setProperty(name: string, value: string): void };
  setAttribute(name: string, value: string): void;
  remove(): void;
}

/** The page, as far as drawing needs it. `host()` is where the overlay goes now: the open dialog, else <body>. */
export interface PaintDoc<E extends PaintEl = PaintEl> {
  createElement(tag: 'div'): E;
  host(): { append(...nodes: E[]): void };
}

/** The real page: the overlay follows an open dialog. */
export const browserPaintDoc = (doc: Document): PaintDoc<HTMLDivElement> => ({
  createElement: () => doc.createElement('div'),
  host: () => doc.querySelector('dialog[open]') ?? doc.body,
});

export interface Painter {
  /** Draw the pointer at `at`; `progress` fills the ring (0 hides it). */
  draw(at: Point, progress: number, reducedMotion: boolean): void;
  clear(): void;
}

const DOT_PX = 20;
const RING_PX = 56;
const BASE = ['position:fixed', 'left:0', 'top:0', 'pointer-events:none', 'z-index:2147483647', 'box-sizing:border-box', 'border-radius:50%'];

export function createPainter<E extends PaintEl>(doc: PaintDoc<E>): Painter {
  let dot: E | undefined;
  let ring: E | undefined;
  let mounted: unknown;
  const make = (size: number): E => {
    const el = doc.createElement('div');
    el.setAttribute('aria-hidden', 'true');
    el.setAttribute('data-ss-head', '');
    for (const decl of BASE) {
      const [k, v] = decl.split(':') as [string, string];
      el.style.setProperty(k, v);
    }
    el.style.setProperty('width', `${size}px`);
    el.style.setProperty('height', `${size}px`);
    return el;
  };
  const place = (el: PaintEl, at: Point, size: number): void =>
    el.style.setProperty('transform', `translate(${Math.round(at.x - size / 2)}px, ${Math.round(at.y - size / 2)}px)`);

  return {
    draw(at, progress, reducedMotion) {
      if (dot === undefined || ring === undefined) {
        dot = make(DOT_PX);
        dot.style.setProperty('background', 'Highlight');
        dot.style.setProperty('border', '3px solid ButtonText');
        ring = make(RING_PX);
        ring.style.setProperty('border', '4px solid ButtonText');
      }
      const host = doc.host();
      if (host !== mounted) {
        host.append(ring, dot); // append moves a node that is already in the page
        mounted = host;
      }
      place(dot, at, DOT_PX);
      place(ring, at, RING_PX);
      const fraction = ringFraction(progress, reducedMotion);
      ring.style.setProperty('visibility', fraction > 0 ? 'visible' : 'hidden');
      ring.style.setProperty('transition', 'none');
      ring.style.setProperty('background', `conic-gradient(Highlight ${Math.round(fraction * 360)}deg, Canvas 0)`);
    },
    clear() {
      dot?.remove();
      ring?.remove();
      dot = undefined;
      ring = undefined;
      mounted = undefined;
    },
  };
}
