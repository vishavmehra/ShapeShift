// Proxy constants (R9). packages/core/src/config/thresholds.ts does not exist yet; when it does,
// import these from there. Source rows: docs/config-and-thresholds.md §7 unless marked PROPOSED.
import type { AliasEntry } from './types';

export const MINUTE_MS = 60_000;
export const DAY_MS = 86_400_000;
export const COOKIE_NAME = 'ss_sid';

export const ENV_NAMES = ['local', 'preview', 'production'] as const;
export type EnvName = (typeof ENV_NAMES)[number];

// docs/config-and-thresholds.md §11A (CT-19, CT-35): the values that differ by environment, chosen from SS_ENV when no
// variable is set. A variable of the same name still wins. The global cap is the one proxy row of that table; the others
// (signatures, fault injection, debug panel, search evals, models origin) belong to the sites and the build.
// Production's 800 is the §7 value (80% of the pooled provider limits).
export const ENV_VALUES: Record<EnvName, { globalDailyCap: number }> = {
  local: { globalDailyCap: 100 },
  preview: { globalDailyCap: 200 },
  production: { globalDailyCap: 800 },
};

// A test session (the cookie was issued for a page opened with ?ss_session=Pn, session.ts) draws from its own daily pool, on top of the
// global count: it can never use more than this many requests a day, whatever the environment. docs/user-testing.md §7E and §7P:
// "Separate preview cap", "Concierge capped separately": the documented lower cap is the preview one. Never above the environment's own cap.
export const TEST_SESSION_CAP = ENV_VALUES.preview.globalDailyCap;

// §7 defaults. Env name in the comment; each may be overridden by that variable.
export const DEFAULTS = {
  perVisitorMin: 6, // SS_PER_VISITOR_MIN
  perVisitorDay: 60, // SS_PER_VISITOR_DAY
  queueMs: 8_000, // SS_QUEUE_MS
  breakerMs: 60_000, // SS_BREAKER_MS
  breakerFails: 3, // SS_BREAKER_FAILS
  maxBodyKb: 64, // SS_MAX_BODY_KB
  sidTtlS: 86_400, // ss_sid lifetime 24 h
} as const;

// §7 "Range" column. Enforced outside SS_ENV=local; local relaxes the floor to 1 so limits can be
// tested (env.template.md §10C sets SS_PER_VISITOR_MIN=1).
export const RANGES = {
  perVisitorMin: [3, 10],
  perVisitorDay: [30, 120],
  queueMs: [4_000, 10_000],
  breakerMs: [30_000, 120_000],
  breakerFails: [2, 5],
  maxBodyKb: [32, 128],
  totalFirstByteMs: [10_000, 55_000], // D-107: the ceiling stays under Stage 1's 60 s answer cutoff
  conciergeMaxTokens: [400, 800], // SS_MAX_TOKENS_CONCIERGE (§7): concise answers, quota
} as const;

// SS_GLOBAL_DAILY_CAP has no range in §7 ("80% of pool"), but the limiter keeps every admitted visitor and address in ONE stored
// value (limiter-core.ts), so the cap also bounds that value: 5,000 admitted requests is about 1 MB of state. A larger value
// is clamped to this, never refused, so raising the cap for the judges can not turn into a configuration failure (T-713).
// VERIFY IN CLOUDFLARE: a SQLite-backed Durable Object accepts a stored value of about 1 MB (the documented limit is 2 MB).
export const CAP_CEILING = 5_000;

// docs/models.md §3.1 request budgets for ss-concierge. The output cap is enforced (alias max_tokens, or SS_MAX_TOKENS_CONCIERGE).
// The prompt is built by the runtime in the browser, so the proxy cannot shrink it: it only measures it (tokensIn in the log,
// scripts/measure-latency.mjs). The one hotel turn measured on 2026-12-21 was about 9.7k tokens in (models.md §2.4), above this range.
export const BUDGETS = {
  conciergeOutputTokens: 600,
  conciergePromptTokens: [1_500, 3_000],
} as const;

// Decided by the orchestrator 2026-12-21 (D-41); docs/config-and-thresholds.md §7 rows to follow.
// The doc names a provider "slot" (technical-doc §12)
// and a per-IP limit (security.md TB-4) but gave no numbers.
export const PROPOSED = {
  providerRpm: 10, // SS_PROVIDER_RPM: provider starts per minute (the "slot"); VERIFY IN PROVIDER free-tier RPM
  ipMult: 3, // SS_PER_IP_MULT: per-IP limits = this x the per-visitor limits (shared Wi-Fi fairness)
  firstByteMs: 30_000, // SS_FIRST_BYTE_MS: provider silence before failover; 30 s allows thinking models (revisit after U-10)
  //                      Also the longest silence between chunks once the stream has started (stream.ts), then it errors.
  totalFirstByteMs: 45_000, // SS_TOTAL_FIRST_BYTE_MS (D-107): first-byte budget for the WHOLE chain; three silent providers would otherwise
  //                      take ~3 x firstByteMs, past the 60 s Stage 1 cutoff. 45 s = one full 30 s entry plus 15 s for the next.
  healthTtlMs: 10_000, // /llm/health reuses one limiter read for this long per isolate (review 13 #8); the cap % lags by at most this
  tapLineMax: 65_536, // longest SSE line the usage tap buffers (review 13 #14); same size as SS_MAX_BODY_KB's default
} as const;

// docs/api-contracts.md §8.1 / §10L: only these names are ever accepted from a client.
export const ALIAS_NAMES = ['ss-concierge', 'ss-writer', 'ss-planner'] as const;
export const REAL_PROVIDERS = ['workers-ai', 'nebius', 'nvidia', 'anthropic'] as const;
export const MAX_FALLBACKS = 2; // D-101: alias fallback list length
// D-141: a relay (Vercel rewrite or server-side hop) vouches for the real client address with these two request headers.
// The forwarded address counts only when the secret header equals SS_RELAY_SECRET; a client that guesses the names gains nothing.
export const RELAY_HEADERS = { secret: 'x-ss-relay-secret', ip: 'x-ss-client-ip' } as const;
// D-101: the model an alias entry gets when it names provider anthropic and no model.
export const ANTHROPIC_DEFAULT_MODEL = 'claude-sonnet-5-5'; // D-133 (was claude-opus-5-5)
export const PROVIDER_IDS = [...REAL_PROVIDERS, 'mock'] as const;
export const MAX_TOKENS_RANGE = [64, 2048] as const; // §10L

// D-101: Anthropic Messages API over raw HTTPS (the proxy has no dependencies, so no SDK). Values come from the claude-api
// reference (curl/examples.md, shared/tool-use-concepts.md, shared/error-codes.md).
export const ANTHROPIC = {
  url: 'https://api.anthropic.com/v1/messages',
  version: '2026-10-21', // anthropic-version header
  beta: 'server-side-fallback-2026-07-01', // needed for fallbacks: "default"
  effort: 'low', // output_config.effort for chat; no thinking field is sent (D-133: omitted = adaptive thinking on claude-sonnet-5-5)
  // PROPOSED: adaptive thinking can spend max_tokens before the answer, so the alias cap (600 for the other providers) is
  // raised to this floor for Claude only. It is a ceiling, not a spend; confirmed or changed by the live run.
  minMaxTokens: 2048,
} as const;

// D-43 (scratchpad/decisions-batch-2.txt): the browser-facing proxy serves ss-concierge only. The map may still
// name the other aliases (they are validated), but they are refused with 400. ss-writer is a build-time alias.
export const SERVED_ALIASES = ['ss-concierge'] as const;

// Mock mode serves this when SS_ALIAS_MAP is absent. Caps from docs/models.md §2.2.
export const MOCK_ALIAS_MAP: ReadonlyMap<string, AliasEntry> = new Map([
  ['ss-concierge', { provider: 'nebius', model: 'mock', maxTokens: BUDGETS.conciergeOutputTokens, temperature: 0.3 }],
]);
