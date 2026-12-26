// Niche selection (technical-doc §2, TD-32): the build-time search ships a layout for each niche, a visitor's structural
// class and motor-slope bin at one viewport, and writes them in `attest/build.json` under the label
//   <classId>/b<bBin>@<W>x<H>            for example C3/b2@390x844
// This file builds the label and picks the layout (all pages of one step) that has it. PURE and exact: a label that no
// entry carries gives nothing, and the shell then solves live, as it always did. A pick is never a guess: two layouts
// for one label, or a split layout with a page missing, give nothing.
import type { StepId } from '../types';

/** One plan of `attest/build.json` as the search wrote it. */
export interface BuildEntry {
  readonly planHash: string;
  readonly step: StepId;
  /** Present on every page of a split step. */
  readonly page?: { readonly index: number; readonly count: number };
  readonly for: readonly string[];
}

export const nicheLabel = (classId: string, bBin: number, viewport: { readonly width: number; readonly height: number }): string =>
  `${classId}/b${bBin}@${viewport.width}x${viewport.height}`;

/** The plan hashes of the layout of `step` for `label`, in page order. A label with a hold variant (`+hold(...)`) is a different label. */
export function layoutFor(entries: readonly BuildEntry[], step: StepId, label: string): readonly string[] | undefined {
  const mine = entries.filter((e) => e.step === step && e.for.includes(label));
  const count = mine[0]?.page?.count ?? 1;
  if (mine.length === 0 || mine.length !== count) return undefined;
  const ordered = [...mine].sort((a, b) => (a.page?.index ?? 0) - (b.page?.index ?? 0));
  const whole = ordered.every((e, i) => (e.page?.index ?? 0) === i && (e.page?.count ?? 1) === count);
  return whole ? ordered.map((e) => e.planHash) : undefined;
}
