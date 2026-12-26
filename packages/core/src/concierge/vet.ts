// The per-sentence fidelity check for the Concierge (prompts §3.5, security TB-1, invariant I4). PURE.
// A model sentence reaches the log only if (1) it is plain words (text/fidelity: no markup, links,
// invisible characters, bulk), (2) every number, number word, date, name and locked term in it is in
// the evidence, and (3) it comes back from `resolveCopy` unchanged. `resolveCopy` is the only function
// that makes SafeText, so the sentence goes through it: each protected span becomes a token, and the
// token is filled with the text of that same span, now known to match the evidence.
// A failure never shows the sentence: the caller shows the `conv.sentenceFailed` copy instead.
import type { CopyKey, CopyTable, Glossary, SafeText } from '../types';
import { checkFidelity, type FidelityFault } from '../text/fidelity';
import { findSpans, TOKEN_CLOSE, TOKEN_OPEN, tokensOf } from '../text/placeholders';
import { resolveCopy } from '../text/resolve';
import { mismatch, type Evidence, type Mismatch } from './evidence';
import { numberWords } from './numbers';

export type SentenceFault = FidelityFault | Mismatch | 'suggest' | 'tokens' | 'resolve';

export type Vetted =
  | { readonly ok: true; readonly text: SafeText }
  | { readonly ok: false; readonly fault: SentenceFault };

export interface VetContext {
  readonly glossary: Glossary;
  readonly locale: string;
  readonly evidence: Evidence;
}

const KEY = 'conv.answer' as CopyKey;
const LIST_MARK = /^\s*(?:[-*•–]|\d+[.)])\s+/u;

/** The model's list marks and emphasis characters are not part of what it says; they are not shown. */
export function tidy(sentence: string): string {
  return sentence.replace(LIST_MARK, '').replace(/[*`]+/gu, '').replace(/\s+/gu, ' ').trim();
}

const fail = (fault: SentenceFault): Vetted => ({ ok: false, fault });

export function vetSentence(raw: string, ctx: VetContext): Vetted {
  const s = tidy(raw);
  if (/\bSUGGEST\s*:/iu.test(s)) return fail('suggest'); // a suggestion is a line of its own, parsed elsewhere
  if (tokensOf(s).length > 0) return fail('tokens'); // a model may not bring its own placeholders
  // Source and output are the same text here: this runs the checks that need no source (stray brackets,
  // markup, entities, links, control characters, length).
  const plain = checkFidelity(s, s, ctx.glossary);
  const first = plain.faults[0];
  if (first !== undefined) return fail(first);

  for (const key of numberWords(s)) if (!ctx.evidence.numbers.has(key)) return fail('number');
  const spans = findSpans(s, ctx.glossary);
  for (const span of spans) {
    const bad = mismatch(span, ctx.evidence);
    if (bad !== null) return fail(bad);
  }

  // Names and locked terms come back from the glossary, as the owner wrote them; numbers and dates keep the
  // sentence's own text, which the check above showed is the same value as the site's.
  let template = '';
  let at = 0;
  let names = 0;
  let terms = 0;
  const values: Record<string, string> = {};
  for (const [i, span] of spans.entries()) {
    const id =
      span.kind === 'T' ? idIn(ctx.glossary.locked, span.text) : span.kind === 'P' ? idIn(ctx.glossary.names, span.text) : span.text;
    if (id === undefined) return fail('resolve');
    if (span.kind === 'T') terms += 1;
    else names += 1;
    const token = span.kind === 'T' ? `T${terms}` : `P${names}`;
    template += `${s.slice(at, span.index)}${TOKEN_OPEN}${token}${TOKEN_CLOSE}`;
    values[`s${i}`] = id;
    at = span.index + span.text.length;
  }
  template += s.slice(at);

  const table: CopyTable = {
    meta: { locale: ctx.locale, version: 1 },
    entries: new Map([[KEY, { text: template, params: spans.map((_, i) => `s${i}`) }]]),
  };
  const out = resolveCopy(table, KEY, { locale: ctx.locale, glossary: ctx.glossary, values });
  // Only the case of a name or term may differ (the glossary's own is shown); a name cut at its length cap or
  // a hidden character would change more, and that sentence is not shown.
  return out.ok && out.value.text.toLowerCase() === s.toLowerCase() ? { ok: true, text: out.value.text } : fail('resolve');
}

/** The glossary id whose English or Hindi text is `text`, ignoring case. */
function idIn(entries: Readonly<Record<string, { readonly en: string; readonly hi: string }>>, text: string): string | undefined {
  const want = text.normalize('NFC').toLowerCase();
  return Object.entries(entries).find(([, v]) => [v.en, v.hi].some((t) => t.normalize('NFC').toLowerCase() === want))?.[0];
}
