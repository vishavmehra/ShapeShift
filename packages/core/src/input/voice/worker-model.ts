// The page's side of the Moonshine Worker: a `RemoteLoad` (moonshine.ts) that starts the worker, waits for it to
// verify and load the model, and returns a `MoonshineModel` whose `transcribe` is a message and a reply. The worker
// itself is made by `makeWorker` (the chunk's `new Worker`, under its Trusted Types policy), so this file has no
// network, worker or import of its own. If the worker dies, every waiting call fails ("failed": the visitor can press
// Talk again) and nothing is retried on its own. `unload()` terminates it, which frees the model and its memory.
import type { LoadResult, MoonshineModel } from './moonshine-model';
import type { RemoteLoad } from './moonshine';
import type { FromWorker, ToWorker } from './worker-protocol';

export interface WorkerLike {
  postMessage(message: ToWorker, transfer?: Transferable[]): void;
  terminate(): void;
  onmessage: ((event: { readonly data: FromWorker }) => void) | null;
  onerror: ((event: unknown) => void) | null;
}

export function createWorkerLoad(makeWorker: () => WorkerLike, origin: string): RemoteLoad {
  return (manifest, onProgress) =>
    new Promise<LoadResult>((resolve) => {
      let worker: WorkerLike;
      try {
        worker = makeWorker();
      } catch {
        resolve({ ok: false, reason: 'unavailable' });
        return;
      }
      let loaded = false;
      let ids = 0;
      const waiting = new Map<number, { ok: (text: string) => void; fail: () => void }>();
      const end = (): void => {
        worker.onmessage = null;
        worker.onerror = null;
        worker.terminate();
      };
      const died = (): void => {
        const calls = [...waiting.values()];
        waiting.clear();
        for (const call of calls) call.fail();
        if (!loaded) resolve({ ok: false, reason: 'unavailable' });
        end();
      };
      const model: MoonshineModel = {
        transcribe: (audio, maxTokens) =>
          new Promise<string>((ok, reject) => {
            ids += 1;
            waiting.set(ids, { ok, fail: () => reject(new Error('the voice worker stopped')) });
            worker.postMessage({ t: 'transcribe', id: ids, audio, maxTokens }, [audio.buffer]);
          }),
        unload() {
          died();
        },
      };
      worker.onerror = died;
      worker.onmessage = ({ data }) => {
        switch (data.t) {
          case 'progress':
            onProgress(data.done, data.total);
            return;
          case 'loaded':
            if (data.ok) {
              loaded = true;
              resolve({ ok: true, model });
            } else {
              resolve({ ok: false, reason: data.reason });
              end();
            }
            return;
          case 'text': {
            const call = waiting.get(data.id);
            waiting.delete(data.id);
            if ('failed' in data) call?.fail();
            else call?.ok(data.text);
            return;
          }
        }
      };
      worker.postMessage({ t: 'load', manifest, origin });
    });
}
