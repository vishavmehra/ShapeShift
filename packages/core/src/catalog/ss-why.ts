/**
 * <ss-why [preset-name="Large and simple"]> with the `why` property set to a LayoutWhy.
 *
 * Shell chrome, not a ScreenPlan node (no catalog.schema entry): the answer to "why does this
 * screen look like this?", shown inside a native disclosure. The layout solver derives the report
 * (layout/why.ts); this element only draws it. Contract: docs/accessibility.md §5.9 (disclosure).
 *
 *  - Render only. The object is kept in a private field to be drawn again after a language change.
 *    It is never written to an attribute, a dataset, storage, the console or an event, and the
 *    element has no method that returns it as text (R6: on this device only, never to a prompt,
 *    a span, a log or a peer).
 *  - Disclosure: an `ss-more-details` (native <details>/<summary>), so the summary, its target
 *    size, focus ring and chevron come from that element. Its open state survives a redraw.
 *  - Words come from the copy table (why-lines.ts, `why.*`); redrawn when the table changes.
 *  - `preset-name`: the visitor's own setting name, already resolved by the caller. The report
 *    holds only the preset id, and the catalog holds no preset names. Absent: no preset line.
 *  - A report of a version this element does not know (`v` is not 1) or no report draws nothing,
 *    and the element leaves the page.
 *
 * R4: nodes come from createElement/textContent only.
 */
import type { LayoutWhy } from '../types/why';
import { copyText, onCatalogCopyChange } from './catalog-copy';
import { uniqueId } from './field-parts';
import { defineSsMoreDetails } from './ss-more-details';
import { whyLines, type WhyGroup } from './why-lines';

export class SsWhy extends HTMLElement {
  static readonly observedAttributes = ['preset-name'];

  readonly #id = uniqueId('ss-why');
  readonly #disclosure = document.createElement('ss-more-details');
  readonly #body = document.createElement('div');
  #why: LayoutWhy | null = null;
  #stopWatching: (() => void) | null = null;

  constructor() {
    super();
    this.#body.className = 'ss-why-body';
    this.#disclosure.append(this.#body);
  }

  /** Write-only on purpose: the report is shown, never read back out of the page. */
  set why(next: LayoutWhy | null) {
    this.#why = next;
    this.#draw();
  }

  override focus(options?: FocusOptions): void {
    this.#disclosure.focus(options);
  }

  connectedCallback(): void {
    this.#draw();
    this.#stopWatching?.();
    this.#stopWatching = onCatalogCopyChange(() => this.#draw());
  }

  disconnectedCallback(): void {
    this.#stopWatching?.();
    this.#stopWatching = null;
  }

  attributeChangedCallback(): void {
    this.#draw();
  }

  #draw(): void {
    const why = this.#why;
    if (why === null || why.v !== 1) {
      this.replaceChildren();
      return;
    }
    const { groups, estimate } = whyLines(why, this.getAttribute('preset-name') ?? '');
    this.#disclosure.setAttribute('text', copyText('why.title'));
    const note = document.createElement('p');
    note.className = 'ss-why-estimate';
    note.textContent = estimate;
    // The estimate follows the size group, before the options that were not used.
    const parts = groups.map((group) => this.#group(group));
    parts.splice(2, 0, note);
    this.#body.replaceChildren(...parts);
    if (this.#disclosure.parentNode !== this) this.replaceChildren(this.#disclosure);
  }

  #group({ id, label, items }: WhyGroup): HTMLElement {
    const group = document.createElement('div');
    group.className = 'ss-why-group';
    const heading = document.createElement('p');
    heading.className = 'ss-why-label';
    heading.id = `${this.#id}-${id}`;
    heading.textContent = label;
    const list = document.createElement('ul');
    // A list has no native name; the label above it names it (A11Y 4: ARIA only where native cannot).
    list.setAttribute('aria-labelledby', heading.id);
    for (const text of items) {
      const item = document.createElement('li');
      item.textContent = text;
      list.append(item);
    }
    group.append(heading, list);
    return group;
  }
}

export function defineSsWhy(): void {
  defineSsMoreDetails();
  if (!customElements.get('ss-why')) customElements.define('ss-why', SsWhy);
}

declare global {
  interface HTMLElementTagNameMap {
    'ss-why': SsWhy;
  }
}
