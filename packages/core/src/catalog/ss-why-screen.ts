/**
 * <ss-why-screen> with the `report` property set to a WhyReport: "Why this screen", opened from the control strip
 * (api-contracts §10F; the layout reasons in My settings are a separate element, ss-why). Shell chrome, not a ScreenPlan node.
 * One native modal <dialog>: an h1, the layout reasons (the existing `ss-why`, opened, when the report carries the layout half;
 * otherwise just your setting and the layout type), one definition list (how the plan was made, that it was checked before it was
 * shown, the buttons and the action each drives, how many details sit under "More details", the plan code) and Done. With no
 * screen shown yet it says so in one sentence instead. technical-doc §6.1 lists every field; `ss-why` draws the solver's half.
 *
 *  - Render only. The report is kept in a private field to be drawn again after a language change; it is never written to an
 *    attribute, a dataset, storage, the console or an event (R6: it names the plan, not the visitor, and stays on this device).
 *  - Done, Escape and the backdrop-less dialog all end in one event, `ss-why-screen-close`; the presenter closes it and gives
 *    focus back to the strip's button.
 *  - Words come from the copy table (`whyscreen.*`), redrawn when the table changes. The two codes are the plan's own hashes,
 *    shown in full so they can be compared with the site's published ones; they wrap rather than scroll (1.4.10).
 * R4: nodes come from createElement/textContent only.
 */
import type { WhyReport, WhyShown } from '../types';
import { copyText, onCatalogCopyChange } from './catalog-copy';
import { defineSsButton } from './ss-button';
import { el, intentButton } from './ss-onboard-parts';
import { defineSsWhy } from './ss-why';

export const WHY_SCREEN_CLOSE_EVENT = 'ss-why-screen-close';

/** The three presets that are a mode's own are named by the mode, the rest by their preset name (as in My settings). */
const MODE_NAMED: Readonly<Record<string, string>> = { 'keyboard-fast': 'mode.lean', 'large-simple': 'mode.large_simple', 'one-step': 'mode.one_step' };

/** By count: none, one, then the plural for anything more. */
const DETAILS_KEYS: readonly string[] = ['whyscreen.details.none', 'whyscreen.details.one'];

function presetWords(preset: string): string {
  return copyText(`${MODE_NAMED[preset] ?? `preset.${preset.replaceAll('-', '_')}`}.name`);
}

function auditKey(report: WhyShown): string {
  if (report.audit === null) return 'whyscreen.audit.gate';
  return report.audit.verified ? 'whyscreen.audit.verified' : 'whyscreen.audit.live';
}

export class SsWhyScreen extends HTMLElement {
  readonly #dialog = el('dialog', 'ss-panel-dialog ss-why-screen-dialog');
  readonly #title = el('h1', 'ss-why-screen-title');
  readonly #none = el('p', 'ss-why-screen-none');
  readonly #layout = el('ss-why', 'ss-why-screen-layout');
  readonly #list = el('dl', 'ss-why-screen-list');
  readonly #note = el('p', 'ss-why-screen-note');
  readonly #done = intentButton('', 'close', 'primary');
  #report: WhyReport = { shown: false };
  #stopWatching: (() => void) | null = null;

  constructor() {
    super();
    this.#title.tabIndex = -1;
    this.#dialog.setAttribute('aria-labelledby', 'ss-why-screen-title');
    this.#title.id = 'ss-why-screen-title';
    this.#dialog.append(this.#title, this.#none, this.#layout, this.#list, this.#note, this.#done);
    this.#dialog.addEventListener('click', (event) => {
      if (event.target instanceof Element && event.target.closest('[data-intent="close"]') !== null) this.#close();
    });
    this.#dialog.addEventListener('cancel', (event) => {
      event.preventDefault();
      this.#close();
    });
  }

  set report(next: WhyReport) {
    this.#report = next;
    if (this.isConnected) this.#apply();
  }

  show(): void {
    if (!this.#dialog.open) this.#dialog.showModal();
    this.#title.focus();
  }

  close(): void {
    if (this.#dialog.open) this.#dialog.close();
  }

  connectedCallback(): void {
    defineSsButton();
    defineSsWhy();
    if (this.#dialog.parentNode !== this) this.replaceChildren(this.#dialog);
    this.#stopWatching?.();
    this.#stopWatching = onCatalogCopyChange(() => this.#apply());
    this.#apply();
  }

  disconnectedCallback(): void {
    this.#stopWatching?.();
    this.#stopWatching = null;
  }

  #close(): void {
    this.dispatchEvent(new CustomEvent(WHY_SCREEN_CLOSE_EVENT, { bubbles: true }));
  }

  #row(term: string, value: string, code = false): void {
    const dt = el('dt', undefined, term);
    const dd = el('dd');
    if (code) dd.append(el('code', 'ss-why-screen-code', value));
    else dd.textContent = value;
    this.#list.append(dt, dd);
  }

  /** The buttons of the screen as a list inside one value: the page's words, then the action each drives. */
  #controls(report: WhyShown): void {
    if (report.bindings.length === 0) return;
    const list = el('ul', 'ss-why-screen-controls');
    for (const { label, action } of report.bindings) {
      const item = el('li', undefined, `${label} `);
      item.append(el('code', 'ss-why-screen-code', action));
      list.append(item);
    }
    this.#list.append(el('dt', undefined, copyText('whyscreen.row.controls')));
    const dd = el('dd');
    dd.append(list);
    this.#list.append(dd);
  }

  /** The solver's reasons come from `ss-why` (its `why` and `preset-name`), opened so they are read, not hunted for. */
  #drawLayout(report: WhyShown): void {
    const layout = report.layout;
    this.#layout.hidden = layout === undefined;
    if (layout === undefined) return;
    if (report.preset === undefined) this.#layout.removeAttribute('preset-name');
    else this.#layout.setAttribute('preset-name', presetWords(report.preset));
    this.#layout.why = layout;
    const disclosure = this.#layout.querySelector('ss-more-details');
    if (disclosure !== null) disclosure.details.open = true;
  }

  #apply(): void {
    const report = this.#report;
    this.#title.textContent = copyText('whyscreen.title');
    this.#done.setAttribute('label', copyText('prefs.done'));
    this.#list.replaceChildren();
    this.#none.hidden = report.shown;
    this.#list.hidden = !report.shown;
    this.#note.hidden = !report.shown;
    this.#none.textContent = copyText('whyscreen.none');
    if (!report.shown) {
      this.#layout.hidden = true;
      return;
    }
    this.#note.textContent = copyText('whyscreen.private');
    this.#drawLayout(report);
    // Without the layout half the setting and the layout type are said here; with it `ss-why` has already said both.
    if (report.layout === undefined) {
      if (report.preset !== undefined) this.#row(copyText('whyscreen.row.preset'), presetWords(report.preset));
      this.#row(copyText('whyscreen.row.class'), copyText('whyscreen.class', [report.classId]));
    }
    this.#row(copyText('whyscreen.row.source'), copyText(`whyscreen.source.${report.planSource}`));
    this.#row(copyText('whyscreen.row.audit'), copyText(auditKey(report)));
    this.#controls(report);
    this.#row(copyText('whyscreen.row.details'), copyText(DETAILS_KEYS[report.hiddenDetails] ?? 'whyscreen.details.many', [String(report.hiddenDetails)]));
    this.#row(copyText('whyscreen.row.plan'), report.planHash, true);
    if (report.catalogHash !== undefined) this.#row(copyText('whyscreen.row.catalog'), report.catalogHash, true);
  }
}

export function defineSsWhyScreen(): void {
  defineSsButton();
  defineSsWhy(); // before any ss-why-screen is made: its layout element is created in the constructor and must be the defined one
  if (!customElements.get('ss-why-screen')) customElements.define('ss-why-screen', SsWhyScreen);
}

declare global {
  interface HTMLElementTagNameMap {
    'ss-why-screen': SsWhyScreen;
  }
}
