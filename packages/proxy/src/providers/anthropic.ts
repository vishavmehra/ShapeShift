// Anthropic provider (D-101): raw fetch to POST /v1/messages, no SDK (the proxy has zero dependencies, R8).
// The call returns an OpenAI-shaped SSE Response, so the handler, stream and breaker code stay provider-neutral.
// Nothing is returned until the first answer frame exists, so thinking, a refusal or an error event before it can still
// fail over cleanly; each such failure becomes a body-less Response with a status the handler already understands.
import { ANTHROPIC } from '../config';
import type { ProviderCall } from '../types';
import { toMessagesBody } from './anthropic-request';
import { SseJson, Translator } from './anthropic-stream';
import type { End } from './anthropic-stream';

type FetchFn = (url: string, init: RequestInit) => Promise<Response>;
const enc = new TextEncoder();
const bytes = (frames: string[]) => enc.encode(frames.join(''));

export function anthropicProvider(key: string, fetchFn: FetchFn): ProviderCall {
  return async (req, signal) => {
    const res = await fetchFn(ANTHROPIC.url, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-api-key': key,
        'anthropic-version': ANTHROPIC.version,
        'anthropic-beta': ANTHROPIC.beta,
      },
      body: JSON.stringify(toMessagesBody(req)),
      // A redirect would replay x-api-key elsewhere; 'manual' hands the 3xx back (workerd rejects 'error', providers/index.ts).
      redirect: 'manual',
      signal,
    });
    // Status only: the provider's error body is never read or forwarded.
    if (!res.ok || !res.body) {
      void res.body?.cancel().catch(() => undefined);
      return new Response(null, { status: res.ok ? 502 : res.status });
    }
    const reader = res.body.getReader();
    const sse = new SseJson();
    const tr = new Translator();
    let end: End | undefined;

    // Read upstream until at least one frame, or the stream ends. Frames that arrive together are returned together.
    const pump = async (): Promise<string[]> => {
      const frames: string[] = [];
      while (frames.length === 0 && !end) {
        const r = await reader.read();
        const events = sse.push(r.done ? null : r.value);
        for (const ev of events) {
          const s = tr.feed(ev);
          frames.push(...s.frames);
          end = s.end ?? end;
        }
        if (r.done && !end) {
          const s = tr.close();
          frames.push(...s.frames);
          end = s.end;
        }
      }
      return frames;
    };

    let first: string[];
    try {
      first = await pump();
    } catch (e) {
      void reader.cancel().catch(() => undefined);
      throw e;
    }
    if (first.length === 0 && end && end !== 'done') {
      void reader.cancel().catch(() => undefined);
      return new Response(null, { status: end.failed });
    }
    const body = new ReadableStream<Uint8Array>({
      start(c) {
        c.enqueue(bytes(first));
        if (end === 'done') c.close();
        else if (end) c.error(new Error('provider stream failed'));
      },
      async pull(c) {
        if (end) return;
        try {
          const frames = await pump();
          if (frames.length > 0) c.enqueue(bytes(frames));
          if (end === 'done') c.close();
          else if (end) c.error(new Error('provider stream failed')); // after output: the caller turns this into the error frame
        } catch (e) {
          c.error(e);
        }
      },
      cancel() {
        void reader.cancel().catch(() => undefined);
      },
    });
    return new Response(body, { status: 200, headers: { 'Content-Type': 'text/event-stream' } });
  };
}
