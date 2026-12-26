// Shared types for the proxy. No logic here.

export type RealProviderId = 'workers-ai' | 'nebius' | 'nvidia' | 'anthropic';
export type ProviderId = RealProviderId | 'mock';

// docs/api-contracts.md §10L (alias map). `fallback` inherits the alias's token and temperature caps.
export interface AliasLink {
  provider: RealProviderId;
  model: string;
}
export interface AliasEntry {
  provider: RealProviderId;
  model: string;
  maxTokens: number;
  temperature: number;
  responseFormat?: Record<string, unknown>;
  fallbacks?: AliasLink[]; // ordered, at most 2 (D-101); the map also accepts one object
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
  testCap?: number; // the share of `cap` a test session (ss_sid marked by ?ss_session=Pn) may use: separate, lower (config.ts TEST_SESSION_CAP); absent = no separate pool
  rpm: number;
  breakerMs: number;
  breakerFails: number;
}

export type BreakerView = 'closed' | 'open' | 'half-open';
export type BeginResult =
  | { ok: true }
  | { ok: false; reason: 'global' | 'test-global' | 'visitor-min' | 'visitor-day' | 'ip' };
export type SlotResult = 'ok' | 'busy' | 'open';
export interface LimiterHealth {
  breaker: Record<string, BreakerView>;
  capUsed: number;
}

// The only thing the request handler knows about the Durable Object (or its in-memory twin).
export interface LimiterPort {
  begin(a: { visitor: string; ip: string; test?: boolean }): Promise<BeginResult>;
  slot(provider: ProviderId, queueMs: number): Promise<SlotResult>;
  report(provider: ProviderId, ok: boolean): Promise<void>;
  // The caller held the half-open probe and ended without a verdict (client left): hand it back.
  release(provider: ProviderId): Promise<void>;
  health(): Promise<LimiterHealth>;
}

export type { LogEntry } from './log';
