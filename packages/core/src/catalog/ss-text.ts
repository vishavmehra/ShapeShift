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
 *  - `required` sets the native `required` on the control (D-51, SC 3.3.2: AT announces
 *    "required"); no marker. A field WITHOUT it is optional and says so in words: the label ends
 *    with the copy key field.optional ("(optional)"), so name and visible text stay equal.
 *    VERIFY IN BROWSER: whether an untouched native required field is exposed as invalid in
 *    each engine's own accessibility tree. OPEN in all three: ss-text.pw.ts only guards this
 *    component's DOM state (no aria-invalid), and Playwright's ariaSnapshot reads that attribute,
 *    not the native tree. Chromium was probed once through CDP (invalid was not reported);
 *    Firefox and WebKit have no probe yet.
 *  - Typing and focus survive attribute changes: only the attributes that changed are synced.
 *  - The words the component adds ("(optional)", "Error:") follow the active copy table and are
 *    redrawn when it changes (catalog-copy.ts, D-54).
 *  - R6: the value is a person's data. It is never stored, logged or put in an attribute here;
 *    the `value` property writes the control only (D-56). The `value` attribute stays what the
 *    caller made it: a default, read when the control is built and on change.
 *
 * Native `input` and `change` events bubble from the control, so listeners on the host see them.
 */
import { onCatalogCopyChange } from './catalog-copy';
import { FieldNotes, fieldName, setAttr, uniqueId } from './field-parts';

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
  #pending: string | null = null; // a value set before the control exists
  #stopWatching: (() => void) | null = null;

  /** Id of the native control, for an error summary that links to the field. */
  get controlId(): string {
    return this.#id;
  }

  get value(): string {
    return this.#control?.value ?? this.#pending ?? this.getAttribute('value') ?? '';
  }
  set value(next: string) {
    this.#pending = next;
    if (this.#control !== null) this.#control.value = next;
  }

  override focus(options?: FocusOptions): void {
    this.#control?.focus(options);
  }

  connectedCallback(): void {
    this.#sync();
    this.#stopWatching?.();
    this.#stopWatching = onCatalogCopyChange(() => this.#sync());
  }

  disconnectedCallback(): void {
    this.#stopWatching?.();
    this.#stopWatching = null;
  }

  attributeChangedCallback(name: string, _old: string | null, value: string | null): void {
    if (name === 'value') this.value = value ?? '';
    else if (this.#control !== null) this.#sync();
  }

  #ensureControl(): HTMLInputElement | HTMLTextAreaElement {
    const multiline = this.hasAttribute('multiline');
    const current = this.#control;
    if (current !== null && (current instanceof HTMLTextAreaElement) === multiline) return current;
    const control = multiline ? document.createElement('textarea') : document.createElement('input');
    control.value = current?.value ?? this.value;
    control.id = this.#id;
    this.#label.htmlFor = this.#id;
    this.#control = control;
    this.replaceChildren(this.#label, this.#notes.hint, this.#notes.error, control);
    return control;
  }

  #sync(): void {
    const control = this.#ensureControl();
    const required = this.hasAttribute('required');
    this.#label.textContent = fieldName(this.getAttribute('label') ?? '', required);
    this.#notes.update(this.getAttribute('hint') ?? '', this.getAttribute('error') ?? '');
    setAttr(control, 'name', this.getAttribute('name'));
    setAttr(control, 'autocomplete', this.getAttribute('autocomplete'));
    setAttr(control, 'aria-describedby', this.#notes.describedBy());
    setAttr(control, 'aria-invalid', this.#notes.hasError ? 'true' : null);
    control.required = required;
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
