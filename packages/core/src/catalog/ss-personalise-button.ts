/**
 * <ss-personalise-button state="none|saved|active|paused">
 *
 * The visitor's control strip for the header, right after the skip link and in the same place on every
 * page (design-doc §9 and §19, WCAG 3.2.3). Shell chrome, not a ScreenPlan node. One or two catalog
 * buttons (native <button>s) and one polite status line:
 *
 *   none     "Personalise this site"                      (nothing saved: opens onboarding)
 *   saved    "Use my settings"                            (a profile exists, the original page shows)
 *   active   "My settings", "Why this screen" and "Show original"  (the shaped page shows; no "Why this screen" with `no-why`)
 *   paused   "My settings" and "Back to my version"       (the original page shows, by choice)
 *
 * Show original is therefore one press away in every state that has a shaped page (P-09). The main
 * button is the same node in every state, so focus stays where the visitor left it when the label
 * changes. It reports one event, `ss-personalise-action`, detail { action }; the controller acts.
 * `say(text)` puts a sentence in the status line (for example "Your settings were deleted.").
 * The `no-why` attribute drops "Why this screen" for a site that cannot describe its screens (the Steward); the
 * strip's other buttons, words and states do not change.
 * Words come from the copy table (`personalise.*`), redrawn when the table changes.
 */
import { copyText, onCatalogCopyChange } from './catalog-copy';
import { defineSsButton } from './ss-button';

export const PERSONALISE_ACTION_EVENT = 'ss-personalise-action';
export type PersonaliseState = 'none' | 'saved' | 'active' | 'paused';
export type PersonaliseAction = 'open' | 'use' | 'settings' | 'why' | 'original' | 'resume';
export interface PersonaliseDetail {
  readonly action: PersonaliseAction;
}

const MAIN: Readonly<Record<PersonaliseState, PersonaliseAction>> = { none: 'open', saved: 'use', active: 'settings', paused: 'settings' };
const SIDE: Readonly<Partial<Record<PersonaliseState, PersonaliseAction>>> = { active: 'original', paused: 'resume' };

const isState = (value: string | null): value is PersonaliseState => value === 'none' || value === 'saved' || value === 'active' || value === 'paused';

export class SsPersonaliseButton extends HTMLElement {
  static readonly observedAttributes = ['state', 'no-why'];

  readonly #bar = document.createElement('div');
  readonly #main = document.createElement('ss-button');
  readonly #why = document.createElement('ss-button');
  readonly #side = document.createElement('ss-button');
  readonly #status = document.createElement('p');
  #stopWatching: (() => void) | null = null;

  constructor() {
    super();
    this.#bar.className = 'ss-personalise-bar';
    this.#main.setAttribute('variant', 'secondary');
    this.#why.setAttribute('variant', 'secondary');
    this.#side.setAttribute('variant', 'secondary');
    this.#status.className = 'ss-personalise-status';
    this.#status.setAttribute('role', 'status');
    this.#bar.addEventListener('click', (event) => this.#press(event));
  }

  get state(): PersonaliseState {
    const value = this.getAttribute('state');
    return isState(value) ? value : 'none';
  }
  set state(next: PersonaliseState) {
    this.setAttribute('state', next);
  }

  /** The main button, for focus after a dialog closes. */
  override focus(options?: FocusOptions): void {
    this.#main.focus(options);
  }

  /** One sentence in the status line; "" clears it. */
  say(text: string): void {
    this.#status.textContent = text;
  }

  connectedCallback(): void {
    if (this.#bar.parentNode !== this) this.replaceChildren(this.#bar);
    this.#draw();
    this.#stopWatching?.();
    this.#stopWatching = onCatalogCopyChange(() => this.#draw());
  }

  disconnectedCallback(): void {
    this.#stopWatching?.();
    this.#stopWatching = null;
  }

  attributeChangedCallback(): void {
    if (this.isConnected) this.#draw();
  }

  #draw(): void {
    const state = this.state;
    const side = SIDE[state];
    this.#main.setAttribute('label', copyText(`personalise.${MAIN[state]}`));
    this.#main.dataset['action'] = MAIN[state];
    // The main button is never moved, so it keeps focus through every state change.
    if (this.#main.parentNode !== this.#bar) this.#bar.append(this.#main, this.#status);
    // "Why this screen" is offered only while a shaped screen is on show; it sits between My settings and Show original.
    if (state !== 'active' || this.hasAttribute('no-why')) this.#why.remove();
    else {
      this.#why.setAttribute('label', copyText('personalise.why'));
      this.#why.dataset['action'] = 'why';
      if (this.#why.parentNode !== this.#bar) this.#main.after(this.#why);
    }
    if (side === undefined) this.#side.remove();
    else {
      this.#side.setAttribute('label', copyText(`personalise.${side}`));
      this.#side.dataset['action'] = side;
      if (this.#side.parentNode !== this.#bar) (this.#why.parentNode === this.#bar ? this.#why : this.#main).after(this.#side);
    }
  }

  #press(event: Event): void {
    const target = event.target;
    const action = target instanceof Element ? target.closest<HTMLElement>('[data-action]')?.dataset['action'] : undefined;
    if (action === undefined) return;
    const detail: PersonaliseDetail = { action: action as PersonaliseAction };
    this.dispatchEvent(new CustomEvent<PersonaliseDetail>(PERSONALISE_ACTION_EVENT, { detail, bubbles: true }));
  }
}

export function definePersonaliseButton(): void {
  defineSsButton();
  if (!customElements.get('ss-personalise-button')) customElements.define('ss-personalise-button', SsPersonaliseButton);
}

declare global {
  interface HTMLElementTagNameMap {
    'ss-personalise-button': SsPersonaliseButton;
  }
}
