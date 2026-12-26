// Copy lint for the English tables (content.md §2, config §10A). PURE. It checks what a program can: lengths, digits for
// numbers, no patronising or blaming words, no condition labels. Tone stays a human review. A finding names a key and a
// rule, never the words (R6 spirit: nothing to log). Hindi and other locales are read by a fluent reviewer; the word
// lists here are English.
import { ERROR_MAX_SENTENCES, HEADING_MAX_WORDS, LABEL_MAX_WORDS, PLAIN_SENTENCE_MAX_WORDS, STANDARD_SENTENCE_MAX_WORDS } from '../config/thresholds';
import type { CopyEntry } from '../types';

export type LintRule = 'label-words' | 'heading-words' | 'sentence-words' | 'error-sentences' | 'number-word' | 'patronising' | 'blame' | 'condition-label';
export interface LintFinding {
  readonly key: string;
  readonly rule: LintRule;
}

/** Read by the model or spoken by the matcher, never shown as copy: not linted. */
const NOT_VISITOR_COPY = ['reason.', 'request.refuse.', 'input.voice.', 'assistant.'] as const;
/** A refusal or an error: what happened, then what to do (content §2 rule 5). */
const ERROR_KEYS = ['error.', 'field.error.', 'status.reason.', 'status.refused.'] as const;

const TOKEN = /⟦[NDPT][0-9]+⟧/g;
// "one" is left out on purpose: "One step at a time" is the document's own good example.
const NUMBER_WORD = /\b(two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|twenty|thirty|forty|fifty|hundred|thousand)\b/i;
const PATRONISING = /\b(simply|just|easy|easily|obviously|merely|of course)\b/i;
const BLAME = /\byou (entered|typed|forgot|failed|did not|didn't|made a mistake|should have|must have)\b/i;
const CONDITION = /\b(dementia|autism|autistic|adhd|disabled|disability|blind|deaf|impaired|special needs|cognitive|elderly)\b/i;

/** A token is one word, and so is "1,200" or "₹4". */
const words = (text: string): number => text.replace(TOKEN, 'X').split(/\s+/).filter((w) => w !== '').length;
const sentences = (text: string): string[] => text.split(/(?<=[.!?])\s+/).map((s) => s.trim()).filter((s) => s !== '');
const startsWithAny = (key: string, prefixes: readonly string[]): boolean => prefixes.some((p) => key.startsWith(p));

/** The findings for a table of English entries, in key order. */
export function lintCopy(entries: ReadonlyMap<string, CopyEntry>): LintFinding[] {
  const out: LintFinding[] = [];
  for (const [key, { text }] of [...entries].sort((a, b) => a[0].localeCompare(b[0]))) {
    if (startsWithAny(key, NOT_VISITOR_COPY)) continue;
    const add = (rule: LintRule): void => void out.push({ key, rule });
    const plain = key.endsWith('.plain');
    if (key.startsWith('action.') && /\.label(\.plain)?$/.test(key) && words(text) > LABEL_MAX_WORDS) add('label-words');
    if (/\.title(\.plain)?$/.test(key) && words(text) > HEADING_MAX_WORDS) add('heading-words');
    const limit = plain ? PLAIN_SENTENCE_MAX_WORDS : STANDARD_SENTENCE_MAX_WORDS;
    const parts = sentences(text);
    if (parts.some((s) => words(s) > limit)) add('sentence-words');
    if (startsWithAny(key, ERROR_KEYS) && parts.length > ERROR_MAX_SENTENCES) add('error-sentences');
    const bare = text.replace(TOKEN, '');
    if (NUMBER_WORD.test(bare)) add('number-word');
    if (PATRONISING.test(bare)) add('patronising');
    if (BLAME.test(bare)) add('blame');
    if (CONDITION.test(bare)) add('condition-label');
  }
  return out;
}
