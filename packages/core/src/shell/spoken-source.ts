// The words of a drawn screen, as the speech planner reads them (output/plan-text.ts). PURE.
// They come from the renderer's own copy resolution (compile/render/texts.ts) over the same environment that drew the
// screen, so what is spoken is what is shown, and a model's rewording is spoken only if it already passed the
// fidelity check to be shown (I4). Nothing here writes a word of its own.
import { isBindingPath } from '../compile/plan-walk';
import type { Texts } from '../compile/render/texts';
import type { SpokenSource } from '../output/plan-text';

export function spokenSource(texts: Texts): SpokenSource {
  return {
    lines(ref, options) {
      try {
        if (isBindingPath(ref)) return texts.boundLines(ref, {}, options?.price === true);
        return texts.refLines(ref, { params: options?.params, extra: options?.extra });
      } catch {
        return []; // a render fault is handled by the renderer; speech just skips the line
      }
    },
  };
}
