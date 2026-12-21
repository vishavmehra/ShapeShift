/**
 * <ss-more-details text="2 more details" [count="2"]> ...hidden content... </ss-more-details>
 *
 * Contract: docs/accessibility.md §5.9. Light DOM. Renders a native
 * <details><summary>text</summary><div>content</div></details>; Enter and Space toggling,
 * the open state and the disclosure semantics are the browser's.
 *
 *  - I6 (information parity): what a mode hides is counted, never silent. `text` is the
 *    RESOLVED summary and must carry the count ("2 more details"): the plan binds the copy
 *    key's count placeholder to $hidden.count and the compiler resolves it (api-contracts.md
 *    §5, content.md §3). `count` mirrors that number on the host as data-ss-count so tests and
 *    the audit can compare it with the number of hidden items.
 *  - Children of the host are moved inside the <details> content, including children added
 *    after the host is connected, so hidden facts are always one step away, never lost.
 *  - The summary is a full-size target (--ss-target) with the standard focus ring.
 *
 * R4: nodes come from createElement/textContent only; moved children are existing nodes.
 */
export class SsMoreDetails extends HTMLElement {
  static readonly observedAttributes = ['text', 'count'];

  readonly #details = document.createElement('details');
  readonly #summary = document.createElement('summary');
  readonly #body = document.createElement('div');
  #observer: MutationObserver | null = null;

  constructor() {
    super();
    this.#body.className = 'ss-more-body';
    this.#details.append(this.#summary, this.#body);
  }

  /** The native element, for tests and for callers that need `open`. */
  get details(): HTMLDetailsElement {
    return this.#details;
  }

  connectedCallback(): void {
    this.#sync();
    this.#adopt();
    this.append(this.#details);
    this.#observer = new MutationObserver(() => this.#adopt());
    this.#observer.observe(this, { childList: true });
  }

  disconnectedCallback(): void {
    this.#observer?.disconnect();
    this.#observer = null;
  }

  attributeChangedCallback(): void {
    if (this.isConnected) this.#sync();
  }

  override focus(options?: FocusOptions): void {
    this.#summary.focus(options);
  }

  #sync(): void {
    const text = this.getAttribute('text') ?? '';
    if (this.#summary.textContent !== text) this.#summary.textContent = text;
    const count = this.getAttribute('count');
    if (count === null) this.removeAttribute('data-ss-count');
    else this.setAttribute('data-ss-count', count);
  }

  /** Moves every direct child except the <details> into the details content. */
  #adopt(): void {
    const loose = [...this.childNodes].filter((node) => node !== this.#details);
    if (loose.length > 0) this.#body.append(...loose);
  }
}

export function defineSsMoreDetails(): void {
  if (!customElements.get('ss-more-details')) customElements.define('ss-more-details', SsMoreDetails);
}

declare global {
  interface HTMLElementTagNameMap {
    'ss-more-details': SsMoreDetails;
  }
}
