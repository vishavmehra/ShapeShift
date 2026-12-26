/**
 * <ss-choice-list legend="..." name="..." [mode="radio|immediate"] [value="..."]
 *                 [hint="..."] [error="..."] [required]>   + the `items` property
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
 * `items` is set as a property by the renderer: [{ value, label, details? }] with `label` already
 * resolved text (R4: nodes are built with textContent only). A row with `details` (either mode) is followed by a
 * native <details> (summary + list), in a div (radio) or the same li (immediate) with the row, so the label stays one
 * control and Tab reaches the summary after its radio (catalog 0.4.0, design-doc §28: room facts in the lean list). `value` (attribute or property)
 * is the checked radio; "" when none. Native `change` bubbles from the radios; immediate mode
 * fires CustomEvent('ss-choose', { detail: { value }, bubbles: true }) (field-parts.ts).
 *
 * Radio mode is a radiogroup (D-52): the fieldset carries role="radiogroup" (a role HTML allows on
 * fieldset; the legend still names it), aria-required while `required`, and aria-invalid while
 * `error` is set. aria-invalid and aria-required are not allowed on a native radio or on a plain
 * group, and one `required` per radio would be read once per option. Immediate mode stays a plain
 * group with none of these: pressing a button is the action, so there is nothing to require.
 * A group that is not `required` ends its legend with "(optional)" (copy key field.optional,
 * D-51); immediate mode never does.
 *
 * VERIFY IN SCREEN READER: a fieldset with role="radiogroup" is named by its legend and reads
 * aria-required and aria-invalid (NVDA + Firefox/Chrome, VoiceOver + Safari).
 *
 * `error`: icon + words + a thicker left border (field-parts.ts); the error is tied to the
 * group with aria-describedby on the fieldset.
 *
 * `value` as a property writes the radios only, never the attribute (D-56). The choice is kept
 * in the component, so a value set before the options arrive is checked when they do.
 */
import { onCatalogCopyChange } from './catalog-copy';
import { dispatchChoose, FieldNotes, fieldName, setAttr, uniqueId } from './field-parts';

export interface ChoiceOption {
  readonly value: string;
  /** Resolved text. */
  readonly label: string;
  /** A disclosure under a radio row (catalog 0.4.0): resolved summary and lines. Ignored in immediate mode. */
  readonly details?: { readonly text: string; readonly lines: readonly string[] };
}

export class SsChoiceList extends HTMLElement {
  static readonly observedAttributes = ['legend', 'hint', 'error', 'name', 'mode', 'value', 'required'];

  readonly #id = uniqueId('ss-choice-list');
  readonly #notes = new FieldNotes(this.#id);
  readonly #legend = document.createElement('legend');
  readonly #fieldset = document.createElement('fieldset');
  #options: HTMLElement = document.createElement('div');
  #items: readonly ChoiceOption[] = [];
  #built = false;
  #chosen: string | null = null; // set by the property or by a person; null = follow the attribute
  #stopWatching: (() => void) | null = null;

  get items(): readonly ChoiceOption[] {
    return this.#items;
  }
  set items(next: readonly ChoiceOption[]) {
    this.#items = next;
    if (this.#built) this.#renderOptions();
  }

  /** The chosen option's value; "" when none (and always "" in immediate mode). */
  get value(): string {
    if (this.getAttribute('mode') === 'immediate') return '';
    const wanted = this.#chosen ?? this.getAttribute('value') ?? '';
    // With options on screen, a value that matches none of them reads as "" (nothing is checked).
    return this.#items.length === 0 || this.#items.some((item) => item.value === wanted) ? wanted : '';
  }
  set value(next: string) {
    this.#chosen = next;
    if (this.#built) this.#check(next);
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
      // A person's choice is remembered here, because the radios are rebuilt with the items.
      this.#fieldset.addEventListener('change', (event) => {
        if (event.target instanceof HTMLInputElement) this.#chosen = event.target.value;
      });
      this.replaceChildren(this.#fieldset);
      this.#built = true;
      this.#renderOptions();
    }
    this.#sync();
    this.#stopWatching?.();
    this.#stopWatching = onCatalogCopyChange(() => this.#sync());
  }

  disconnectedCallback(): void {
    this.#stopWatching?.();
    this.#stopWatching = null;
  }

  attributeChangedCallback(name: string): void {
    if (name === 'value') this.#chosen = null; // the caller's attribute is the newest word
    if (!this.#built) return;
    if (name === 'mode' || name === 'name') this.#renderOptions();
    else if (name === 'value') this.#check(this.value);
    this.#sync();
  }

  /** Legend, notes and the group's own ARIA state; safe to repeat. */
  #sync(): void {
    const immediate = this.getAttribute('mode') === 'immediate';
    const required = this.hasAttribute('required');
    this.#legend.textContent = fieldName(this.getAttribute('legend') ?? '', required || immediate);
    this.#notes.update(this.getAttribute('hint') ?? '', this.getAttribute('error') ?? '');
    setAttr(this.#fieldset, 'aria-describedby', this.#notes.describedBy());
    setAttr(this.#fieldset, 'role', immediate ? null : 'radiogroup');
    setAttr(this.#fieldset, 'aria-required', !immediate && required ? 'true' : null);
    setAttr(this.#fieldset, 'aria-invalid', !immediate && this.#notes.hasError ? 'true' : null);
  }

  #check(value: string): void {
    for (const radio of this.#options.querySelectorAll<HTMLInputElement>('input')) {
      radio.checked = radio.value === value && value !== '';
    }
  }

  #renderOptions(): void {
    const immediate = this.getAttribute('mode') === 'immediate';
    const container = document.createElement(immediate ? 'ul' : 'div');
    if (immediate) container.setAttribute('role', 'list'); // keeps list semantics, see header
    const group = this.getAttribute('name') ?? this.#id;
    for (const item of this.#items) {
      container.append(immediate ? this.#button(item) : this.#row(item, group));
    }
    container.className = 'ss-options';
    this.#options.replaceWith(container);
    this.#options = container;
    this.#check(this.value);
  }

  /** The radio row; with details, a native disclosure beside it (never inside the label: a control in a label is not allowed). */
  #row(item: ChoiceOption, group: string): HTMLElement {
    const label = this.#radio(item, group);
    const disclosure = this.#disclosure(item);
    if (disclosure === undefined) return label;
    const row = document.createElement('div');
    row.className = 'ss-row';
    row.append(label, disclosure);
    return row;
  }

  /** A row's "More about ..." (native details, text only), or none. The same in both modes: what the plan counts as shown is shown (I6). */
  #disclosure(item: ChoiceOption): HTMLDetailsElement | undefined {
    if (item.details === undefined) return undefined;
    const disclosure = document.createElement('details');
    const summary = document.createElement('summary');
    summary.textContent = item.details.text;
    const list = document.createElement('ul');
    for (const line of item.details.lines) {
      const li = document.createElement('li');
      li.textContent = line;
      list.append(li);
    }
    disclosure.append(summary, list);
    return disclosure;
  }

  #radio(item: ChoiceOption, group: string): HTMLLabelElement {
    const label = document.createElement('label');
    const input = document.createElement('input');
    input.type = 'radio';
    input.name = group;
    input.value = item.value;
    // The input covers the whole row (the audit measures its own box); the mark draws the circle.
    const mark = document.createElement('span');
    mark.className = 'ss-radio-mark';
    mark.setAttribute('aria-hidden', 'true');
    const text = document.createElement('span');
    text.textContent = item.label;
    label.append(input, mark, text);
    return label;
  }

  #button(item: ChoiceOption): HTMLLIElement {
    const li = document.createElement('li');
    const button = document.createElement('ss-button');
    button.setAttribute('label', item.label);
    button.setAttribute('full-width', '');
    button.addEventListener('click', () => dispatchChoose(this, item.value));
    const disclosure = this.#disclosure(item);
    if (disclosure === undefined) li.append(button);
    else {
      li.className = 'ss-row';
      li.append(button, disclosure);
    }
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
