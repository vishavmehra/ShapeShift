// The only place a model's string is wrapped or unwrapped (architecture.md §4.3, invariant I4).
// `ModelText` is an opaque type; at run time it is a frozen null-prototype object, so a stray
// `${modelText}` or `el.textContent = modelText` throws instead of leaking the string.
import type { ModelText } from '../types';

const boxes = new WeakMap<object, string>();

/** Called by the turn port and the writer client when a model returns text. */
export function wrapModelText(raw: string): ModelText {
  const box = Object.freeze(Object.create(null) as object);
  boxes.set(box, raw);
  return box as ModelText;
}

/** Text-module internal: `resolve` and `fidelity` read it; nothing else may. Not re-exported. */
export function unwrapModelText(text: ModelText): string | undefined {
  return boxes.get(text);
}
