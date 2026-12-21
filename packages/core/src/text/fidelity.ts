// Fidelity by construction (technical-doc §5.6, invariant I4, PR-10). A writer sees only
// tokenised text, so its output may differ from the source in wording but not in protected
// content: the token multiset is equal, and no number, date, name or locked term has appeared
// outside a token. Any failure means: keep the original copy.
import type { Glossary } from '../types';
import { hasStrayBrackets, sameTokenMultiset, spansOutsideTokens } from './placeholders';

export const FIDELITY_FAULTS = ['empty', 'tokens', 'brackets', 'raw'] as const;
export type FidelityFault = (typeof FIDELITY_FAULTS)[number];

export interface FidelityResult {
  readonly ok: boolean;
  readonly faults: readonly FidelityFault[];
}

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
  return { ok: faults.length === 0, faults };
}
