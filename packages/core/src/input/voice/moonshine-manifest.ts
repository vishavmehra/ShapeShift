// The pinned description of the Moonshine files: where each one is on OUR origin, how big, and its
// SHA-256 (models §5.1, §6; `tools/models.lock.json` once it exists). The page config carries it; the
// loader trusts nothing else. Anything that does not read exactly like this is rejected whole, so a
// half-valid manifest can never load half a model.
//
//   - every URL must resolve to the page's own origin. A CDN or another subdomain is "bad config"
//     and nothing is fetched (CLAUDE.md §3 rule 4).
//   - a hash is 64 lower-case hex digits; a size is a whole number of bytes.
//   - the numbers about the model itself (token ids, sample rate, attention heads) are DATA of the pinned
//     model, so they live here with the hashes and not as constants in code.

export interface MoonshineFile {
  /** Same-origin URL or path. */
  readonly url: string;
  /** Lower-case hex SHA-256 of the file's bytes. */
  readonly sha256: string;
  /** The exact length in bytes. */
  readonly bytes: number;
}

export interface MoonshineManifest {
  readonly v: 1;
  /** For example `moonshine-tiny`. */
  readonly model: string;
  readonly files: { readonly encoder: MoonshineFile; readonly decoder: MoonshineFile; readonly tokenizer: MoonshineFile };
  /** The ids the decoder starts from and stops at. */
  readonly tokens: { readonly sos: number; readonly eos: number };
  /** The decoder's attention shape, for its empty first-step cache. */
  readonly decoder: { readonly heads: number; readonly headDim: number };
  /** The rate the encoder expects, in Hz (16000). */
  readonly sampleRate: number;
  /**
   * The ONNX runtime's own files, when the page serves them from its origin too: `glue` is the script ORT loads
   * (not hashed at run time: it is our own same-origin script, hash-pinned at build in tools/models.lock.json);
   * `wasm` is the engine itself, size- and hash-checked before ORT is given it.
   */
  readonly runtime?: { readonly glue: string; readonly wasm: MoonshineFile };
}

const HEX64 = /^[0-9a-f]{64}$/;
const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const whole = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 0;
const positive = (v: unknown): v is number => whole(v) && v > 0;

/** True only for a URL that resolves to `origin`. A path does; `https://cdn.example/x` does not. */
export function sameOrigin(url: string, origin: string): boolean {
  try {
    return new URL(url, origin).origin === new URL(origin).origin;
  } catch {
    return false;
  }
}

function readFile(raw: unknown, origin: string): MoonshineFile | undefined {
  if (!isRecord(raw)) return undefined;
  const { url, sha256, bytes } = raw;
  if (typeof url !== 'string' || !sameOrigin(url, origin)) return undefined;
  if (typeof sha256 !== 'string' || !HEX64.test(sha256) || !positive(bytes)) return undefined;
  return { url, sha256, bytes };
}

/** The manifest as typed data, or `undefined` if any part of it is missing, malformed or not on `origin`. */
export function readManifest(raw: unknown, origin: string): MoonshineManifest | undefined {
  if (!isRecord(raw) || raw['v'] !== 1 || typeof raw['model'] !== 'string') return undefined;
  const files = raw['files'];
  const tokens = raw['tokens'];
  const decoder = raw['decoder'];
  if (!isRecord(files) || !isRecord(tokens) || !isRecord(decoder)) return undefined;
  const encoder = readFile(files['encoder'], origin);
  const decoderFile = readFile(files['decoder'], origin);
  const tokenizer = readFile(files['tokenizer'], origin);
  if (encoder === undefined || decoderFile === undefined || tokenizer === undefined) return undefined;
  const { sos, eos } = tokens;
  const { heads, headDim } = decoder;
  if (!whole(sos) || !whole(eos) || sos === eos || !positive(heads) || !positive(headDim) || !positive(raw['sampleRate'])) return undefined;
  const base = { v: 1, model: raw['model'], files: { encoder, decoder: decoderFile, tokenizer }, tokens: { sos, eos }, decoder: { heads, headDim }, sampleRate: raw['sampleRate'] } as const;
  if (raw['runtime'] === undefined) return base;
  const runtime = raw['runtime'];
  const wasm = isRecord(runtime) ? readFile(runtime['wasm'], origin) : undefined;
  const glue = isRecord(runtime) ? runtime['glue'] : undefined;
  if (wasm === undefined || typeof glue !== 'string' || !sameOrigin(glue, origin)) return undefined; // a half-valid runtime is no runtime
  return { ...base, runtime: { glue, wasm } };
}
