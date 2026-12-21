/**
 * <ss-date label="..." name="..." [value="YYYY-MM-DD"] [min="YYYY-MM-DD"] [max="YYYY-MM-DD"]
 *          [hint="..."] [error="..."] [required]>
 *
 * Contract: docs/accessibility.md §5.4, with the markup CLAUDE.md §8.3 asks for: three native
 * <select>s (day, month, year) in a <fieldset> whose <legend> is `label`. No custom calendar
 * grid, no date-picker library, no <input type="date"> (its keyboard and screen reader behaviour
 * differs per browser). Each select has its own visible <label> (copy keys field.date.*).
 *
 *  - Month names come from Intl in the page language (closest [lang], else en); digits are Latin.
 *  - The year list runs from min to max, plus the current value and selection, so a choice is
 *    never dropped when a bound changes. Pass both bounds.
 *  - `value` is the ISO date, or "" until all three parts are set and form a real day.
 *    `parts` gives the raw selections and `problem` says what is wrong, as a code
 *    ('empty' | 'incomplete' | 'impossible' | 'before-min' | 'after-max'). The flow maps a
 *    code to a copy key and sets `error` (field-parts.ts); the catalog owns no error sentence.
 *  - `error`: icon + words + thicker borders; aria-invalid on each select (not allowed on a
 *    fieldset) and aria-describedby on the fieldset. `required` sets aria-required on each select.
 *  - Native `change` events bubble from the selects, so listeners on the host see them.
 *
 * VERIFY IN SCREEN READER: the fieldset's aria-describedby (hint, error) is read on entering
 * the group (NVDA and VoiceOver differ).
 */
import { copyText } from './catalog-copy';
import {
  dateProblem,
  isoFromParts,
  partsFromIso,
  validIso,
  yearOptions,
  type DateParts,
  type DateProblem,
} from './date-parts';
import { FieldNotes, setAttr, uniqueId } from './field-parts';

type Part = keyof DateParts;
const PARTS: readonly Part[] = ['day', 'month', 'year'];

function monthNames(lang: string): string[] {
  let format: Intl.DateTimeFormat;
  try {
    format = new Intl.DateTimeFormat(lang, { month: 'long', timeZone: 'UTC' });
  } catch {
    format = new Intl.DateTimeFormat('en', { month: 'long', timeZone: 'UTC' });
  }
  return Array.from({ length: 12 }, (_, i) => format.format(new Date(Date.UTC(2000, i, 15))));
}

function addOption(select: HTMLSelectElement, value: string, text: string): void {
  const option = document.createElement('option');
  option.value = value;
  option.textContent = text;
  select.append(option);
}

export class SsDate extends HTMLElement {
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

  readonly #id = uniqueId('ss-date');
  readonly #notes = new FieldNotes(this.#id);
  readonly #legend = document.createElement('legend');
  readonly #fieldset = document.createElement('fieldset');
  readonly #selects: Readonly<Record<Part, HTMLSelectElement>> = {
    day: document.createElement('select'),
    month: document.createElement('select'),
    year: document.createElement('select'),
  };
  #built = false;

  /** Id of the first select (day), for an error summary that links to the field. */
  get controlId(): string {
    return `${this.#id}-day`;
  }

  get parts(): DateParts {
    if (!this.#built) return partsFromIso(validIso(this.getAttribute('value')));
    const { day, month, year } = this.#selects;
    return { day: day.value, month: month.value, year: year.value };
  }

  /** ISO date, or "" while the three selects do not name a real day. */
  get value(): string {
    return isoFromParts(this.parts) ?? '';
  }
  set value(next: string) {
    this.setAttribute('value', next);
  }

  /** What is wrong with the selection, as a code; null when it is a real day inside min..max. */
  get problem(): DateProblem | null {
    return dateProblem(this.parts, validIso(this.getAttribute('min')), validIso(this.getAttribute('max')));
  }

  override focus(options?: FocusOptions): void {
    this.#selects.day.focus(options);
  }

  connectedCallback(): void {
    if (!this.#built) this.#build();
    this.#sync();
  }

  attributeChangedCallback(name: string): void {
    if (!this.#built) return;
    if (name === 'value' || name === 'min' || name === 'max') this.#fillYears();
    if (name === 'value') this.#select(partsFromIso(validIso(this.getAttribute('value'))));
    this.#sync();
  }

  #build(): void {
    const lang = this.closest('[lang]')?.getAttribute('lang') ?? 'en';
    const { day, month, year } = this.#selects;
    for (const select of [day, month, year]) addOption(select, '', '');
    for (let d = 1; d <= 31; d += 1) addOption(day, String(d), String(d));
    monthNames(lang).forEach((text, i) => addOption(month, String(i + 1), text));
    const row = document.createElement('div');
    for (const part of PARTS) {
      const select = this.#selects[part];
      select.id = `${this.#id}-${part}`;
      const label = document.createElement('label');
      label.htmlFor = select.id;
      label.textContent = copyText(`field.date.${part}`);
      const cell = document.createElement('div');
      cell.append(label, select);
      row.append(cell);
    }
    this.#fieldset.append(this.#legend, this.#notes.hint, this.#notes.error, row);
    this.replaceChildren(this.#fieldset);
    this.#built = true;
    this.#fillYears();
    this.#select(partsFromIso(validIso(this.getAttribute('value'))));
  }

  /** Rebuilds the year options, keeping the current selection when it is still offered. */
  #fillYears(): void {
    const select = this.#selects.year;
    const kept = select.value;
    const years = yearOptions(
      [
        validIso(this.getAttribute('min')),
        validIso(this.getAttribute('max')),
        validIso(this.getAttribute('value')),
        kept,
      ],
      new Date().getFullYear(),
    );
    select.replaceChildren();
    addOption(select, '', '');
    for (const y of years) addOption(select, String(y), String(y));
    select.value = kept;
  }

  #select(parts: DateParts): void {
    for (const part of PARTS) this.#selects[part].value = parts[part];
  }

  #sync(): void {
    this.#legend.textContent = this.getAttribute('label') ?? '';
    this.#notes.update(this.getAttribute('hint') ?? '', this.getAttribute('error') ?? '');
    setAttr(this.#fieldset, 'aria-describedby', this.#notes.describedBy());
    const name = this.getAttribute('name');
    for (const part of PARTS) {
      const select = this.#selects[part];
      setAttr(select, 'name', name === null ? null : `${name}-${part}`);
      setAttr(select, 'aria-invalid', this.#notes.hasError ? 'true' : null);
      setAttr(select, 'aria-required', this.hasAttribute('required') ? 'true' : null);
    }
  }
}

export function defineSsDate(): void {
  if (!customElements.get('ss-date')) customElements.define('ss-date', SsDate);
}

declare global {
  interface HTMLElementTagNameMap {
    'ss-date': SsDate;
  }
}
