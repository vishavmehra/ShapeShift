// What a Concierge sentence may say (prompts §3.4, §3.5; security TB-1). PURE. The evidence is built from
// what the tools returned and what the site itself shows: every number, date, name and locked term found
// in it goes into a set, and a model sentence may use only what is in the set. A fact the model brought
// from anywhere else is not there, so the sentence fails.
import type { Glossary, TermId } from '../types';
import { findSpans, type RawSpan } from '../text/placeholders';
import { parseNumber } from './numbers';
import { parseWhen, whenMatches, type When } from './dates';

export interface Evidence {
  /** Value key to the currencies it was seen with ('' when none was named). */
  readonly numbers: ReadonlyMap<string, ReadonlySet<string>>;
  readonly whens: readonly When[];
  /** NFC lower case. */
  readonly names: ReadonlySet<string>;
  readonly terms: ReadonlySet<string>;
}

export interface EvidenceOptions {
  /** The site's currency: a number the data gives without one counts as this. Left out, it counts as any. */
  readonly currency?: string;
  /** How many values may be read in all; the rest is ignored. */
  readonly maxNodes: number;
}

export type Mismatch = 'number' | 'date' | 'name' | 'term';

const norm = (s: string): string => s.normalize('NFC').toLowerCase();

/** Every string and number inside `sources`, depth first, at most `budget` values (a hostile result stays cheap). */
function* scalars(sources: readonly unknown[], budget: number): Generator<string> {
  const stack: unknown[] = [...sources];
  for (let seen = 0; stack.length > 0 && seen < budget; seen += 1) {
    const v = stack.pop();
    if (typeof v === 'string') yield v;
    else if (typeof v === 'number' && Number.isFinite(v)) yield String(v);
    else if (Array.isArray(v)) for (const item of v as unknown[]) stack.push(item);
    else if (typeof v === 'object' && v !== null) for (const item of Object.values(v)) stack.push(item);
  }
}

export function buildEvidence(sources: readonly unknown[], glossary: Glossary, options: EvidenceOptions): Evidence {
  const numbers = new Map<string, Set<string>>();
  const whens: When[] = [];
  const names = new Set<string>();
  const terms = new Set<string>();
  const addNumber = (text: string): void => {
    const { key, currency } = parseNumber(text);
    const seen = numbers.get(key) ?? new Set<string>();
    seen.add(currency === '' ? (options.currency ?? '') : currency);
    numbers.set(key, seen);
  };
  for (const text of scalars(sources, options.maxNodes)) {
    // A glossary id used as a value ("garden", "T.freeCancel48") stands for its words, as the site shows them.
    // (hasOwn: a value "constructor" or "__proto__" must not read the object's own prototype.)
    const named = Object.hasOwn(glossary.names, text) ? glossary.names[text] : undefined;
    for (const s of named === undefined ? [] : [named.en, named.hi]) names.add(norm(s));
    const locked = Object.hasOwn(glossary.locked, text) ? glossary.locked[text as TermId] : undefined;
    for (const s of locked === undefined ? [] : [locked.en, locked.hi]) terms.add(norm(s));
    if (named !== undefined || locked !== undefined) continue; // an id is not prose: the 48 in "T.freeCancel48" is not a number the data gave
    for (const span of findSpans(text, glossary)) {
      if (span.kind === 'N') addNumber(span.text);
      else if (span.kind === 'D') {
        const when = parseWhen(span.text);
        if (when !== null) whens.push(when);
      } else (span.kind === 'P' ? names : terms).add(norm(span.text));
    }
  }
  return { numbers, whens, names, terms };
}

/** Why this span of a model sentence is not in the evidence, or null when it is. */
export function mismatch(span: RawSpan, evidence: Evidence): Mismatch | null {
  if (span.kind === 'N') {
    const { key, currency } = parseNumber(span.text);
    const seen = evidence.numbers.get(key);
    // A currency in the sentence must be one the data gave this number with, or one the data left open.
    const ok = seen !== undefined && (currency === '' || seen.has(currency) || seen.has(''));
    return ok ? null : 'number';
  }
  if (span.kind === 'D') {
    const said = parseWhen(span.text);
    return said !== null && evidence.whens.some((data) => whenMatches(said, data)) ? null : 'date';
  }
  if (span.kind === 'P') return evidence.names.has(norm(span.text)) ? null : 'name';
  return evidence.terms.has(norm(span.text)) ? null : 'term';
}
