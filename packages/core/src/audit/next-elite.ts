// The "next elite" rung of the failure ladder (flow.md 8, F-03; T-236, T-257): the build-time search ships one layout for each niche
// (layout/niche.ts), and a niche is a structural class, a motor-slope bin and a viewport. When the layout a visitor was given fails its audit
// (a bad signature that the live audit then refuses too), the shell tries the next best layout the build shipped for THE SAME class and viewport,
// then the lean list, then the original page (audit/fallback.ts runs the order and audits each one).
//   "same class": a layout built for another structural class has other chunking or other choice; it was not made for this visitor, so it is never offered.
//   "next best": the other motor-slope bins of the class, nearest first. At equal distance the HIGHER bin comes first: a higher bin is a steeper pointing
//   cost, so its targets are larger and spaced further apart (the careful side). The shell still runs `checkPlan` and the I5 gate on whatever this gives.
// PURE: only the build entries; no plan body, no clock, no model. A layout is whole or absent (a split step with a page missing is never offered), and a
// layout that shares a plan with one already refused, or is the same plan list as one already offered, is left out.
import type { StepId } from '../types';
import { layoutFor, type BuildEntry } from '../layout/niche';

/** `<classId>/b<bin>@<W>x<H>` and anything after it (a hold variant); the bin is the only part this module moves. */
const LABEL = /^([^/@]+)\/b(\d+)(@\d+x\d+.*)$/;

export interface EliteLayout {
  /** The niche label this layout was built for. */
  readonly label: string;
  /** The plan hashes of its pages, in page order. */
  readonly hashes: readonly string[];
}

/**
 * The layouts of `step` to try after the one for `label` was refused, best first. `refused` holds the plan hashes of the pages that failed. Empty when
 * `label` is not a niche label, or nothing else was shipped for the class: the shell then goes on to the lean list.
 */
export function nextElites(entries: readonly BuildEntry[], step: StepId, label: string, refused: readonly string[]): readonly EliteLayout[] {
  const mine = LABEL.exec(label);
  if (mine === null) return [];
  const [, classId, bin, tail] = mine;
  const home = Number(bin);
  const others = new Map<string, number>();
  for (const e of entries) {
    if (e.step !== step) continue;
    for (const other of e.for) {
      const parts = LABEL.exec(other);
      if (parts === null || parts[1] !== classId || parts[3] !== tail || other === label) continue;
      others.set(other, Number(parts[2]));
    }
  }
  const ordered = [...others].sort(([la, a], [lb, b]) => Math.abs(a - home) - Math.abs(b - home) || b - a || (la < lb ? -1 : la > lb ? 1 : 0));
  const bad = new Set(refused);
  const seen = new Set<string>();
  const out: EliteLayout[] = [];
  for (const [other] of ordered) {
    const hashes = layoutFor(entries, step, other);
    if (hashes === undefined || hashes.some((h) => bad.has(h))) continue;
    const key = hashes.join(',');
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ label: other, hashes });
  }
  return out;
}
