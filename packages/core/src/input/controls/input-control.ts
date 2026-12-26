// BROWSER ONLY. The shared part of the two opt-in controls: a light-DOM element that paints a `ControlView` and
// hands each button click to `act(action)`. The shell sets `copy` (its resolved copy lookup); nothing is painted
// until it has, so no control can show a raw key. Subclasses say what to show (`view`) and what a click means (`act`).
import { FLAG_DEFAULTS, type FlagName, type Flags } from '../../config/flags';
import type { ControlView, CopyLookup } from './control-view';
import { createControlPainter, type ControlPainter } from './paint';

export abstract class InputControl extends HTMLElement {
  #painter: ControlPainter | undefined;
  #copy: CopyLookup | undefined;
  #flags: Flags = FLAG_DEFAULTS;

  get copy(): CopyLookup | undefined {
    return this.#copy;
  }
  set copy(lookup: CopyLookup | undefined) {
    this.#copy = lookup;
    this.render();
  }

  /** The feature flag that offers this control (config/flags.ts). Off: the element is hidden and paints nothing. */
  protected abstract readonly flag: FlagName;

  get flags(): Flags {
    return this.#flags;
  }
  set flags(flags: Flags) {
    this.#flags = flags;
    this.render();
  }

  protected abstract view(): ControlView;
  protected abstract act(action: string): void;

  connectedCallback(): void {
    this.addEventListener('click', this.#onClick);
    this.render();
  }

  disconnectedCallback(): void {
    this.removeEventListener('click', this.#onClick);
  }

  /** Paint the current view. Cheap and idempotent: call it after any change of state. */
  protected render(): void {
    if (!this.isConnected || this.#copy === undefined) return;
    this.hidden = !this.#flags[this.flag];
    if (this.hidden) return;
    this.#painter ??= createControlPainter(this);
    this.#painter.paint(this.view(), this.#copy);
  }

  // A busy (aria-disabled) ss-button swallows its own clicks before they get here.
  readonly #onClick = (event: Event): void => {
    const button = (event.target as Element | null)?.closest('ss-button[data-ss-input-action]');
    const action = button?.getAttribute('data-ss-input-action');
    if (action === null || action === undefined) return;
    this.#painter?.engage(); // from the first press the status line is a live region
    this.act(action);
  };
}
