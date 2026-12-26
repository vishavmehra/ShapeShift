// Count-and-latency-only logging (docs/security.md §9H, R6). The sanitiser is a CLOSED-SET allowlist:
// every string field must be one of a fixed list of values (or a 16-hex hashed id), every number a
// bounded integer. Anything else is dropped, so request or response text, cookies, keys and IPs cannot
// reach a log line even by mistake (review 13, S2-6: a character-class filter let IPs and keys through).
import { ALIAS_NAMES, PROVIDER_IDS } from './config';

export const LOG_EVENTS = ['chat', 'config'] as const;
export const LOG_OUTCOMES = ['ok', 'stream_error', 'client_abort'] as const;
export const LOG_REASONS = [
  'origin', 'cookie', 'size', 'json', 'alias', 'messages', 'tools', 'stream',
  'visitor-min', 'visitor-day', 'ip', 'global', 'test-global', 'limiter', 'queue', 'providers',
] as const;
export type LogOutcome = (typeof LOG_OUTCOMES)[number];
export type LogReason = (typeof LOG_REASONS)[number];

export interface LogEntry {
  event: (typeof LOG_EVENTS)[number];
  ts: number;
  status: number;
  latencyMs: number;
  alias?: string | null; // one of ALIAS_NAMES
  provider?: string | null; // one of PROVIDER_IDS
  visitor?: string | null; // 16 hex chars: salted hash, never the cookie
  tokensIn?: number | null;
  tokensOut?: number | null;
  outcome?: LogOutcome;
  reason?: LogReason;
  attempts?: number;
  providerStatus?: number | null;
}

const SETS: Record<string, readonly string[]> = {
  event: LOG_EVENTS, outcome: LOG_OUTCOMES, reason: LOG_REASONS, alias: ALIAS_NAMES, provider: PROVIDER_IDS,
};
const HASH = /^[0-9a-f]{16}$/;
// Inclusive integer bounds. They only have to rule out non-counts; they are not limits.
const INTS: Record<string, readonly [number, number]> = {
  ts: [0, 1e15], status: [100, 599], latencyMs: [0, 3_600_000], tokensIn: [0, 1e8], tokensOut: [0, 1e8],
  attempts: [0, 9], providerStatus: [100, 599],
};
const KEYS = [
  'event', 'ts', 'status', 'latencyMs', 'alias', 'provider', 'visitor',
  'tokensIn', 'tokensOut', 'outcome', 'reason', 'attempts', 'providerStatus',
] as const;

export function sanitize(e: LogEntry): Record<string, string | number | null> {
  const out: Record<string, string | number | null> = {};
  const src = e as unknown as Record<string, unknown>;
  for (const k of KEYS) {
    const v = src[k];
    const set = SETS[k];
    const range = INTS[k];
    if (v === null) out[k] = null;
    else if (typeof v === 'string' && set?.includes(v)) out[k] = v;
    else if (typeof v === 'string' && k === 'visitor' && HASH.test(v)) out[k] = v;
    else if (typeof v === 'number' && range && Number.isInteger(v) && v >= range[0] && v <= range[1]) out[k] = v;
  }
  return out;
}

export function makeLog(sink: (line: string) => void = (l) => console.log(l)): (e: LogEntry) => void {
  return (e) => sink(JSON.stringify(sanitize(e)));
}
