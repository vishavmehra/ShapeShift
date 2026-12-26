// A pretend world for the Moonshine tests: three pinned files with real SHA-256s, an ORT whose two
// sessions follow a script, a microphone the test feeds by hand, and a fetch that records every URL.
// Nothing here is a model: the "decoder" says whatever token the script says next.
import { vi } from 'vitest';
import type { MicSession } from '../../../src/input/voice/mic';
import type { LocalMoonshineDeps, MoonshineConfig, MoonshineLimits } from '../../../src/input/voice/moonshine';
import type { OrtLike, OrtSessionLike, OrtTensorLike } from '../../../src/input/voice/moonshine-model';

export const ORIGIN = 'https://hotel.example';
export const LIMITS: MoonshineLimits = { maxUtteranceMs: 1000, minUtteranceMs: 100, maxTokensPerSec: 6, silenceRms: 0.01 };
export const RATE = 16000;
const SOS = 1;
const EOS = 2;

const enc = new TextEncoder();
export const TOKENIZER_JSON = JSON.stringify({
  added_tokens: [
    { id: 1, content: '<s>', special: true },
    { id: 2, content: '</s>', special: true },
  ],
  model: { type: 'BPE', vocab: { '<s>': 1, '</s>': 2, '\u2581open': 5, '\u2581the': 6, '\u2581door': 7, '\u2581second': 8, '\u2581one': 9 } },
});

export async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', new Uint8Array(bytes)));
  return Array.from(digest, (b) => b.toString(16).padStart(2, '0')).join('');
}

export interface Pinned {
  readonly manifest: unknown;
  /** URL to bytes, for the fetch fake. */
  readonly files: Map<string, Uint8Array>;
}

export async function pinned(overrides: { readonly corrupt?: 'encoder' | 'decoder' | 'tokenizer'; readonly base?: string } = {}): Promise<Pinned> {
  const base = overrides.base ?? '/models';
  const bytes = {
    encoder: enc.encode('encoder-onnx-bytes'),
    decoder: enc.encode('decoder-onnx-bytes'),
    tokenizer: enc.encode(TOKENIZER_JSON),
  };
  const entry = async (key: keyof typeof bytes, name: string) => ({
    url: `${base}/${name}`,
    sha256: await sha256Hex(bytes[key]),
    bytes: bytes[key].length,
  });
  const manifest = {
    v: 1,
    model: 'moonshine-tiny',
    files: { encoder: await entry('encoder', 'enc.onnx'), decoder: await entry('decoder', 'dec.onnx'), tokenizer: await entry('tokenizer', 'tok.json') },
    tokens: { sos: SOS, eos: EOS },
    decoder: { heads: 8, headDim: 36 },
    sampleRate: RATE,
  };
  const files = new Map<string, Uint8Array>();
  for (const [key, name] of [['encoder', 'enc.onnx'], ['decoder', 'dec.onnx'], ['tokenizer', 'tok.json']] as const) {
    // "Corrupt" keeps the length and flips one byte, so the size check passes and only the hash can catch it.
    const b = bytes[key].slice();
    if (overrides.corrupt === key) b[0] = (b[0] ?? 0) ^ 0xff;
    files.set(`${base}/${name}`, b);
  }
  return { manifest, files };
}

const tensor = (data: number[] | Float32Array, dims: number[]): OrtTensorLike => ({ data: Array.from(data), dims });

export interface FakeOrt {
  readonly ort: OrtLike;
  readonly created: Uint8Array[];
  /** Every feed the decoder was given, in order, as plain data. */
  readonly decoderFeeds: Array<Record<string, OrtTensorLike>>;
  readonly encoderFeeds: Array<Record<string, OrtTensorLike>>;
  readonly released: string[];
}

/** An ORT whose decoder emits `script` one token per run (the last should be the eos), then the eos for ever. */
export function fakeOrt(script: readonly number[], opts: { readonly decoderThrows?: boolean; readonly gate?: Promise<void> } = {}): FakeOrt {
  const created: Uint8Array[] = [];
  const decoderFeeds: Array<Record<string, OrtTensorLike>> = [];
  const encoderFeeds: Array<Record<string, OrtTensorLike>> = [];
  const released: string[] = [];
  const VOCAB = 10;
  const session = (role: 'encoder' | 'decoder'): OrtSessionLike => {
    let step = 0;
    return {
      inputNames:
        role === 'encoder'
          ? ['input_values']
          : ['input_ids', 'encoder_hidden_states', 'use_cache_branch', 'past_key_values.0.decoder.key', 'past_key_values.0.encoder.key'],
      release: () => {
        released.push(role);
        return Promise.resolve();
      },
      run: (feeds) => {
        if (role === 'encoder') {
          encoderFeeds.push(feeds);
          return Promise.resolve({ last_hidden_state: tensor([0.5, 0.5], [1, 2, 1]) });
        }
        if (opts.decoderThrows === true) return Promise.reject(new Error('decoder blew up'));
        decoderFeeds.push(feeds);
        const next = script[step] ?? EOS;
        step += 1;
        const logits = new Array<number>(VOCAB).fill(0);
        logits[next] = 5;
        const answer = {
          logits: tensor(logits, [1, 1, VOCAB]),
          'present.0.decoder.key': tensor([step], [1, 8, step, 36]),
          'present.0.encoder.key': tensor([step * 100], [1, 8, 2, 36]), // changes each step; only the first must be kept
        };
        return opts.gate === undefined ? Promise.resolve(answer) : opts.gate.then(() => answer); // a gate holds the model mid-run

      },
    };
  };
  const ort: OrtLike = {
    InferenceSession: {
      create: (bytes) => {
        created.push(bytes);
        return Promise.resolve(session(created.length === 1 ? 'encoder' : 'decoder'));
      },
    },
    Tensor: class {
      readonly data: ArrayLike<number | bigint>;
      constructor(
        readonly type: string,
        data: Float32Array | BigInt64Array | Uint8Array,
        readonly dims: readonly number[],
      ) {
        this.data = data;
      }
    } as unknown as OrtLike['Tensor'],
  };
  return { ort, created, decoderFeeds, encoderFeeds, released };
}

/** A microphone the test feeds by hand. `closed` counts close() calls; one more than 0 means released. */
export interface FakeMic {
  readonly mic: MicSession;
  readonly closed: () => number;
  /** Deliver `ms` of a tone (loud) or silence at the mic's own rate. */
  speak(ms: number, loud?: boolean): void;
}

export function fakeMic(sampleRate = 48000): FakeMic {
  let handler: ((c: Float32Array) => void) | undefined;
  let closed = 0;
  const mic: MicSession = {
    sampleRate,
    onSamples: (h) => void (handler = h),
    close: () => void (closed += 1),
  };
  return {
    mic,
    closed: () => closed,
    speak(ms, loud = true) {
      const n = Math.round((ms / 1000) * sampleRate);
      const chunk = new Float32Array(n);
      if (loud) for (let i = 0; i < n; i++) chunk[i] = 0.3 * Math.sin((2 * Math.PI * 440 * i) / sampleRate);
      handler?.(chunk);
    },
  };
}

export interface World {
  readonly config: MoonshineConfig;
  readonly deps: LocalMoonshineDeps;
  readonly ort: FakeOrt;
  /** Every URL the fetch fake was asked for. */
  readonly fetched: string[];
  /** One entry per openMic call. */
  readonly mics: FakeMic[];
  readonly loadOrtCalls: () => number;
}

export async function world(
  o: {
    readonly script?: readonly number[];
    readonly corrupt?: 'encoder' | 'decoder' | 'tokenizer';
    readonly supported?: boolean;
    readonly openMic?: () => Promise<MicSession>;
    readonly manifest?: unknown;
    readonly decoderThrows?: boolean;
    readonly gate?: Promise<void>;
    readonly fetchFails?: boolean;
  } = {},
): Promise<World> {
  const p = await pinned(o.corrupt === undefined ? {} : { corrupt: o.corrupt });
  const ort = fakeOrt(o.script ?? [5, 6, 7, EOS], {
    ...(o.decoderThrows === undefined ? {} : { decoderThrows: o.decoderThrows }),
    ...(o.gate === undefined ? {} : { gate: o.gate }),
  });
  const fetched: string[] = [];
  const mics: FakeMic[] = [];
  let loadOrtCalls = 0;
  const deps: LocalMoonshineDeps = {
    supported: o.supported ?? true,
    fetchBytes: (url) => {
      fetched.push(url);
      const b = p.files.get(url);
      return o.fetchFails === true || b === undefined ? Promise.reject(new Error(`404 ${url}`)) : Promise.resolve(b);
    },
    loadOrt: () => {
      loadOrtCalls += 1;
      return Promise.resolve(ort.ort);
    },
    openMic:
      o.openMic ??
      (() => {
        const m = fakeMic();
        mics.push(m);
        return Promise.resolve(m.mic);
      }),
  };
  return { config: { manifest: o.manifest ?? p.manifest, origin: ORIGIN, limits: LIMITS }, deps, ort, fetched, mics, loadOrtCalls: () => loadOrtCalls };
}

/** Poll until the checks pass. The things waited for always happen (hashing, a microtask chain); this only avoids guessing how long. */
export const until = (check: () => void): Promise<void> => vi.waitFor(check, { timeout: 4000, interval: 10 });
