// The Moonshine recognizer with a scripted ORT, a fetch that records every URL and a microphone the
// test feeds by hand. What matters: nothing loads or opens until asked, unverified weights are never
// run, the microphone is always released, a late result is dropped, and no network call is made.
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { MicSession } from '../../../src/input/voice/mic';
import { createMoonshineRecognizer } from '../../../src/input/voice/moonshine';
import type { Heard, Recognizer, VoiceError } from '../../../src/input/voice/recognizer';
import { fakeMic, until, world, type World } from './moonshine-fixtures';

function make(w: World) {
  const rec: Recognizer = createMoonshineRecognizer(w.config, w.deps);
  const heard: Heard[] = [];
  const errors: VoiceError[] = [];
  let ended = 0;
  rec.onResult((h) => void heard.push(h));
  rec.onError((e) => void errors.push(e));
  rec.onEnd(() => void (ended += 1));
  /** The mic that start() opened, once it has opened. */
  const mic = async () => {
    await until(() => expect(w.mics.length).toBeGreaterThan(0));
    return w.mics[w.mics.length - 1] as ReturnType<typeof fakeMic>;
  };
  return { rec, heard, errors, ended: () => ended, mic };
}

const settled = (m: ReturnType<typeof make>) => until(() => expect(m.heard.length + m.errors.length).toBeGreaterThan(0));

describe('nothing happens until asked', () => {
  it('building it and asking what it can do loads nothing, fetches nothing, opens nothing', async () => {
    const w = await world();
    const m = make(w);
    expect(await m.rec.availability()).toBe('downloadable');
    expect(w.fetched).toEqual([]);
    expect(w.loadOrtCalls()).toBe(0);
    expect(w.mics).toEqual([]);
  });

  it('a browser that cannot capture audio or run WebAssembly is unavailable, and Talk opens nothing', async () => {
    const w = await world({ supported: false });
    const m = make(w);
    expect(await m.rec.availability()).toBe('unavailable');
    m.rec.start();
    expect(m.errors).toEqual(['unavailable']);
    expect(w.mics).toEqual([]);
    expect(w.fetched).toEqual([]);
    expect(await m.rec.install()).toBe(false);
  });

  it('a manifest that points off this origin is unavailable and is never fetched', async () => {
    const w = await world();
    const bad = JSON.parse(JSON.stringify(w.config.manifest)) as { files: { encoder: { url: string } } };
    bad.files.encoder.url = 'https://cdn.example/enc.onnx';
    const m = make({ ...w, config: { ...w.config, manifest: bad } });
    expect(await m.rec.availability()).toBe('unavailable');
    expect(await m.rec.install()).toBe(false);
    expect(w.fetched).toEqual([]);
  });
});

describe('install', () => {
  it('fetches only the three pinned files, then it is available; asking again fetches nothing more', async () => {
    const w = await world();
    const m = make(w);
    expect(await m.rec.install()).toBe(true);
    expect(await m.rec.availability()).toBe('available');
    expect(await m.rec.install()).toBe(true);
    expect(w.fetched).toEqual(['/models/enc.onnx', '/models/dec.onnx', '/models/tok.json']);
    expect(w.mics).toEqual([]); // installing never touches the microphone
  });

  it('while it is loading the answer is "downloading"', async () => {
    const w = await world();
    const m = make(w);
    const done = m.rec.install();
    expect(await m.rec.availability()).toBe('downloading');
    await done;
  });

  it('a hash mismatch makes voice unavailable for good, and the runtime is never loaded', async () => {
    const w = await world({ corrupt: 'decoder' });
    const m = make(w);
    expect(await m.rec.install()).toBe(false);
    expect(await m.rec.availability()).toBe('unavailable');
    expect(w.loadOrtCalls()).toBe(0);
    expect(w.ort.created).toEqual([]);
    m.rec.start(); // and Talk does not even open the microphone
    expect(m.errors).toEqual(['unavailable']);
    expect(w.mics).toEqual([]);
  });

  // models.md section 6: a mismatch disables the feature AND is logged as ss.fallback{tier:"model-integrity"}. The recognizer only says
  // "refused", once, with no argument: nothing about the file can reach the log from here (R6).
  it('a hash mismatch is reported to the page once, with nothing about the file, however often voice is asked again', async () => {
    const w = await world({ corrupt: 'decoder' });
    const refused: unknown[][] = [];
    const rec = createMoonshineRecognizer(w.config, { ...w.deps, onRefused: (...args) => void refused.push(args) });
    expect(await rec.install()).toBe(false);
    expect(await rec.install()).toBe(false);
    rec.start();
    expect(refused).toEqual([[]]);
  });

  it('a failed download is not a refusal, and an observer that throws changes nothing', async () => {
    const down = await world({ fetchFails: true });
    const refused: unknown[] = [];
    const first = createMoonshineRecognizer(down.config, { ...down.deps, onRefused: () => void refused.push(1) });
    expect(await first.install()).toBe(false);
    expect(refused).toEqual([]);
    const bad = await world({ corrupt: 'encoder' });
    const second = createMoonshineRecognizer(bad.config, { ...bad.deps, onRefused: () => { throw new Error('observer'); } });
    expect(await second.install()).toBe(false);
    expect(await second.availability()).toBe('unavailable');
  });

  it('a failed download is not final: it can be tried again', async () => {
    const w = await world({ fetchFails: true });
    const m = make(w);
    expect(await m.rec.install()).toBe(false);
    expect(await m.rec.availability()).toBe('downloadable');
  });
});

describe('one utterance', () => {
  it('Talk, speak, release: the best transcript arrives once, with no alternatives, then it ends', async () => {
    const w = await world();
    const m = make(w);
    await m.rec.install();
    m.rec.start();
    const mic = await m.mic();
    mic.speak(500);
    m.rec.finish();
    await settled(m);
    expect(m.heard).toEqual([{ transcript: 'open the door', confidence: 0, alternatives: [] }]);
    expect(m.errors).toEqual([]);
    expect(m.ended()).toBe(1);
    expect(mic.closed()).toBe(1);
  });

  it('the audio reaches the model at 16 kHz mono, whatever the microphone rate was', async () => {
    const w = await world();
    const m = make(w);
    m.rec.start();
    const mic = await m.mic();
    mic.speak(500); // 24000 samples at 48 kHz
    m.rec.finish();
    await settled(m);
    expect(w.ort.encoderFeeds[0]?.['input_values']?.dims).toEqual([1, 8000]);
  });

  it('Talk alone loads the files lazily: the visitor opted in and pressed it', async () => {
    const w = await world();
    const m = make(w);
    m.rec.start();
    await until(() => expect(w.fetched).toHaveLength(3));
    expect(w.fetched).toEqual(['/models/enc.onnx', '/models/dec.onnx', '/models/tok.json']);
    (await m.mic()).speak(300);
    m.rec.finish();
    await settled(m);
    expect(m.heard).toHaveLength(1);
  });

  it('the microphone is closed before the model starts to think', async () => {
    const w = await world();
    const m = make(w);
    await m.rec.install();
    m.rec.start();
    const mic = await m.mic();
    mic.speak(300);
    m.rec.finish();
    expect(mic.closed()).toBe(1); // synchronously, not after the words came back
    await settled(m);
  });

  it('the length cap ends the recording by itself, and later buffers are ignored', async () => {
    const w = await world();
    const m = make(w);
    await m.rec.install();
    m.rec.start();
    const mic = await m.mic();
    for (let i = 0; i < 20; i++) mic.speak(100); // two seconds; the cap is one
    await settled(m);
    expect(mic.closed()).toBe(1);
    expect(w.ort.encoderFeeds[0]?.['input_values']?.dims).toEqual([1, 16000]); // exactly the cap
  });

  it('one buffer that overshoots the cap is cut to the cap before the model sees it', async () => {
    const w = await world();
    const m = make(w);
    await m.rec.install();
    m.rec.start();
    const mic = await m.mic();
    mic.speak(1500); // one big buffer; the cap is one second
    await settled(m);
    expect(w.ort.encoderFeeds[0]?.['input_values']?.dims).toEqual([1, 16000]);
  });

  it('a second Talk closes the first microphone first', async () => {
    const w = await world();
    const m = make(w);
    m.rec.start();
    const first = await m.mic();
    m.rec.start();
    await until(() => expect(w.mics).toHaveLength(2));
    expect(first.closed()).toBe(1);
    m.rec.stop();
  });
});

describe('nothing to transcribe', () => {
  it.each([
    ['silence', 500, false],
    ['a click', 50, true],
  ])('%s is "no-speech" and the model is not run', async (_what, ms, loud) => {
    const w = await world();
    const m = make(w);
    await m.rec.install();
    m.rec.start();
    const mic = await m.mic();
    mic.speak(ms, loud);
    m.rec.finish();
    await settled(m);
    expect(m.errors).toEqual(['no-speech']);
    expect(m.heard).toEqual([]);
    expect(w.ort.decoderFeeds).toEqual([]);
    expect(mic.closed()).toBe(1);
  });
});

describe('the microphone is always released', () => {
  it('stop() closes it and drops everything, including a result already being worked out', async () => {
    const w = await world();
    const m = make(w);
    await m.rec.install();
    m.rec.start();
    const mic = await m.mic();
    mic.speak(500);
    m.rec.finish();
    m.rec.stop(); // before the words come back
    await new Promise((r) => setTimeout(r, 50));
    expect([m.heard, m.errors, m.ended()]).toEqual([[], [], 0]);
    expect(mic.closed()).toBe(1);
  });

  it('a result that comes back after stop() is dropped, even when the model was already running', async () => {
    let open!: () => void;
    const gate = new Promise<void>((r) => void (open = r));
    const w = await world({ gate });
    const m = make(w);
    await m.rec.install();
    m.rec.start();
    const mic = await m.mic();
    mic.speak(500);
    m.rec.finish();
    await until(() => expect(w.ort.decoderFeeds).toHaveLength(1)); // the decoder is mid-run
    m.rec.stop();
    open();
    await new Promise((r) => setTimeout(r, 50));
    expect([m.heard, m.errors, m.ended()]).toEqual([[], [], 0]);
  });

  it('stop() while the browser is still asking for the microphone closes it the moment it opens', async () => {
    const w = await world();
    let open!: (m: MicSession) => void;
    const late = fakeMic();
    const m = make({ ...w, deps: { ...w.deps, openMic: () => new Promise<MicSession>((r) => void (open = r)) } });
    m.rec.start();
    m.rec.stop();
    open(late.mic);
    await until(() => expect(late.closed()).toBe(1));
    late.speak(500);
    expect([m.heard, m.errors]).toEqual([[], []]);
  });

  it('Talk released before the microphone finished opening ends it as soon as it opens', async () => {
    const w = await world();
    let open!: (m: MicSession) => void;
    const late = fakeMic();
    const m = make({ ...w, deps: { ...w.deps, openMic: () => new Promise<MicSession>((r) => void (open = r)) } });
    m.rec.start();
    m.rec.finish();
    open(late.mic);
    await settled(m);
    expect(late.closed()).toBe(1);
    expect(m.errors).toEqual(['no-speech']);
  });

  it('a decoder that throws still releases it, and says "failed"', async () => {
    const w = await world({ decoderThrows: true });
    const m = make(w);
    await m.rec.install();
    m.rec.start();
    const mic = await m.mic();
    mic.speak(500);
    m.rec.finish();
    await settled(m);
    expect(m.errors).toEqual(['failed']);
    expect(mic.closed()).toBe(1);
  });

  it('stop() when nothing is running is harmless', async () => {
    const m = make(await world());
    m.rec.stop();
    m.rec.stop();
    expect([m.heard, m.errors]).toEqual([[], []]);
  });
});

describe('microphone errors become typed states', () => {
  it.each([
    ['NotAllowedError', 'denied'],
    ['NotFoundError', 'no-mic'],
    ['NotReadableError', 'failed'],
  ] as const)('%s is %s', async (name, typed) => {
    const w = await world({ openMic: () => Promise.reject(Object.assign(new Error('x'), { name })) });
    const m = make(w);
    m.rec.start();
    await settled(m);
    expect(m.errors).toEqual([typed]);
  });

  it('an openMic that throws at once is "failed"', async () => {
    const w = await world({ openMic: () => { throw new Error('boom'); } });
    const m = make(w);
    m.rec.start();
    expect(m.errors).toEqual(['failed']);
  });

  it('a result for a run that was replaced is not delivered', async () => {
    const w = await world();
    const m = make(w);
    await m.rec.install();
    m.rec.start();
    const first = await m.mic();
    first.speak(500);
    m.rec.finish();
    m.rec.start(); // a new Talk replaces the old run before its words came back
    await new Promise((r) => setTimeout(r, 50));
    expect(m.heard).toEqual([]);
    m.rec.stop();
  });
});

describe('unload', () => {
  it('frees the model and goes back to needing a download', async () => {
    const w = await world();
    const m = make(w);
    await m.rec.install();
    m.rec.unload?.();
    expect(w.ort.released).toEqual(['encoder', 'decoder']);
    expect(await m.rec.availability()).toBe('downloadable');
  });

  it('a load that finishes after unload is thrown away', async () => {
    const w = await world();
    let release!: () => void;
    const gate = new Promise<void>((r) => void (release = r));
    const m = make({ ...w, deps: { ...w.deps, fetchBytes: async (u) => (await gate, w.deps.fetchBytes(u)) } });
    const pending = m.rec.install();
    m.rec.unload?.();
    release();
    expect(await pending).toBe(false);
    expect(await m.rec.availability()).toBe('downloadable');
    expect(w.ort.released).toEqual(['encoder', 'decoder']); // built, then freed at once
  });
});

describe('no network API is touched', () => {
  const names = ['fetch', 'XMLHttpRequest', 'WebSocket', 'EventSource'] as const;
  afterEach(() => vi.unstubAllGlobals());

  it('a whole session (install, Talk, words, stop, unload) calls none of them; only the injected same-origin GET runs', async () => {
    const spies = names.map((n) => vi.fn(() => { throw new Error(`${n} must not be used`); }));
    names.forEach((n, i) => vi.stubGlobal(n, spies[i]));
    const beacon = vi.fn();
    vi.stubGlobal('navigator', { sendBeacon: beacon });
    const w = await world();
    const m = make(w);
    await m.rec.install();
    m.rec.start();
    (await m.mic()).speak(400);
    m.rec.finish();
    await settled(m);
    m.rec.stop();
    m.rec.unload?.();
    for (const s of spies) expect(s).not.toHaveBeenCalled();
    expect(beacon).not.toHaveBeenCalled();
    expect(w.fetched).toHaveLength(3);
    for (const url of w.fetched) expect(new URL(url, 'https://hotel.example').origin).toBe('https://hotel.example');
  });
});
