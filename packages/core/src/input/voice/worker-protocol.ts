// The messages between the voice chunk (page) and its Worker (packages/core/voice-entry/worker.ts), which holds the
// speech model so decoding never blocks the page (performance.md 6.1). Types only.
//   page to worker    load (the pinned manifest and the page origin; the worker reads it again and trusts neither),
//                     transcribe (audio goes over by transfer, so the page keeps no copy), unload.
//   worker to page    progress (bytes so far, bytes in all), loaded (ok, or why not), text (the words for one id).
// Audio and words cross only this channel, between two scripts of the same origin on the same device (R6).
export type ToWorker =
  | { readonly t: 'load'; readonly manifest: unknown; readonly origin: string }
  | { readonly t: 'transcribe'; readonly id: number; readonly audio: Float32Array; readonly maxTokens: number }
  | { readonly t: 'unload' };

export type FromWorker =
  | { readonly t: 'progress'; readonly done: number; readonly total: number }
  | { readonly t: 'loaded'; readonly ok: true }
  | { readonly t: 'loaded'; readonly ok: false; readonly reason: 'model-integrity' | 'unavailable' }
  | { readonly t: 'text'; readonly id: number; readonly text: string }
  | { readonly t: 'text'; readonly id: number; readonly failed: true };
