/**
 * <ss-trust label="Ask someone I trust" copy-label="Copy" area-label="Summary to copy" copied="Copied">
 * with the `summary` property.
 *
 * Contract: flow.md S-53, design-doc §18, accessibility.md §9A. Light DOM. One <ss-button>. Pressing it
 * hands `summary`, a plain text the renderer built from the words ON THIS SCREEN, to the device share sheet
 * (navigator.share). The visitor picks who gets it; nothing is sent by this code.
 *
 *  - No share sheet (desktop Firefox and others): the same text appears in a read-only <textarea> with a
 *    "Copy" button, and focus moves to the text so a keyboard user can select it (S-53 table).
 *  - The visitor closes the share sheet: nothing was sent; focus stays on the button.
 *  - A second press while the sheet is open does nothing (one sheet at a time; no text opens under it).
 *  - `copied` is shown as plain text after a copy, and `ss-trust-copied` bubbles so the shell can say it in
 *    its one live region (this element adds none, accessibility.md §8A).
 *  - Privacy (R6): the summary is whatever the renderer was given; it never holds a personal (vault) value,
 *    the needs profile or a preset. It is not stored, logged or sent anywhere by this element.
 *
 * VERIFY IN BROWSER: navigator.share({ text }) exists with this shape and rejects with an AbortError when the
 * visitor cancels (Chromium, WebKit; absent in desktop Firefox, where the fallback shows), and
 * navigator.clipboard.writeText needs a secure context and a user gesture.
 *
 * R4: nodes come from createElement, setAttribute and textContent only.
 */
export const TRUST_COPIED_EVENT = 'ss-trust-copied';

export class SsTrust extends HTMLElement {
  static readonly observedAttributes = ['label', 'copy-label', 'area-label', 'copied'];

  /** The plain summary to share. Set by the renderer; never read from or written to storage. */
  summary = '';

  #sharing = false; // the share sheet is open: one at a time
  readonly #button = document.createElement('ss-button');
  readonly #fallback = document.createElement('div');
  readonly #area = document.createElement('textarea');
  readonly #areaLabel = document.createElement('label');
  readonly #areaName = document.createElement('span');
  readonly #copy = document.createElement('ss-button');
  readonly #done = document.createElement('p');

  constructor() {
    super();
    this.#fallback.className = 'ss-trust-fallback';
    this.#fallback.hidden = true;
    this.#area.readOnly = true;
    this.#area.rows = 6;
    this.#areaLabel.append(this.#areaName, this.#area); // the label wraps the field: its name needs no id
    this.#fallback.append(this.#areaLabel, this.#copy, this.#done);
    this.#button.addEventListener('click', () => void this.#share());
    this.#copy.addEventListener('click', () => void this.#copyText());
  }

  connectedCallback(): void {
    this.#sync();
    if (this.#button.parentNode !== this) this.replaceChildren(this.#button, this.#fallback);
  }

  attributeChangedCallback(): void {
    if (this.isConnected) this.#sync();
  }

  override focus(options?: FocusOptions): void {
    this.#button.focus(options);
  }

  #sync(): void {
    this.#button.setAttribute('label', this.getAttribute('label') ?? '');
    this.#copy.setAttribute('label', this.getAttribute('copy-label') ?? '');
    this.#areaName.textContent = this.getAttribute('area-label') ?? '';
  }

  async #share(): Promise<void> {
    // A second press while the sheet is open (a double tap, a tremor) does nothing: a second navigator.share() call
    // would reject and the fallback text would open under the sheet.
    if (this.#sharing) return;
    const text = this.summary;
    if (typeof navigator.share !== 'function') return this.#showText(text);
    this.#sharing = true;
    try {
      await navigator.share({ text });
    } catch (error) {
      // The visitor closed the sheet: nothing was sent and nothing is shown. Any other failure falls back to the text.
      if (error instanceof DOMException && error.name === 'AbortError') this.#button.focus();
      else this.#showText(text);
    } finally {
      this.#sharing = false;
    }
  }

  #showText(text: string): void {
    this.#area.value = text;
    this.#done.textContent = '';
    this.#fallback.hidden = false;
    this.#area.focus();
    this.#area.select();
  }

  async #copyText(): Promise<void> {
    try {
      await navigator.clipboard.writeText(this.#area.value);
    } catch {
      this.#area.focus();
      this.#area.select(); // blocked: the visitor can still copy the selected text by hand
      return;
    }
    this.#done.textContent = this.getAttribute('copied') ?? '';
    this.dispatchEvent(new CustomEvent(TRUST_COPIED_EVENT, { bubbles: true, detail: { text: this.#done.textContent } }));
  }
}

export function defineSsTrust(): void {
  if (!customElements.get('ss-trust')) customElements.define('ss-trust', SsTrust);
}

declare global {
  interface HTMLElementTagNameMap {
    'ss-trust': SsTrust;
  }
}
