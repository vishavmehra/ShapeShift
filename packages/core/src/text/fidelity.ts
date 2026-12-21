// Fidelity by construction (technical-doc §5.6, invariant I4, PR-10). A writer sees only
// tokenised text, so its output may differ from the source in wording but not in protected
// content: the token multiset is equal, and no number, date, name or locked term has appeared
// outside a token, and the text is plain words: no markup, link, invisible character or bulk.
// Any failure means: keep the original copy.
import type { Glossary } from '../types';
import { MODEL_TEXT_MAX_CHARS } from '../config/thresholds';
import { hasStrayBrackets, sameTokenMultiset, spansOutsideTokens } from './placeholders';

export const FIDELITY_FAULTS = ['empty', 'tokens', 'brackets', 'raw', 'chars', 'length'] as const;
export type FidelityFault = (typeof FIDELITY_FAULTS)[number];

export interface FidelityResult {
  readonly ok: boolean;
  readonly faults: readonly FidelityFault[];
}

/** Markup, entities, links, and control or format characters: none may come from a writer (D-78). */
const UNSAFE_CHARS = /[<>]|&#?\w+;|:\/\/|\]\(|[\p{Cc}\p{Cf}]/u;

const sorted = (xs: readonly string[]): string => [...xs].sort().join('\u0000');

export function checkFidelity(source: string, output: string, glossary: Glossary): FidelityResult {
  const faults: FidelityFault[] = [];
  if (output.trim() === '' && source.trim() !== '') faults.push('empty');
  if (!sameTokenMultiset(source, output)) faults.push('tokens');
  if (hasStrayBrackets(output)) faults.push('brackets');
  // Raw spans must equal the source's own (normally none): the writer may add or alter none.
  if (sorted(spansOutsideTokens(output, glossary)) !== sorted(spansOutsideTokens(source, glossary))) {
    faults.push('raw');
  }
  if (UNSAFE_CHARS.test(output)) faults.push('chars');
  if (output.length > MODEL_TEXT_MAX_CHARS) faults.push('length');
  return { ok: faults.length === 0, faults };
}
