/**
 * <ss-preferences>: "My settings" (privacy.md §7, design-doc §18, flow.md S-50). Shell chrome, not a ScreenPlan
 * node. One native modal <dialog> holding one form: every saved value on a line of its own, in words, with
 * where it came from and a Change button; then what the encrypted copy does and does not protect; then
 * "Forget me" and "Done".
 *
 *  - It draws the `view` it is given and reports what a person did as one event, `ss-preferences-intent`
 *    (detail: a PreferencesIntent). The controller acts and sets a new view; the structure is built once and
 *    updated in place, so focus stays where it was after a change.
 *  - Change opens the one control for its line (a disclosure, ss-preferences-parts.ts). A control applies at
 *    once; the status line (role=status) then says what changed: "What changed" (flow.md S-50).
 *  - "How this page looks" is ss-mode-switch (its `ss-mode-change` becomes the intent `mode`); the button size
 *    line offers the pointing check again or the standard sizes; sharing and memory-only are native checkboxes.
 *  - Three screens of one dialog: the settings, "Forget me" asks first (the safe answer first, Esc goes back,
 *    flow.md S-52), and the pointing check (<ss-calibrate>). Each takes focus on its own h1.
 *  - `why` is a LayoutWhy shown through ss-why; it stays on this device (R6).
 * Words come from the copy table (`prefs.*`, `mode.*`, `preset.*`), redrawn when the table changes.
 */
import type { PresetFamily } from '../types/profile';
import type { TapRecord } from './calibrate-parts';
import { copyText, onCatalogCopyChange } from './catalog-copy';
import { defineSsButton } from './ss-button';
import { CALIBRATE_EVENT, defineSsCalibrate, type CalibrateDetail } from './ss-calibrate';
import { defineSsHeading } from './ss-heading';
import { defineSsModeSwitch, MODE_CHANGE_EVENT, type ModeChangeDetail } from './ss-mode-switch';
import { el, intentButton, LANGUAGES, languageFor, pointingWords, yesNo } from './ss-onboard-parts';
import { changedWords, checkbox, fillPlain, lookName, plainRow, settingRow, toggleEditor, type PreferencesView, type RowKey, type SettingRow } from './ss-preferences-parts';
import { defineSsWhy } from './ss-why';

export type { PreferencesView } from './ss-preferences-parts';
export { MODE_OWN_PRESETS } from './ss-preferences-parts';

export const PREFERENCES_INTENT_EVENT = 'ss-preferences-intent';
export type PreferencesIntent =
  | { readonly type: 'mode'; readonly family: PresetFamily }
  | { readonly type: 'locale'; readonly locale: string }
  | { readonly type: 'share'; readonly on: boolean }
  | { readonly type: 'memory'; readonly on: boolean }
  | { readonly type: 'pointing'; readonly samples: readonly TapRecord[] }
  | { readonly type: 'standard-sizes' }
  | { readonly type: 'forget' }
  | { readonly type: 'close' };

type Screen = 'settings' | 'confirm' | 'tune';

export class SsPreferences extends HTMLElement {
  readonly #dialog = el('dialog', 'ss-panel-dialog ss-prefs-dialog');
  readonly #form = el('form', 'ss-prefs-screen');
  readonly #confirm = el('div', 'ss-prefs-screen');
  readonly #tune = el('div', 'ss-prefs-screen');
  readonly #title = document.createElement('ss-heading');
  readonly #confirmTitle = document.createElement('ss-heading');
  readonly #tuneTitle = document.createElement('ss-heading');
  readonly #lead = el('p', 'ss-prefs-lead');
  readonly #status = el('p', 'ss-prefs-changed');
  readonly #list = el('dl', 'ss-prefs-list');
  readonly #modes = document.createElement('ss-mode-switch');
  readonly #languages = el('select', 'ss-prefs-select');
  readonly #retune = intentButton('', 'tune');
  readonly #standard = intentButton('', 'standard-sizes');
  readonly #share = checkbox('share');
  readonly #memory = checkbox('memory');
  readonly #rows: Readonly<Record<RowKey, SettingRow>> = {
    look: settingRow('look', this.#modes),
    language: settingRow('language', this.#languages),
    pointing: settingRow('pointing', el('div', 'ss-prefs-editor-actions')),
    share: settingRow('share', this.#share.box),
    store: settingRow('store', this.#memory.box),
  };
  readonly #updated = plainRow();
  readonly #why = document.createElement('ss-why');
  readonly #scope = el('p', 'ss-prefs-hint');
  readonly #forget = intentButton('', 'forget');
  readonly #done = intentButton('', 'close', 'primary');
  readonly #confirmBody = el('p', 'ss-prefs-lead');
  readonly #no = intentButton('', 'back');
  readonly #yes = intentButton('', 'confirm');
  readonly #cancelTune = intentButton('', 'back');
  #view: PreferencesView | null = null;
  #stopWatching: (() => void) | null = null;

  get open(): boolean {
    return this.#dialog.open;
  }

  set view(next: PreferencesView) {
    this.#view = next;
    this.#apply();
  }

  show(): void {
    if (!this.#dialog.open) this.#dialog.showModal();
    this.#screen('settings');
  }

  close(): void {
    if (this.#dialog.open) this.#dialog.close();
  }

  connectedCallback(): void {
    if (this.#dialog.parentNode !== this) {
      for (const heading of [this.#title, this.#confirmTitle, this.#tuneTitle]) heading.setAttribute('level', '1');
      this.#status.setAttribute('role', 'status');
      this.#why.hidden = true;
      this.#rows.pointing.editor.append(this.#retune, this.#standard);
      this.#form.setAttribute('novalidate', '');
      this.#form.addEventListener('submit', (event) => event.preventDefault());
      // The lines are put in once and updated in place: moving a node blurs whatever inside it has focus (an open Change control).
      for (const { locale, lang } of LANGUAGES) {
        const option = el('option');
        option.value = locale;
        option.lang = lang; // read in its own language
        this.#languages.append(option);
      }
      this.#list.append(this.#rows.look.group, this.#rows.language.group, this.#rows.pointing.group, this.#rows.share.group, this.#rows.store.group, this.#updated);
      this.#form.append(this.#title, this.#lead, this.#status, this.#list, this.#why, this.#scope, this.#actions(this.#forget, this.#done));
      this.#confirm.append(this.#confirmTitle, this.#confirmBody, this.#actions(this.#no, this.#yes));
      this.#tune.append(this.#tuneTitle, this.#actions(this.#cancelTune));
      this.#confirm.hidden = true;
      this.#tune.hidden = true;
      this.#dialog.append(this.#form, this.#confirm, this.#tune);
      this.#dialog.addEventListener('click', (event) => this.#press(event));
      this.#dialog.addEventListener('change', (event) => this.#toggled(event));
      this.#dialog.addEventListener(MODE_CHANGE_EVENT, (event) => this.#picked(event));
      this.#dialog.addEventListener(CALIBRATE_EVENT, (event) => this.#tuned(event));
      this.#dialog.addEventListener('cancel', (event) => {
        event.preventDefault();
        if (this.#form.hidden) this.#screen('settings', true);
        else this.#send({ type: 'close' });
      });
      this.replaceChildren(this.#dialog);
    }
    this.#stopWatching?.();
    this.#stopWatching = onCatalogCopyChange(() => this.#apply());
    this.#apply();
  }

  disconnectedCallback(): void {
    this.#stopWatching?.();
    this.#stopWatching = null;
  }

  #actions(...buttons: HTMLElement[]): HTMLElement {
    const actions = el('div', 'ss-onboard-actions');
    actions.append(...buttons);
    return actions;
  }

  #send(intent: PreferencesIntent): void {
    this.dispatchEvent(new CustomEvent<PreferencesIntent>(PREFERENCES_INTENT_EVENT, { detail: intent, bubbles: true }));
  }

  /** Shows one screen of the dialog; focus goes to its h1, or back to the button that opened it when `back` is set. */
  #screen(screen: Screen, back = false): void {
    this.#form.hidden = screen !== 'settings';
    this.#confirm.hidden = screen !== 'confirm';
    this.#tune.hidden = screen !== 'tune';
    if (screen !== 'tune') this.#tune.querySelector('ss-calibrate')?.remove(); // a check is always begun fresh
    if (screen === 'confirm') this.#confirmTitle.focus();
    else if (screen === 'tune') this.#tuneTitle.focus();
    else if (back) (this.#backTo ?? this.#forget).focus();
    else this.#title.focus();
  }

  /** The button to give focus to when the check or the question closes. */
  #backTo: HTMLElement | null = null;

  #press(event: Event): void {
    const target = event.target instanceof Element ? event.target : null;
    const change = target?.closest<HTMLElement>('[data-change]')?.dataset['change'];
    if (change !== undefined && Object.hasOwn(this.#rows, change)) {
      const row = this.#rows[change as RowKey];
      if (toggleEditor(row)) editing(row).focus();
      return;
    }
    const intent = target?.closest<HTMLElement>('[data-intent]')?.dataset['intent'];
    if (intent === 'forget') this.#ask(this.#forget, 'confirm');
    else if (intent === 'tune') this.#ask(this.#rows.pointing.change, 'tune');
    else if (intent === 'back') this.#screen('settings', true);
    else if (intent === 'confirm') this.#send({ type: 'forget' });
    else if (intent === 'standard-sizes') this.#send({ type: 'standard-sizes' });
    else if (intent === 'close') this.#send({ type: 'close' });
  }

  #ask(from: HTMLElement, screen: Screen): void {
    this.#backTo = from;
    this.#screen(screen);
    if (screen === 'tune') this.#tuneTitle.after(document.createElement('ss-calibrate'));
  }

  #toggled(event: Event): void {
    const input = event.target;
    if (input instanceof HTMLSelectElement) {
      event.stopPropagation();
      this.#send({ type: 'locale', locale: input.value });
      return;
    }
    if (!(input instanceof HTMLInputElement) || input.type !== 'checkbox') return;
    event.stopPropagation();
    if (input.dataset['key'] === 'share') this.#send({ type: 'share', on: input.checked });
    else if (input.dataset['key'] === 'memory') this.#send({ type: 'memory', on: input.checked });
  }

  #picked(event: Event): void {
    event.stopPropagation(); // the choice is the settings', not the page's own mode switch
    this.#send({ type: 'mode', family: (event as CustomEvent<ModeChangeDetail>).detail.mode });
  }

  #tuned(event: Event): void {
    event.stopPropagation();
    const detail = (event as CustomEvent<CalibrateDetail>).detail;
    this.#screen('settings', true);
    if (detail.type === 'done') this.#send({ type: 'pointing', samples: detail.samples });
  }

  /** Fills one line: its label, what it is now, where that came from, and the Change button that names it. */
  #fill(row: SettingRow, term: string, value: string, source: string, changeable = true): void {
    row.term.textContent = term;
    row.current.textContent = value;
    row.source.textContent = source;
    row.change.hidden = !changeable;
    row.change.textContent = copyText('onboard.change', [term]);
  }

  #apply(): void {
    const view = this.#view;
    if (view === null || !this.isConnected) return;
    const { look, pointing, share, store } = this.#rows;
    this.#dialog.setAttribute('aria-label', copyText('prefs.dialog.name'));
    this.#title.setAttribute('text', copyText('prefs.title'));
    this.#confirmTitle.setAttribute('text', copyText('prefs.forget.title'));
    this.#tuneTitle.setAttribute('text', copyText('prefs.tune.title'));
    this.#lead.textContent = copyText('prefs.lead');
    this.#status.textContent = changedWords(view);
    this.#confirmBody.textContent = copyText('prefs.forget.body');
    const you = copyText('prefs.source.user');
    const where = view.kiosk ? 'kiosk' : view.unavailable ? 'unavailable' : view.memory ? 'memory' : 'device';
    this.#fill(look, copyText('onboard.row.look'), lookName(view), you);
    const language = languageFor(view.locale);
    this.#fill(this.#rows.language, copyText('onboard.row.language'), copyText(language.name), you);
    this.#rows.language.current.lang = language.lang;
    this.#languages.setAttribute('aria-label', copyText('onboard.row.language'));
    this.#languages.value = language.locale;
    for (const [at, option] of [...this.#languages.options].entries()) option.textContent = copyText(LANGUAGES[at]?.name ?? '');
    this.#fill(share, copyText('onboard.row.share'), yesNo(view.share), you);
    this.#fill(store, copyText('prefs.row.store'), copyText(`prefs.store.${where}`), view.unavailable || view.kiosk ? copyText('prefs.source.browser') : you, !view.unavailable && !view.kiosk);
    pointing.group.hidden = view.pointing === null;
    if (view.pointing !== null) {
      this.#fill(pointing, copyText('prefs.row.pointing'), pointingWords(view.pointing), copyText(`prefs.source.pointing.${view.pointing.kind}`));
    }
    fillPlain(this.#updated, copyText('prefs.row.updated'), view.updated);
    this.#modes.setAttribute('value', view.family);
    this.#retune.setAttribute('label', copyText('prefs.pointing.retune'));
    this.#standard.setAttribute('label', copyText('prefs.pointing.standard'));
    this.#share.label.textContent = copyText('onboard.row.share');
    this.#share.hint.textContent = copyText('onboard.row.share.hint');
    this.#share.input.checked = view.share;
    this.#memory.label.textContent = copyText('prefs.memory.label');
    this.#memory.hint.textContent = copyText(view.unavailable ? 'prefs.memory.unavailable' : view.kiosk ? 'prefs.memory.kiosk' : 'prefs.memory.hint');
    this.#memory.input.checked = view.memory || view.unavailable || view.kiosk;
    this.#scope.textContent = copyText('prefs.scope');
    this.#forget.setAttribute('label', copyText('prefs.forget'));
    this.#done.setAttribute('label', copyText('prefs.done'));
    this.#no.setAttribute('label', copyText('prefs.forget.no'));
    this.#yes.setAttribute('label', copyText('prefs.forget.yes'));
    this.#cancelTune.setAttribute('label', copyText('onboard.cancel'));
    this.#why.hidden = view.why === null;
    this.#why.setAttribute('preset-name', lookName(view));
    this.#why.why = view.why;
  }
}

/** What takes focus when a line's editor opens: its checked radio, else its first control (or the editor itself when it is one: the language list). */
function editing(row: SettingRow): HTMLElement {
  if (row.editor instanceof HTMLSelectElement) return row.editor;
  return row.editor.querySelector<HTMLElement>('input:checked') ?? row.editor.querySelector<HTMLElement>('input, button') ?? row.editor;
}

export function defineSsPreferences(): void {
  defineSsHeading();
  defineSsButton();
  defineSsModeSwitch();
  defineSsCalibrate();
  defineSsWhy();
  if (!customElements.get('ss-preferences')) customElements.define('ss-preferences', SsPreferences);
}

declare global {
  interface HTMLElementTagNameMap {
    'ss-preferences': SsPreferences;
  }
}
