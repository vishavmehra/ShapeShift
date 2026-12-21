/**
 * <ss-mode-switch [value="lean|large-simple|one-step"]>
 *
 * Shell chrome, not a ScreenPlan node (no catalog.schema entry): the control a visitor uses to
 * choose how the page is presented. The shell wires it later (shell/modes.ts owns the modes).
 * Contract: docs/accessibility.md §4 and §5.3 (radio group), content.md §9C (names and hints).
 *
 * Light DOM, native HTML only: a <fieldset> whose <legend> names the group, and per mode one
 * `.ss-mode-option` row holding a native radio, its <label> (the mode's name, so the accessible
 * name is what a voice user says) and a hint paragraph that describes the radio
 * (aria-describedby). All radios share one `name`: arrow keys move and choose, Tab enters and
 * leaves the group once. Pressing anywhere on a row chooses it (a click on the hint is passed on
 * to its radio).
 *
 * Words come from the copy table (mode.legend, mode.<id>.name, mode.<id>.hint; D-54), redrawn in
 * place when the table changes, so focus and the choice survive a language switch.
 *
 * One event: `ss-mode-change`, bubbles, detail { mode }, once per choice a person makes. The
 * radios' own `change` and `input` events stop at the fieldset, so nothing else leaks out and the
 * shell never mistakes a mode radio for a field. `value` set from code (attribute or property) is
 * not a person's choice and fires nothing; the property never rewrites the attribute (D-56).
 * A value that is not one of the three modes checks nothing.
 */
import { PRESET_FAMILIES, type PresetFamily } from '../types/profile';
import { copyText, onCatalogCopyChange } from './catalog-copy';
import { uniqueId } from './field-parts';

export const MODE_CHANGE_EVENT = 'ss-mode-change';

export interface ModeChangeDetail {
  readonly mode: PresetFamily;
}

/** Copy-table key stem per mode: `<stem>.name` and `<stem>.hint`. Keys cannot hold a hyphen. */
const KEY: Readonly<Record<PresetFamily, string>> = {
  lean: 'mode.lean',
  'large-simple': 'mode.large_simple',
  'one-step': 'mode.one_step',
};

const isMode = (value: string): value is PresetFamily => (PRESET_FAMILIES as readonly string[]).includes(value);

interface Row {
  readonly mode: PresetFamily;
  readonly input: HTMLInputElement;
  readonly name: HTMLLabelElement;
  readonly hint: HTMLParagraphElement;
}

export class SsModeSwitch extends HTMLElement {
  static readonly observedAttributes = ['value'];

  readonly #id = uniqueId('ss-mode-switch');
  readonly #legend = document.createElement('legend');
  readonly #rows: readonly Row[] = PRESET_FAMILIES.map((mode) => this.#row(mode));
  #value = '';
  #built = false;
  #stopWatching: (() => void) | null = null;

  /** The chosen mode; "" when none. */
  get value(): string {
    return isMode(this.#value) ? this.#value : '';
  }
  set value(next: string) {
    this.#value = next;
    this.#check();
  }

  override focus(options?: FocusOptions): void {
    const target = this.#rows.find((row) => row.input.checked) ?? this.#rows[0];
    target?.input.focus(options);
  }

  connectedCallback(): void {
    if (!this.#built) {
      const fieldset = document.createElement('fieldset');
      const options = document.createElement('div');
      options.className = 'ss-mode-options';
      for (const { input, name, hint } of this.#rows) {
        const row = document.createElement('div');
        row.className = 'ss-mode-option';
        row.append(input, name, hint);
        options.append(row);
      }
      fieldset.append(this.#legend, options);
      fieldset.addEventListener('change', (event) => this.#chosen(event));
      fieldset.addEventListener('input', (event) => event.stopPropagation());
      fieldset.addEventListener('click', (event) => this.#press(event));
      this.replaceChildren(fieldset);
      this.#built = true;
    }
    this.#sync();
    this.#check();
    this.#stopWatching?.();
    this.#stopWatching = onCatalogCopyChange(() => this.#sync());
  }

  disconnectedCallback(): void {
    this.#stopWatching?.();
    this.#stopWatching = null;
  }

  attributeChangedCallback(_name: string, _old: string | null, value: string | null): void {
    this.#value = value ?? '';
    this.#check();
  }

  #row(mode: PresetFamily): Row {
    const input = document.createElement('input');
    input.type = 'radio';
    input.name = this.#id;
    input.value = mode;
    input.id = `${this.#id}-${mode}`;
    const name = document.createElement('label');
    name.htmlFor = input.id;
    const hint = document.createElement('p');
    hint.className = 'ss-mode-hint';
    hint.id = `${input.id}-hint`;
    input.setAttribute('aria-describedby', hint.id);
    return { mode, input, name, hint };
  }

  /** Words only; the radios stay, so focus and the choice are kept. Safe to repeat. */
  #sync(): void {
    this.#legend.textContent = copyText('mode.legend');
    for (const { mode, name, hint } of this.#rows) {
      name.textContent = copyText(`${KEY[mode]}.name`);
      hint.textContent = copyText(`${KEY[mode]}.hint`);
    }
  }

  #check(): void {
    for (const { mode, input } of this.#rows) input.checked = mode === this.value;
  }

  #chosen(event: Event): void {
    event.stopPropagation();
    const input = event.target;
    if (!(input instanceof HTMLInputElement) || !isMode(input.value)) return;
    this.#value = input.value;
    const detail: ModeChangeDetail = { mode: input.value };
    this.dispatchEvent(new CustomEvent<ModeChangeDetail>(MODE_CHANGE_EVENT, { detail, bubbles: true }));
  }

  /** A press on a row's hint or padding is a press on its radio (the label and radio already are). */
  #press(event: Event): void {
    const target = event.target;
    if (!(target instanceof Element) || target instanceof HTMLInputElement || target instanceof HTMLLabelElement) return;
    target.closest('.ss-mode-option')?.querySelector('input')?.click();
  }
}

export function defineSsModeSwitch(): void {
  if (!customElements.get('ss-mode-switch')) customElements.define('ss-mode-switch', SsModeSwitch);
}

declare global {
  interface HTMLElementTagNameMap {
    'ss-mode-switch': SsModeSwitch;
  }
}
