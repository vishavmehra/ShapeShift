/**
 * <ss-choice-list legend="..." name="..." [mode="radio|immediate"] [value="..."]
 *                 [hint="..."] [error="..."]>   + the `items` property
 *
 * Contract: docs/accessibility.md §5.3. Light DOM. Renders a <fieldset> whose <legend> is
 * `legend`, then the options in one of two forms (accessibility.md §3.1: used in lean mode and
 * for more than three options):
 *
 *  - mode="radio" (default): one native <input type="radio"> per option inside a <label>, all
 *    sharing `name`. Arrow keys move and select (native); Tab enters and leaves the group once.
 *    The caller's own ss-button commits the choice, so this component has no submit button
 *    of its own (invariant I7 only sees ss-button nodes).
 *  - mode="immediate": a <ul> of ss-button, one per option. Pressing one fires `ss-choose`.
 *
 * The immediate <ul> carries role="list": list-style: none makes Safari drop list semantics.
 * VERIFY IN SCREEN READER: VoiceOver + Safari still announces "list, n items".
 *
 * `items` is set as a property by the renderer: [{ value, label }] with `label` already
 * resolved text (R4: nodes are built with textContent only). `value` (attribute or property)
 * is the checked radio; "" when none. Native `change` bubbles from the radios; immediate mode
 * fires CustomEvent('ss-choose', { detail: { value }, bubbles: true }) (field-parts.ts).
 *
 * `error`: icon + words + a thicker left border (field-parts.ts); the error is tied to the
 * group with aria-describedby on the fieldset. aria-invalid is not allowed on a radio or a
 * group, so the description is the only programmatic signal. Choosing "required" is stated in
 * the legend or hint text by the caller.
 */
import { dispatchChoose, FieldNotes, setAttr, uniqueId } from './field-parts';

export interface ChoiceOption {
  readonly value: string;
  /** Resolved text. */
  readonly label: string;
}

export class SsChoiceList extends HTMLElement {
  static readonly observedAttributes = ['legend', 'hint', 'error', 'name', 'mode', 'value'];

  readonly #id = uniqueId('ss-choice-list');
  readonly #notes = new FieldNotes(this.#id);
  readonly #legend = document.createElement('legend');
  readonly #fieldset = document.createElement('fieldset');
  #options: HTMLElement = document.createElement('div');
  #items: readonly ChoiceOption[] = [];
  #built = false;

  get items(): readonly ChoiceOption[] {
    return this.#items;
  }
  set items(next: readonly ChoiceOption[]) {
    this.#items = next;
    if (this.#built) this.#renderOptions();
  }

  /** The checked radio's value; "" when none (and always "" in immediate mode). */
  get value(): string {
    if (!this.#built) return this.getAttribute('value') ?? '';
    return this.#options.querySelector<HTMLInputElement>('input:checked')?.value ?? '';
  }
  set value(next: string) {
    this.setAttribute('value', next);
  }

  override focus(options?: FocusOptions): void {
    // The chosen radio if there is one (the group's single tab stop), else the first control.
    const target =
      this.#options.querySelector<HTMLElement>('input:checked') ??
      this.#options.querySelector<HTMLElement>('input, ss-button');
    target?.focus(options);
  }

  connectedCallback(): void {
    if (!this.#built) {
      this.#fieldset.append(this.#legend, this.#notes.hint, this.#notes.error, this.#options);
      this.replaceChildren(this.#fieldset);
      this.#built = true;
      this.#renderOptions();
    }
    this.#syncNotes();
  }

  attributeChangedCallback(name: string, _old: string | null, value: string | null): void {
    if (!this.#built) return;
    if (name === 'mode' || name === 'name') this.#renderOptions();
    else if (name === 'value') this.#check(value ?? '');
    this.#syncNotes();
  }

  #syncNotes(): void {
    this.#legend.textContent = this.getAttribute('legend') ?? '';
    this.#notes.update(this.getAttribute('hint') ?? '', this.getAttribute('error') ?? '');
    setAttr(this.#fieldset, 'aria-describedby', this.#notes.describedBy());
  }

  #check(value: string): void {
    for (const radio of this.#options.querySelectorAll<HTMLInputElement>('input')) {
      radio.checked = radio.value === value && value !== '';
    }
  }

  #renderOptions(): void {
    const selected = this.value || (this.getAttribute('value') ?? '');
    const immediate = this.getAttribute('mode') === 'immediate';
    const container = document.createElement(immediate ? 'ul' : 'div');
    if (immediate) container.setAttribute('role', 'list'); // keeps list semantics, see header
    const group = this.getAttribute('name') ?? this.#id;
    for (const item of this.#items) {
      container.append(immediate ? this.#button(item) : this.#radio(item, group));
    }
    container.className = 'ss-options';
    this.#options.replaceWith(container);
    this.#options = container;
    this.#check(selected);
  }

  #radio(item: ChoiceOption, group: string): HTMLLabelElement {
    const label = document.createElement('label');
    const input = document.createElement('input');
    input.type = 'radio';
    input.name = group;
    input.value = item.value;
    const text = document.createElement('span');
    text.textContent = item.label;
    label.append(input, text);
    return label;
  }

  #button(item: ChoiceOption): HTMLLIElement {
    const li = document.createElement('li');
    const button = document.createElement('ss-button');
    button.setAttribute('label', item.label);
    button.setAttribute('full-width', '');
    button.addEventListener('click', () => dispatchChoose(this, item.value));
    li.append(button);
    return li;
  }
}

export function defineSsChoiceList(): void {
  if (!customElements.get('ss-choice-list')) customElements.define('ss-choice-list', SsChoiceList);
}

declare global {
  interface HTMLElementTagNameMap {
    'ss-choice-list': SsChoiceList;
  }
}
