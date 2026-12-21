// Provider table: which providers are configured, and how to call each.
// Gemini, Workers AI, Nebius and NVIDIA are called through their OpenAI-compatible chat-completions endpoint;
// Anthropic has its own Messages API and is translated in ./anthropic (D-101).
// No real key exists yet; nothing here has run against a live provider.
import type { Config } from '../config-parse';
import type { ProviderCall, ProviderTable, RealProviderId, UpstreamReq } from '../types';
import { anthropicProvider } from './anthropic';
import { mockProvider } from './mock';

type FetchFn = (url: string, init: RequestInit) => Promise<Response>;

// VERIFY IN PROVIDER: each endpoint URL below (and that `stream: true` + `tools` + `max_tokens`
// are accepted on it) before the first real call.
// `usage`: the provider is known to accept stream_options.include_usage and then reports token counts for the log.
function endpoint(id: RealProviderId, s: Config['secrets']): { url: string; key: string; usage?: true } | null {
  switch (id) {
    case 'gemini':
      // Proven live on 2026-12-21 (U-10 on Gemini): the endpoint accepts include_usage and adds a usage object to the stream.
      return s.gemini ? { url: 'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions', key: s.gemini, usage: true } : null;
    case 'workers-ai':
      return s.cfAiToken && s.cfAccountId
        ? { url: `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(s.cfAccountId)}/ai/v1/chat/completions`, key: s.cfAiToken }
        : null;
    case 'nebius':
      // Proven live on 2026-12-21 (U-10 run): the endpoint streams tool calls and accepts include_usage.
      return s.nebius ? { url: 'https://api.studio.nebius.com/v1/chat/completions', key: s.nebius, usage: true } : null;
    case 'nvidia':
      return s.nvidia ? { url: 'https://integrate.api.nvidia.com/v1/chat/completions', key: s.nvidia } : null;
    case 'anthropic':
      return null; // not OpenAI-shaped: built in buildProviders
  }
}

// Only fields we choose reach the provider: alias model and caps, never the client's.
// Messages and tools pass through untouched so unknown fields (Gemini 3's tool-call
// extra_content, runtime/llm.js:218-220) survive the round trip.
function body(req: UpstreamReq, usage: boolean): string {
  return JSON.stringify({
    model: req.model,
    messages: req.messages,
    stream: true,
    // VERIFY IN PROVIDER: the other providers accept stream_options.include_usage; until then they are not asked.
    ...(usage ? { stream_options: { include_usage: true } } : {}),
    max_tokens: req.maxTokens,
    temperature: req.temperature,
    ...(req.tools ? { tools: req.tools } : {}),
    ...(req.toolChoice ? { tool_choice: req.toolChoice } : {}),
    ...(req.responseFormat ? { response_format: req.responseFormat } : {}),
  });
}

export const REAL_IDS: readonly RealProviderId[] = ['gemini', 'workers-ai', 'nebius', 'nvidia', 'anthropic'];

export function buildProviders(cfg: Config, fetchFn: FetchFn = (u, i) => fetch(u, i)): ProviderTable {
  if (cfg.mock) return { mock: mockProvider };
  const table: ProviderTable = {};
  if (cfg.secrets.anthropic) table.anthropic = anthropicProvider(cfg.secrets.anthropic, fetchFn);
  for (const id of REAL_IDS) {
    const ep = endpoint(id, cfg.secrets);
    if (!ep) continue;
    const call: ProviderCall = (req, signal) =>
      fetchFn(ep.url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${ep.key}` },
        body: body(req, ep.usage === true),
        // A redirect would re-send the Authorization header to wherever it points (review 13, #13). 'manual' hands
        // the 3xx back, and openFirstByte treats any non-ok status as a failed attempt. Not 'error': workerd rejects
        // it ("Invalid redirect value") unless the fetch_redirect_error compat flag is set, which would fail every call.
        // Proven in workerd (wrangler 4.176.0, compatibility_date 2026-12-01): manual returns the 302, error throws.
        redirect: 'manual',
        signal,
      });
    table[id] = call;
  }
  return table;
}
