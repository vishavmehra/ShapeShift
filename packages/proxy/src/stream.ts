// Streaming core: failover is only possible until the first byte, so the first read happens here,
// before the client response exists. After that the stream is committed: an upstream failure
// ends it with an error frame and an error, never with a second provider.
import { COPY } from './copy';
import type { ProviderCall, UpstreamReq } from './types';

export interface Opened {
  ok: true;
  first: Uint8Array;
  reader: ReadableStreamDefaultReader<Uint8Array>;
  abort: () => void;
}
export interface Failed {
  ok: false;
  status: number | null; // provider HTTP status, null for network error / timeout / empty stream
  fault: boolean; // counts toward the breaker
}

// 400 and 422 are shaped by the request, not by provider health: they fail over but cannot
// trip the breaker (otherwise one malformed tool schema from a visitor could open it for all).
const REQUEST_SHAPED = new Set([400, 422]);

export async function openFirstByte(
  call: ProviderCall, req: UpstreamReq, clientSignal: AbortSignal, firstByteMs: number,
): Promise<Opened | Failed> {
  const ctl = new AbortController();
  const onClient = () => ctl.abort();
  clientSignal.addEventListener('abort', onClient, { once: true });
  const timer = setTimeout(() => ctl.abort(), firstByteMs);
  const fail = (status: number | null, fault: boolean): Failed => {
    clearTimeout(timer);
    clientSignal.removeEventListener('abort', onClient);
    ctl.abort();
    return { ok: false, status, fault: fault && !clientSignal.aborted };
  };
  try {
    const res = await call(req, ctl.signal);
    if (!res.ok || !res.body) {
      void res.body?.cancel().catch(() => undefined);
      return fail(res.status, !REQUEST_SHAPED.has(res.status));
    }
    const reader = res.body.getReader();
    const r = await reader.read(); // the first-byte timer is still armed here
    if (r.done || r.value.byteLength === 0) return fail(res.status, true);
    clearTimeout(timer);
    return { ok: true, first: r.value, reader, abort: () => ctl.abort() };
  } catch {
    return fail(null, true);
  }
}

// Reads only `usage` numbers out of the SSE lines; keeps no content beyond the current partial line.
// ponytail: no cap on a single line; provider lines are small. Cap it if a provider misbehaves.
class UsageTap {
  private buf = '';
  private dec = new TextDecoder();
  tokensIn: number | null = null;
  tokensOut: number | null = null;

  push(chunk: Uint8Array): void {
    this.buf += this.dec.decode(chunk, { stream: true });
    for (let nl = this.buf.indexOf('\n'); nl >= 0; nl = this.buf.indexOf('\n')) {
      this.line(this.buf.slice(0, nl));
      this.buf = this.buf.slice(nl + 1);
    }
  }

  private line(l: string): void {
    if (!l.startsWith('data:') || !l.includes('"usage"')) return;
    try {
      const u = (JSON.parse(l.slice(5)) as { usage?: { prompt_tokens?: unknown; completion_tokens?: unknown } | null }).usage;
      if (typeof u?.prompt_tokens === 'number') this.tokensIn = u.prompt_tokens;
      if (typeof u?.completion_tokens === 'number') this.tokensOut = u.completion_tokens;
    } catch {
      /* not JSON: ignore, as the runtime does (llm.js:239-243) */
    }
  }
}

export interface Finish {
  outcome: 'ok' | 'stream_error' | 'client_abort';
  tokensIn: number | null;
  tokensOut: number | null;
}

// A frame the runtime ignores (no `choices`, llm.js:202) but a reader can see, followed by a
// stream error so the runtime's turn fails instead of acting on a half-received tool call.
const errorFrame = (): Uint8Array =>
  new TextEncoder().encode(`data: ${JSON.stringify({ error: { message: COPY.streamError, type: 'stream_error' } })}\n\n`);

export function commitStream(o: Opened, onFinish: (f: Finish) => void): ReadableStream<Uint8Array> {
  const tap = new UsageTap();
  let phase: 'first' | 'body' | 'error' = 'first';
  let done = false;
  const finish = (outcome: Finish['outcome']) => {
    if (done) return;
    done = true;
    onFinish({ outcome, tokensIn: tap.tokensIn, tokensOut: tap.tokensOut });
  };
  return new ReadableStream<Uint8Array>({
    async pull(c) {
      if (phase === 'first') {
        phase = 'body';
        tap.push(o.first);
        c.enqueue(o.first);
        return;
      }
      if (phase === 'error') {
        finish('stream_error');
        c.error(new Error('upstream stream failed'));
        return;
      }
      try {
        const r = await o.reader.read();
        if (r.done) {
          finish('ok');
          c.close();
          return;
        }
        tap.push(r.value);
        c.enqueue(r.value);
      } catch {
        o.abort();
        phase = 'error';
        c.enqueue(errorFrame());
      }
    },
    cancel() {
      finish(phase === 'error' ? 'stream_error' : 'client_abort');
      o.abort();
      void o.reader.cancel().catch(() => undefined);
    },
  });
}
