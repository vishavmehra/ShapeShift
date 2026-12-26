// What the worker design added to the Moonshine pieces: the manifest may name the ONNX runtime's own files (same origin,
// hash-pinned), the loader reports progress over every pinned file and treats a runtime that fails its pin as an
// integrity failure, and the recognizer can load its model somewhere else (a Worker) and say how big the download is.
import { describe, expect, it } from 'vitest';
import { createMoonshineRecognizer } from '../../../src/input/voice/moonshine';
import { readManifest } from '../../../src/input/voice/moonshine-manifest';
import { loadMoonshine, ModelIntegrityError } from '../../../src/input/voice/moonshine-model';
import { ORIGIN, pinned, sha256Hex, world } from './moonshine-fixtures';

const WASM = new TextEncoder().encode('wasm-bytes');
async function withRuntime(o: { glue?: string; wasmUrl?: string; sha256?: string } = {}) {
  const p = await pinned();
  const runtime = { glue: o.glue ?? '/ort/loader.mjs', wasm: { url: o.wasmUrl ?? '/ort/engine.wasm', sha256: o.sha256 ?? (await sha256Hex(WASM)), bytes: WASM.length } };
  return { ...(p.manifest as object), runtime };
}

describe('the manifest names the ONNX runtime too', () => {
  it('reads it, with the loader and the engine on this origin', async () => {
    const m = readManifest(await withRuntime(), ORIGIN);
    expect(m?.runtime?.glue).toBe('/ort/loader.mjs');
    expect(m?.runtime?.wasm.bytes).toBe(WASM.length);
  });

  it('is optional, but a half-valid runtime rejects the whole manifest', async () => {
    expect(readManifest((await pinned()).manifest, ORIGIN)?.runtime).toBeUndefined();
    for (const bad of [
      await withRuntime({ glue: 'https://cdn.example/loader.mjs' }),
      await withRuntime({ wasmUrl: 'https://cdn.example/engine.wasm' }),
      await withRuntime({ sha256: 'abc' }),
      { ...(await withRuntime()), runtime: { glue: '/ort/loader.mjs' } },
      { ...(await withRuntime()), runtime: 'nope' },
    ]) expect(readManifest(bad, ORIGIN)).toBeUndefined();
  });
});

describe('progress and the runtime pin', () => {
  it('reports bytes so far over the model files and the runtime together, ending at the total', async () => {
    const w = await world();
    const manifest = readManifest(await withRuntime(), ORIGIN);
    if (manifest === undefined) throw new Error('fixture');
    const seen: Array<readonly [number, number]> = [];
    const total = manifest.files.encoder.bytes + manifest.files.decoder.bytes + manifest.files.tokenizer.bytes + WASM.length;
    const result = await loadMoonshine(manifest, {
      ...w.deps,
      fetchBytes: (url, onBytes) => {
        const bytes = w.deps.fetchBytes(url);
        void bytes.then((b) => onBytes?.(Math.floor(b.length / 2)));
        return bytes;
      },
      loadOrt: async (onBytes) => {
        onBytes?.(WASM.length);
        return w.ort.ort;
      },
      onProgress: (done, all) => void seen.push([done, all]),
    });
    expect(result.ok).toBe(true);
    expect(seen.every(([, all]) => all === total)).toBe(true);
    expect(seen.map(([done]) => done)).toEqual([...seen.map(([done]) => done)].sort((a, b) => a - b));
    expect(seen.at(-1)).toEqual([total, total]);
  });

  it('a runtime that fails its pin is an integrity failure, not "try again"', async () => {
    const w = await world();
    const manifest = readManifest(await withRuntime(), ORIGIN);
    if (manifest === undefined) throw new Error('fixture');
    const refused = await loadMoonshine(manifest, { ...w.deps, loadOrt: () => Promise.reject(new ModelIntegrityError('the ONNX engine')) });
    expect(refused).toEqual({ ok: false, reason: 'model-integrity' });
  });
});

describe('a recognizer whose model loads elsewhere', () => {
  it('uses the remote load, passes progress through, and says how big the download is', async () => {
    const w = await world();
    const manifest = await withRuntime();
    let loads = 0;
    let weights = 0;
    const rec = createMoonshineRecognizer(
      { ...w.config, manifest },
      {
        supported: true,
        openMic: w.deps.openMic,
        load: (_m, onProgress) => {
          loads += 1;
          onProgress(1, 2);
          return Promise.resolve({ ok: true, model: { transcribe: () => Promise.resolve('open the door'), unload: () => void (weights += 1) } });
        },
      },
    );
    const parsed = readManifest(manifest, ORIGIN);
    if (parsed === undefined) throw new Error('fixture');
    expect(rec.installBytes).toBe(parsed.files.encoder.bytes + parsed.files.decoder.bytes + parsed.files.tokenizer.bytes + WASM.length);
    const heard: Array<readonly [number, number]> = [];
    rec.onProgress?.((done, total) => void heard.push([done, total]));
    expect(await rec.availability()).toBe('downloadable');
    expect(await rec.install()).toBe(true);
    expect(heard).toEqual([[1, 2]]);
    expect(loads).toBe(1);
    expect(w.fetched).toEqual([]); // nothing was fetched from this thread
    rec.unload?.();
    expect(weights).toBe(1);
  });

  it('an unusable manifest has no download size and is unavailable for good', async () => {
    const w = await world();
    const rec = createMoonshineRecognizer({ ...w.config, manifest: { v: 2 } }, { supported: true, openMic: w.deps.openMic, load: () => Promise.reject(new Error('never')) });
    expect(rec.installBytes).toBeUndefined();
    expect(await rec.availability()).toBe('unavailable');
  });
});
