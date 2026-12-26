// The execution providers of the speech model (T-184; performance.md 6.1: WebGPU if available, else single-thread WASM).
// The loader tries the ordered list it is given and, if the sessions cannot be made, makes them again with WASM alone: a device
// whose GPU path fails still gets voice. By default it asks for WASM only, which is all the worker ships today.
import { describe, expect, it } from 'vitest';
import { readManifest } from '../../../src/input/voice/moonshine-manifest';
import { loadMoonshine, type OrtLike } from '../../../src/input/voice/moonshine-model';
import { ORIGIN, world, type World } from './moonshine-fixtures';

/** The fixture's ORT, with every `create` recorded and the ones `fails` names rejected. `n` counts calls from 1. */
function recording(w: World, fails: (providers: readonly string[], n: number) => boolean) {
  const calls: Array<readonly string[]> = [];
  const ort: OrtLike = {
    ...w.ort.ort,
    InferenceSession: {
      create: (bytes, options) => {
        calls.push([...options.executionProviders]);
        if (fails(options.executionProviders, calls.length)) return Promise.reject(new Error('this provider cannot start'));
        return w.ort.ort.InferenceSession.create(bytes, options);
      },
    },
  };
  return { calls, ort };
}

async function load(w: World, ort: OrtLike, providers?: readonly string[]) {
  const manifest = readManifest(w.config.manifest, ORIGIN);
  if (manifest === undefined) throw new Error('fixture');
  return loadMoonshine(manifest, { ...w.deps, loadOrt: () => Promise.resolve(ort), ...(providers === undefined ? {} : { providers }) });
}

describe('the providers of the two sessions', () => {
  it('ask for WASM only unless a list is given', async () => {
    const w = await world();
    const r = recording(w, () => false);
    expect((await load(w, r.ort)).ok).toBe(true);
    expect(r.calls).toEqual([['wasm'], ['wasm']]);
  });

  it('use the list given, for both sessions, when it works', async () => {
    const w = await world();
    const r = recording(w, () => false);
    expect((await load(w, r.ort, ['webgpu', 'wasm'])).ok).toBe(true);
    expect(r.calls).toEqual([['webgpu', 'wasm'], ['webgpu', 'wasm']]);
  });

  it('fall back to WASM alone when the first session cannot be made with the list', async () => {
    const w = await world();
    const r = recording(w, (providers) => providers.includes('webgpu'));
    expect((await load(w, r.ort, ['webgpu', 'wasm'])).ok).toBe(true);
    expect(r.calls).toEqual([['webgpu', 'wasm'], ['wasm'], ['wasm']]);
  });

  it('release a half-made pair before trying again: the encoder that was made is never kept', async () => {
    const w = await world();
    const r = recording(w, (providers, n) => providers.includes('webgpu') && n === 2); // the decoder fails on the GPU
    const result = await load(w, r.ort, ['webgpu', 'wasm']);
    expect(result.ok).toBe(true);
    expect(w.ort.released).toContain('encoder');
    expect(r.calls).toEqual([['webgpu', 'wasm'], ['webgpu', 'wasm'], ['wasm'], ['wasm']]);
  });

  it('do not try again when WASM was all that was asked for: the failure is final for this load', async () => {
    const w = await world();
    const r = recording(w, () => true);
    expect(await load(w, r.ort)).toEqual({ ok: false, reason: 'unavailable' });
    expect(r.calls).toEqual([['wasm']]);
  });

  it('try WASM once, and once only, when the GPU list fails and WASM fails too', async () => {
    const w = await world();
    const r = recording(w, () => true);
    expect(await load(w, r.ort, ['webgpu', 'wasm'])).toEqual({ ok: false, reason: 'unavailable' });
    expect(r.calls).toEqual([['webgpu', 'wasm'], ['wasm']]);
  });
});
