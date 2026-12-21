/**
 * <ss-stepper label="..." name="..." [value="n"] [min="n"] [max="n"] [hint="..."]
 *             [error="..."] [required]>
 *
 * Contract: docs/accessibility.md §5.5. Light DOM. Renders a visible <label>, an optional hint
 * and error, and a row: [Decrease] <input type="number" inputmode="numeric"> [Increase].
 *
 *  - Keyboard: type a number; Up/Down arrows in the input are native; both buttons are Tab
 *    stops. Buttons are at least --ss-target high (ss-stepper.css).
 *  - Button name = its visible word + the field label ("Decrease Number of nights"), built from
 *    the copy keys field.stepper.decrease.label / increase.label, which carry the label as a
 *    placeholder, so a language may put it first. The name contains the visible text (SC 2.5.3)
 *    and says which field it changes when several steppers are on one screen. aria-label is used
 *    because it only EXTENDS the visible text.
 *  - At min or max the matching button becomes aria-disabled, not disabled: it stays focusable
 *    (a disabled button would drop keyboard focus to the page) and is described by the reason
 *    (accessibility.md §8A "reason nearby"): the caller's hint when there is one, because that is
 *    where the allowed range is stated; else a visible line from field.stepper.atMin / atMax,
 *    shown under the row so pressing never moves the buttons.
 *  - Button presses call the native stepUp()/stepDown() and then fire input + change events that
 *    bubble, because a script-made value change fires none. The engine reads the new value to
 *    the person from that `change` through ss-status; this component adds no live region.
 *  - `error` and `required` behave as in ss-text (field-parts.ts): native `required`, and a field
 *    without it ends its label with "(optional)". The words follow the copy table (D-54).
 *  - The `value` property writes the input only, never the attribute (D-56, R6).
 *
 * VERIFY IN SCREEN READER: pressing a button gives no spoken feedback from this component; the
 * engine's ss-status announcement of the new value is what a screen reader user hears. Screen
 * reader users can also change the value with the arrow keys in the input.
 */
import { copyText, onCatalogCopyChange } from './catalog-copy';
import { FieldNotes, fieldName, setAttr, uniqueId } from './field-parts';

export class SsStepper extends HTMLElement {
  static readonly observedAttributes = [
    'label',
    'hint',
    'error',
    'name',
    'value',
    'min',
    'max',
    'required',
  ];

  readonly #id = uniqueId('ss-stepper');
  readonly #label = document.createElement('label');
  readonly #notes = new FieldNotes(this.#id);
  readonly #input = document.createElement('input');
  readonly #decrease = document.createElement('button');
  readonly #increase = document.createElement('button');
  readonly #atMin = this.#limitNote('min');
  readonly #atMax = this.#limitNote('max');
  #built = false;
  #pending: string | null = null; // a value set before the input exists
  #stopWatching: (() => void) | null = null;

  /** Id of the native input, for an error summary that links to the field. */
  get controlId(): string {
    return this.#id;
  }

  get value(): string {
    return this.#built ? this.#input.value : (this.#pending ?? this.getAttribute('value') ?? '');
  }
  set value(next: string) {
    this.#pending = next;
    if (!this.#built) return;
    this.#input.value = next;
    this.#syncLimits();
  }

  override focus(options?: FocusOptions): void {
    this.#input.focus(options);
  }

  connectedCallback(): void {
    if (!this.#built) this.#build();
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
    else if (this.#built) this.#sync();
  }

  #limitNote(kind: 'min' | 'max'): HTMLParagraphElement {
    const note = document.createElement('p');
    note.id = `${this.#id}-${kind}`;
    note.className = 'ss-hint ss-limit';
    note.hidden = true;
    return note;
  }

  #build(): void {
    const input = this.#input;
    input.type = 'number';
    input.inputMode = 'numeric';
    input.step = '1';
    input.id = this.#id;
    input.value = this.value;
    this.#label.htmlFor = this.#id;
    for (const [button, delta] of [
      [this.#decrease, -1],
      [this.#increase, 1],
    ] as const) {
      button.type = 'button';
      button.addEventListener('click', () => this.#step(button, delta));
    }
    const row = document.createElement('div');
    row.append(this.#decrease, input, this.#increase);
    this.replaceChildren(this.#label, this.#notes.hint, this.#notes.error, row, this.#atMin, this.#atMax);
    input.addEventListener('input', () => this.#syncLimits());
    this.#built = true;
  }

  #step(button: HTMLButtonElement, delta: -1 | 1): void {
    if (button.getAttribute('aria-disabled') === 'true') return;
    if (delta === 1) this.#input.stepUp();
    else this.#input.stepDown();
    this.#input.dispatchEvent(new Event('input', { bubbles: true }));
    this.#input.dispatchEvent(new Event('change', { bubbles: true }));
  }

  #sync(): void {
    const input = this.#input;
    const label = this.getAttribute('label') ?? '';
    const required = this.hasAttribute('required');
    this.#label.textContent = fieldName(label, required);
    this.#notes.update(this.getAttribute('hint') ?? '', this.getAttribute('error') ?? '');
    setAttr(input, 'name', this.getAttribute('name'));
    setAttr(input, 'min', this.getAttribute('min'));
    setAttr(input, 'max', this.getAttribute('max'));
    setAttr(input, 'aria-describedby', this.#notes.describedBy());
    setAttr(input, 'aria-invalid', this.#notes.hasError ? 'true' : null);
    input.required = required;
    for (const [button, word, name] of [
      [this.#decrease, 'field.stepper.decrease', 'field.stepper.decrease.label'],
      [this.#increase, 'field.stepper.increase', 'field.stepper.increase.label'],
    ] as const) {
      const visible = copyText(word);
      if (button.textContent !== visible) button.textContent = visible;
      button.setAttribute('aria-label', copyText(name, [label]));
    }
    this.#syncLimits();
  }

  #syncLimits(): void {
    const input = this.#input;
    const value = input.valueAsNumber;
    const min = input.min === '' ? NaN : Number(input.min);
    const max = input.max === '' ? NaN : Number(input.max);
    const hint = this.#notes.hint.hidden ? null : this.#notes.hint.id;
    for (const [button, atLimit, note, key] of [
      [this.#decrease, value <= min, this.#atMin, 'field.stepper.atMin'],
      [this.#increase, value >= max, this.#atMax, 'field.stepper.atMax'],
    ] as const) {
      // NaN compares false, so an empty field or a missing bound never marks a limit.
      note.textContent = copyText(key);
      note.hidden = !atLimit || hint !== null; // the caller's hint already says why
      setAttr(button, 'aria-disabled', atLimit ? 'true' : null);
      setAttr(button, 'aria-describedby', atLimit ? (hint ?? note.id) : null);
    }
  }
}

export function defineSsStepper(): void {
  if (!customElements.get('ss-stepper')) customElements.define('ss-stepper', SsStepper);
}

declare global {
  interface HTMLElementTagNameMap {
    'ss-stepper': SsStepper;
  }
}
