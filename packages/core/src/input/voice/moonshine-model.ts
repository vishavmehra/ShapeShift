// Moonshine speech to text, on this device: verify the pinned files, build two ONNX sessions (encoder
// and merged decoder), and decode greedily. Order, as models §6 says: fetch, hash, compare, THEN
// instantiate. A file that does not match is never given to the runtime, and the runtime library
// itself is not even loaded then.
//
//   - Nothing here fetches or imports by itself (the S1 guard allows neither in packages/core/src). The
//     caller passes `fetchBytes` (same-origin GET) and `loadOrt` (the lazy `import('onnxruntime-web')`
//     chunk, which also points ORT at same-origin WASM files and may turn on its own worker).
//   - The bytes that were hashed are the bytes handed to ORT, so a file cannot change in between.
//   - The audio and the words are never kept: `transcribe` returns text and holds nothing (R6).
//
// VERIFY IN BROWSER (onnxruntime-web, installed version): InferenceSession.create(bytes, { executionProviders }),
// session.run(feeds) resolving to name -> Tensor, session.inputNames, new Tensor(type, data, dims) with
// 'float32' | 'int64' (BigInt64Array) | 'bool' (Uint8Array), tensor.data and tensor.dims, session.release().
// VERIFY IN BROWSER (the pinned Moonshine export; names are the Hugging Face Optimum ones): encoder input
// `input_values` [1, samples] and output `last_hidden_state`; decoder inputs `input_ids` [1, n],
// `encoder_hidden_states`, `use_cache_branch`, `past_key_values.<layer>.<decoder|encoder>.<key|value>`,
// outputs `logits` and `present.*`. If the export differs (an `encoder_attention_mask` input, other names),
// only the IO table below changes, and the "decodes a known clip" check catches it.
import type { MoonshineManifest } from './moonshine-manifest';
import { readTokenizer, type Tokenizer } from './tokenizer';

export interface OrtTensorLike {
  readonly data: ArrayLike<number | bigint>;
  readonly dims: readonly number[];
}
export interface OrtSessionLike {
  readonly inputNames: readonly string[];
  run(feeds: Record<string, OrtTensorLike>): Promise<Record<string, OrtTensorLike | undefined>>;
  release?(): Promise<void>;
}
export interface OrtLike {
  readonly InferenceSession: {
    create(bytes: Uint8Array, options: { readonly executionProviders: readonly string[] }): Promise<OrtSessionLike>;
  };
  readonly Tensor: new (
    type: 'float32' | 'int64' | 'bool',
    data: Float32Array | BigInt64Array | Uint8Array,
    dims: readonly number[],
  ) => OrtTensorLike;
}

export interface ModelDeps {
  /**
   * `() => import('onnxruntime-web')` in the lazy chunk. If it has files of its own to fetch (the manifest's `runtime`), it
   * reports their bytes through `onBytes` and throws `ModelIntegrityError` when one does not match its pin.
   */
  readonly loadOrt: (onBytes?: (n: number) => void) => Promise<OrtLike>;
  /** GET the bytes of one same-origin file. Must reject on a non-2xx answer. `onBytes` hears the bytes so far, if it can. */
  readonly fetchBytes: (url: string, onBytes?: (n: number) => void) => Promise<Uint8Array>;
  /** Lower-case hex SHA-256. Defaults to WebCrypto. */
  readonly sha256?: (bytes: Uint8Array) => Promise<string>;
  /** Download progress over every pinned file (the model's and the runtime's): bytes so far, bytes in all. */
  readonly onProgress?: (done: number, total: number) => void;
  /**
   * The ONNX execution providers to try first, in order (default `['wasm']`; performance.md 6.1: WebGPU if available, else
   * single-thread WASM). If the sessions cannot be made with them, the loader makes them again with `['wasm']` once, so a
   * device whose GPU path fails still gets voice. Only the worker that really holds a WebGPU build of the runtime may name
   * `webgpu` (T-184; see the note at the bottom of this file).
   */
  readonly providers?: readonly string[];
}

/** A file the loader fetched itself failed its pinned size or SHA-256: the weights or the runtime are not the ones we shipped. */
export class ModelIntegrityError extends Error {
  constructor(what: string) {
    super(`${what} does not match its pin`);
    this.name = 'ModelIntegrityError';
  }
}

export interface MoonshineModel {
  /** Audio at the manifest's sample rate in, the best transcript out. `maxTokens` stops a runaway decode. */
  transcribe(audio: Float32Array, maxTokens: number): Promise<string>;
  unload(): void;
}

export type LoadResult =
  | { readonly ok: true; readonly model: MoonshineModel }
  /** `model-integrity`: a size or hash did not match. `unavailable`: a fetch or the runtime failed (worth another try later). */
  | { readonly ok: false; readonly reason: 'model-integrity' | 'unavailable' };

const IO = {
  audio: 'input_values',
  hidden: 'last_hidden_state',
  ids: 'input_ids',
  context: 'encoder_hidden_states',
  useCache: 'use_cache_branch',
  logits: 'logits',
  past: 'past_key_values.',
  present: 'present.',
} as const;

async function webCryptoSha256(bytes: Uint8Array): Promise<string> {
  const digest = new Uint8Array(await globalThis.crypto.subtle.digest('SHA-256', new Uint8Array(bytes)));
  return Array.from(digest, (b) => b.toString(16).padStart(2, '0')).join('');
}

const need = <T>(v: T | undefined, what: string): T => {
  if (v === undefined) throw new Error(`the model did not return ${what}`);
  return v;
};

/** The index of the largest of the `size` numbers starting at `from`. */
function argmax(data: ArrayLike<number | bigint>, from: number, size: number): number {
  let best = 0;
  let bestValue = -Infinity;
  for (let i = 0; i < size; i++) {
    const v = Number(data[from + i]);
    if (v > bestValue) {
      bestValue = v;
      best = i;
    }
  }
  return best;
}

export async function loadMoonshine(manifest: MoonshineManifest, deps: ModelDeps): Promise<LoadResult> {
  const sha256 = deps.sha256 ?? webCryptoSha256;
  const { encoder: encFile, decoder: decFile, tokenizer: tokFile } = manifest.files;
  const fetched: Uint8Array[] = [];
  const modelBytes = encFile.bytes + decFile.bytes + tokFile.bytes;
  const total = modelBytes + (manifest.runtime?.wasm.bytes ?? 0);
  let done = 0;
  try {
    for (const file of [encFile, decFile, tokFile]) {
      const bytes = await deps.fetchBytes(file.url, (n) => deps.onProgress?.(done + n, total));
      // Size first (cheap), then the hash. Either one wrong means these are not the files we pinned.
      if (bytes.length !== file.bytes || (await sha256(bytes)) !== file.sha256) return { ok: false, reason: 'model-integrity' };
      fetched.push(bytes);
      done += file.bytes;
      deps.onProgress?.(done, total);
    }
  } catch {
    return { ok: false, reason: 'unavailable' };
  }
  const [encBytes, decBytes, tokBytes] = fetched;
  if (encBytes === undefined || decBytes === undefined || tokBytes === undefined) return { ok: false, reason: 'unavailable' };
  const read = readTokenizer(tokBytes);
  if (read === undefined) return { ok: false, reason: 'model-integrity' }; // pinned, but not a tokenizer we can read
  const tokenizer: Tokenizer = read;
  let ort: OrtLike;
  let encoder: OrtSessionLike;
  let decoder: OrtSessionLike;
  try {
    ort = await deps.loadOrt((n) => deps.onProgress?.(modelBytes + n, total));
    [encoder, decoder] = await makeSessions(ort, encBytes, decBytes, deps.providers ?? WASM_ONLY);
  } catch (e) {
    return { ok: false, reason: e instanceof ModelIntegrityError ? 'model-integrity' : 'unavailable' };
  }
  const { sos, eos } = manifest.tokens;
  const { heads, headDim } = manifest.decoder;
  const cacheInputs = decoder.inputNames.filter((n) => n.startsWith(IO.past));
  const hasFlag = decoder.inputNames.includes(IO.useCache);
  const flag = (on: boolean): OrtTensorLike => new ort.Tensor('bool', Uint8Array.of(on ? 1 : 0), [1]);
  const token = (id: number): OrtTensorLike => new ort.Tensor('int64', BigInt64Array.of(BigInt(id)), [1, 1]);

  async function transcribe(audio: Float32Array, maxTokens: number): Promise<string> {
    const encoded = await encoder.run({ [IO.audio]: new ort.Tensor('float32', audio, [1, audio.length]) });
    const context = need(encoded[IO.hidden], IO.hidden);
    const ids: number[] = [];
    let last = sos;
    let past: Record<string, OrtTensorLike> | undefined; // undefined on the first step: nothing cached yet
    for (let step = 0; step < maxTokens; step++) {
      const feeds: Record<string, OrtTensorLike> = { [IO.ids]: token(last), [IO.context]: context };
      if (hasFlag) feeds[IO.useCache] = flag(past !== undefined);
      for (const name of cacheInputs) {
        // The first step has no cache: an empty one of the right shape (zero positions).
        feeds[name] = past?.[name] ?? new ort.Tensor('float32', new Float32Array(0), [1, heads, 0, headDim]);
      }
      const out = await decoder.run(feeds);
      const logits = need(out[IO.logits], IO.logits);
      const vocab = logits.dims[logits.dims.length - 1] ?? 0;
      const rows = logits.dims[logits.dims.length - 2] ?? 1;
      const next = argmax(logits.data, (rows - 1) * vocab, vocab);
      if (next === eos) break;
      ids.push(next);
      last = next;
      const carried: Record<string, OrtTensorLike> = {};
      for (const [name, tensor] of Object.entries(out)) {
        if (!name.startsWith(IO.present) || tensor === undefined) continue;
        const asPast = IO.past + name.slice(IO.present.length);
        // The encoder cache never changes after the first step, so the first one is kept; the decoder one grows.
        carried[asPast] = asPast.includes('.encoder.') && past?.[asPast] !== undefined ? need(past[asPast], asPast) : tensor;
      }
      past = carried;
    }
    return tokenizer.decode(ids);
  }

  return {
    ok: true,
    model: {
      transcribe,
      unload() {
        void encoder.release?.().catch(() => undefined);
        void decoder.release?.().catch(() => undefined);
      },
    },
  };
}

// Below `loadMoonshine` on purpose: the file reads top to bottom as fetch, hash, compare, then instantiate, and the guard in
// test/input/voice/recognizer-guard.test.ts checks that order by position. (Function declarations are hoisted, so the call above is fine.)
const WASM_ONLY: readonly string[] = ['wasm'];

/** The encoder and the decoder with these providers; a half-made pair is released, never kept. */
async function makeSessions(ort: OrtLike, encBytes: Uint8Array, decBytes: Uint8Array, providers: readonly string[]): Promise<readonly [OrtSessionLike, OrtSessionLike]> {
  const attempt = async (executionProviders: readonly string[]): Promise<readonly [OrtSessionLike, OrtSessionLike]> => {
    const encoder = await ort.InferenceSession.create(encBytes, { executionProviders });
    try {
      return [encoder, await ort.InferenceSession.create(decBytes, { executionProviders })];
    } catch (e) {
      try {
        await encoder.release?.();
      } catch {
        /* the failed attempt is dropped */
      }
      throw e;
    }
  };
  try {
    return await attempt(providers);
  } catch (e) {
    if (providers.every((p) => p === 'wasm')) throw e; // nothing else to fall back to
    return attempt(WASM_ONLY);
  }
}

// T-184 (WebGPU in the voice Worker), what was checked and what is open. Checked in the installed onnxruntime-web 1.31.1:
// `InferenceSession.create(..., { executionProviders })` takes `webgpu` (onnxruntime-common inference-session.d.ts), and the package
// has an `onnxruntime-web/webgpu` entry. Open: that entry loads the `asyncify` runtime (ort-wasm-simd-threaded.asyncify.wasm,
// 28,747,738 bytes) and the default entry the `jsep` one (29,520,971 bytes); both are over the 25 MiB a Cloudflare Pages file may be
// (CLAUDE.md section 3), and the model files must stay on this origin. The `jspi` runtime (17,920,659 bytes) fits but needs
// JavaScript Promise Integration, which only some Chromium builds have. So no WebGPU build is shipped yet: voice/worker.ts stays
// on `onnxruntime-web/wasm`, and this file only carries the ordered providers and the WASM fallback.
// VERIFY IN BROWSER: that a WebGPU session is faster than single-thread WASM for the quantized Moonshine models (int8 operators may
// fall back to the CPU inside the WebGPU provider) before any WebGPU file is pinned in tools/models.lock.json.
