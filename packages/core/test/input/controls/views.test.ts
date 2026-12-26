// What each control shows for each state: the keys exist in the copy table, the buttons are right for the state, the
// size and the progress appear only when they mean something, and the head's status keys equal head/copy.ts (which this
// file's module repeats because head/ may not be in the main bundle).
import { describe, expect, it } from 'vitest';
import type { ControlView } from '../../../src/input/controls/control-view';
import { HEAD_STATUS_KEY, headView, type HeadPhase } from '../../../src/input/controls/head-view';
import { dialogTalkView } from '../../../src/input/controls/dialog-talk-view';
import { voiceView, type VoiceUiStatus } from '../../../src/input/controls/voice-view';
import { STATUS_KEY } from '../../../src/input/head/copy';
import type { HeadStatus } from '../../../src/input/head/types';
import { copy, keyExists } from './copy-fixture';

const keysOf = (v: ControlView): string[] => [...v.lines.map((l) => l.key), ...(v.status === undefined ? [] : [v.status.key]), ...v.buttons.map((b) => b.label)];
const actions = (v: ControlView): string[] => v.buttons.map((b) => b.action);

const VOICE: VoiceUiStatus[] = ['off', 'loading', 'load-failed', 'checking', 'unavailable', 'needs-install', 'installing', 'ready', 'listening', 'transcribing', 'denied', 'no-mic', 'low-memory'];
const ui = (status: VoiceUiStatus, more: Partial<Parameters<typeof voiceView>[0]> = {}) => voiceView({ status, progress: undefined, sizeMb: undefined, message: undefined, ...more });

describe('voice control', () => {
  it.each(VOICE)('%s: every key it shows is in the copy table, and every line resolves', (status) => {
    const v = ui(status, { sizeMb: 46, progress: 0.5 });
    for (const key of keysOf(v)) expect(keyExists(key), key).toBe(true);
    for (const l of v.lines) expect(copy(l.key, l.values), l.key).not.toBe('');
  });

  it('the consent sentence is always there', () => {
    for (const status of VOICE) expect(ui(status).lines[0]?.key).toBe('input.voice.consent');
  });

  it('only the resting state is marked resting: it is plain text until a button is pressed, every other status is news', () => {
    for (const status of VOICE) expect(ui(status).resting === true, status).toBe(status === 'off');
  });

  it('off, and every way back in, has the one enable button (focus always has a home)', () => {
    for (const status of ['off', 'load-failed', 'unavailable', 'denied', 'no-mic'] as const) expect(actions(ui(status))).toEqual(['enable']);
    expect(ui('loading').buttons).toEqual([{ action: 'enable', label: 'input.voice.action.enable', busy: true }]);
  });

  it('the microphone only ever follows a Talk button, which exists only when ready', () => {
    expect(actions(ui('ready'))).toEqual(['talk', 'off']);
    expect(ui('listening').buttons.map((b) => b.label)).toEqual(['input.voice.action.done', 'input.voice.action.stop']);
    for (const status of VOICE.filter((s) => s !== 'ready' && s !== 'listening')) {
      expect(ui(status).buttons.filter((b) => b.action === 'talk' && b.busy !== true), status).toEqual([]);
    }
  });

  it('the size line and the bar show only while a download is on offer or running', () => {
    expect(ui('needs-install', { sizeMb: 46 }).lines.map((l) => l.key)).toEqual(['input.voice.consent', 'input.voice.install.size']);
    expect(copy('input.voice.install.size', { size: 46 })).toBe('The download is about 46 MB.');
    expect(ui('needs-install').lines).toHaveLength(1); // size unknown: no line rather than a wrong one
    expect(ui('ready', { sizeMb: 46 }).lines).toHaveLength(1);
    expect(ui('installing', { progress: 0.25 }).progress).toBe(0.25);
    expect(ui('installing').progress).toBe(0);
    expect(ui('ready', { progress: 0.25 }).progress).toBeUndefined();
  });

  it('a message replaces the status line only while voice is ready (or waiting for its download); other states keep theirs', () => {
    const message = { key: 'input.voice.ask', values: { option: 'Garden room' } };
    expect(ui('ready', { message }).status).toEqual(message);
    expect(copy(message.key, message.values)).toBe('Did you mean Garden room?');
    expect(ui('listening', { message }).status?.key).toBe('input.voice.status.listening');
  });

  it('a failed download is said on the download state too, and the download button is still there', () => {
    const message = { key: 'input.voice.install.failed' };
    const view = ui('needs-install', { message, sizeMb: 46 });
    expect(view.status).toEqual(message);
    expect(view.buttons.map((b) => b.action)).toEqual(['install', 'off']);
    expect(copy(message.key)).toMatch(/did not download.*Nothing was installed/);
  });
});

const HEAD: HeadStatus[] = ['off', 'loading', 'calibrating', 'tracking', 'lost', 'paused', 'denied', 'unavailable'];
const PHASES: HeadPhase[] = ['idle', 'memory', 'fetching', 'consent', 'failed', 'on'];
const head = (phase: HeadPhase, status: HeadStatus = 'off', sizeMb: number | undefined = undefined) => headView({ phase, status, sizeMb });

describe('head pointer control', () => {
  it('its status keys are the head pointer own (head/copy.ts)', () => {
    expect(HEAD_STATUS_KEY).toEqual(Object.fromEntries(Object.entries(STATUS_KEY).map(([k, v]) => [k, v ?? undefined])));
  });

  it.each(PHASES.flatMap((p) => HEAD.map((s) => [p, s] as const)))('%s / %s: every key is in the copy table', (phase, status) => {
    for (const key of keysOf(head(phase, status, 17))) expect(keyExists(key), key).toBe(true);
  });

  it('nothing is fetched beyond the small script on the first tap, and the camera needs the second', () => {
    expect(actions(head('idle'))).toEqual(['open']);
    expect(head('fetching').buttons[0]?.busy).toBe(true);
    expect(actions(head('consent', 'off', 17))).toEqual(['begin', 'cancel']);
    expect(head('consent', 'off', 17).lines.map((l) => l.key)).toEqual(['input.head.prompt', 'input.head.download']);
    expect(copy('input.head.download', { size: 17 })).toBe('This needs a one-time download of about 17 MB. It runs on your device.');
    // before the camera question, "begin" is the only way on; while it runs there is only "turn off"
    expect(actions(head('on', 'loading'))).toEqual(['stop']);
    expect(actions(head('on', 'calibrating'))).toEqual(['stop']);
  });

  it('once tracking: pause, set the centre again and turn off; paused: resume and turn off; denied: try again or not now', () => {
    expect(actions(head('on', 'tracking'))).toEqual(['pause', 'recalibrate', 'stop']);
    expect(actions(head('on', 'lost'))).toEqual(['pause', 'recalibrate', 'stop']);
    expect(actions(head('on', 'paused'))).toEqual(['resume', 'stop']);
    expect(actions(head('on', 'denied'))).toEqual(['begin', 'cancel']);
    expect(actions(head('on', 'unavailable'))).toEqual(['stop']);
  });

  it('idle has no status line at all, so its live region stays empty on a new screen (F11)', () => {
    expect(head('idle').status).toBeUndefined();
    expect(head('consent').status).toBeUndefined();
  });

  it('there is always a way to turn it off once it has started anything', () => {
    for (const status of HEAD.filter((s) => s !== 'off')) expect(actions(head('on', status)).some((a) => a === 'stop' || a === 'cancel'), status).toBe(true);
  });

  it('the status line says what is happening in each state', () => {
    expect(head('on', 'calibrating').status?.key).toBe('input.head.calibrate');
    expect(head('fetching').status?.key).toBe('input.head.loading');
    expect(head('failed').status?.key).toBe('input.head.unavailable');
    expect(head('idle').status).toBeUndefined();
  });
});

describe('Talk inside the confirmation dialog', () => {
  const dialogUi = (status: VoiceUiStatus, more: Partial<Parameters<typeof voiceView>[0]> = {}) => dialogTalkView({ status, progress: undefined, sizeMb: undefined, message: undefined, ...more });

  it('shows only Talk or Done and the one status line, and only while voice can listen', () => {
    expect(actions(dialogUi('ready') as ControlView)).toEqual(['talk']);
    expect(actions(dialogUi('listening') as ControlView)).toEqual(['talk']);
    expect(dialogUi('listening')?.buttons.map((b) => b.label)).toEqual(['input.voice.action.done']);
    expect(dialogUi('transcribing')?.buttons[0]?.busy).toBe(true);
    for (const status of VOICE.filter((s) => !['ready', 'listening', 'transcribing'].includes(s))) expect(dialogUi(status), status).toBeUndefined();
  });

  it('carries no consent sentence, no size and no progress (they are on the page), and the confirm phrase as its status', () => {
    const message = { key: 'input.voice.confirm.prompt', values: { accept: 'Yes, book it' } };
    const view = dialogUi('ready', { message }) as ControlView;
    expect(view.lines).toEqual([]);
    expect(view.progress).toBeUndefined();
    expect(view.status).toEqual(message);
    expect(copy(message.key, message.values)).toBe('To confirm, say: Yes, book it. To stop, say: no.');
    for (const key of keysOf(view)) expect(keyExists(key), key).toBe(true);
  });
});
