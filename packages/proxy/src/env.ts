// Raw bindings as Cloudflare hands them over: strings or undefined. docs/env.template.md §2, §6.1.
import type { DurableObjectNamespaceLike } from './cf-types';

export interface Env {
  SS_ENV?: string;
  SS_SID_SECRET?: string;
  SS_IP_SALT?: string;
  SS_SITE_ORIGINS?: string;
  SS_ALIAS_MAP?: string;
  SS_MOCK_PROVIDER?: string; // "true" is honoured only when SS_ENV=local
  SS_MOCK_CANNED?: string; // local mock only: canned answers by prompt hash (packages/proxy/mocks/), set by the dev scripts
  SS_MAX_TOKENS_CONCIERGE?: string; // optional output cap for ss-concierge, 400 to 800 (config-and-thresholds.md §7)
  CF_ACCOUNT_ID?: string;
  CF_AI_TOKEN?: string;
  NEBIUS_API_KEY?: string;
  NVIDIA_API_KEY?: string;
  ANTHROPIC_API_KEY?: string;
  SS_GLOBAL_DAILY_CAP?: string;
  SS_PER_VISITOR_MIN?: string;
  SS_PER_VISITOR_DAY?: string;
  SS_QUEUE_MS?: string;
  SS_BREAKER_MS?: string;
  SS_BREAKER_FAILS?: string;
  SS_MAX_BODY_KB?: string;
  SS_PROVIDER_RPM?: string;
  SS_PER_IP_MULT?: string;
  SS_FIRST_BYTE_MS?: string;
  SS_TOTAL_FIRST_BYTE_MS?: string;
  SS_RELAY_SECRET?: string; // D-141: shared with the relay; unset or empty = forwarded client addresses are never trusted
  LIMITER?: DurableObjectNamespaceLike;
}
