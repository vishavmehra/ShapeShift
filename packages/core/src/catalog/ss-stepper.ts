/**
 * <ss-stepper label="..." name="..." [value="n"] [min="n"] [max="n"] [hint="..."]
 *             [error="..."] [required]>
 *
 * Contract: docs/accessibility.md §5.5. Light DOM. Renders a visible <label>, an optional hint
 * and error, and a row: [Decrease] <input type="number" inputmode="numeric"> [Increase].
 *
 *  - Keyboard: type a number; Up/Down arrows in the input are native; both buttons are Tab
 *    stops. Buttons are at least --ss-target high (ss-stepper.css).
 *  - Button name = its visible word + the field label ("Decrease Number of nights"). The name
 *    starts with the visible text (SC 2.5.3) and says which field it changes when several
 *    steppers are on one screen. aria-label is used because it only EXTENDS the visible text.
 *  - At min or max the matching button becomes aria-disabled, not disabled: it stays focusable
 *    (a disabled button would drop keyboard focus to the page) and is described by the hint,
 *    which is where the caller states the allowed range (accessibility.md §8A "reason nearby").
 *  - Button presses call the native stepUp()/stepDown() and then fire input + change events,
 *    because a script-made value change fires none.
 *  - `error` and `required` behave as in ss-text (field-parts.ts, aria-required).
 *
 * VERIFY IN SCREEN READER: pressing a button gives no spoken feedback (the app already uses its
 * two live regions, accessibility.md §4). Screen reader users change the value with the arrow
 * keys in the input, where the new value is read.
 */
import { copyText } from './catalog-copy';
import { FieldNotes, setAttr, uniqueId } from './field-parts';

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
  #built = false;

  /** Id of the native input, for an error summary that links to the field. */
  get controlId(): string {
    return this.#id;
  }

  get value(): string {
    return this.#built ? this.#input.value : (this.getAttribute('value') ?? '');
  }
  set value(next: string) {
    this.setAttribute('value', next);
  }

  override focus(options?: FocusOptions): void {
    this.#input.focus(options);
  }

  connectedCallback(): void {
    if (!this.#built) this.#build();
    this.#sync();
  }

  attributeChangedCallback(name: string, _old: string | null, value: string | null): void {
    if (!this.#built) return;
    if (name === 'value') this.#input.value = value ?? '';
    this.#sync();
  }

  #build(): void {
    const input = this.#input;
    input.type = 'number';
    input.inputMode = 'numeric';
    input.step = '1';
    input.id = this.#id;
    input.value = this.getAttribute('value') ?? '';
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
    this.replaceChildren(this.#label, this.#notes.hint, this.#notes.error, row);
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
    this.#label.textContent = label;
    this.#notes.update(this.getAttribute('hint') ?? '', this.getAttribute('error') ?? '');
    setAttr(input, 'name', this.getAttribute('name'));
    setAttr(input, 'min', this.getAttribute('min'));
    setAttr(input, 'max', this.getAttribute('max'));
    setAttr(input, 'aria-describedby', this.#notes.describedBy());
    setAttr(input, 'aria-invalid', this.#notes.hasError ? 'true' : null);
    setAttr(input, 'aria-required', this.hasAttribute('required') ? 'true' : null);
    for (const [button, key] of [
      [this.#decrease, 'field.stepper.decrease'],
      [this.#increase, 'field.stepper.increase'],
    ] as const) {
      const word = copyText(key);
      if (button.textContent !== word) button.textContent = word;
      button.setAttribute('aria-label', `${word} ${label}`);
    }
    this.#syncLimits();
  }

  #syncLimits(): void {
    const input = this.#input;
    const value = input.valueAsNumber;
    const min = input.min === '' ? NaN : Number(input.min);
    const max = input.max === '' ? NaN : Number(input.max);
    const hint = this.#notes.hint.hidden ? null : this.#notes.hint.id;
    for (const [button, atLimit] of [
      [this.#decrease, value <= min],
      [this.#increase, value >= max],
    ] as const) {
      // NaN compares false, so an empty field or a missing bound never marks a limit.
      setAttr(button, 'aria-disabled', atLimit ? 'true' : null);
      setAttr(button, 'aria-describedby', atLimit ? hint : null);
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
