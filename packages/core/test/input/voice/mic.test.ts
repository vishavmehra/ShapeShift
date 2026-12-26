// The microphone wrapper with fake browser objects: it opens only when asked, hands over copies,
// and on close stops every track so the browser's recording light goes out.
import { describe, expect, it } from 'vitest';
import { micError, openMicrophone, type AudioContextLike, type MicEnv, type MicStreamLike, type ProcessorLike } from '../../../src/input/voice/mic';

function fakeEnv(o: { denied?: string; graphThrows?: boolean } = {}) {
  const log: string[] = [];
  const tracks = [{ stop: () => void log.push('track-stop') }, { stop: () => void log.push('track-stop') }];
  const stream: MicStreamLike = { getTracks: () => tracks };
  const buffer = Float32Array.of(0.1, 0.2, 0.3);
  const processor: ProcessorLike = { onaudioprocess: null, connect: () => void log.push('proc-connect'), disconnect: () => void log.push('proc-disconnect') };
  const context: AudioContextLike = {
    sampleRate: 44100,
    destination: {},
    createMediaStreamSource: () => ({ connect: () => void log.push('src-connect'), disconnect: () => void log.push('src-disconnect') }),
    createScriptProcessor: (frames) => {
      log.push(`processor:${frames}`);
      if (o.graphThrows === true) throw new Error('no processor');
      return processor;
    },
    resume: () => Promise.resolve(),
    close: () => {
      log.push('context-close');
      return Promise.resolve();
    },
  };
  let asked = 0;
  const env: MicEnv = {
    mediaDevices: {
      getUserMedia: () => {
        asked += 1;
        if (o.denied !== undefined) return Promise.reject(Object.assign(new Error('x'), { name: o.denied }));
        return Promise.resolve(stream);
      },
    },
    createContext: () => context,
  };
  return { env, log, processor, buffer, asked: () => asked };
}

describe('openMicrophone', () => {
  it('asks for one channel and builds the graph with the given buffer size', async () => {
    const f = fakeEnv();
    const mic = await openMicrophone(f.env, 4096);
    expect(f.log).toContain('processor:4096');
    expect(mic.sampleRate).toBe(44100);
  });

  it('hands over a copy of each buffer (the browser reuses its own)', async () => {
    const f = fakeEnv();
    const mic = await openMicrophone(f.env, 4096);
    const got: Float32Array[] = [];
    mic.onSamples((c) => void got.push(c));
    f.processor.onaudioprocess?.({ inputBuffer: { getChannelData: () => f.buffer } });
    f.buffer[0] = 9; // the browser overwrites its buffer
    expect(Array.from(got[0] ?? [])).toEqual([Math.fround(0.1), Math.fround(0.2), Math.fround(0.3)]);
  });

  it('close() stops every track, tears the graph down and closes the context, once', async () => {
    const f = fakeEnv();
    const mic = await openMicrophone(f.env, 4096);
    mic.close();
    mic.close();
    expect(f.log.filter((l) => l === 'track-stop')).toHaveLength(2);
    expect(f.log).toContain('context-close');
    expect(f.log.filter((l) => l === 'context-close')).toHaveLength(1);
    expect(f.processor.onaudioprocess).toBeNull();
  });

  it('after close() a late buffer goes nowhere', async () => {
    const f = fakeEnv();
    const mic = await openMicrophone(f.env, 4096);
    const got: Float32Array[] = [];
    mic.onSamples((c) => void got.push(c));
    mic.close();
    f.processor.onaudioprocess?.({ inputBuffer: { getChannelData: () => f.buffer } });
    expect(got).toEqual([]);
  });

  it('a graph that cannot be built still releases the microphone', async () => {
    const f = fakeEnv({ graphThrows: true });
    await expect(openMicrophone(f.env, 4096)).rejects.toThrow('no processor');
    expect(f.log.filter((l) => l === 'track-stop')).toHaveLength(2);
  });

  it('a refused microphone rejects with the browser error and nothing is built', async () => {
    const f = fakeEnv({ denied: 'NotAllowedError' });
    await expect(openMicrophone(f.env, 4096)).rejects.toMatchObject({ name: 'NotAllowedError' });
    expect(f.log).toEqual([]);
  });
});

describe('micError', () => {
  it.each([
    ['NotAllowedError', 'denied'],
    ['PermissionDeniedError', 'denied'],
    ['SecurityError', 'denied'],
    ['NotFoundError', 'no-mic'],
    ['OverconstrainedError', 'no-mic'],
    ['NotReadableError', 'failed'],
    ['AbortError', 'failed'],
  ] as const)('%s is %s', (name, typed) => expect(micError(Object.assign(new Error('x'), { name }))).toBe(typed));

  it.each([undefined, null, 'oops', 42, {}])('%j is "failed"', (e) => expect(micError(e)).toBe('failed'));
});
