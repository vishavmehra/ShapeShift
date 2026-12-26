// MAP-Elites over layouts (technical-doc 5.4), for one step at one viewport and one motor-slope bin.
//   cells    (choice component, chunk-limit bin of the fullest page); the b-bin is the archive's own condition.
//            A niche (class and bin) is served by any cell with its component and a fullest page within its limit.
//   seeds    the solver's layout for each class group (the three mode presets are among them).
//   loop     pick a random filled cell, mutate its best layout, drop the child unless it passes `check`
//            (I1 to I4 by reference, I6, I7, I8, every page), keep it if it beats the cell's elite.
//   `check` is injected: this file knows nothing of catalogs or copy, so it is pure and seeded.
// A cell keeps its best few distinct layouts, best first: when the browser audit later rejects the best,
// the next one ships. Ties keep the layout that was there first, so a seed is only replaced by a better one.
import { SEARCH } from './config';
import type { KBin } from './config';
import { genomeKey, kBinOf } from './genome';
import type { Genome } from './genome';
import { mutate } from './mutate';
import type { Rng } from './rng';

export interface Elite {
  readonly genome: Genome;
  readonly fitness: number;
}

/** What `check` says about a genome: refused (an invariant failed or it does not fit), or its fitness. */
export type Verdict = { readonly ok: true; readonly fitness: number } | { readonly ok: false };

export interface SearchStats {
  /** Mutation attempts made. */
  readonly evals: number;
  /** Children that passed `check` and were new to the archive. */
  readonly accepted: number;
  /** Children that failed `check`. */
  readonly refused: number;
  /** Cells whose best layout is better than the best seed that fell in them. */
  readonly improved: number;
}

export interface Archive {
  /** Cell key to its ranked elites, best first. */
  readonly cells: ReadonlyMap<string, readonly Elite[]>;
  readonly stats: SearchStats;
}

const cellKey = (g: Genome): string => `${g.choice}/${kBinOf(g) ?? 'all'}`;

const better = (a: Elite, b: Elite): number => b.fitness - a.fitness || (genomeKey(a.genome) < genomeKey(b.genome) ? -1 : 1);

/** `proposed` are model-proposed layouts: checked like any mutation (never seeds, so `improved` stays about the search's own work). */
export function runSearch(seeds: readonly Genome[], check: (g: Genome) => Verdict, evals: number, rng: Rng, proposed: readonly Genome[] = []): Archive {
  const cells = new Map<string, Elite[]>();
  const seen = new Map<string, Verdict>();
  const seedBest = new Map<string, number>();
  const verdict = (g: Genome): Verdict => {
    const key = genomeKey(g);
    let v = seen.get(key);
    if (v === undefined) {
      v = check(g);
      seen.set(key, v);
    }
    return v;
  };
  let accepted = 0;
  let refused = 0;
  const insert = (g: Genome, seed: boolean): void => {
    const v = verdict(g);
    if (!v.ok) {
      refused += 1;
      return;
    }
    const key = cellKey(g);
    const ranked = cells.get(key) ?? [];
    if (ranked.some((e) => genomeKey(e.genome) === genomeKey(g))) return;
    if (seed) seedBest.set(key, Math.max(seedBest.get(key) ?? -Infinity, v.fitness));
    else accepted += 1;
    cells.set(key, [...ranked, { genome: g, fitness: v.fitness }].sort(better).slice(0, SEARCH.rankedPerCell));
  };
  for (const g of seeds) insert(g, true);
  for (const g of proposed) insert(g, false);

  for (let i = 0; i < evals; i += 1) {
    const keys = [...cells.keys()].sort();
    if (keys.length === 0) break;
    const parent = cells.get(keys[rng.int(keys.length)] as string)?.[0];
    const child = parent === undefined ? undefined : mutate(parent.genome, rng);
    if (child !== undefined) insert(child, false);
  }
  const improved = [...cells].filter(([key, ranked]) => (ranked[0]?.fitness ?? -Infinity) > (seedBest.get(key) ?? Infinity)).length;
  return { cells, stats: { evals, accepted, refused, improved } };
}

/** The ranked elites a niche may use: its component, and a fullest page within its chunk limit; best first. */
export function candidatesFor(archive: Archive, choice: Genome['choice'], limit: KBin): readonly Elite[] {
  const fits = (g: Genome): boolean => limit === null || Math.max(...g.sizes) <= limit;
  return [...archive.cells.values()]
    .flat()
    .filter((e) => e.genome.choice === choice && fits(e.genome))
    .sort(better);
}
