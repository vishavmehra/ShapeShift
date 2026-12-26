// What Talk shows inside the runtime's confirmation dialog (NEW-1). The dialog is modal, so the page behind it, the
// voice control's own Talk button included, cannot be reached; voice offers a second Talk inside the dialog instead.
// One utterance per press, as everywhere: this only shows the same Talk and Done buttons and the one status line
// (which carries the phrase that confirms). Pure. `undefined` means voice cannot be used here: show nothing.
import type { ControlView } from './control-view';
import { voiceView, type VoiceUi } from './voice-view';

export function dialogTalkView(ui: VoiceUi): ControlView | undefined {
  if (ui.status !== 'ready' && ui.status !== 'listening' && ui.status !== 'transcribing') return undefined;
  const whole = voiceView(ui);
  return { lines: [], status: whole.status, progress: undefined, buttons: whole.buttons.filter((b) => b.action === 'talk') };
}
