/**
 * The complete-product states of design-doc §18, each with the title prefix of its test in tests/e2e/states.spec.ts (T-391, T-414). The list is the
 * doc's table row by row: tests/e2e/states-map.spec.ts reads states.spec.ts and, where the docs are present, the doc, so a state added to one and not
 * the other turns it red. `open` is what a state still lacks, named so the report can say it (a `test.fixme` with a `waiting-on` reason holds the place).
 */
export interface StateRow {
  /** The state's name in the §18 table. */
  readonly name: string;
  /** The words a test title in states.spec.ts starts with, before the colon or bracket. */
  readonly prefix: string;
  /** What is not yet reachable in the product, if anything. */
  readonly open?: string;
}

export const STATES: readonly StateRow[] = [
  { name: 'Error', prefix: 'Error' },
  { name: 'Empty', prefix: 'Empty' },
  { name: 'Slow', prefix: 'Slow' },
  { name: 'Time limit', prefix: 'Time limit' },
  { name: 'Unknown outcome', prefix: 'Unknown outcome' },
  { name: 'Undo', prefix: 'Undo' },
  { name: 'More details', prefix: 'More details' },
  { name: 'Ask someone I trust', prefix: 'Ask someone I trust' },
  { name: 'Help', prefix: 'Help' },
  { name: 'Preferences', prefix: 'Preferences' },
  { name: 'Show original', prefix: 'Show original' },
  { name: 'Shared computer', prefix: 'Shared computer' },
  { name: 'Layout stability', prefix: 'Layout stability' },
];
