// Several consecutive collect steps on one screen (D-156, design-doc §6.3 and §28). Pure and deterministic.
// Lean has no chunk limit, so the questions that lead into one read (arrival, nights, guests) can share
// a screen; large-simple (3) shares as many as fit MERGED_PAGE_ROWS (a date counts DATE_ROWS: check-in and
// nights share a page, guests take the next, design-doc §28); one-step (1) keeps one step per screen.
// The layout half decides WHAT may share a screen; the flow half decides WHICH steps are next to each other
// (a read, a write or a choice between them ends the run) and what the merged screen is
// called. The solver is not changed: it sees one StepSpec, cuts it under the same chunk limit (PR-04) and
// costs it the same way (PR-05, PR-06); solveRun keeps a merged form only while it stays one page.
//
// What never merges, because merging would hide or change something:
//   - a choice (its options come from an earlier read) or any other kind of screen (review, info);
//   - personal fields with ordinary ones (the vault is a different store; each screen is one kind);
//   - a field name seen already (every field once, I6);
//   - a Cancel (or any non-Back secondary) the first step does not offer: the merged screen would lose it.
// A later step's Back needs no button of its own: the merged screen's Back goes before the whole run.
import { CHUNK_LIMIT_ONE, DATE_ROWS, MERGED_PAGE_ROWS } from '../config/thresholds';
import type { CopyKey, Derived } from '../types';
import type { ButtonSpec, FieldSpec, StepSpec } from './spec';

export interface MergedForms {
  /** The one spec to solve: `first` itself when nothing merges. */
  readonly spec: StepSpec;
  /** How many steps the screen holds, from `first` on (at least 1). The flow answers that many steps on Continue. */
  readonly count: number;
}

const BACK = '$flow.back';

/**
 * A screen may hold several steps unless the limit is one field: lean (no limit) and large-simple (a few). Whether
 * a given run fits is the solver's call, never this one's (technical-doc §5.1).
 */
export const sharesScreens = (d: Derived): boolean => d.ability.chunkLimit === null || d.ability.chunkLimit > CHUNK_LIMIT_ONE;

/** What a field takes of a page, in rows: a date is three selects, anything else one row. */
const rowsOf = (f: FieldSpec): number => (f.kind === 'date' ? DATE_ROWS : 1);
const rowsIn = (fields: readonly FieldSpec[]): number => fields.reduce((n, f) => n + rowsOf(f), 0);

/** 'vault' (every field personal), 'plain' (none is) or 'mixed' (which never merges). */
function storeOf(s: StepSpec): 'vault' | 'plain' | 'mixed' {
  const personal = s.fields.filter((f) => f.vault === true).length;
  return personal === 0 ? 'plain' : personal === s.fields.length ? 'vault' : 'mixed';
}

const same = (a: ButtonSpec, b: ButtonSpec): boolean => a.action === b.action && a.label === b.label;

/** Can `next` join a screen that holds `taken` and starts with `first`? */
function joins(first: StepSpec, taken: ReadonlySet<string>, next: StepSpec): boolean {
  if (next.fields.length === 0 || storeOf(next) !== storeOf(first)) return false;
  if (next.fields.some((f) => f.kind === 'choice' || taken.has(f.name))) return false;
  const offered = first.secondary ?? [];
  return (next.secondary ?? []).every((b) => b.action === BACK || offered.some((o) => same(o, b)));
}

/**
 * Put as many of `rest` as fit on the screen of `first`, in order, stopping at the first that cannot join.
 * `title` is the merged screen's heading (a copy key with no tokens); the engine never makes one up, so a
 * caller with no key calls nothing. Without a chunk limit nothing merges (`count` 1, `first` unchanged).
 */
export function mergeForms(first: StepSpec, rest: readonly StepSpec[], derived: Derived, title: CopyKey): MergedForms {
  const alone: MergedForms = { spec: first, count: 1 };
  if (!sharesScreens(derived) || first.fields.length === 0 || storeOf(first) === 'mixed' || first.fields.some((f) => f.kind === 'choice')) return alone;
  const taken = new Set(first.fields.map((f) => f.name));
  const joined: StepSpec[] = [];
  // Lean has no limit and no row budget; with a limit (large-simple) a page also stays within MERGED_PAGE_ROWS.
  let rows = rowsIn(first.fields);
  const roomFor = (next: StepSpec): boolean => derived.ability.chunkLimit === null || rows + rowsIn(next.fields) <= MERGED_PAGE_ROWS;
  for (const next of rest) {
    if (!joins(first, taken, next) || !roomFor(next)) break;
    rows += rowsIn(next.fields);
    next.fields.forEach((f) => taken.add(f.name));
    joined.push(next);
  }
  const last = joined.at(-1);
  if (last === undefined) return alone;
  // The heading is the run's own and has no tokens, so the first step's `titleParams` are left behind.
  return {
    spec: {
      step: first.step,
      title,
      ...(first.secondary === undefined ? {} : { secondary: first.secondary }),
      fields: [first, ...joined].flatMap((s) => s.fields),
      submit: last.submit,
      advance: last.advance,
    },
    count: 1 + joined.length,
  };
}
