/**
 * The term/value list shared by ss-review and ss-dialog-presenter: ONE <dl> with one
 * <div><dt>term</dt><dd>value</dd></div> per line, in the order given.
 *
 * Invariant I8 (docs/technical-doc.md §5.5): a review shows every line it is given. This
 * builder therefore never filters, merges, truncates or reorders; it emits exactly one
 * dt/dd pair per input line (a test counts them). Text only: values go in through
 * textContent (R4), already resolved and already formatted by the caller. A price line must
 * arrive with its currency in the text ("₹600"); colour never carries meaning here.
 */

/** `price` and `total` are styling hooks (tabular figures; total is bold with a rule above). */
export type ReviewLineKind = 'text' | 'price' | 'total';

export interface ReviewLine {
  /** Resolved label, for example "Cleaning fee". */
  readonly term: string;
  /** Resolved value, for example "₹600". Prices include the currency. */
  readonly value: string;
  readonly kind?: ReviewLineKind;
}

export function buildLineList(lines: readonly ReviewLine[]): HTMLDListElement {
  const list = document.createElement('dl');
  list.className = 'ss-lines';
  for (const line of lines) {
    const row = document.createElement('div');
    row.className = 'ss-line';
    row.dataset['ssKind'] = line.kind ?? 'text';
    const term = document.createElement('dt');
    term.textContent = line.term;
    const value = document.createElement('dd');
    value.textContent = line.value;
    row.append(term, value);
    list.append(row);
  }
  return list;
}
