/**
 * <ss-dialog-talk> : Talk and Done inside the runtime's confirmation dialog (NEW-1). Shell chrome, not a ScreenPlan node.
 *
 * The confirmation is a modal <dialog>, so the page behind it is inert and the page's own Talk cannot be pressed. The
 * voice control puts this element inside the open dialog (between its text and its two buttons) while voice is on.
 * One utterance per press: Talk opens the microphone for one utterance, Done ends it; nothing re-arms by itself.
 * It shows nothing unless voice is ready, listening or working, and it never answers the dialog itself: the confirm
 * ladder does, and only for the dialog's own accept label or the phrase "confirm", said whole (ladder.ts). Light DOM.
 *
 * Properties (set by the voice control, not attributes): `copy` and `port` (the same `VoicePort` as the page control).
 */
import type { ControlView } from './control-view';
import { dialogTalkView } from './dialog-talk-view';
import { InputControl } from './input-control';
import type { VoicePort } from './voice-view';

const NOTHING: ControlView = { lines: [], status: undefined, progress: undefined, buttons: [] };

export class SsDialogTalk extends InputControl {
  protected readonly flag = 'ss.voice';
  #port: Pick<VoicePort, 'state' | 'subscribe' | 'talk'> | undefined;
  #unsubscribe: (() => void) | undefined;

  get port(): Pick<VoicePort, 'state' | 'subscribe' | 'talk'> | undefined {
    return this.#port;
  }
  set port(port: Pick<VoicePort, 'state' | 'subscribe' | 'talk'> | undefined) {
    this.#unsubscribe?.();
    this.#port = port;
    this.#unsubscribe = this.isConnected ? port?.subscribe(() => this.render()) : undefined;
    this.render();
  }

  protected view(): ControlView {
    const state = this.#port?.state();
    return (state === undefined ? undefined : dialogTalkView(state)) ?? NOTHING;
  }

  protected act(action: string): void {
    if (action === 'talk') this.#port?.talk();
  }

  protected override render(): void {
    super.render();
    if (!this.hidden) this.hidden = this.view().buttons.length === 0;
  }

  override connectedCallback(): void {
    super.connectedCallback();
    this.#unsubscribe ??= this.#port?.subscribe(() => this.render());
  }

  override disconnectedCallback(): void {
    super.disconnectedCallback();
    this.#unsubscribe?.();
    this.#unsubscribe = undefined;
  }
}

export function defineSsDialogTalk(): void {
  if (!customElements.get('ss-dialog-talk')) customElements.define('ss-dialog-talk', SsDialogTalk);
}

declare global {
  interface HTMLElementTagNameMap {
    'ss-dialog-talk': SsDialogTalk;
  }
}
