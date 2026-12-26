// What the voice control shows for each state of voice (accessibility.md 8E: every status is text, never colour or sound
// alone; the consent sentence is always on the page). Pure. The keys are the `input.voice.*` copy keys.
import { PROGRESS_STEP_PERCENT } from '../../config/thresholds';
import type { VoiceStatus } from '../voice/voice-session';
import type { ControlButton, ControlView, CopyRef } from './control-view';

/** What the control can be before voice's own code has loaded, or if it never does. `low-memory`: the warning, shown BEFORE anything loads (T-540). */
export type VoiceUiStatus = VoiceStatus | 'loading' | 'load-failed' | 'low-memory';

export interface VoiceUi {
  readonly status: VoiceUiStatus;
  /** 0 to 1 while the language files download. */
  readonly progress: number | undefined;
  /** The download in whole megabytes, once known. */
  readonly sizeMb: number | undefined;
  /** What the matcher just said ("Did you mean ...?") or that a download failed; replaces the status line until the next Talk. */
  readonly message: CopyRef | undefined;
}

/** The part of voice's code the element needs. The controller in voice/ (lazy chunk) implements it. */
export interface VoicePort {
  /** `dialogOpen`: the runtime's confirmation is on screen, so voice offers Talk inside it (the page behind a modal dialog is inert). */
  state(): Omit<VoiceUi, 'status'> & { readonly status: VoiceStatus; readonly dialogOpen?: boolean };
  subscribe(onChange: () => void): () => void;
  enable(): Promise<void>;
  /** The visitor's click: it must reach the recognizer in the same turn (the browser wants a user gesture). */
  install(): void;
  /** Talk when ready; done when listening. */
  talk(): void;
  /** Stop listening and drop what was heard. */
  stop(): void;
  off(): void;
  /** The shown screen changed: a half-heard utterance is dropped. */
  screenChanged(): void;
}

const key = (name: string): string => `input.voice.status.${name}`;
const STATUS: Readonly<Record<VoiceUiStatus, string>> = {
  off: key('off'),
  loading: key('checking'),
  checking: key('checking'),
  unavailable: key('unavailable'),
  'load-failed': key('unavailable'),
  'low-memory': key('low_memory'),
  'needs-install': key('needs_install'),
  installing: key('installing'),
  ready: key('ready'),
  listening: key('listening'),
  transcribing: key('working'),
  denied: key('denied'),
  'no-mic': key('no_mic'),
};

const button = (action: string, label: string, busy = false): ControlButton => ({ action, label: `input.voice.action.${label}`, ...(busy ? { busy } : {}) });
const OFF = button('off', 'off');

/** The status line: the one for the state, and while downloading, the percent in steps (text as well as the bar, T-457). */
const statusOf = (ui: VoiceUi): CopyRef =>
  ui.status === 'installing' ? { key: key('installing_percent'), values: { percent: percentStep(ui.progress) } } : { key: STATUS[ui.status] };

function buttons(status: VoiceUiStatus): readonly ControlButton[] {
  switch (status) {
    case 'loading':
    case 'checking':
      return [button('enable', 'enable', true)];
    case 'low-memory':
      return [button('proceed', 'proceed'), button('dismiss', 'later')];
    case 'needs-install':
      return [button('install', 'install'), OFF];
    case 'installing':
      return [button('install', 'install', true), OFF];
    case 'ready':
      return [button('talk', 'talk'), OFF];
    case 'listening':
      return [button('talk', 'done'), button('stop', 'stop')];
    case 'transcribing':
      return [button('talk', 'talk', true), OFF];
    default: // off, unavailable, load-failed, denied, no-mic: the way back in is the same button
      return [button('enable', 'enable')];
  }
}

/** The download's percent, rounded down to a step (performance.md 9.3): the text then changes four times, not on every tick. */
export function percentStep(progress: number | undefined): number {
  const done = Math.min(1, Math.max(0, Number.isFinite(progress) ? (progress as number) : 0));
  return Math.min(100, Math.floor((done * 100) / PROGRESS_STEP_PERCENT) * PROGRESS_STEP_PERCENT);
}

export function voiceView(ui: VoiceUi): ControlView {
  const lines: CopyRef[] = [{ key: 'input.voice.consent' }];
  const sizing = ui.status === 'needs-install' || ui.status === 'installing';
  if (sizing && ui.sizeMb !== undefined) lines.push({ key: 'input.voice.install.size', values: { size: ui.sizeMb } });
  return {
    lines,
    status: ui.message !== undefined && (ui.status === 'ready' || ui.status === 'needs-install') ? ui.message : statusOf(ui),
    ...(ui.status === 'off' ? { resting: true } : {}),
    progress: ui.status === 'installing' ? (ui.progress ?? 0) : undefined,
    buttons: buttons(ui.status),
  };
}
