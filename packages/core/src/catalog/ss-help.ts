/**
 * <ss-help label="Help" [text="..."]> ...controls... </ss-help>
 *
 * Contract: WCAG 3.2.6 Consistent Help (accessibility.md §9A), design-doc §19 (footer of every shaped
 * screen). Light DOM. The renderer puts this LAST on every screen of a flow, so the help sits in the
 * same place on every page; the controls inside it (today: <ss-trust>, "Ask someone I trust") are its
 * children, moved nowhere.
 *
 *  - The host is a labelled group (role="group", aria-label = `label`), so "Help" is a place a person
 *    can find by name; it is not a landmark, so it adds nothing to the landmark list.
 *  - `text` is an optional resolved sentence shown above the controls. Both strings are copy the caller
 *    has already resolved (R4, I4).
 *  - Nothing here opens, shares or sends anything.
 */
export class SsHelp extends HTMLElement {
  static readonly observedAttributes = ['label', 'text'];

  readonly #text = document.createElement('p');

  connectedCallback(): void {
    this.setAttribute('role', 'group');
    this.#sync();
  }

  attributeChangedCallback(): void {
    if (this.isConnected) this.#sync();
  }

  #sync(): void {
    const label = this.getAttribute('label') ?? '';
    if (label === '') this.removeAttribute('aria-label');
    else this.setAttribute('aria-label', label);
    const text = this.getAttribute('text') ?? '';
    if (text === '') {
      this.#text.remove();
      return;
    }
    if (this.#text.textContent !== text) this.#text.textContent = text;
    if (this.#text.parentNode !== this) this.prepend(this.#text);
  }
}

export function defineSsHelp(): void {
  if (!customElements.get('ss-help')) customElements.define('ss-help', SsHelp);
}

declare global {
  interface HTMLElementTagNameMap {
    'ss-help': SsHelp;
  }
}
