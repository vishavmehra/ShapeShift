/**
 * <ss-onboard>: onboarding by preview (design-doc §9, flow.md S-01). Shell chrome, not a ScreenPlan node
 * (no catalog.schema entry). It holds one native modal <dialog> and draws one screen of it at a time:
 *
 *   choose   "Which is easier for you?": screen reader friendly (words only, first in reading order),
 *            Standard, Large and simple, each a preview that is one press. A button offers a plain list.
 *   pace     "How many at a time?": the same page shown a few at a time or one at a time.
 *   pick     the three modes as a list (ss-mode-switch), for a person who would rather not compare.
 *   tune     the optional pointing check (<ss-calibrate>): about 15 seconds, no time limit, "Skip" always.
 *   tuned    its result in words, with "Try again" and "Continue".
 *   summary  every setting in words with a Change button beside each line, then "Use these settings".
 *
 * The element decides nothing. It draws the `view` it is given and reports what a person did as one
 * event, `ss-onboard-intent` (detail: an OnboardIntent). onboarding/flow.ts is the state machine.
 *
 *  - Focus moves to the new screen's h1 on every screen change (flow.md §14); a redraw of the same
 *    summary returns focus to the Change button that was pressed. Esc is the intent `cancel`.
 *  - The dialog is native: top layer, inert page behind it, Esc, and focus returns to what opened it.
 *  - Words come from the copy table (`onboard.*`, `mode.*`), redrawn when the table changes.
 * Contract: docs/accessibility.md §5.8 (dialog), §5.3 (radio group via ss-mode-switch).
 */
import { copyText, onCatalogCopyChange } from './catalog-copy';
import { defineSsButton } from './ss-button';
import { CALIBRATE_EVENT, defineSsCalibrate, type CalibrateDetail } from './ss-calibrate';
import { defineSsHeading } from './ss-heading';
import { defineSsModeSwitch, MODE_CHANGE_EVENT, type ModeChangeDetail } from './ss-mode-switch';
import {
  el,
  intentButton,
  MODE_COPY,
  languageFor,
  parseIntent,
  pointingWords,
  preview,
  summaryRow,
  yesNo,
  type OnboardIntent,
  type OnboardView,
} from './ss-onboard-parts';

export const ONBOARD_INTENT_EVENT = 'ss-onboard-intent';
export type { OnboardIntent, OnboardView } from './ss-onboard-parts';

export class SsOnboard extends HTMLElement {
  readonly #dialog = el('dialog', 'ss-panel-dialog ss-onboard-dialog');
  #view: OnboardView | null = null;
  #drawn: OnboardView['screen'] | null = null;
  #stopWatching: (() => void) | null = null;

  get open(): boolean {
    return this.#dialog.open;
  }

  set view(next: OnboardView) {
    this.#view = next;
    this.#draw();
  }

  /** Opens the dialog (modal) and puts focus on the screen's h1. */
  show(): void {
    if (!this.#dialog.open) this.#dialog.showModal();
    this.#draw(true);
  }

  /** Closes the dialog; focus returns to the element that had it before `show()`. */
  close(): void {
    if (this.#dialog.open) this.#dialog.close();
    this.#drawn = null;
  }

  connectedCallback(): void {
    if (this.#dialog.parentNode !== this) {
      this.#dialog.addEventListener('click', (event) => this.#press(event));
      this.#dialog.addEventListener(MODE_CHANGE_EVENT, (event) => this.#picked(event));
      this.#dialog.addEventListener(CALIBRATE_EVENT, (event) => this.#tuned(event));
      this.#dialog.addEventListener('cancel', (event) => {
        event.preventDefault(); // the owner closes it, after it has dealt with the intent
        this.#send({ type: 'cancel' });
      });
      this.replaceChildren(this.#dialog);
    }
    this.#stopWatching?.();
    this.#stopWatching = onCatalogCopyChange(() => this.#draw());
    this.#draw();
  }

  disconnectedCallback(): void {
    this.#stopWatching?.();
    this.#stopWatching = null;
  }

  #send(intent: OnboardIntent): void {
    this.dispatchEvent(new CustomEvent<OnboardIntent>(ONBOARD_INTENT_EVENT, { detail: intent, bubbles: true }));
  }

  #press(event: Event): void {
    const target = event.target;
    const intent = target instanceof Element ? target.closest<HTMLElement>('[data-intent]')?.dataset['intent'] : undefined;
    const parsed = intent === undefined ? null : parseIntent(intent);
    if (parsed !== null) this.#send(parsed);
  }

  #picked(event: Event): void {
    event.stopPropagation(); // the choice is onboarding's, not the page's mode switch
    const detail = (event as CustomEvent<ModeChangeDetail>).detail;
    this.#send({ type: 'pick', family: detail.mode });
  }

  #tuned(event: Event): void {
    event.stopPropagation(); // the check's result is onboarding's, not the page's
    const detail = (event as CustomEvent<CalibrateDetail>).detail;
    this.#send(detail.type === 'done' ? { type: 'tapped', samples: detail.samples } : { type: 'tune-skip' });
  }

  #draw(focus = false): void {
    const view = this.#view;
    if (view === null || !this.isConnected) return;
    this.#dialog.setAttribute('aria-label', copyText('onboard.dialog.name'));
    const sameScreen = this.#drawn === view.screen;
    if (view.screen === 'pick' && sameScreen && !focus) {
      this.#syncPick(view.family);
      return;
    }
    if (view.screen === 'tune' && sameScreen && !focus) return; // a game under way is never redrawn (<ss-calibrate> follows the copy table itself)
    const [title, ...body] = this.#screen(view);
    this.#dialog.replaceChildren(title, ...body);
    this.#drawn = view.screen;
    if (this.#dialog.open && (focus || !sameScreen || view.screen === 'summary')) this.#focus(view, title);
  }

  #focus(view: OnboardView, title: HTMLElement): void {
    const row = view.screen === 'summary' ? view.focus : undefined;
    const change = row === undefined ? null : this.#dialog.querySelector<HTMLElement>(`[data-intent="change:${row}"]`);
    (change ?? title).focus();
  }

  /** The heading first, then the rest of the screen. */
  #screen(view: OnboardView): [HTMLElement, ...HTMLElement[]] {
    const heading = document.createElement('ss-heading');
    heading.setAttribute('level', '1');
    heading.setAttribute('text', copyText(`onboard.${view.screen}.title`));
    const leadKey = view.screen === 'tuned' ? `onboard.tuned.lead.${view.pointing.kind}` : `onboard.${view.screen}.lead`;
    const lead = el('p', 'ss-onboard-lead', copyText(leadKey, view.screen === 'tuned' && view.pointing.kind === 'measured' ? [String(view.pointing.cm)] : undefined));
    const actions = el('div', 'ss-onboard-actions');
    const cancel = intentButton(copyText('onboard.cancel'), 'cancel');
    const back = intentButton(copyText('onboard.back'), 'back');
    switch (view.screen) {
      case 'choose': {
        const list = el('ul', 'ss-onboard-previews');
        list.append(
          preview('answer:screen-reader', 'onboard.choose.screen_reader.name', 'onboard.choose.screen_reader.hint', null),
          preview('answer:standard', `${MODE_COPY.lean}.name`, `${MODE_COPY.lean}.hint`, 'lean', view.sample),
          preview('answer:large', 'onboard.choose.large.name', 'onboard.choose.large.hint', 'large', view.sample),
        );
        actions.append(intentButton(copyText('onboard.pick.link'), 'pick-list'), cancel);
        return [heading, lead, list, actions];
      }
      case 'pace': {
        const list = el('ul', 'ss-onboard-previews');
        list.append(
          preview('pace:few', `${MODE_COPY['large-simple']}.name`, `${MODE_COPY['large-simple']}.hint`, 'few', view.sample),
          preview('pace:one', `${MODE_COPY['one-step']}.name`, `${MODE_COPY['one-step']}.hint`, 'one', view.sample),
        );
        actions.append(back, cancel);
        return [heading, lead, list, actions];
      }
      case 'pick': {
        const modes = document.createElement('ss-mode-switch');
        modes.setAttribute('value', view.family);
        const needed = el('p', 'ss-onboard-note', copyText('onboard.pick.needed'));
        needed.id = 'ss-onboard-needed';
        const next = intentButton(copyText('onboard.continue'), 'continue', 'primary');
        gate(next, needed, view.family);
        actions.append(next, back, cancel);
        return [heading, lead, modes, needed, actions];
      }
      case 'tune': {
        const check = document.createElement('ss-calibrate');
        actions.append(cancel);
        return [heading, lead, check, actions];
      }
      case 'tuned': {
        actions.append(intentButton(copyText('onboard.continue'), 'continue', 'primary'), intentButton(copyText('onboard.retry'), 'retry'), cancel);
        return [heading, lead, actions];
      }
      case 'summary': {
        const list = el('dl', 'ss-onboard-summary');
        const fixed = view.storeUnavailable || view.kiosk;
        const where = view.kiosk ? 'kiosk' : view.storeUnavailable ? 'unavailable' : view.memory ? 'chosen' : 'device';
        const language = languageFor(view.locale);
        list.append(
          summaryRow('look', copyText('onboard.row.look'), copyText(`${MODE_COPY[view.family]}.name`), copyText(`${MODE_COPY[view.family]}.hint`), true),
          summaryRow('language', copyText('onboard.row.language'), copyText(language.name), copyText('onboard.row.language.hint'), true, language.lang),
          summaryRow('share', copyText('onboard.row.share'), yesNo(view.share), copyText('onboard.row.share.hint'), true),
          summaryRow('store', copyText('onboard.row.store'), yesNo(!view.memory && !fixed), copyText(`onboard.row.store.hint.${where}`), !fixed),
        );
        if (view.pointing !== null) {
          list.append(summaryRow('pointing', copyText('onboard.row.pointing'), pointingWords(view.pointing), copyText(`onboard.row.pointing.hint.${view.pointing.kind}`), true));
        }
        actions.append(intentButton(copyText('onboard.use'), 'confirm', 'primary'), cancel);
        return [heading, lead, list, actions];
      }
    }
  }

  /** Redraws nothing: the radios keep their focus while Continue follows the choice. */
  #syncPick(family: string): void {
    const next = this.#dialog.querySelector<HTMLElement>('[data-intent="continue"]');
    const needed = this.#dialog.querySelector<HTMLElement>('#ss-onboard-needed');
    if (next !== null && needed !== null) gate(next, needed, family);
  }
}

/** Continue waits for a choice; while it waits, the note says why, and only then does the button point at it. */
function gate(next: HTMLElement, needed: HTMLElement, family: string): void {
  const waiting = family === '';
  next.toggleAttribute('disabled', waiting);
  needed.hidden = !waiting;
  if (waiting) next.setAttribute('described-by', needed.id);
  else next.removeAttribute('described-by');
}

export function defineSsOnboard(): void {
  defineSsHeading();
  defineSsCalibrate();
  defineSsButton();
  defineSsModeSwitch();
  if (!customElements.get('ss-onboard')) customElements.define('ss-onboard', SsOnboard);
}

declare global {
  interface HTMLElementTagNameMap {
    'ss-onboard': SsOnboard;
  }
}
