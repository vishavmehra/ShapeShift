/**
 * <ss-button label="..." [variant="primary|secondary"] [full-width] [disabled] [described-by="id ..."]>
 *
 * Contract: docs/accessibility.md §5.1. Light DOM. Renders ONE native
 * <button type="button"> inside the host; the host has no box (display: contents, see
 * components.css) and no role, so the button is the only tab stop and the only node in
 * the accessibility tree.
 *
 *  - Name = visible text only (WCAG 2.5.3). `label` is already-resolved copy; there is no
 *    aria-label and no icon-only mode.
 *  - Enter and Space are native behaviour; nothing here re-implements them.
 *  - `disabled` is for a failed guard only; point `described-by` at the reason text. It sets
 *    aria-disabled="true" on the button, not the native attribute (D-55, as ss-stepper does at its
 *    limits): the button stays focusable, so focus is not lost when a focused button becomes
 *    disabled and Tab reaches the reason. A capture-phase listener on the host swallows every
 *    click while disabled (mouse, Enter, Space, click()), so no handler above it ever runs.
 *  - Clicks bubble from the inner button, so listeners on the host see them.
 *
 * VERIFY IN BROWSER: display: contents on this custom-element host keeps the inner button
 * in the accessibility tree (covered by the aria-snapshot test in ss-button.pw.ts).
 *  - `variant` and `full-width` are styling hooks only (components.css); no script reads them.
 */
export class SsButton extends HTMLElement {
  static readonly observedAttributes = ['label', 'disabled', 'described-by'];

  #button: HTMLButtonElement | null = null;

  constructor() {
    super();
    this.addEventListener(
      'click',
      (event) => {
        if (!this.disabled) return;
        event.preventDefault();
        event.stopImmediatePropagation();
      },
      true,
    );
  }

  get label(): string {
    return this.getAttribute('label') ?? '';
  }
  set label(value: string) {
    this.setAttribute('label', value);
  }

  get disabled(): boolean {
    return this.hasAttribute('disabled');
  }
  set disabled(value: boolean) {
    this.toggleAttribute('disabled', value);
  }

  connectedCallback(): void {
    if (this.#button === null) {
      const button = document.createElement('button');
      button.type = 'button';
      this.#button = button;
      this.replaceChildren(button);
    }
    this.#sync(this.#button);
  }

  attributeChangedCallback(): void {
    if (this.#button !== null) this.#sync(this.#button);
  }

  /** Host-level focus()/click() act on the real button; a disabled button takes focus, not presses. */
  override focus(options?: FocusOptions): void {
    this.#button?.focus(options);
  }

  override click(): void {
    this.#button?.click();
  }

  #sync(button: HTMLButtonElement): void {
    const label = this.label;
    if (button.textContent !== label) button.textContent = label;
    // aria-disabled, not disabled (D-55). Absent when enabled: "false" would be noise.
    if (this.disabled) button.setAttribute('aria-disabled', 'true');
    else button.removeAttribute('aria-disabled');
    const describedBy = this.getAttribute('described-by');
    if (describedBy === null || describedBy === '') button.removeAttribute('aria-describedby');
    else button.setAttribute('aria-describedby', describedBy);
  }
}

export function defineSsButton(): void {
  if (!customElements.get('ss-button')) customElements.define('ss-button', SsButton);
}

declare global {
  interface HTMLElementTagNameMap {
    'ss-button': SsButton;
  }
}
