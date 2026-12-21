/**
 * <ss-text-block text="..." [lang="..."]>
 *
 * Plain reading text: an answer, a peer's `info` or `report` text (api-contracts.md §10H),
 * a description. Light DOM; renders one <p> per paragraph. `text` is resolved copy or
 * already-labelled peer text; blank lines start a new paragraph (paragraphs.ts).
 *
 * Text only: set through textContent, so markup in a peer string is shown as characters,
 * never executed (R4). Long text is never cut here: the PEER_TEXT_MAX_CHARS "Read more" limit
 * (api-contracts.md §10H) belongs to the CRUSE mapper, which can put the rest under
 * ss-more-details so the count stays visible (I6). `lang` is the native attribute and reaches
 * the paragraphs by inheritance.
 *
 * Contract note: accessibility.md §5 has no row for this component yet (see report).
 */
import { splitParagraphs } from './paragraphs';

export class SsTextBlock extends HTMLElement {
  static readonly observedAttributes = ['text'];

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

  #render(): void {
    this.replaceChildren(
      ...splitParagraphs(this.text).map((part) => {
        const p = document.createElement('p');
        p.textContent = part;
        return p;
      }),
    );
  }
}

export function defineSsTextBlock(): void {
  if (!customElements.get('ss-text-block')) customElements.define('ss-text-block', SsTextBlock);
}

declare global {
  interface HTMLElementTagNameMap {
    'ss-text-block': SsTextBlock;
  }
}
