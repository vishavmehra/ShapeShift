// The search's only source of randomness: a seeded generator, so one seed gives one archive. Each archive
// derives its own stream from the seed and its own name, so the order archives run in never matters.
// mulberry32 (a 32-bit generator of the public domain) is plenty for picking mutations; it is not for secrets.

export interface Rng {
  /** A float in [0, 1). */
  next(): number;
  /** An integer in [0, n). */
  int(n: number): number;
}

/** FNV-1a over the text, then mixed with the seed: a stable 32-bit start for one stream. */
function startOf(seed: number, name: string): number {
  let h = 0x811c9dc5 ^ (seed >>> 0);
  for (let i = 0; i < name.length; i += 1) h = Math.imul(h ^ name.charCodeAt(i), 0x01000193);
  return h >>> 0;
}

export function rngFor(seed: number, name: string): Rng {
  let a = startOf(seed, name);
  const next = (): number => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return { next, int: (n) => Math.floor(next() * n) };
}
