// The words a screen says out loud come from the same resolver that draws it, so what is spoken is exactly what is
// shown and a model wording is spoken only if it already passed the fidelity check (I4). The speech code asks for
// lines by copy key or bound value; this answers with the renderer's own `Texts`. The request has the shape of
// `output/plan-text` `SpokenSource.lines` (this module cannot import `output`, architecture §4.3), and `extra`
// reaches the key, so the "Part n of m" line is spoken.
import type { PlanParams, TextRef } from '../../types';
import { isBindingPath } from '../plan-walk';
import { makeTexts } from './texts';
import type { RenderEnv, Texts } from './texts';

export interface SpokenRequest {
  readonly params?: PlanParams;
  /** Money formatting, as for a review's price and total lines. */
  readonly price?: boolean;
  /** Values by param name that the plan does not hold (`page` and `count` of the part line). */
  readonly extra?: Readonly<Record<string, number>>;
}

/** The lines for one reference, or none when it does not resolve: a line that cannot be drawn is never spoken. */
export function spokenLines(texts: Texts, ref: TextRef, o: SpokenRequest = {}): readonly string[] {
  try {
    return isBindingPath(ref) ? texts.boundLines(ref, {}, o.price === true) : texts.refLines(ref, { params: o.params, extra: o.extra });
  } catch {
    return []; // a render fault was already reported by the renderer
  }
}

/** A `SpokenSource` over the same copy, data and locale that drew the screen. */
export function spokenSourceFor(env: RenderEnv): { lines(ref: TextRef, options?: SpokenRequest): readonly string[] } {
  const texts = makeTexts(env);
  return { lines: (ref, options) => spokenLines(texts, ref, options) };
}
