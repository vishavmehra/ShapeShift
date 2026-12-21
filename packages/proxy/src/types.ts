// Shared types for the proxy. No logic here.

export type RealProviderId = 'gemini' | 'workers-ai' | 'nebius' | 'nvidia';
export type ProviderId = RealProviderId | 'mock';

// docs/api-contracts.md §10L (alias map). `fallback` inherits the alias's token and temperature caps.
export interface AliasEntry {
  provider: RealProviderId;
  model: string;
  maxTokens: number;
  temperature: number;
  responseFormat?: Record<string, unknown>;
  fallback?: { provider: RealProviderId; model: string };
}

// What a provider call receives. Built server-side from the alias: the client never sets model or caps.
export interface UpstreamReq {
  model: string;
  maxTokens: number;
  temperature: number;
  messages: unknown[];
  tools?: unknown[];
  toolChoice?: string;
  responseFormat?: Record<string, unknown>;
}

// A provider call resolves to the provider's streaming (SSE) response.
export type ProviderCall = (req: UpstreamReq, signal: AbortSignal) => Promise<Response>;
export type ProviderTable = Partial<Record<ProviderId, ProviderCall>>;

export interface Limits {
  perMin: number;
  perDay: number;
  ipMult: number;
  cap: number;
  rpm: number;
  breakerMs: number;
  breakerFails: number;
}

export type BreakerView = 'closed' | 'open' | 'half-open';
export type BeginResult =
  | { ok: true }
  | { ok: false; reason: 'global' | 'visitor-min' | 'visitor-day' | 'ip' };
export type SlotResult = 'ok' | 'busy' | 'open';
export interface LimiterHealth {
  breaker: Record<string, BreakerView>;
  capUsed: number;
}

// The only thing the request handler knows about the Durable Object (or its in-memory twin).
export interface LimiterPort {
  begin(a: { visitor: string; ip: string }): Promise<BeginResult>;
  slot(provider: ProviderId, queueMs: number): Promise<SlotResult>;
  report(provider: ProviderId, ok: boolean): Promise<void>;
  health(): Promise<LimiterHealth>;
}

// docs/security.md §9H: counts and latency only. Every field is a number or a short enum-like token.
export interface LogEntry {
  event: 'chat' | 'config';
  ts: number;
  status: number;
  latencyMs: number;
  alias?: string | null;
  provider?: string | null;
  visitor?: string | null;
  tokensIn?: number | null;
  tokensOut?: number | null;
  outcome?: string;
  reason?: string;
  attempts?: number;
  providerStatus?: number | null;
}
