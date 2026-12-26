// docs/checklist.md section 8, "Proxy change checklist" (T-710), as something that runs. Each of the seven items names the test that proves it and this
// file fails if that test is renamed or deleted; item 6 (the three fault names of bugs.md 4B, `proxy_429`, `proxy_down`, `provider_fail`) is run here, through the
// real handler, not only named. `npm test -w @shapeshift/proxy -- checklist-8` is the checklist.
import { describe, expect, it } from 'vitest';
import { COPY } from '../src/copy';
import { handleChat } from '../src/handler';
import { memoryLimiter } from '../src/limiter-do';
import { chatRequest, okProvider, rig, statusProvider } from './helpers';

const files = import.meta.glob('./*.test.ts', { query: '?raw', import: 'default', eager: true }) as Record<string, string>;
const EVIDENCE: readonly [item: number, what: string, file: string, mention: string][] = [
  [1, 'no request or response content logged', 'handler-stream', 'no request or response text, cookie, IP or key reaches any log entry'],
  [2, 'rate limits and the global cap', 'limiter-core', 'global daily cap'],
  [2, 'the cap default follows SS_ENV', 'env-values', 'the global cap default follows SS_ENV'],
  [3, 'alias allowlist enforced', 'handler-stream', 'only ss-concierge is served'],
  [4, 'body size limit enforced', 'handler-admission', '413 over 64 KB'],
  [5, 'failover only before the first byte', 'handler-stream', 'NO failover after the first byte'],
  [7, 'secrets only in the environment (placeholders refused outside local)', 'hardening-s3', 'the copied example file is refused outside local'],
];

describe('docs/checklist.md section 8 evidence exists', () => {
  it.each(EVIDENCE)('item %i: %s', (_item, _what, file, mention) => {
    const text = files[`./${file}.test.ts`];
    expect(text, `test file ${file}.test.ts`).toBeDefined();
    expect(text, `"${mention}" in ${file}.test.ts`).toContain(mention);
  });
});

describe('item 6: the proxy faults, through the handler', () => {
  const ask = async (r: ReturnType<typeof rig>) => {
    const res = await handleChat(await chatRequest(r.clock), r.deps);
    return { status: res.status, type: res.headers.get('Content-Type') ?? '', text: await res.text() };
  };

  it('proxy_429: at the daily cap the answer is 429 and a plain "busy" body, no provider is called, and nothing is retried', async () => {
    const p = okProvider();
    const r = rig({ nebius: p.call }, { SS_GLOBAL_DAILY_CAP: '1' });
    expect((await ask(r)).status).toBe(200);
    const out = await ask(r);
    expect(out).toMatchObject({ status: 429, text: COPY.busy });
    expect(out.type).toMatch(/^text\/plain/);
    expect(p.seen).toHaveLength(1);
  });

  it('proxy_down: no provider, or no limiter, is a 503 with the plain "you can still book" body and no provider spend', async () => {
    const none = await ask(rig({}));
    expect(none).toMatchObject({ status: 503, text: COPY.unavailable });
    const p = okProvider();
    const r = rig({ nebius: p.call });
    r.deps.limiter = { ...memoryLimiter(r.core, r.deps.cfg.limits), begin: () => Promise.reject(new Error('down')) };
    expect(await ask(r)).toMatchObject({ status: 503, text: COPY.unavailable });
    expect(p.seen).toHaveLength(0);
  });

  it('provider_fail: the first provider answers 500, the fallback serves once, each is called once', async () => {
    const a = statusProvider(500);
    const b = okProvider('from the fallback');
    const out = await ask(rig({ nebius: a.call, 'workers-ai': b.call }));
    expect(out.status).toBe(200);
    expect(out.text).toContain('from the fallback');
    expect([a.seen.length, b.seen.length]).toEqual([1, 1]);
  });
});
