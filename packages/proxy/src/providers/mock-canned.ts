// Canned mock answers (T-717; technical-doc §8, dependencies.md §12E): packages/proxy/mocks/<alias>.json maps the hash of a
// prompt to a fixed answer, so a local run shows a real-looking Concierge answer with no key and no quota.
// The dev scripts read that file and hand it over as the SS_MOCK_CANNED binding, so nothing from mocks/ is bundled into a deployed
// Function, and the binding is honoured only in mock mode, which exists only when SS_ENV=local (config-parse.ts).
// File shape: { "v": 1, "alias": "ss-concierge", "answers": [ { "prompt": "...", "text": "..." } ] }; an entry may carry
// "hash" (see promptHash) instead of "prompt" when the prompt should not be kept in the file.
import { SERVED_ALIASES } from '../config';

export const CANNED_VERSION = 1;
export const CANNED_MAX_BYTES = 32_768; // the file travels as one binding on a command line
export const CANNED_MAX_ANSWERS = 50;
export const CANNED_TEXT_MAX_CHARS = 2_000; // PEER_TEXT_MAX_CHARS scale: a canned answer is one short reply
export const PROMPT_HASH_CHARS = 16; // hex characters kept, the same width as the limiter's hashed ids

export interface CannedSet {
  alias: string;
  byHash: ReadonlyMap<string, string>; // promptHash -> answer text
}

// The prompt a visitor typed, made comparable: trimmed, lower-cased, whitespace collapsed.
export const normalisePrompt = (s: string): string => s.trim().toLowerCase().replace(/\s+/g, ' ');

// SHA-256 of the normalised prompt, first PROMPT_HASH_CHARS hex characters.
export async function promptHash(prompt: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(normalisePrompt(prompt)));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('').slice(0, PROMPT_HASH_CHARS);
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const HASH = new RegExp(`^[0-9a-f]{${PROMPT_HASH_CHARS}}$`);

// null = not usable (the mock then answers as it did before canned files existed). Never throws.
export async function parseCanned(raw: string): Promise<CannedSet | null> {
  if (raw.length > CANNED_MAX_BYTES) return null;
  let j: unknown;
  try {
    j = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!isObj(j) || j['v'] !== CANNED_VERSION || !SERVED_ALIASES.some((a) => a === j['alias'])) return null;
  const list = j['answers'];
  if (!Array.isArray(list) || list.length > CANNED_MAX_ANSWERS) return null;
  const byHash = new Map<string, string>();
  for (const e of list) {
    if (!isObj(e) || typeof e['text'] !== 'string' || e['text'] === '' || e['text'].length > CANNED_TEXT_MAX_CHARS) return null;
    const { prompt, hash } = e;
    if ((typeof prompt === 'string') === (typeof hash === 'string')) return null; // exactly one of the two
    const key = typeof prompt === 'string' ? (prompt.trim() === '' ? null : await promptHash(prompt)) : hash;
    if (typeof key !== 'string' || !HASH.test(key) || byHash.has(key)) return null;
    byHash.set(key, e['text']);
  }
  return { alias: j['alias'] as string, byHash };
}

// The last user message decides: a hit answers with the canned text, no tool call.
export async function cannedAnswer(set: CannedSet, lastUser: string): Promise<string | null> {
  return set.byHash.get(await promptHash(lastUser)) ?? null;
}
