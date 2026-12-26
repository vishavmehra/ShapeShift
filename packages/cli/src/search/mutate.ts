// The mutation operators of technical-doc section 5.4, on a genome: move a field to the next page, merge two
// pages, split a page, swap the choice component, and change the pagination threshold (re-cut greedily to a
// chunk limit). Each returns a different genome or undefined when it does not apply; `mutate` tries the
// operators in a seeded random order until one applies. No operator can drop or repeat a unit (I6): the
// sizes always add up to the same count.
import type { Rng } from './rng';
import { SEARCH } from './config';
import type { Genome } from './genome';

type Operator = (g: Genome, rng: Rng) => Genome | undefined;

const withSizes = (g: Genome, sizes: readonly number[]): Genome => ({ choice: g.choice, sizes });

const move: Operator = (g, rng) => {
  const edges = g.sizes.slice(0, -1).map((_, i) => i);
  if (edges.length === 0) return undefined;
  const i = edges[rng.int(edges.length)] as number;
  const toNext = rng.int(2) === 0;
  const sizes = [...g.sizes];
  const [from, to] = toNext ? [i, i + 1] : [i + 1, i];
  if ((sizes[from] as number) < 2) return undefined;
  sizes[from] = (sizes[from] as number) - 1;
  sizes[to] = (sizes[to] as number) + 1;
  return withSizes(g, sizes);
};

const merge: Operator = (g, rng) => {
  if (g.sizes.length < 2) return undefined;
  const i = rng.int(g.sizes.length - 1);
  return withSizes(g, [...g.sizes.slice(0, i), (g.sizes[i] as number) + (g.sizes[i + 1] as number), ...g.sizes.slice(i + 2)]);
};

const split: Operator = (g, rng) => {
  const wide = g.sizes.flatMap((n, i) => (n > 1 ? [i] : []));
  if (wide.length === 0) return undefined;
  const i = wide[rng.int(wide.length)] as number;
  const n = g.sizes[i] as number;
  const at = 1 + rng.int(n - 1);
  return withSizes(g, [...g.sizes.slice(0, i), at, n - at, ...g.sizes.slice(i + 1)]);
};

const swap: Operator = (g) => ({ choice: g.choice === 'cards' ? 'list' : 'cards', sizes: g.sizes });

const threshold: Operator = (g, rng) => {
  const units = g.sizes.reduce((s, n) => s + n, 0);
  if (units < 2) return undefined;
  const limit = SEARCH.kBins[rng.int(SEARCH.kBins.length)] ?? null;
  const per = limit ?? units;
  const sizes: number[] = [];
  for (let left = units; left > 0; left -= per) sizes.push(Math.min(per, left));
  return withSizes(g, sizes);
};

const OPERATORS: readonly Operator[] = [move, merge, split, swap, threshold];

/** A genome one operator away from `g` (never `g` itself), or undefined if none applies. */
export function mutate(g: Genome, rng: Rng): Genome | undefined {
  const order = [...OPERATORS];
  while (order.length > 0) {
    const child = (order.splice(rng.int(order.length), 1)[0] as Operator)(g, rng);
    if (child !== undefined && (child.choice !== g.choice || child.sizes.join() !== g.sizes.join())) return child;
  }
  return undefined;
}
