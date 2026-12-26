// Loading and decoding, with a scripted ORT. The point of the first half is a refusal: weights that
// are not exactly the pinned ones never reach the runtime, and the runtime library is not even loaded.
import { describe, expect, it } from 'vitest';
import { readManifest } from '../../../src/input/voice/moonshine-manifest';
import { loadMoonshine } from '../../../src/input/voice/moonshine-model';
import { fakeOrt, ORIGIN, pinned, sha256Hex, world } from './moonshine-fixtures';

async function load(o: Parameters<typeof world>[0] = {}) {
  const w = await world(o);
  const manifest = readManifest(w.config.manifest, ORIGIN);
  if (manifest === undefined) throw new Error('the fixture manifest must be valid');
  return { w, manifest, result: await loadMoonshine(manifest, w.deps) };
}

describe('only the pinned bytes are ever used', () => {
  it('fetches the three pinned files, nothing else, and gives ORT exactly those bytes', async () => {
    const { w, result } = await load();
    expect(result.ok).toBe(true);
    expect(w.fetched).toEqual(['/models/enc.onnx', '/models/dec.onnx', '/models/tok.json']);
    expect(w.ort.created.map((b) => new TextDecoder().decode(b))).toEqual(['encoder-onnx-bytes', 'decoder-onnx-bytes']);
    expect(w.loadOrtCalls()).toBe(1);
  });

  it.each(['encoder', 'decoder', 'tokenizer'] as const)('a %s with one flipped byte is "model-integrity": no ORT load, no session', async (which) => {
    const { w, result } = await load({ corrupt: which });
    expect(result).toEqual({ ok: false, reason: 'model-integrity' });
    expect(w.loadOrtCalls()).toBe(0);
    expect(w.ort.created).toEqual([]);
  });

  it('a file of the wrong length is refused before it is hashed', async () => {
    const w = await world();
    const manifest = readManifest(w.config.manifest, ORIGIN);
    if (manifest === undefined) throw new Error('fixture');
    let hashed = 0;
    const result = await loadMoonshine(
      { ...manifest, files: { ...manifest.files, encoder: { ...manifest.files.encoder, bytes: manifest.files.encoder.bytes + 1 } } },
      { ...w.deps, sha256: (b) => (hashed++, sha256Hex(b)) },
    );
    expect(result).toEqual({ ok: false, reason: 'model-integrity' });
    expect(hashed).toBe(0);
    expect(w.loadOrtCalls()).toBe(0);
  });

  it('a failed fetch is "unavailable" (worth another try), not an integrity failure', async () => {
    const { result, w } = await load({ fetchFails: true });
    expect(result).toEqual({ ok: false, reason: 'unavailable' });
    expect(w.ort.created).toEqual([]);
  });

  it('a pinned tokenizer that cannot be read is refused as an integrity failure', async () => {
    const p = await pinned();
    const bad = new TextEncoder().encode('not a tokenizer');
    const manifest = readManifest(
      { ...(p.manifest as object), files: { ...(p.manifest as { files: object }).files, tokenizer: { url: '/models/tok.json', sha256: await sha256Hex(bad), bytes: bad.length } } },
      ORIGIN,
    );
    if (manifest === undefined) throw new Error('fixture');
    const w = await world();
    p.files.set('/models/tok.json', bad);
    const result = await loadMoonshine(manifest, { ...w.deps, fetchBytes: (u) => Promise.resolve(p.files.get(u) ?? new Uint8Array()) });
    expect(result).toEqual({ ok: false, reason: 'model-integrity' });
    expect(w.loadOrtCalls()).toBe(0);
  });

  it('a runtime that cannot start is "unavailable"', async () => {
    const w = await world();
    const manifest = readManifest(w.config.manifest, ORIGIN);
    if (manifest === undefined) throw new Error('fixture');
    expect(await loadMoonshine(manifest, { ...w.deps, loadOrt: () => Promise.reject(new Error('no wasm')) })).toEqual({ ok: false, reason: 'unavailable' });
  });
});

describe('greedy decoding', () => {
  const audio = new Float32Array(1600).fill(0.2);

  it('decodes the scripted tokens to words and stops at the end token', async () => {
    const { result } = await load({ script: [5, 6, 7, 2, 5] });
    if (!result.ok) throw new Error('load');
    expect(await result.model.transcribe(audio, 20)).toBe('open the door');
  });

  it('feeds the audio to the encoder, and the encoder output to every decoder step', async () => {
    const { w, result } = await load();
    if (!result.ok) throw new Error('load');
    await result.model.transcribe(audio, 20);
    expect(w.ort.encoderFeeds).toHaveLength(1);
    expect(w.ort.encoderFeeds[0]?.['input_values']?.dims).toEqual([1, 1600]);
    for (const f of w.ort.decoderFeeds) expect(f['encoder_hidden_states']?.data).toEqual([0.5, 0.5]);
  });

  it('starts from the start token, then feeds back its own last token', async () => {
    const { w, result } = await load({ script: [5, 6, 7, 2] });
    if (!result.ok) throw new Error('load');
    await result.model.transcribe(audio, 20);
    expect(w.ort.decoderFeeds.map((f) => Array.from(f['input_ids']?.data ?? []).map(Number))).toEqual([[1], [5], [6], [7]]);
  });

  it('the first step has an empty cache and the cache flag off; later steps use the cache', async () => {
    const { w, result } = await load({ script: [5, 6, 2] });
    if (!result.ok) throw new Error('load');
    await result.model.transcribe(audio, 20);
    const [first, second, third] = w.ort.decoderFeeds;
    expect(first?.['use_cache_branch']?.data).toEqual(Uint8Array.of(0));
    expect(first?.['past_key_values.0.decoder.key']?.dims).toEqual([1, 8, 0, 36]);
    expect(second?.['use_cache_branch']?.data).toEqual(Uint8Array.of(1));
    // the decoder cache is the latest one; the encoder cache is the first one, kept (it never changes)
    expect(second?.['past_key_values.0.decoder.key']?.data).toEqual([1]);
    expect(third?.['past_key_values.0.decoder.key']?.data).toEqual([2]);
    expect(second?.['past_key_values.0.encoder.key']?.data).toEqual([100]);
    expect(third?.['past_key_values.0.encoder.key']?.data).toEqual([100]);
  });

  it('never runs past maxTokens, even if the model never stops', async () => {
    const { w, result } = await load({ script: [5, 5, 5, 5, 5, 5, 5, 5, 5, 5] });
    if (!result.ok) throw new Error('load');
    await result.model.transcribe(audio, 3);
    expect(w.ort.decoderFeeds).toHaveLength(3);
  });

  it('an empty answer (the end token at once) is an empty string', async () => {
    const { result } = await load({ script: [2] });
    if (!result.ok) throw new Error('load');
    expect(await result.model.transcribe(audio, 20)).toBe('');
  });

  it('a decoder that throws rejects, so the caller can report "failed"', async () => {
    const { result } = await load({ decoderThrows: true });
    if (!result.ok) throw new Error('load');
    await expect(result.model.transcribe(audio, 20)).rejects.toThrow('blew up');
  });

  it('unload releases both sessions', async () => {
    const { w, result } = await load();
    if (!result.ok) throw new Error('load');
    result.model.unload();
    expect(w.ort.released).toEqual(['encoder', 'decoder']);
  });
});

describe('fakeOrt itself', () => {
  it('names the first session the encoder and the second the decoder', async () => {
    const f = fakeOrt([]);
    const a = await f.ort.InferenceSession.create(new Uint8Array(1), { executionProviders: ['wasm'] });
    const b = await f.ort.InferenceSession.create(new Uint8Array(1), { executionProviders: ['wasm'] });
    expect([a.inputNames.length, b.inputNames.length]).toEqual([1, 5]);
  });
});
