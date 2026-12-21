/**
 * <ss-text label="..." name="..." [type="text|email|tel"] [autocomplete="..."] [value="..."]
 *          [hint="..."] [error="..."] [required] [multiline] [rows="n"]>
 *
 * Contract: docs/accessibility.md §5.6 and §8A. Light DOM. Renders a visible <label>, an
 * optional hint, an optional error and ONE native <input> (or <textarea> with `multiline`).
 * The host has no role.
 *
 *  - Name = the visible <label> (SC 3.3.2, 2.5.3). There is no placeholder, ever.
 *  - `autocomplete` is passed through for SC 1.3.5; the caller picks the token.
 *  - `error` (resolved text) shows icon + words + thicker border, sets aria-invalid and adds
 *    the error to aria-describedby (field-parts.ts). The caller clears it by removing it.
 *  - `required` sets aria-required, not the native `required`, so a field that has not been
 *    touched is not reported as invalid. VERIFY IN BROWSER: Chromium exposes native :invalid
 *    state (valueMissing) to assistive technology before any interaction.
 *  - Typing and focus survive attribute changes: only the attributes that changed are synced.
 *  - R6: the value is a person's data. It is never stored, logged or put in an attribute here;
 *    the flow reads `value` and routes it to the vault.
 *
 * Native `input` and `change` events bubble from the control, so listeners on the host see them.
 */
import { FieldNotes, setAttr, uniqueId } from './field-parts';

const TYPES = ['text', 'email', 'tel'] as const;
type TextType = (typeof TYPES)[number];

function parseType(raw: string | null): TextType {
  return TYPES.find((t) => t === raw) ?? 'text';
}

export class SsText extends HTMLElement {
  static readonly observedAttributes = [
    'label',
    'hint',
    'error',
    'name',
    'value',
    'type',
    'autocomplete',
    'required',
    'multiline',
    'rows',
  ];

  readonly #id = uniqueId('ss-text');
  readonly #label = document.createElement('label');
  readonly #notes = new FieldNotes(this.#id);
  #control: HTMLInputElement | HTMLTextAreaElement | null = null;

  /** Id of the native control, for an error summary that links to the field. */
  get controlId(): string {
    return this.#id;
  }

  get value(): string {
    return this.#control?.value ?? this.getAttribute('value') ?? '';
  }
  set value(next: string) {
    this.setAttribute('value', next);
  }

  override focus(options?: FocusOptions): void {
    this.#control?.focus(options);
  }

  connectedCallback(): void {
    this.#sync();
  }

  attributeChangedCallback(name: string, _old: string | null, value: string | null): void {
    if (this.#control === null) return;
    if (name === 'value') this.#control.value = value ?? '';
    else this.#sync();
  }

  #ensureControl(): HTMLInputElement | HTMLTextAreaElement {
    const multiline = this.hasAttribute('multiline');
    const current = this.#control;
    if (current !== null && (current instanceof HTMLTextAreaElement) === multiline) return current;
    const control = multiline ? document.createElement('textarea') : document.createElement('input');
    control.value = current?.value ?? this.getAttribute('value') ?? '';
    control.id = this.#id;
    this.#label.htmlFor = this.#id;
    this.#control = control;
    this.replaceChildren(this.#label, this.#notes.hint, this.#notes.error, control);
    return control;
  }

  #sync(): void {
    const control = this.#ensureControl();
    this.#label.textContent = this.getAttribute('label') ?? '';
    this.#notes.update(this.getAttribute('hint') ?? '', this.getAttribute('error') ?? '');
    setAttr(control, 'name', this.getAttribute('name'));
    setAttr(control, 'autocomplete', this.getAttribute('autocomplete'));
    setAttr(control, 'aria-describedby', this.#notes.describedBy());
    setAttr(control, 'aria-invalid', this.#notes.hasError ? 'true' : null);
    setAttr(control, 'aria-required', this.hasAttribute('required') ? 'true' : null);
    if (control instanceof HTMLInputElement) control.type = parseType(this.getAttribute('type'));
    else setAttr(control, 'rows', this.getAttribute('rows'));
  }
}

export function defineSsText(): void {
  if (!customElements.get('ss-text')) customElements.define('ss-text', SsText);
}

declare global {
  interface HTMLElementTagNameMap {
    'ss-text': SsText;
  }
}
