// Shared by the head-pointer tests: targets, poses and landmark meshes built from plain numbers.
import type { Pose } from '../../../src/input/head/pose';
import type { HeadTarget, Landmark } from '../../../src/input/head/types';

export const VP = { w: 1000, h: 800 } as const;

export const tgt = (id: string, x: number, y: number, w = 100, h = 50, flags: Partial<Pick<HeadTarget, 'enabled' | 'visible'>> = {}): HeadTarget => ({
  id,
  rect: { x, y, w, h },
  enabled: flags.enabled ?? true,
  visible: flags.visible ?? true,
});

/** A mesh of 468 points with the five the pose reads; `nose` is relative to the face centre in face widths. */
export function mesh(nose: Pose, width = 0.3): Landmark[] {
  const lm: Landmark[] = Array.from({ length: 468 }, () => ({ x: 0.5, y: 0.5 }));
  const set = (i: number, x: number, y: number): void => void (lm[i] = { x, y });
  set(234, 0.5 - width / 2, 0.5);
  set(454, 0.5 + width / 2, 0.5);
  set(10, 0.5, 0.35);
  set(152, 0.5, 0.65);
  set(1, 0.5 + nose.x * width, 0.5 + nose.y * width);
  return lm;
}

/** The pose that points at viewport pixel `at` for a calibration centred on (0, 0) with `k` = gain / half-range. */
export function poseAt(at: { x: number; y: number }, k: number, vp: { readonly w: number; readonly h: number } = VP): Pose {
  const hw = (vp.w - 1) / 2;
  const hh = (vp.h - 1) / 2;
  return { x: -(at.x - hw) / hw / k, y: (at.y - hh) / hh / k };
}

// ---- A page made of plain objects, for targets.ts and the loop (there is no DOM in the unit tests) ----
import type { HeadDoc, HeadEl, HeadRoot } from '../../../src/input/head/targets';

/** An element with a rectangle and the selectors it "matches" for itself or an ancestor. */
export class FakeEl implements HeadEl {
  clicks = 0;
  constructor(
    public rect: { left: number; top: number; width: number; height: number },
    public traits: readonly string[] = [],
    readonly name = '',
  ) {}
  getBoundingClientRect(): { left: number; top: number; width: number; height: number } {
    return this.rect;
  }
  closest(selector: string): unknown {
    return selector.split(',').some((s) => this.traits.includes(s.trim())) ? this : null;
  }
  contains(other: unknown): boolean {
    return other === this;
  }
  click(): void {
    this.clicks += 1;
  }
}

export const box = (left: number, top: number, width: number, height: number): FakeEl['rect'] => ({ left, top, width, height });

/** `root` lists the controls; `doc.elementFromPoint` returns the first of `stack` (top first) whose rectangle holds the point. */
export function fakePage(controls: FakeEl[], overlays: FakeEl[] = []): { root: HeadRoot; doc: HeadDoc; controls: FakeEl[] } {
  const stack = [...overlays, ...controls];
  return {
    controls,
    root: { querySelectorAll: () => controls },
    doc: {
      elementFromPoint: (x, y) =>
        stack.find((e) => x >= e.rect.left && x < e.rect.left + e.rect.width && y >= e.rect.top && y < e.rect.top + e.rect.height) ?? null,
    },
  };
}
