// `shapeshift copy` (ss-writer, models.md 1, 2.1, 2.2, 7.2, 11D; prompts.md 5; content.md 4): the writer's settings. CLI
// settings, not engine thresholds (R9): caps and temperature are models.md 2.2's `ss-writer` row; the rest are batching and
// the checks of prompts.md 5.3.
export const WRITER = {
  /** models.md 2.2: ss-writer, max_tokens 800, temperature 0.2. */
  maxTokens: 800,
  temperature: 0.2,
  /** Strings per request. Hindi runs to about 40 tokens a string with its key, so ten fit the 800-token cap. */
  batchKeys: 10,
  /** prompts.md 5.3: invalid JSON or a key mismatch is retried once with the error; a second failure is "needs human". */
  retries: 1,
  /** One request's wait, ms. Build time tolerates slow (models.md 2.3), but a stalled socket must not hang the build. */
  timeoutMs: 60_000,
  /** prompts.md 5.1: plain English is at most 15 words a sentence and avoids these words (a warning, not a failure). */
  plainMaxWords: 15,
  bannedWords: ['simply', 'just', 'easy'],
  /** Keys a model must never reword (D-78, D-92) are the table's `noModel` and its prefixes; these are model-facing or Roman by rule (content.md 5). */
  skipPrefixes: ['reason.', 'request.refuse.', 'input.voice.', 'cmd.', 'alias.', 'ordinal.'],
  /** Suffixes of the variants a site writes by hand beside a key; a plain draft is never made of one. */
  variantSuffixes: ['.plain', '.one', '.run', '.hold'],
  /** The locales the writer drafts, the prompt file of each, and the locale tag a draft table carries. */
  locales: {
    plain: { prompt: 'prompts/writer-plain.txt', tag: undefined, file: 'copy/plain.draft.json' },
    hi: { prompt: 'prompts/writer-hi.txt', tag: 'hi-IN', file: 'copy/hi.draft.json' },
  },
  /** The draft's `reviewedBy`: a person replaces it after reading every string (content.md 4 step 5). */
  pending: 'pending',
} as const;

export type WriterLocale = keyof typeof WRITER.locales;
export const isWriterLocale = (x: string): x is WriterLocale => Object.hasOwn(WRITER.locales, x);

/**
 * VERIFY IN PROVIDER: the model ids and the endpoints below, before the first real run (NEW-18: Nebius first, Anthropic
 * claude-sonnet-5-5 as the fallback; nothing else). Nebius speaks the OpenAI chat-completions shape; Anthropic the Messages
 * shape. The key names are env.template.md's; a value is read from the environment only and never printed.
 */
export const PROVIDERS = [
  { id: 'nebius', shape: 'chat', url: 'https://api.studio.nebius.com/v1/chat/completions', model: 'meta-llama/Llama-3.3-70B-Instruct', keyEnv: 'NEBIUS_API_KEY' },
  { id: 'anthropic', shape: 'messages', url: 'https://api.anthropic.com/v1/messages', model: 'claude-sonnet-5-5', keyEnv: 'ANTHROPIC_API_KEY' },
] as const;

/**
 * VERIFY IN PROVIDER: the Messages request the proxy already sends (packages/proxy config.ts ANTHROPIC, D-101/D-133): the header
 * version, `output_config.effort`, no sampling fields (claude-sonnet-5-5 refuses non-default ones) and a max_tokens floor, since
 * adaptive thinking spends max_tokens before the answer. The floor is a ceiling, not a spend.
 */
export const ANTHROPIC_CALL = { version: '2026-10-21', effort: 'low', minMaxTokens: 2048 } as const;
