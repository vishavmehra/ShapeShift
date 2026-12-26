// POST /llm/v1/chat/completions. Admission order is docs/flow.md §2.4:
// Origin -> cookie -> body -> rate -> queue -> provider A -> (before first byte only) provider B -> 503.
// Pure orchestration over injected dependencies; nothing here touches Cloudflare directly.
import type { Config } from './config-parse';
import { COPY } from './copy';
import { hashId } from './crypto';
import type { LogReason } from './log';
import { corsHeaders, plain, sse } from './respond';
import { clientIp } from './relay';
import { parseChatBody, readBody } from './request';
import { isTestSid, readCookie, verifySession } from './session';
import { commitStream, openFirstByte } from './stream';
import type { AliasEntry, LimiterPort, LogEntry, ProviderId, ProviderTable, SlotResult, UpstreamReq } from './types';

export interface Deps {
  cfg: Config;
  limiter: LimiterPort;
  providers: ProviderTable;
  log: (e: LogEntry) => void;
  now: () => number;
  waitUntil?: (p: Promise<unknown>) => void;
}

// Primary, then the fallbacks in order (at most 2, D-101). Mock mode replaces the whole chain with the mock provider.
function chain(cfg: Config, e: AliasEntry): { provider: ProviderId; model: string }[] {
  if (cfg.mock) return [{ provider: 'mock', model: e.model }];
  return [{ provider: e.provider, model: e.model }, ...(e.fallbacks ?? [])];
}

export function handlePreflight(request: Request, cfg: Config): Response {
  const origin = request.headers.get('Origin');
  if (origin === null || !cfg.origins.has(origin)) return plain(403, COPY.origin);
  const h = corsHeaders(origin);
  h.set('Access-Control-Allow-Methods', 'POST, OPTIONS');
  h.set('Access-Control-Allow-Headers', 'Content-Type');
  return new Response(null, { status: 204, headers: h });
}

export async function handleChat(request: Request, d: Deps): Promise<Response> {
  const { cfg } = d;
  const t0 = d.now();
  const origin = request.headers.get('Origin');
  const cors = origin !== null && cfg.origins.has(origin) ? corsHeaders(origin) : null;
  const log = (status: number, extra: Partial<LogEntry>) =>
    d.log({ event: 'chat', ts: t0, status, latencyMs: d.now() - t0, ...extra });
  const reject = (status: number, text: string, reason: LogReason, extra: Partial<LogEntry> = {}): Response => {
    log(status, { reason, ...extra });
    return plain(status, text, cors);
  };
  // Reports must never block or fail the response. waitUntil keeps the isolate alive for them.
  const fire = (p: Promise<unknown>) => {
    const safe = p.catch(() => undefined);
    if (d.waitUntil) d.waitUntil(safe);
  };

  if (!cors) return reject(403, COPY.origin, 'origin');
  const sid = await verifySession(readCookie(request.headers.get('Cookie')), cfg.sidSecret, d.now(), cfg.sidTtlS);
  if (!sid) return reject(401, COPY.session, 'cookie');
  const raw = await readBody(request, cfg.maxBodyBytes);
  if (raw === null) return reject(413, COPY.tooLarge, 'size');
  const p = parseChatBody(raw, cfg.aliases);
  if (!p.ok) return reject(400, COPY.badRequest, p.reason);

  // From here on a visitor and an IP exist only as salted hashes. IPv6 is keyed on its /64 (ip.ts).
  // VERIFY IN CLOUDFLARE: CF-Connecting-IP cannot be supplied by the client. Locally miniflare sets it (127.0.0.1); only the
  // deployed edge can show that a client-sent value is overwritten.
  const visitor = await hashId(cfg.ipSalt, sid);
  const ip = await hashId(cfg.ipSalt, `ip:${await clientIp(request, cfg)}`); // D-141: relay-vouched address or CF-Connecting-IP
  const who = { alias: p.alias, visitor };

  try {
    const adm = await d.limiter.begin({ visitor, ip, test: isTestSid(sid) });
    if (!adm.ok) return reject(429, COPY.busy, adm.reason, who);
  } catch {
    return reject(503, COPY.unavailable, 'limiter', who); // fail closed: no counters, no provider spend
  }

  let attempts = 0;
  let providerStatus: number | null = null;
  // D-107: one first-byte budget for the whole chain, counted from the start of the request (queue waits included).
  const left = () => cfg.totalFirstByteMs - (d.now() - t0);
  for (const link of chain(cfg, p.entry)) {
    if (left() <= 0) break; // budget spent: no further entry, same safe 503 below
    const call = d.providers[link.provider];
    // VERIFY IN CLOUDFLARE: request.signal aborts when the client disconnects. Locally (workerd, raw and via wrangler) it
    // fires and the body's cancel() runs once bytes are being written, but a disconnect BEFORE the response starts was not
    // seen within 3 s. So a gone client may keep its provider start and, below, a half-open probe until the attempt ends on
    // its own (provider answer or the first-byte timer); the attempt reports its own outcome, so nothing stays stuck.
    if (!call || request.signal.aborted) continue; // unconfigured provider, or the client left
    let slot: SlotResult;
    try {
      slot = await d.limiter.slot(link.provider, cfg.queueMs);
    } catch {
      return reject(503, COPY.unavailable, 'limiter', who);
    }
    if (slot === 'open') continue; // breaker open: skip, not an attempt
    if (slot === 'busy') return reject(429, COPY.busy, 'queue', { ...who, provider: link.provider });

    // The queue wait may have used the rest of the budget: hand the slot back and stop.
    if (left() <= 0) {
      await d.limiter.release(link.provider).catch(() => undefined);
      break;
    }
    attempts += 1;
    const up: UpstreamReq = {
      model: link.model,
      maxTokens: p.entry.maxTokens,
      temperature: p.entry.temperature,
      messages: p.messages,
      ...(p.tools ? { tools: p.tools } : {}),
      ...(p.toolChoice ? { toolChoice: p.toolChoice } : {}),
      ...(p.entry.responseFormat ? { responseFormat: p.entry.responseFormat } : {}),
    };
    const r = await openFirstByte(call, up, request.signal, Math.min(cfg.firstByteMs, left())); // an entry gets what is left, no more
    if (r.ok) {
      fire(d.limiter.report(link.provider, true));
      const stream = commitStream(r, cfg.firstByteMs, (f) => {
        if (f.outcome === 'stream_error') fire(d.limiter.report(link.provider, false));
        log(200, { ...who, provider: link.provider, attempts, outcome: f.outcome, tokensIn: f.tokensIn, tokensOut: f.tokensOut });
      });
      return sse(stream, cors, link.provider === 'mock');
    }
    providerStatus = r.status;
    if (r.fault) await d.limiter.report(link.provider, false).catch(() => undefined);
    // The client left before the first byte: no verdict on the provider, so give back a half-open probe
    // this request may hold (review 13, #10), instead of leaving the breaker shut for everyone.
    else if (request.signal.aborted) await d.limiter.release(link.provider).catch(() => undefined);
    // Falls through to the fallback: this is "failover once, before the first byte".
  }
  return reject(503, COPY.unavailable, 'providers', { ...who, attempts, providerStatus });
}
