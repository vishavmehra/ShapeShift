// The ten structural classes (config-and-thresholds.md §10I) and how a wanted structure maps to
// one of them. Pure.
import { CLASS_IDS, type ClassId, type StructClass } from '../types';

const S = (
  chunking: StructClass['chunking'],
  choice: StructClass['choice'],
  modality: StructClass['modality'] = 'visual',
  scan = false,
): StructClass => ({
  chunking,
  choice,
  nav: chunking === 'all' ? 'free' : 'linear',
  modality,
  scan,
});

export const CLASS_TABLE: Readonly<Record<ClassId, StructClass>> = {
  C1: S('all', 'list'),
  C2: S('all', 'cards'),
  C3: S('few', 'cards'),
  C4: S('few', 'list'),
  C5: S('few', 'cards', 'conversational'),
  C6: S('one', 'cards'),
  C7: S('one', 'cards', 'conversational'),
  C8: S('few', 'cards', 'visual', true),
  C9: S('one', 'cards', 'visual', true),
  C10: S('few', 'cards'), // head-pointer niche; same shape as C3, told apart by the preset
};

function rank(c: StructClass, want: StructClass): number {
  return (
    (c.chunking === want.chunking ? 8 : 0) +
    (c.modality === want.modality ? 4 : 0) +
    (c.choice === want.choice ? 2 : 0) +
    (c.scan === want.scan ? 1 : 0)
  );
}

/**
 * The class closest to `want`: chunking matters most, then modality, choice and scan. On a tie
 * `prefer` wins (so C10 stays C10), then the lowest class id. Total: always returns a class.
 */
export function resolveClass(want: StructClass, prefer: ClassId): ClassId {
  let best: ClassId = prefer;
  let bestRank = rank(CLASS_TABLE[prefer], want);
  for (const id of CLASS_IDS) {
    const r = rank(CLASS_TABLE[id], want);
    if (r > bestRank) {
      best = id;
      bestRank = r;
    }
  }
  return best;
}
