/**
 * Building blocks shared by the form-field components (ss-text, ss-stepper, ss-date,
 * ss-choice-list, ss-choice-cards): unique ids, the hint and error notes, the error icon and
 * the choose event.
 *
 * Errors (docs/accessibility.md §4, §5.6, §8A): the CALLER decides there is an error and
 * passes already-resolved text in the `error` attribute (flow.md §14: the error summary takes
 * focus and links to the field; copy and validation belong to the flow, not the catalog).
 * Here the error is shown with an icon AND words AND a thicker border (never colour alone,
 * SC 1.4.1) and is tied to its control with aria-describedby + aria-invalid.
 *
 * VERIFY IN SCREEN READER: aria-describedby + aria-invalid="true" reads the error text when
 * the control is focused (NVDA + Firefox/Chrome, VoiceOver + Safari).
 *
 * The error also starts with the word "Error:" (copy key field.error.prefix), visually hidden
 * (.ss-sr-only in field.css) so the description read on focus says what kind of message it is.
 *
 * Nodes are built with createElement/textContent only (R4); the icon comes from icons.ts.
 */
import { copyText } from './catalog-copy';
import { createIcon } from './icons';

let counter = 0;

export function uniqueId(prefix: string): string {
  counter += 1;
  return `${prefix}-${counter}`;
}

/** Sets the attribute, or removes it when the value is null or empty. */
export function setAttr(el: Element, name: string, value: string | null): void {
  if (value === null || value === '') el.removeAttribute(name);
  else el.setAttribute(name, value);
}

/**
 * The visible name of a field. A field that is not `required` says so in words, after its label
 * (the GOV.UK pattern, D-51; SC 3.3.2): the text is part of the label, so the accessible name
 * equals the visible text (SC 2.5.3). Required is the plain label, and the control itself carries
 * the native `required` state.
 */
export function fieldName(label: string, required: boolean): string {
  return required || label === '' ? label : `${label} ${copyText('field.optional')}`;
}

/** Fired by choice components when a person picks an option with a button: detail.value. */
export const CHOOSE_EVENT = 'ss-choose';

export function dispatchChoose(host: HTMLElement, value: string): void {
  host.dispatchEvent(new CustomEvent(CHOOSE_EVENT, { detail: { value }, bubbles: true }));
}

/** The hint and error paragraphs of one field. Both stay out of the page while empty. */
export class FieldNotes {
  readonly hint = document.createElement('p');
  readonly error = document.createElement('p');
  readonly #prefix = document.createElement('span');
  readonly #message = document.createTextNode('');

  constructor(baseId: string) {
    this.hint.id = `${baseId}-hint`;
    this.hint.className = 'ss-hint';
    this.hint.hidden = true;
    this.error.id = `${baseId}-error`;
    this.error.className = 'ss-error';
    this.error.hidden = true;
    this.#prefix.className = 'ss-sr-only';
    const text = document.createElement('span');
    text.append(this.#prefix, this.#message);
    this.error.append(createIcon('alert'), text);
  }

  get hasError(): boolean {
    return !this.error.hidden;
  }

  update(hint: string, error: string): void {
    this.hint.textContent = hint;
    this.hint.hidden = hint === '';
    this.#prefix.textContent = `${copyText('field.error.prefix')} `;
    this.#message.data = error;
    this.error.hidden = error === '';
  }

  /** Space-separated ids of the notes that are showing, or null when there are none. */
  describedBy(): string | null {
    const ids = [this.hint, this.error].filter((note) => !note.hidden).map((note) => note.id);
    return ids.length === 0 ? null : ids.join(' ');
  }
}
