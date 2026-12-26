// The ss-writer client's logic (prompts.md 5.3, content.md 4, models.md 7.2). PURE apart from the injected client: it picks
// the keys a model may draft, sends them tokenised in batches, and accepts only what passes the checks:
//   1. the reply is JSON with exactly the asked keys (one retry with the error; then those keys "need a human");
//   2. core's fidelity check: the token multiset equal, no raw number, date, name or locked term outside a token, plain
//      words only (any fault: "needs a human", the original copy stays);
//   3. plain English only: a sentence over the word limit, or a banned word, is a warning.
// The model sees source copy with placeholder tokens and nothing else: no profile, no PII, no value of any token (R6).
// Its words go only into a draft table that a person reads before it ships (content.md 4 step 4 to 6): never to the DOM.
import { NO_MODEL_PREFIXES } from '../../core/src/text/tables';
import { checkFidelity } from '../../core/src/text/fidelity';
import { distinctTokenIds } from '../../core/src/text/placeholders';
import type { CopyEntry, Glossary } from '../../core/src/types';
import { WRITER } from './copy-config';
import type { WriterLocale } from './copy-config';
import { COPY_MSG } from './messages-copy';

/** The injected model call: a system prompt and a user message in, the model's text out. */
export interface WriterClient {
  complete(request: { readonly system: string; readonly user: string }): Promise<string>;
}

export interface Draft {
  readonly text: string;
  readonly params?: readonly string[];
  readonly boundTo?: string;
}

export interface Note {
  readonly key: string;
  readonly why: string;
}

export interface WriterOutcome {
  /** Accepted drafts by the key the table will use (a plain draft is `<key>.plain`). */
  readonly drafts: Readonly<Record<string, Draft>>;
  readonly needsHuman: readonly Note[];
  readonly warnings: readonly Note[];
  readonly requests: number;
}

const startsWithAny = (key: string, prefixes: readonly string[]): boolean => prefixes.some((p) => key.startsWith(p));

/** Is this key a person's to write: money or commitment copy, model-facing text, or a voice word list (content.md 5)? */
export function humanOnly(key: string, entry: CopyEntry): boolean {
  return entry.noModel === true || startsWithAny(key, NO_MODEL_PREFIXES) || startsWithAny(key, WRITER.skipPrefixes);
}

const isVariant = (key: string): boolean => WRITER.variantSuffixes.some((s) => key.endsWith(s));

export interface Selection {
  /** Keys to send, in table order. */
  readonly send: readonly string[];
  /** Keys a person writes: counted, named in the output. */
  readonly human: readonly string[];
}

/**
 * The keys to draft. Plain: a key with no `.plain` of its own and no variant suffix. Hindi: a key the Hindi table lacks.
 * A key that is money, commitment, model-facing or a voice word is the person's (content.md 5).
 */
export function selectKeys(locale: WriterLocale, source: ReadonlyMap<string, CopyEntry>, existing: ReadonlySet<string>): Selection {
  const send: string[] = [];
  const human: string[] = [];
  for (const [key, entry] of source) {
    if (locale === 'plain' ? isVariant(key) || existing.has(`${key}.plain`) : existing.has(key)) continue;
    if (locale === 'plain' && entry.text.trim() === '') continue;
    (humanOnly(key, entry) ? human : send).push(key);
  }
  return { send, human };
}

/** The reply's JSON, with a code fence around it tolerated; the reason when it is not usable. */
export function parseReply(reply: string, asked: readonly string[]): { ok: true; values: Map<string, string> } | { ok: false; why: string; values: Map<string, string> } {
  const body = reply.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
  let raw: unknown;
  try {
    raw = JSON.parse(body);
  } catch {
    return { ok: false, why: COPY_MSG.notJson, values: new Map() };
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return { ok: false, why: COPY_MSG.notObject, values: new Map() };
  const values = new Map<string, string>();
  const got = raw as Record<string, unknown>;
  const wrong: string[] = [];
  for (const key of asked) {
    const v = got[key];
    if (typeof v === 'string') values.set(key, v);
    else if (v !== undefined) wrong.push(COPY_MSG.notString(key));
  }
  const extra = Object.keys(got).filter((k) => !asked.includes(k)).length;
  const missing = asked.filter((k) => !values.has(k)).length;
  if (missing === 0 && extra === 0 && wrong.length === 0) return { ok: true, values };
  return { ok: false, why: [COPY_MSG.keysDiffer(missing, extra), ...wrong].join('; '), values };
}

const sentenceWords = (text: string): number => Math.max(0, ...text.split(/[.!?]+/).map((s) => s.replace(/\u27e6[A-Z]\d+\u27e7/g, 'x').split(/\s+/).filter((w) => w !== '').length));

/** Plain English only: the checks prompts.md 5.3 calls warnings. */
function plainWarnings(text: string): string[] {
  const out: string[] = [];
  if (sentenceWords(text) > WRITER.plainMaxWords) out.push(`a sentence over ${WRITER.plainMaxWords} words`);
  const found = WRITER.bannedWords.filter((w) => new RegExp(`\\b${w}\\b`, 'i').test(text));
  if (found.length > 0) out.push(`banned word: ${found.join(', ')}`);
  return out;
}

/** The draft's params: each token keeps the value name it had in the source, whatever order the new wording puts them in. */
function paramsFor(source: CopyEntry, output: string): readonly string[] | undefined {
  if (source.params === undefined) return undefined;
  const names = new Map(distinctTokenIds(source.text).map((id, i) => [id as string, source.params?.[i] ?? ''] as const));
  return distinctTokenIds(output).map((id) => names.get(id) ?? '');
}

async function ask(client: WriterClient, system: string, keys: readonly string[], source: ReadonlyMap<string, CopyEntry>): Promise<{ values: Map<string, string>; requests: number; why: string | undefined }> {
  const user = JSON.stringify(Object.fromEntries(keys.map((k) => [k, source.get(k)?.text ?? ''])));
  let requests = 0;
  let last: ReturnType<typeof parseReply> = { ok: false, why: COPY_MSG.badReply, values: new Map() };
  let message = user;
  for (let attempt = 0; attempt <= WRITER.retries; attempt += 1) {
    requests += 1;
    last = parseReply(await client.complete({ system, user: message }), keys);
    if (last.ok) return { values: last.values, requests, why: undefined };
    // prompts.md 5.3: retry once with the error message, then the keys that are still wrong need a human.
    message = `${user}\n\nYour last reply was not usable: ${last.why}. Return the JSON again with exactly these keys: ${keys.join(', ')}.`;
  }
  return { values: last.values, requests, why: last.ok ? undefined : last.why };
}

export interface WriterInput {
  readonly locale: WriterLocale;
  readonly system: string;
  readonly source: ReadonlyMap<string, CopyEntry>;
  readonly keys: readonly string[];
  readonly glossary: Glossary;
  readonly client: WriterClient;
}

export async function writeCopy(input: WriterInput): Promise<WriterOutcome> {
  const drafts: Record<string, Draft> = {};
  const needsHuman: Note[] = [];
  const warnings: Note[] = [];
  let requests = 0;
  for (let i = 0; i < input.keys.length; i += WRITER.batchKeys) {
    const batch = input.keys.slice(i, i + WRITER.batchKeys);
    const answered = await ask(input.client, input.system, batch, input.source);
    requests += answered.requests;
    for (const key of batch) {
      const source = input.source.get(key) as CopyEntry;
      const text = answered.values.get(key);
      if (text === undefined) {
        needsHuman.push({ key, why: answered.why ?? COPY_MSG.badReply });
        continue;
      }
      const verdict = checkFidelity(source.text, text, input.glossary);
      if (!verdict.ok) {
        needsHuman.push({ key, why: verdict.faults.join(', ') });
        continue;
      }
      if (input.locale === 'plain') for (const why of plainWarnings(text)) warnings.push({ key, why });
      const params = paramsFor(source, text);
      const draftKey = input.locale === 'plain' ? `${key}.plain` : key;
      drafts[draftKey] = { text, ...(params ? { params } : {}), ...(source.boundTo ? { boundTo: source.boundTo } : {}) };
    }
  }
  return { drafts, needsHuman, warnings, requests };
}
