/**
 * <ss-date label="..." name="..." [value="YYYY-MM-DD"] [min="YYYY-MM-DD"] [max="YYYY-MM-DD"]
 *          [hint="..."] [error="..."] [required]>
 *
 * Contract: docs/accessibility.md §5.4, with the markup CLAUDE.md §8.3 asks for: three native
 * <select>s (day, month, year) in a <fieldset> whose <legend> is `label`. No custom calendar
 * grid, no date-picker library, no <input type="date"> (its keyboard and screen reader behaviour
 * differs per browser). Each select has its own visible <label> (copy keys field.date.*).
 *
 *  - ONE locale (D-54, SC 3.1.2): the month names (Intl) and the Day / Month / Year words both
 *    come from the active copy table (its meta.locale and its field.date.* keys), never from the
 *    page's [lang]. When the table changes the component redraws both, keeping the selection.
 *    Digits are Latin.
 *  - The year list runs from min to max, plus the current value and selection, so a choice is
 *    never dropped when a bound changes. Pass both bounds. With neither bound (a bad bound
 *    counts as none) it runs from today through today + defaultWindowDays (D-143, the engine
 *    passes T.DATE_DEFAULT_WINDOW_DAYS), so a booking for next January can be chosen; with
 *    one bound the list is as before. 0, the default, switches the window off.
 *  - `value` is the ISO date, or "" until all three parts are set and form a real day. The
 *    property writes the selects only, never the attribute (D-56, R6); the `value` attribute is
 *    the caller's default and may change later.
 *    `parts` gives the raw selections and `problem` says what is wrong, as a code
 *    ('empty' | 'incomplete' | 'impossible' | 'before-min' | 'after-max'). The flow maps a
 *    code to a copy key and sets `error` (field-parts.ts); the catalog owns no error sentence.
 *  - `error`: icon + words + thicker borders; aria-invalid on each select (not allowed on a
 *    fieldset) and aria-describedby on the fieldset. `required` sets the native `required` on
 *    each select (D-51); without it the legend ends with "(optional)" (copy key field.optional).
 *  - Native `change` events bubble from the selects, so listeners on the host see them.
 *
 * VERIFY IN SCREEN READER: the fieldset's aria-describedby (hint, error) is read on entering
 * the group (NVDA and VoiceOver differ).
 */
import { catalogLocale, copyText, onCatalogCopyChange } from './catalog-copy';
import {
  dateProblem,
  isoFromParts,
  partsFromIso,
  validIso,
  windowYears,
  yearOptions,
  type DateParts,
  type DateProblem,
} from './date-parts';
import { FieldNotes, fieldName, setAttr, uniqueId } from './field-parts';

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
  readonly #labels: Readonly<Record<Part, HTMLLabelElement>> = {
    day: document.createElement('label'),
    month: document.createElement('label'),
    year: document.createElement('label'),
  };
  /**
   * Set once by defineSsDate(); the engine passes T.DATE_DEFAULT_WINDOW_DAYS. Catalog code must
   * not import the engine, so the number arrives here. 0 = no window.
   */
  static defaultWindowDays = 0;

  #built = false;
  #pending: string | null = null; // an ISO value set before the selects exist
  #stopWatching: (() => void) | null = null;

  /** Id of the first select (day), for an error summary that links to the field. */
  get controlId(): string {
    return `${this.#id}-day`;
  }

  get parts(): DateParts {
    if (!this.#built) return partsFromIso(this.#seed());
    const { day, month, year } = this.#selects;
    return { day: day.value, month: month.value, year: year.value };
  }

  /** ISO date, or "" while the three selects do not name a real day. */
  get value(): string {
    return isoFromParts(this.parts) ?? '';
  }
  set value(next: string) {
    const iso = validIso(next);
    this.#pending = iso ?? '';
    if (!this.#built) return;
    this.#fillYears(iso);
    this.#select(partsFromIso(iso));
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
    this.#stopWatching?.();
    this.#stopWatching = onCatalogCopyChange(() => this.#sync());
  }

  disconnectedCallback(): void {
    this.#stopWatching?.();
    this.#stopWatching = null;
  }

  attributeChangedCallback(name: string, _old: string | null, value: string | null): void {
    if (name === 'value') this.value = value ?? '';
    if (!this.#built) return;
    if (name === 'min' || name === 'max') this.#fillYears(null);
    this.#sync();
  }

  /** The ISO date the selects start from: a value set by property, else the caller's attribute. */
  #seed(): string | null {
    return this.#pending === null ? validIso(this.getAttribute('value')) : validIso(this.#pending);
  }

  #build(): void {
    const { day, month, year } = this.#selects;
    for (const select of [day, month, year]) addOption(select, '', '');
    for (let d = 1; d <= 31; d += 1) addOption(day, String(d), String(d));
    for (let m = 1; m <= 12; m += 1) addOption(month, String(m), ''); // names: #sync(), per locale
    const row = document.createElement('div');
    for (const part of PARTS) {
      const select = this.#selects[part];
      select.id = `${this.#id}-${part}`;
      const label = this.#labels[part];
      label.htmlFor = select.id;
      const cell = document.createElement('div');
      cell.append(label, select);
      row.append(cell);
    }
    this.#fieldset.append(this.#legend, this.#notes.hint, this.#notes.error, row);
    this.replaceChildren(this.#fieldset);
    this.#built = true;
    this.#fillYears(this.#seed());
    this.#select(partsFromIso(this.#seed()));
  }

  /**
   * Rebuilds the year options, keeping the current selection when it is still offered.
   * `valueIso` is a value about to be selected, so its year is offered too.
   */
  #fillYears(valueIso: string | null): void {
    const select = this.#selects.year;
    const kept = select.value;
    const [min, max, now] = [validIso(this.getAttribute('min')), validIso(this.getAttribute('max')), new Date()];
    const unbounded = min === null && max === null && SsDate.defaultWindowDays > 0;
    const span = unbounded ? windowYears(now, SsDate.defaultWindowDays) : [];
    const years = yearOptions([min, max, valueIso, kept, ...span], now.getFullYear());
    select.replaceChildren();
    addOption(select, '', '');
    for (const y of years) addOption(select, String(y), String(y));
    select.value = kept;
  }

  #select(parts: DateParts): void {
    for (const part of PARTS) this.#selects[part].value = parts[part];
  }

  /** Everything that depends on the copy table or the attributes; safe to repeat. */
  #sync(): void {
    const required = this.hasAttribute('required');
    this.#legend.textContent = fieldName(this.getAttribute('label') ?? '', required);
    this.#notes.update(this.getAttribute('hint') ?? '', this.getAttribute('error') ?? '');
    setAttr(this.#fieldset, 'aria-describedby', this.#notes.describedBy());
    const name = this.getAttribute('name');
    monthNames(catalogLocale()).forEach((text, i) => {
      const option = this.#selects.month.options[i + 1];
      if (option !== undefined && option.textContent !== text) option.textContent = text;
    });
    for (const part of PARTS) {
      const select = this.#selects[part];
      this.#labels[part].textContent = copyText(`field.date.${part}`);
      setAttr(select, 'name', name === null ? null : `${name}-${part}`);
      setAttr(select, 'aria-invalid', this.#notes.hasError ? 'true' : null);
      select.required = required;
    }
  }
}

export function defineSsDate(defaultWindowDays = 0): void {
  SsDate.defaultWindowDays = defaultWindowDays;
  if (!customElements.get('ss-date')) customElements.define('ss-date', SsDate);
}

declare global {
  interface HTMLElementTagNameMap {
    'ss-date': SsDate;
  }
}
