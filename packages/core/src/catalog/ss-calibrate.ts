/**
 * <ss-calibrate>: the optional pointing check (design-doc §9, flow.md S-02, accessibility.md §8D).
 * Shell chrome inside <ss-onboard> and <ss-preferences>, not a ScreenPlan node. A round target appears,
 * one at a time, in a field; the visitor taps it; the element records how far, how big, how long, hit or
 * miss, and reports the lot once as one event, `ss-calibrate-event` (detail: a CalibrateDetail). The fit
 * and the words are the owner's: this file draws and times, nothing else, and keeps nothing.
 *
 *  - Optional and skippable: "Skip" is a native button, in the page's tab order from the first screen to
 *    the last tap, so the keyboard way through this check is to leave it (the sizes stay standard).
 *  - No time limit: nothing counts down and nothing ends the game early. "About 15 seconds" is what it
 *    usually takes, and the words say so. A slow person is measured slowly, which is the point.
 *  - The targets are drawn, not buttons: they are the measurement, a keyboard press on one would measure
 *    nothing. They are aria-hidden; the group's name says what the check is and where Skip is.
 *  - No motion: a target is replaced, never moved or faded.
 * Words come from the copy table (`calibrate.*`), redrawn when the table changes.
 */
import { CALIBRATION_ARENA_HEIGHT_PX, CALIBRATION_ARENA_MAX_PX, CALIBRATION_TARGETS } from '../config/thresholds';
import { planTargets, Trials, type TapRecord } from './calibrate-parts';
import { copyText, onCatalogCopyChange } from './catalog-copy';
import { defineSsButton } from './ss-button';
import { el, intentButton } from './ss-onboard-parts';

export const CALIBRATE_EVENT = 'ss-calibrate-event';
export type CalibrateDetail = { readonly type: 'done'; readonly samples: readonly TapRecord[] } | { readonly type: 'skip' };

/** The clock the game times taps with. Tests replace it (`useCalibrateClock`) so a run has exact times. */
let clock: () => number = () => performance.now();
export function useCalibrateClock(now: () => number): void {
  clock = now;
}

export class SsCalibrate extends HTMLElement {
  readonly #lead = el('p', 'ss-calibrate-lead');
  readonly #start = intentButton('', 'start', 'primary');
  readonly #skip = intentButton('', 'skip');
  readonly #intro = el('div', 'ss-onboard-actions');
  readonly #progress = el('p', 'ss-calibrate-progress');
  readonly #field = el('div', 'ss-calibrate-field');
  readonly #target = el('span', 'ss-calibrate-target');
  readonly #run = el('div', 'ss-calibrate-run');
  readonly #samples: TapRecord[] = [];
  #trials: Trials | null = null;
  #stopWatching: (() => void) | null = null;

  /** Moves focus to the first thing to press: the lead is text, so it is the Start button. */
  override focus(options?: FocusOptions): void {
    (this.#trials === null ? this.#start : this.#field).focus(options);
  }

  connectedCallback(): void {
    if (this.#lead.parentNode !== this) {
      this.#intro.append(this.#start, this.#skip);
      this.#field.tabIndex = -1;
      this.#field.setAttribute('role', 'group');
      this.#target.setAttribute('aria-hidden', 'true');
      this.#field.append(this.#target);
      this.#field.addEventListener('pointerdown', (event) => this.#tapped(event));
      this.#run.hidden = true;
      this.#run.append(this.#progress, this.#field, this.#actions());
      this.addEventListener('click', (event) => this.#pressed(event));
      this.replaceChildren(this.#lead, this.#intro, this.#run);
    }
    this.#stopWatching?.();
    this.#stopWatching = onCatalogCopyChange(() => this.#words());
    this.#words();
  }

  disconnectedCallback(): void {
    this.#stopWatching?.();
    this.#stopWatching = null;
  }

  #actions(): HTMLElement {
    const row = el('div', 'ss-onboard-actions');
    row.append(intentButton(copyText('calibrate.skip'), 'skip'));
    return row;
  }

  #words(): void {
    this.#lead.textContent = copyText('calibrate.lead', [String(CALIBRATION_TARGETS)]);
    this.#start.setAttribute('label', copyText('calibrate.start'));
    this.#skip.setAttribute('label', copyText('calibrate.skip'));
    this.#field.setAttribute('aria-label', copyText('calibrate.field'));
    this.#run.querySelector('[data-intent="skip"]')?.setAttribute('label', copyText('calibrate.skip'));
    this.#progressText();
  }

  #progressText(): void {
    const done = this.#trials?.progress.done ?? 0;
    this.#progress.textContent = copyText('calibrate.progress', [String(Math.min(done + 1, CALIBRATION_TARGETS)), String(CALIBRATION_TARGETS)]);
  }

  #send(detail: CalibrateDetail): void {
    this.dispatchEvent(new CustomEvent<CalibrateDetail>(CALIBRATE_EVENT, { detail, bubbles: true }));
  }

  #pressed(event: Event): void {
    const target = event.target;
    const intent = target instanceof Element ? target.closest<HTMLElement>('[data-intent]')?.dataset['intent'] : undefined;
    if (intent === 'skip') this.#send({ type: 'skip' });
    else if (intent === 'start') this.#begin();
  }

  #begin(): void {
    this.#lead.hidden = true;
    this.#intro.hidden = true;
    this.#run.hidden = false;
    // Sized here, not in the CSS, so the numbers live in one place (thresholds.ts) and the plan reads the same ones.
    this.#field.style.setProperty('max-inline-size', `${CALIBRATION_ARENA_MAX_PX}px`);
    this.#field.style.setProperty('block-size', `${CALIBRATION_ARENA_HEIGHT_PX}px`);
    const width = this.#field.getBoundingClientRect().width;
    this.#samples.length = 0;
    this.#trials = new Trials(planTargets(width, CALIBRATION_ARENA_HEIGHT_PX), clock());
    this.#place();
    this.#field.focus();
  }

  #place(): void {
    const target = this.#trials?.target ?? null;
    if (target === null) return;
    this.#target.style.setProperty('inline-size', `${target.width}px`);
    this.#target.style.setProperty('block-size', `${target.width}px`);
    this.#target.style.setProperty('left', `${target.x - target.width / 2}px`);
    this.#target.style.setProperty('top', `${target.y - target.width / 2}px`);
    this.#progressText();
  }

  #tapped(event: PointerEvent): void {
    const trials = this.#trials;
    if (trials === null || !event.isPrimary) return;
    event.preventDefault();
    const box = this.#field.getBoundingClientRect();
    const outcome = trials.tap({ x: event.clientX - box.left, y: event.clientY - box.top }, clock());
    if (outcome.kind === 'counted') this.#samples.push(outcome.record);
    if (outcome.kind === 'ignored') return;
    if (trials.finished) {
      this.#trials = null;
      this.#send({ type: 'done', samples: [...this.#samples] });
    } else this.#place();
  }
}

export function defineSsCalibrate(): void {
  defineSsButton();
  if (!customElements.get('ss-calibrate')) customElements.define('ss-calibrate', SsCalibrate);
}

declare global {
  interface HTMLElementTagNameMap {
    'ss-calibrate': SsCalibrate;
  }
}
