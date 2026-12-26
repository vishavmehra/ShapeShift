// The sweep report (testing.md 13E): per agent and sweep point, over every niche the search served, how the
// shaped layouts and the baselines fare, and the effort ratio (total shaped effort over total baseline effort).
// The file says NOT HUMAN OUTCOMES by key (`note`); the report page and /conformance show that sentence next to
// any number. Plain data: rounded to 3 decimals so the same seed gives the same bytes. Never a person's value.
import { AGENTS } from '../search/config';
import type { Compared } from './compare';
import type { Evaluation, SweepPoint } from './evaluate';

export type AgentName = 'pointer' | 'head' | 'memory' | 'reader';

/** What a layout kind scored on one sweep point. The typical page is present only while its size is sourced (NEW-8). */
export interface Scored {
  readonly shaped: number;
  readonly solver: number;
  readonly aa: number;
  readonly typical?: number;
}

export interface ReportPoint {
  /** Sigma in px (pointers), k (memory), null for the reader. */
  readonly param: number | null;
  /** Share of runs that completed (0 to 1); the reader always completes. */
  readonly completion: Scored;
  /** Mean effort per niche: ms, or stops for the reader. */
  readonly effort: Scored;
  /** Shaped effort over the baseline's. Under 1 means the shaped layout costs the modelled agent less. `typical` only when sourced. */
  readonly ratio: { readonly aa: number; readonly solver: number; readonly typical?: number };
}

export interface RegressionReport {
  readonly v: 1;
  readonly seed: number;
  readonly evalsPerStep: number;
  readonly trials: number;
  /** A copy key: the sentence is in the report copy, never in this file. */
  readonly note: 'not-human-outcomes';
  readonly niches: number;
  readonly agents: readonly { readonly agent: AgentName; readonly unit: 'ms' | 'steps'; readonly points: readonly ReportPoint[] }[];
}

const r3 = (x: number): number => Math.round(x * 1000) / 1000;
const sum = (xs: readonly number[]): number => xs.reduce((s, x) => s + x, 0);
const ratio = (a: number, b: number): number => (b === 0 ? 1 : r3(a / b));

const SWEEPS: readonly (readonly [Exclude<AgentName, 'reader'>, (e: Evaluation) => readonly SweepPoint[]])[] = [
  ['pointer', (e) => e.pointer],
  ['head', (e) => e.head],
  ['memory', (e) => e.memory],
];

type Pick = (e: Evaluation) => { completion: number; effort: number };

/** The mean of one layout kind over the niches, or undefined when no niche has that kind (the unsourced typical page). */
function meanOf(rows: readonly Compared[], kind: 'shaped' | 'solver' | 'aa' | 'typical', pick: Pick): { completion: number; effort: number } | undefined {
  const got = rows.flatMap((r) => (r[kind] === undefined ? [] : [pick(r[kind] as Evaluation)]));
  if (got.length === 0) return undefined;
  return { completion: r3(sum(got.map((g) => g.completion)) / got.length), effort: r3(sum(got.map((g) => g.effort)) / got.length) };
}

function point(rows: readonly Compared[], pick: Pick, param: number | null): ReportPoint {
  const shaped = meanOf(rows, 'shaped', pick) as { completion: number; effort: number };
  const solver = meanOf(rows, 'solver', pick) as { completion: number; effort: number };
  const aa = meanOf(rows, 'aa', pick) as { completion: number; effort: number };
  // NEW-8: the typical baseline's size is a placeholder. Only a sourced baseline reaches the file.
  const typical = AGENTS.baselines.typicalSourced ? meanOf(rows, 'typical', pick) : undefined;
  return {
    param,
    completion: { shaped: shaped.completion, solver: solver.completion, aa: aa.completion, ...(typical ? { typical: typical.completion } : {}) },
    effort: { shaped: shaped.effort, solver: solver.effort, aa: aa.effort, ...(typical ? { typical: typical.effort } : {}) },
    ratio: { aa: ratio(shaped.effort, aa.effort), solver: ratio(shaped.effort, solver.effort), ...(typical ? { typical: ratio(shaped.effort, typical.effort) } : {}) },
  };
}

export function summarise(rows: readonly Compared[], run: { seed: number; evalsPerStep: number }): RegressionReport {
  if (rows.length === 0) return { v: 1, ...run, trials: AGENTS.trials, note: 'not-human-outcomes', niches: 0, agents: [] };
  const sweeps = SWEEPS.map(([agent, pick]) => ({
    agent,
    unit: 'ms' as const,
    points: (pick(rows[0]?.shaped as Evaluation) as readonly SweepPoint[]).map((pt, i) =>
      point(rows, (e) => ({ completion: (pick(e)[i] as SweepPoint).completion, effort: (pick(e)[i] as SweepPoint).effortMs }), pt.param),
    ),
  }));
  const reader = { agent: 'reader' as const, unit: 'steps' as const, points: [point(rows, (e) => ({ completion: 1, effort: e.readerSteps }), null)] };
  return { v: 1, ...run, trials: AGENTS.trials, note: 'not-human-outcomes', niches: rows.length, agents: [...sweeps, reader] };
}
