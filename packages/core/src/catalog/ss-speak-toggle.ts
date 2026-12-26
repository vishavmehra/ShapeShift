/**
 * <ss-speak-toggle>
 *
 * Shell chrome, not a ScreenPlan node (no catalog.schema entry): the control for speech output, in the footer of a
 * shaped screen (design-doc §19: "Repeat (if speech on)"). The shell hands it the speech controller as the property
 * `control` (output/speech.ts; the catalog may not import the engine, so SpeakControl below is the shape it needs).
 * Contract: docs/accessibility.md §1 (1.4.2 Audio Control: off by default, a stop control) and §3.1 (no speech in lean).
 *
 * Light DOM, native HTML only:
 *  - a checkbox inside its <label> ("Read aloud"): the visitor's opt-in. Space toggles it; the whole label is the target.
 *  - while on: "Stop reading" and "Repeat", two <ss-button>s. Stop is the WCAG 1.4.2 mechanism: it is on screen for
 *    as long as speech is on, so it is always there while audio can play.
 *  - when speech is on but this device has no voice for the page's language: one sentence saying so (constraints B-05).
 *    It is not a live region (a screen has at most two, config §10B); the checkbox points to it with aria-describedby.
 * In lean mode, or where the browser cannot speak, the whole element is hidden: there is nothing to turn on.
 *
 * Words come from the copy table (speech.*), redrawn in place when the table changes, so focus and state survive a
 * language switch. Nothing here starts speech by itself: only the checkbox calls `enable()`, and only a press does.
 * The DOM is built once and only updated afterwards, so focus is never lost to a redraw.
 */
import { copyText, onCatalogCopyChange } from './catalog-copy';
import { uniqueId } from './field-parts';

/** The part of the speech controller (output/speech.ts) this element reads and calls. */
export interface SpeakControl {
  readonly state: {
    readonly enabled: boolean;
    /** False in lean mode or without speech synthesis: the element hides. */
    readonly available: boolean;
    /** A device-local voice exists for the page's language. */
    readonly voice: boolean;
  };
  enable(): void;
  disable(): void;
  stop(): void;
  repeat(): void;
  /** Returns the function that stops listening. */
  onChange(listener: () => void): () => void;
}

export class SsSpeakToggle extends HTMLElement {
  readonly #box = document.createElement('input');
  readonly #text = document.createElement('span');
  readonly #actions = document.createElement('div');
  readonly #stop = document.createElement('ss-button');
  readonly #repeat = document.createElement('ss-button');
  readonly #note = document.createElement('p');
  #control: SpeakControl | null = null;
  #stopListening: (() => void) | null = null;
  #stopWatching: (() => void) | null = null;
  #built = false;

  /** The speech controller. Set before or after the element is in the page. Null hides the element. */
  get control(): SpeakControl | null {
    return this.#control;
  }
  set control(next: SpeakControl | null) {
    this.#stopListening?.();
    this.#control = next;
    this.#stopListening = this.isConnected ? (next?.onChange(() => this.#sync()) ?? null) : null;
    this.#sync();
  }

  override focus(options?: FocusOptions): void {
    this.#box.focus(options);
  }

  connectedCallback(): void {
    if (!this.#built) {
      const id = uniqueId('ss-speak-toggle');
      const label = document.createElement('label');
      label.className = 'ss-speak-switch';
      this.#box.type = 'checkbox';
      label.append(this.#box, this.#text);
      this.#actions.className = 'ss-speak-actions';
      this.#actions.append(this.#stop, this.#repeat);
      this.#note.className = 'ss-speak-note';
      this.#note.id = `${id}-note`;
      this.#box.addEventListener('change', (event) => {
        event.stopPropagation();
        if (this.#box.checked) this.#control?.enable();
        else this.#control?.disable();
        this.#sync(); // an `enable()` that is refused leaves the box unchecked
      });
      this.#box.addEventListener('input', (event) => event.stopPropagation());
      this.#stop.addEventListener('click', () => this.#control?.stop());
      this.#repeat.addEventListener('click', () => this.#control?.repeat());
      this.replaceChildren(label, this.#actions, this.#note);
      this.#built = true;
    }
    this.#stopListening?.();
    this.#stopListening = this.#control?.onChange(() => this.#sync()) ?? null;
    this.#stopWatching?.();
    this.#stopWatching = onCatalogCopyChange(() => this.#sync());
    this.#sync();
  }

  disconnectedCallback(): void {
    this.#stopListening?.();
    this.#stopListening = null;
    this.#stopWatching?.();
    this.#stopWatching = null;
  }

  /** Words and state; the elements stay, so focus and the choice are kept. Safe to repeat. */
  #sync(): void {
    if (!this.#built) return;
    const state = this.#control?.state;
    this.#text.textContent = copyText('speech.toggle');
    this.#stop.setAttribute('label', copyText('speech.stop'));
    this.#repeat.setAttribute('label', copyText('speech.repeat'));
    const on = state?.enabled === true;
    const noVoice = state !== undefined && state.enabled && !state.voice;
    this.hidden = state === undefined || !state.available;
    this.#box.checked = on;
    this.#actions.hidden = !on;
    this.#note.hidden = !noVoice;
    this.#note.textContent = noVoice ? copyText('speech.no_voice') : '';
    // VERIFY IN SCREEN READER: the note is read as the box's description when it is focused, and nothing is said when it appears.
    if (noVoice) this.#box.setAttribute('aria-describedby', this.#note.id);
    else this.#box.removeAttribute('aria-describedby');
  }
}

export function defineSsSpeakToggle(): void {
  if (!customElements.get('ss-speak-toggle')) customElements.define('ss-speak-toggle', SsSpeakToggle);
}

declare global {
  interface HTMLElementTagNameMap {
    'ss-speak-toggle': SsSpeakToggle;
  }
}
