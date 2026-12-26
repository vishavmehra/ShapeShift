// The page's side of the Moonshine Worker, with a fake worker: the model is usable only after the worker said it
// loaded, audio goes over by transfer, a worker that dies fails what was waiting, and unload terminates it.
import { describe, expect, it, vi } from 'vitest';
import { readManifest } from '../../../src/input/voice/moonshine-manifest';
import { createWorkerLoad, type WorkerLike } from '../../../src/input/voice/worker-model';
import type { FromWorker, ToWorker } from '../../../src/input/voice/worker-protocol';
import { ORIGIN, pinned } from './moonshine-fixtures';

function fakeWorker() {
  const sent: Array<{ message: ToWorker; transfer: Transferable[] | undefined }> = [];
  let terminated = 0;
  const w: WorkerLike = {
    onmessage: null,
    onerror: null,
    postMessage: (message, transfer) => void sent.push({ message, transfer }),
    terminate: () => void (terminated += 1),
  };
  return { w, sent, terminated: () => terminated, reply: (data: FromWorker) => w.onmessage?.({ data }), crash: () => w.onerror?.({}) };
}

async function manifest() {
  const m = readManifest((await pinned()).manifest, ORIGIN);
  if (m === undefined) throw new Error('fixture');
  return m;
}

describe('worker-backed Moonshine model', () => {
  it('sends the manifest and the origin first, reports progress, and resolves with a model once loaded', async () => {
    const f = fakeWorker();
    const progress = vi.fn();
    const pending = createWorkerLoad(() => f.w, ORIGIN)(await manifest(), progress);
    expect(f.sent[0]?.message).toMatchObject({ t: 'load', origin: ORIGIN });
    f.reply({ t: 'progress', done: 5, total: 10 });
    expect(progress).toHaveBeenCalledWith(5, 10);
    f.reply({ t: 'loaded', ok: true });
    expect((await pending).ok).toBe(true);
  });

  it('transcribe transfers the audio buffer and resolves with the words for its own id', async () => {
    const f = fakeWorker();
    const pending = createWorkerLoad(() => f.w, ORIGIN)(await manifest(), () => undefined);
    f.reply({ t: 'loaded', ok: true });
    const result = await pending;
    if (!result.ok) throw new Error('loaded');
    const audio = new Float32Array(100);
    const a = result.model.transcribe(audio, 7);
    const b = result.model.transcribe(new Float32Array(10), 7);
    const [first, second] = f.sent.slice(1);
    expect(first?.message).toMatchObject({ t: 'transcribe', id: 1, maxTokens: 7 });
    expect(first?.transfer).toEqual([audio.buffer]);
    f.reply({ t: 'text', id: 2, text: 'two' });
    f.reply({ t: 'text', id: 1, text: 'one' });
    expect(await a).toBe('one');
    expect(await b).toBe('two');
    expect(second?.message).toMatchObject({ id: 2 });
  });

  it('a failed transcription rejects that call only', async () => {
    const f = fakeWorker();
    const pending = createWorkerLoad(() => f.w, ORIGIN)(await manifest(), () => undefined);
    f.reply({ t: 'loaded', ok: true });
    const result = await pending;
    if (!result.ok) throw new Error('loaded');
    const call = result.model.transcribe(new Float32Array(10), 3);
    f.reply({ t: 'text', id: 1, failed: true });
    await expect(call).rejects.toThrow();
    expect(f.terminated()).toBe(0);
  });

  it.each(['model-integrity', 'unavailable'] as const)('a refusal (%s) is passed on and the worker is ended', async (reason) => {
    const f = fakeWorker();
    const pending = createWorkerLoad(() => f.w, ORIGIN)(await manifest(), () => undefined);
    f.reply({ t: 'loaded', ok: false, reason });
    expect(await pending).toEqual({ ok: false, reason });
    expect(f.terminated()).toBe(1);
  });

  it('a worker that cannot start, or dies while loading, is unavailable (worth another try later)', async () => {
    const m = await manifest();
    expect(await createWorkerLoad(() => { throw new Error('blocked by CSP'); }, ORIGIN)(m, () => undefined)).toEqual({ ok: false, reason: 'unavailable' });
    const f = fakeWorker();
    const pending = createWorkerLoad(() => f.w, ORIGIN)(m, () => undefined);
    f.crash();
    expect(await pending).toEqual({ ok: false, reason: 'unavailable' });
    expect(f.terminated()).toBe(1);
  });

  it('a worker that dies mid-transcription fails the waiting call; unload ends the worker', async () => {
    const f = fakeWorker();
    const pending = createWorkerLoad(() => f.w, ORIGIN)(await manifest(), () => undefined);
    f.reply({ t: 'loaded', ok: true });
    const result = await pending;
    if (!result.ok) throw new Error('loaded');
    const call = result.model.transcribe(new Float32Array(10), 3);
    f.crash();
    await expect(call).rejects.toThrow();
    result.model.unload();
    expect(f.terminated()).toBeGreaterThanOrEqual(1);
  });
});
