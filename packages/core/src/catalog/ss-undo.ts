/**
 * <ss-undo label="Undo" action="release_hold">
 *
 * Contract: design-doc §18 "Undo: every reversible write offers undo", flow.md S-11. Light DOM. One
 * visible <ss-button> that carries `data-ss-action`, so a press reaches the shell as an ordinary tap
 * ($flow.<action>); the flow's reducer decides whether undo is allowed now, and the write goes through
 * the runtime's own confirmation like any write (D-34). This element decides nothing and runs nothing.
 *
 *  - `label` is resolved copy; the renderer has already checked that the label key belongs to
 *    `action` (I7 for chrome, compile/render/chrome.ts).
 *  - The button stays as long as the screen is drawn with it: it has no timer, so it can never vanish
 *    under a slow reader (WCAG 2.2.1). The caller draws it only while the flow still allows undo.
 *
 * R4: nodes come from createElement and setAttribute only.
 */
export class SsUndo extends HTMLElement {
  static readonly observedAttributes = ['label', 'action'];

  readonly #button = document.createElement('ss-button');

  constructor() {
    super();
    this.#button.setAttribute('variant', 'secondary');
  }

  connectedCallback(): void {
    this.#sync();
    if (this.#button.parentNode !== this) this.replaceChildren(this.#button);
  }

  attributeChangedCallback(): void {
    if (this.isConnected) this.#sync();
  }

  override focus(options?: FocusOptions): void {
    this.#button.focus(options);
  }

  #sync(): void {
    this.#button.setAttribute('label', this.getAttribute('label') ?? '');
    const action = this.getAttribute('action');
    if (action === null || action === '') this.#button.removeAttribute('data-ss-action');
    else this.#button.setAttribute('data-ss-action', action);
  }
}

export function defineSsUndo(): void {
  if (!customElements.get('ss-undo')) customElements.define('ss-undo', SsUndo);
}

declare global {
  interface HTMLElementTagNameMap {
    'ss-undo': SsUndo;
  }
}
