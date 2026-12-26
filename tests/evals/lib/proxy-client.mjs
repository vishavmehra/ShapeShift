// A small client for the site's own model proxy (POST /llm/v1/chat/completions), the same door the pages use:
// a session cookie first (POST /llm/v1/session), then streamed chat. It reads the SSE the way the runtime does
// (runtime/llm.js: delta.content pieces, delta.tool_calls in pieces, a finish_reason, [DONE]).
// The proxy limits a visitor to a few calls a minute and a provider to about ten starts a minute (docs/models.md,
// packages/proxy/src/config.ts), so the client takes a fresh session every few calls and, on a 429, waits and retries.
// `fetchImpl` is injectable so the tests can run the real proxy handler in the same process.

export class ProxyError extends Error {
  constructor(status, text) {
    super(`proxy answered ${status}: ${String(text).slice(0, 160)}`);
    this.name = 'ProxyError';
    this.status = status;
  }
}

/** Parse a whole SSE body into what the runtime would see. */
export function parseSse(sse) {
  const out = { content: '', toolCalls: [], finishReason: null, usage: null, done: false };
  for (const raw of String(sse).split('\n')) {
    const line = raw.trim();
    if (!line.startsWith('data:')) continue;
    const payload = line.slice(5).trim();
    if (payload === '[DONE]') {
      out.done = true;
      continue;
    }
    let json;
    try {
      json = JSON.parse(payload);
    } catch {
      continue;
    }
    if (json.usage) out.usage = json.usage;
    const choice = json.choices?.[0];
    if (!choice) continue;
    const delta = choice.delta ?? {};
    if (typeof delta.content === 'string') out.content += delta.content;
    for (const tc of delta.tool_calls ?? []) {
      const slot = (out.toolCalls[tc.index ?? 0] ??= { id: undefined, name: '', arguments: '' });
      if (tc.id) slot.id = tc.id;
      slot.name += tc.function?.name ?? '';
      slot.arguments += tc.function?.arguments ?? '';
    }
    if (choice.finish_reason) out.finishReason = choice.finish_reason;
  }
  out.toolCalls = out.toolCalls.filter(Boolean);
  return out;
}

const cookieOf = (res) => {
  const all = typeof res.headers.getSetCookie === 'function' ? res.headers.getSetCookie() : [res.headers.get('set-cookie') ?? ''];
  return all.map((c) => c.split(';')[0]).find((c) => c.startsWith('ss_sid=')) ?? '';
};

/**
 * @param {{ base: string, fetchImpl?: typeof fetch, retries?: number, retryWaitMs?: number, sessionCalls?: number,
 *           sleep?: (ms: number) => Promise<void>, onWait?: (message: string) => void }} options
 */
export function createClient({ base, fetchImpl = globalThis.fetch, retries = 3, retryWaitMs = 15_000, sessionCalls = 5, minIntervalMs = 0, now = () => Date.now(), sleep = (ms) => new Promise((r) => setTimeout(r, ms)), onWait = () => {} }) {
  const origin = new URL(base).origin;
  let cookie = '';
  let used = 0;
  let lastCall = Number.NEGATIVE_INFINITY;
  const stats = { calls: 0, retries: 0, sessions: 0 };

  async function newSession() {
    stats.sessions += 1;
    const res = await fetchImpl(`${base}/llm/v1/session`, { method: 'POST', headers: { Origin: origin } });
    let found = cookieOf(res);
    if (!found) {
      // A page-served origin hands the cookie out on its first page instead (middleware.ts).
      const page = await fetchImpl(`${base}/`, { headers: { Accept: 'text/html' } });
      found = cookieOf(page);
    }
    if (!found) throw new ProxyError(res.status, 'no session cookie from /llm/v1/session or the page');
    cookie = found;
    used = 0;
  }

  /** The proxy lets a provider start about ten calls a minute: leave minIntervalMs between calls rather than hit it. */
  async function pace() {
    const wait = lastCall + minIntervalMs - now();
    if (wait > 0) await sleep(wait);
    lastCall = now();
  }

  return {
    stats,
    /** GET /llm/health: the local proxy says which providers it has; production says only ok. */
    async health() {
      const res = await fetchImpl(`${base}/llm/health`);
      const body = await res.json().catch(() => ({}));
      return { status: res.status, body };
    },
    /** One streamed chat call. `bodyJson` is the exact request body, as a string. */
    async chat(bodyJson) {
      for (let attempt = 0; ; attempt += 1) {
        if (!cookie || used >= sessionCalls) await newSession();
        used += 1;
        stats.calls += 1;
        await pace();
        const res = await fetchImpl(`${base}/llm/v1/chat/completions`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Origin: origin, Cookie: cookie },
          body: bodyJson,
        });
        if (res.status === 429 && attempt < retries) {
          const why = await res.text();
          stats.retries += 1;
          onWait(`rate limited (${why.slice(0, 80)}); waiting ${Math.round(retryWaitMs / 1000)} s, retry ${attempt + 1} of ${retries}`);
          await sleep(retryWaitMs);
          used = sessionCalls; // a fresh visitor budget for the retry
          continue;
        }
        if (!res.ok) throw new ProxyError(res.status, await res.text());
        const parsed = parseSse(await res.text());
        return { ...parsed, route: res.headers.get('x-nsdeploy-llm-route') === 'mock' ? 'mock' : 'real' };
      }
    },
  };
}
