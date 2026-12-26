/**
 * <ss-progress text="Step 2 of 9" [data-ss-n] [data-ss-m]>
 *
 * Contract: docs/accessibility.md §5.13, design-doc §6.3. Light DOM. Progress in WORDS, never a bar
 * alone: one <p> with the resolved text. The caller resolves the copy key ("Step ⟦N1⟧ of ⟦N2⟧",
 * screen.progress), so a language may reorder the numbers; nothing here builds a sentence.
 *
 *  - Plain text, no role, no live region: a screen change moves focus to the h1 and the line is read
 *    in order after it (flow.md §14). It must not be announced as well (one announcement per change).
 *  - Colour never carries the meaning: the words do.
 *
 * R4: the node comes from createElement and textContent only.
 */
export class SsProgress extends HTMLElement {
  static readonly observedAttributes = ['text'];

  readonly #line = document.createElement('p');

  connectedCallback(): void {
    this.#sync();
    if (this.#line.parentNode !== this) this.replaceChildren(this.#line);
  }

  attributeChangedCallback(): void {
    if (this.isConnected) this.#sync();
  }

  #sync(): void {
    const text = this.getAttribute('text') ?? '';
    if (this.#line.textContent !== text) this.#line.textContent = text;
  }
}

export function defineSsProgress(): void {
  if (!customElements.get('ss-progress')) customElements.define('ss-progress', SsProgress);
}

declare global {
  interface HTMLElementTagNameMap {
    'ss-progress': SsProgress;
  }
}
