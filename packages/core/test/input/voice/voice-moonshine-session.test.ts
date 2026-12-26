// Moonshine in the session's list: the browser's recognizer is unavailable (Safari, Firefox), so the
// session falls through to Moonshine, and a spoken "the second one" presses option 2 through the same
// matcher, ladder and bus as everything else.
import { describe, expect, it } from 'vitest';
import type { OtherIntent } from '../../../src/input/intent-bus';
import { createMoonshineRecognizer } from '../../../src/input/voice/moonshine';
import type { PromptKey } from '../../../src/input/voice/types';
import { createVoiceSession, type VoiceStatus } from '../../../src/input/voice/voice-session';
import { createWebSpeechRecognizer, P0_LANG } from '../../../src/input/voice/web-speech';
import { makeBus } from '../bus-fixtures';
import { fakeSpeech } from './fake-speech';
import { LEX, ROOMS } from './fixtures';
import { until, world } from './moonshine-fixtures';

async function setup(script: readonly number[]) {
  const w = await world({ script });
  const browser = fakeSpeech({ noLocalAttribute: true }); // a browser with no on-device recognizer
  const statuses: VoiceStatus[] = [];
  const prompts: PromptKey[] = [];
  const other: OtherIntent[] = [];
  const { bus, seen } = makeBus({ other: (i) => void other.push(i) });
  const session = createVoiceSession({
    recognizers: [createWebSpeechRecognizer(browser.Ctor, { lang: P0_LANG, alternatives: 1 }), createMoonshineRecognizer(w.config, w.deps)],
    lexicon: LEX,
    bus,
    screen: () => ROOMS,
    dialog: { accept: () => undefined, decline: () => undefined },
    prompt: (key) => void prompts.push(key),
    onStatus: (s) => void statuses.push(s),
  });
  return { w, browser, session, statuses, prompts, other, seen };
}

describe('voice on a browser with no on-device recognizer', () => {
  it('opting in finds Moonshine, which needs its files first; nothing is fetched or opened yet', async () => {
    const s = await setup([6, 8, 9, 2]);
    expect(await s.session.enable()).toBe('needs-install');
    expect(s.w.fetched).toEqual([]);
    expect(s.w.mics).toEqual([]);
    s.session.talk(); // not ready: does nothing
    expect(s.w.mics).toEqual([]);
  });

  it('install, Talk, speak, let go: "the second one" presses option 2 by voice, and the microphone is released', async () => {
    const s = await setup([6, 8, 9, 2]);
    await s.session.enable();
    expect(await s.session.install()).toBe('ready');
    s.session.talk();
    await until(() => expect(s.w.mics).toHaveLength(1));
    const mic = s.w.mics[0];
    mic?.speak(500);
    s.session.endTalk();
    expect(s.session.status()).toBe('transcribing');
    expect(mic?.closed()).toBe(1);
    await until(() => expect(s.seen).toHaveLength(1));
    expect(s.seen).toEqual([{ action: '$flow.choose', values: { room: 'r2' }, via: 'voice' }]);
    expect(s.session.status()).toBe('ready');
  });

  it('a screen change while it is thinking drops the answer and the microphone is already closed', async () => {
    const s = await setup([6, 8, 9, 2]);
    await s.session.enable();
    await s.session.install();
    s.session.talk();
    await until(() => expect(s.w.mics).toHaveLength(1));
    s.w.mics[0]?.speak(500);
    s.session.endTalk();
    s.session.screenChanged();
    await new Promise((r) => setTimeout(r, 50));
    expect(s.seen).toEqual([]);
    expect(s.w.mics[0]?.closed()).toBe(1);
  });

  it('a microphone that is refused ends as "denied"', async () => {
    const w = await world({ openMic: () => Promise.reject(Object.assign(new Error('x'), { name: 'NotAllowedError' })) });
    const { bus } = makeBus();
    const session = createVoiceSession({
      recognizers: [createMoonshineRecognizer(w.config, w.deps)],
      lexicon: LEX,
      bus,
      screen: () => ROOMS,
      dialog: { accept: () => undefined, decline: () => undefined },
      prompt: () => undefined,
      onStatus: () => undefined,
    });
    await session.enable();
    await session.install();
    session.talk();
    await until(() => expect(session.status()).toBe('denied'));
  });

  it('turning voice off frees the model', async () => {
    const s = await setup([2]);
    await s.session.enable();
    await s.session.install();
    s.session.disable();
    expect(s.w.ort.released).toEqual(['encoder', 'decoder']);
    expect(s.session.status()).toBe('off');
  });
});
