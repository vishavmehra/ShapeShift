/**
 * <ss-voice-control> : the opt-in for voice. Shell chrome, not a ScreenPlan node.
 *
 * Off until the visitor taps "Turn on voice" (accessibility.md 8E, 2.5.4). That tap loads voice's own code (the lazy
 * chunk, through `load`, which the page supplies) and asks what this device can do; the microphone stays closed.
 * Talk is a push to talk, one utterance per press: tap Talk, speak, tap Done. A tap is enough: nothing has to be held.
 * Every state is a line of text (voice-view.ts). Light DOM; the buttons are the catalog's `ss-button`.
 *
 * Properties (set by the shell, not attributes): `copy` (the resolved copy lookup) and `load` (see below).
 * `screenChanged()` is called by the shell on every committed screen, so words said about one screen never act on
 * the next. The element has no way to press anything itself: the controller from `load` does it through the intent bus.
 */
import { InputControl } from './input-control';
import type { ControlView } from './control-view';
import { defineSsDialogTalk, type SsDialogTalk } from './ss-dialog-talk';
import { voiceView, type VoicePort, type VoiceUi } from './voice-view';

export class SsVoiceControl extends InputControl {
  protected readonly flag = 'ss.voice';
  /** `() => import('./shapeshift/shapeshift-voice.js').then((m) => m.createVoice(options))`. Rejects when the script cannot be had. */
  load: (() => Promise<VoicePort>) | undefined;

  #port: VoicePort | undefined;
  #stage: 'idle' | 'loading' | 'failed' | 'warn' = 'idle';
  #warned = false;
  #unsubscribe: (() => void) | undefined;

  /**
   * The device reports little memory (shell/ext/voice.ts reads it, device-memory.ts). The first "Turn on voice" then shows a warning and
   * loads nothing; "Turn on anyway" goes on, "Not now" goes back (T-540).
   */
  lowMemory = false;

  /** The voice port once the chunk has loaded (the dialog's Talk shares it). */
  get port(): VoicePort | undefined {
    return this.#port;
  }

  /** Call on every committed screen. */
  screenChanged(): void {
    this.#port?.screenChanged();
  }

  protected view(): ControlView {
    const base: VoiceUi = { status: 'off', progress: undefined, sizeMb: undefined, message: undefined };
    if (this.#port !== undefined) return voiceView(this.#port.state());
    const status = this.#stage === 'loading' ? 'loading' : this.#stage === 'failed' ? 'load-failed' : this.#stage === 'warn' ? 'low-memory' : 'off';
    return voiceView({ ...base, status });
  }

  protected override render(): void {
    super.render();
    this.#offerTalkInDialog();
  }

  // NEW-1: the runtime's confirmation is a modal dialog, so the page behind it (this control) is inert. While voice is on
  // and a dialog is open, put a Talk inside it, once, before its buttons. The dialog removes it when it closes.
  #offerTalkInDialog(): void {
    const dialog = this.ownerDocument.querySelector('ss-dialog-presenter dialog');
    if (this.hidden || this.#port === undefined || this.copy === undefined || dialog === null || this.#port.state().dialogOpen !== true) return;
    if (dialog.querySelector('ss-dialog-talk') !== null) return;
    const talk = this.ownerDocument.createElement('ss-dialog-talk') as SsDialogTalk;
    talk.copy = this.copy;
    dialog.insertBefore(talk, dialog.querySelector('.ss-dialog-actions'));
    talk.port = this.#port;
  }

  protected act(action: string): void {
    switch (action) {
      case 'enable':
        if (this.lowMemory && !this.#warned && this.#port === undefined) {
          this.#stage = 'warn'; // nothing is fetched until the visitor says to go on
          this.render();
          return;
        }
        void this.#enable();
        return;
      case 'proceed':
        this.#warned = true;
        this.#stage = 'idle';
        void this.#enable();
        return;
      case 'dismiss':
        this.#stage = 'idle';
        this.render();
        return;
      case 'install':
        this.#port?.install(); // straight from the click: the browser asks for a user gesture here
        return;
      case 'talk':
        this.#port?.talk();
        return;
      case 'stop':
        this.#port?.stop();
        return;
      case 'off':
        this.#port?.off();
        return;
    }
  }

  async #enable(): Promise<void> {
    if (this.#stage === 'loading' || this.load === undefined) return;
    if (this.#port === undefined) {
      this.#stage = 'loading';
      this.render();
      try {
        this.#port = await this.load();
      } catch {
        this.#stage = 'failed';
        this.render();
        return;
      }
      this.#stage = 'idle';
      this.#unsubscribe = this.#port.subscribe(() => this.render());
    }
    await this.#port.enable();
    this.render();
  }

  override disconnectedCallback(): void {
    super.disconnectedCallback();
    this.#unsubscribe?.();
    this.#unsubscribe = undefined;
    this.#port?.off(); // a control that leaves the page takes the microphone with it
  }
}

export function defineSsVoiceControl(): void {
  defineSsDialogTalk();
  if (!customElements.get('ss-voice-control')) customElements.define('ss-voice-control', SsVoiceControl);
}

declare global {
  interface HTMLElementTagNameMap {
    'ss-voice-control': SsVoiceControl;
  }
}
