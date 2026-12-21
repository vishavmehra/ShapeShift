// Count-and-latency-only logging (docs/security.md §9H, R6). The sanitiser is an allowlist: a field
// that is not a finite number or a short token ([a-z0-9_.:-]) is dropped, so request or response
// text, cookies, keys and IPs cannot reach a log line even by mistake.
import type { LogEntry } from './types';

const KEYS = [
  'event', 'ts', 'status', 'latencyMs', 'alias', 'provider', 'visitor',
  'tokensIn', 'tokensOut', 'outcome', 'reason', 'attempts', 'providerStatus',
] as const;
const SAFE_TOKEN = /^[a-z0-9_.:-]{1,64}$/i;

export function sanitize(e: LogEntry): Record<string, string | number | null> {
  const out: Record<string, string | number | null> = {};
  const src = e as unknown as Record<string, unknown>;
  for (const k of KEYS) {
    const v = src[k];
    if (v === null) out[k] = null;
    else if (typeof v === 'number' && Number.isFinite(v)) out[k] = v;
    else if (typeof v === 'string' && SAFE_TOKEN.test(v)) out[k] = v;
  }
  return out;
}

export function makeLog(sink: (line: string) => void = (l) => console.log(l)): (e: LogEntry) => void {
  return (e) => sink(JSON.stringify(sanitize(e)));
}
