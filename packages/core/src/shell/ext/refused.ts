// What an input extension does when its model files fail the hash check (models.md section 6: "Mismatch -> disable feature,
// log ss.fallback{tier:"model-integrity"}"). The feature is already off for good by then (the loaders refuse to run bytes
// that do not match their pin, input/voice/moonshine.ts and input/head/loop.ts); this is the log half.
// The note carries the tier and nothing else: no file name, no URL, no hash, no size (R6). The function the shell hands in
// is `spans.note('ss.fallback', attrs)`, whose allow-list drops anything else anyway (obs/spans.ts).
import type { BootContext } from '../extensions';

/** The one tier an input extension may note. */
export interface ModelIntegrityNote {
  readonly tier: 'model-integrity';
}

/**
 * What the shell adds to BootContext so an extension can leave a fallback note. Optional until `start.ts` passes it
 * (scratchpad/integration/b4b/register.txt item 1): without it the extension only calls its own `onRefused`.
 */
export interface FallbackContext {
  readonly noteFallback?: (attrs: ModelIntegrityNote) => void;
}

export type RefusedContext = BootContext & FallbackContext;

/** The exact attributes of the note: a constant, so no caller can add a file name or a hash to it. */
export const MODEL_INTEGRITY_NOTE: ModelIntegrityNote = Object.freeze({ tier: 'model-integrity' });

/**
 * The `onRefused` the loaders call (with no argument) when a file did not match its pin. Calls the page's own callback, if
 * any, then the shell's note. Each is guarded: a throwing callback must not undo the refusal or reach the visitor.
 */
export function refusedHandler(ctx: FallbackContext, own?: () => void): () => void {
  return () => {
    for (const call of [() => own?.(), () => ctx.noteFallback?.(MODEL_INTEGRITY_NOTE)]) {
      try {
        call();
      } catch {
        // an observer that fails is dropped, as the span bus drops (architecture.md section 7)
      }
    }
  };
}
