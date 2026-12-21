/**
 * <ss-heading level="1-6" text="..." [focus-target]>
 *
 * Light DOM. Renders ONE real <h1>-<h6> inside the host; the host itself has no role.
 * `text` is already-resolved copy (copy keys are resolved by the caller, never here).
 * Nodes are built with createElement/textContent only (R4).
 *
 * Focus (docs/flow.md §14): on a new step the engine focuses the step h1, so an h1 is
 * programmatically focusable (tabindex -1). Other levels opt in with `focus-target`
 * (for example a dialog heading). Headings are never in the tab order.
 *
 * `id` goes on the host; aria-labelledby / aria-describedby that point at the host read
 * its text, so card headings can name their button (accessibility.md §8B).
 */
export type HeadingLevel = 1 | 2 | 3 | 4 | 5 | 6;

/** Missing or invalid level falls back to 2: a heading with a wrong level still beats no heading. */
export function parseHeadingLevel(raw: string | null): HeadingLevel {
  const n = Number(raw);
  return n === 1 || n === 2 || n === 3 || n === 4 || n === 5 || n === 6 ? n : 2;
}

export class SsHeading extends HTMLElement {
  static readonly observedAttributes = ['level', 'text', 'focus-target'];

  #heading: HTMLHeadingElement | null = null;
  #level: HeadingLevel | null = null;

  get text(): string {
    return this.getAttribute('text') ?? '';
  }
  set text(value: string) {
    this.setAttribute('text', value);
  }

  connectedCallback(): void {
    this.#render();
  }

  attributeChangedCallback(): void {
    if (this.isConnected) this.#render();
  }

  override focus(options?: FocusOptions): void {
    this.#heading?.focus(options);
  }

  #render(): void {
    const level = parseHeadingLevel(this.getAttribute('level'));
    if (this.#heading === null || this.#level !== level) {
      this.#heading = document.createElement(`h${level}` as const);
      this.#level = level;
      this.replaceChildren(this.#heading);
    }
    const heading = this.#heading;
    const text = this.text;
    if (heading.textContent !== text) heading.textContent = text;
    if (level === 1 || this.hasAttribute('focus-target')) heading.tabIndex = -1;
    else heading.removeAttribute('tabindex');
  }
}

export function defineSsHeading(): void {
  if (!customElements.get('ss-heading')) customElements.define('ss-heading', SsHeading);
}

declare global {
  interface HTMLElementTagNameMap {
    'ss-heading': SsHeading;
  }
}
