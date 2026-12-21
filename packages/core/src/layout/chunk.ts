// Stage 2 of the solver: where to cut a step's fields into screens (technical-doc §5.3). Pure.
//
// Cost of one screen holding fields i..j-1, with targets stacked at pitch p = W + gap:
//   sum over hits t (each field, then the button): a + b * log2(D_t / W + 1)
//   + sum over choices: HICK_K_MS * log2(n + 1)
//   + SCREEN_COST_MS * ceil(height / viewport)
// D_t is the distance from the previous hit (the first starts at the top of the screen).
// The chunk limit is a hard constraint, never a penalty: that is OVERFLOW_LAMBDA taken to its
// limit, so a screen with more than k fields is simply not a candidate (PR-04).
// Dynamic programming over cut points: exact for this cost, O(m * k), no randomness, so the same
// input always gives the same cuts. Ties keep the first (largest last screen) found.
import { CHUNK_LIMIT_ONE, HICK_K_MS, SCREEN_COST_MS } from '../config/thresholds';

/** What a field costs to place; set by the component choice, independent of where it lands. */
export interface FieldMetric {
  /** Height in target rows. */
  readonly rows: number;
  /** Options the person must pick between (0 for a plain input). */
  readonly options: number;
}

export interface ChunkParams {
  readonly a: number;
  readonly b: number;
  readonly widthPx: number;
  readonly gapPx: number;
  readonly viewportPx: number;
  /** Most fields on one screen: 1, 3, or `null` for no limit. */
  readonly limit: number | null;
  /** Buttons under the primary (back, cancel): height only, they are not the target of a hit. */
  readonly extraRows?: number;
}

export function screenCost(f: readonly FieldMetric[], p: ChunkParams): number {
  const pitch = p.widthPx + p.gapPx;
  let y = 0;
  let rows = 0;
  let cost = 0;
  const hit = (centreRows: number): void => {
    const centre = centreRows * pitch;
    cost += p.a + p.b * Math.log2((centre - y) / p.widthPx + 1);
    y = centre;
  };
  for (const m of f) {
    hit(rows + m.rows / 2);
    rows += m.rows;
    if (m.options > 0) cost += HICK_K_MS * Math.log2(m.options + 1);
  }
  hit(rows + 0.5); // the screen's button
  return cost + SCREEN_COST_MS * Math.max(1, Math.ceil(((rows + 1 + (p.extraRows ?? 0)) * pitch) / p.viewportPx));
}

/** Sizes of the screens, in order; their sum is `fields.length`. One empty screen if no fields. */
export function chooseChunks(fields: readonly FieldMetric[], p: ChunkParams): { sizes: number[]; cost: number } {
  const m = fields.length;
  if (m === 0) return { sizes: [0], cost: screenCost([], p) };
  // `null` is no limit. NaN or a non-positive limit means one field per screen, the safest reading.
  const k = p.limit === null ? m : Math.max(CHUNK_LIMIT_ONE, Math.floor(p.limit) || 0);
  const best: number[] = [0];
  const from: number[] = [0];
  for (let j = 1; j <= m; j++) {
    let bestCost = Number.POSITIVE_INFINITY;
    let bestFrom = j - 1;
    for (let i = Math.max(0, j - k); i < j; i++) {
      const c = (best[i] ?? 0) + screenCost(fields.slice(i, j), p);
      if (c < bestCost) {
        bestCost = c;
        bestFrom = i;
      }
    }
    best[j] = bestCost;
    from[j] = bestFrom;
  }
  const sizes: number[] = [];
  for (let j = m; j > 0; j = from[j] ?? 0) sizes.unshift(j - (from[j] ?? 0));
  return { sizes, cost: best[m] ?? 0 };
}
