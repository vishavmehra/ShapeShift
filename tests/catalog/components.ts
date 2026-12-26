/**
 * One row per catalog component that has no contract test of its own (tests/catalog/contract.pw.ts runs every row).
 * To add a component: define it in fixture/entry.ts, add a row here. `coverage.pw.ts` fails for any packages/core/src/catalog
 * component that no spec names, so a new component cannot ship without a row or a spec of its own.
 */
import type { FixtureSpec } from '../../packages/core/test/catalog/fixture/entry';

export interface ContractRow {
  /** The custom element's tag name. */
  readonly tag: string;
  /** What to mount: a heading (every screen has one) and the element. */
  readonly specs: readonly FixtureSpec[];
  /** The native tag of each stop in the Tab order inside the element, in order. Focus leaves the element after the last. */
  readonly tabStops: readonly string[];
  /** The element's accessibility tree, as a Playwright aria snapshot (names as regular expressions where the words are copy). */
  readonly aria: string;
}

const heading: FixtureSpec = { tag: 'ss-heading', attrs: { level: '1', text: 'A fixture screen' } };

export const ROWS: readonly ContractRow[] = [
  {
    // The optional pointing check: a lead sentence, then Start and Skip. The targets are aria-hidden and not in the Tab order.
    tag: 'ss-calibrate',
    specs: [heading, { tag: 'ss-calibrate' }],
    tabStops: ['BUTTON', 'BUTTON'],
    aria: `
      - paragraph: /.+/
      - button /.+/
      - button /.+/
    `,
  },
];
