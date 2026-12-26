// The voice Worker: packages/core/dist/shapeshift-voice-worker.js, built by build.mjs and started by the voice chunk
// (entry.ts). It holds the speech model so decoding never blocks the page. It lives OUTSIDE packages/core/src for the
// same reason head-entry does: it has `fetch(` and the ONNX runtime, which the engine bundle may never contain (S1).
// Order, as models.md §6 says: fetch, hash, compare, THEN instantiate. The three model files are checked by
// `loadMoonshine`; the ORT engine (the .wasm) is checked here before ORT is given it, and a mismatch is the same
// integrity failure. Every file is fetched from the page's own origin: the page's `origin` is passed in, the manifest is
// read again here (`readManifest` refuses any other origin), and the ORT loader URL is checked the same way.
// One thread, no nested worker: the page is not cross-origin isolated (performance.md 6.1), so `proxy` is off.
// VERIFY IN BROWSER: `ort.env.wasm.wasmBinary` and `wasmPaths: { mjs }` in onnxruntime-web 1.31.1 (read from the
// shipped code; proven by tests/voice/voice-chunk.pw.ts in Chromium), and that a module Worker may `import()` the
// loader under the page's CSP (the worker's own response headers apply to it).
import * as ort from 'onnxruntime-web/wasm';
import { readManifest, sameOrigin } from '../src/input/voice/moonshine-manifest';
import { loadMoonshine, ModelIntegrityError, type MoonshineModel, type OrtLike } from '../src/input/voice/moonshine-model';
import type { FromWorker, ToWorker } from '../src/input/voice/worker-protocol';

const post = (message: FromWorker): void => self.postMessage(message);
let model: MoonshineModel | undefined;

async function fetchBytes(url: string, onBytes?: (n: number) => void): Promise<Uint8Array> {
  const res = await fetch(url, { credentials: 'omit', cache: 'force-cache' });
  if (!res.ok) throw new Error(`${url} answered ${res.status}`);
  if (res.body === null) return new Uint8Array(await res.arrayBuffer());
  const reader = res.body.getReader();
  const parts: Uint8Array[] = [];
  let got = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    parts.push(value);
    got += value.length;
    onBytes?.(got);
  }
  const all = new Uint8Array(got);
  let at = 0;
  for (const part of parts) {
    all.set(part, at);
    at += part.length;
  }
  return all;
}

async function sha256(bytes: Uint8Array): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', new Uint8Array(bytes)));
  return Array.from(digest, (b) => b.toString(16).padStart(2, '0')).join('');
}

async function load(manifestRaw: unknown, origin: string): Promise<void> {
  const manifest = readManifest(manifestRaw, origin);
  if (manifest?.runtime === undefined) return post({ t: 'loaded', ok: false, reason: 'unavailable' });
  const { runtime } = manifest;
  const result = await loadMoonshine(manifest, {
    fetchBytes,
    sha256,
    onProgress: (done, total) => post({ t: 'progress', done, total }),
    async loadOrt(onBytes) {
      if (!sameOrigin(runtime.glue, origin)) throw new Error('the ONNX loader is not on this origin');
      const wasm = await fetchBytes(runtime.wasm.url, onBytes);
      if (wasm.length !== runtime.wasm.bytes || (await sha256(wasm)) !== runtime.wasm.sha256) throw new ModelIntegrityError('the ONNX engine');
      ort.env.wasm.numThreads = 1;
      ort.env.wasm.proxy = false;
      ort.env.wasm.wasmBinary = wasm;
      ort.env.wasm.wasmPaths = { mjs: runtime.glue };
      return ort as unknown as OrtLike;
    },
  });
  if (result.ok) model = result.model;
  post(result.ok ? { t: 'loaded', ok: true } : { t: 'loaded', ok: false, reason: result.reason });
}

self.onmessage = (event: MessageEvent<ToWorker>): void => {
  const m = event.data;
  switch (m.t) {
    case 'load':
      void load(m.manifest, m.origin).catch(() => post({ t: 'loaded', ok: false, reason: 'unavailable' }));
      return;
    case 'transcribe':
      if (model === undefined) return post({ t: 'text', id: m.id, failed: true });
      void model.transcribe(m.audio, m.maxTokens).then(
        (text) => post({ t: 'text', id: m.id, text }),
        () => post({ t: 'text', id: m.id, failed: true }),
      );
      return;
    case 'unload':
      model?.unload();
      model = undefined;
      return;
  }
};
