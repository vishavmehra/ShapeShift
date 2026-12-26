// Test helpers: env, cookie, requests, fake providers, SSE reading, and a port of the runtime's
// SSE reader. The runtime itself cannot be imported here (R1: only core/ports may touch it).
import { parseConfig } from '../src/config-parse';
import type { Config } from '../src/config-parse';
import type { Env } from '../src/env';
import type { Deps } from '../src/handler';
import { LimiterCore } from '../src/limiter-core';
import type { Clock } from '../src/limiter-core';
import { memoryLimiter } from '../src/limiter-do';
import { issueSession } from '../src/session';
import type { LogEntry, ProviderCall, ProviderTable, UpstreamReq } from '../src/types';

export const ORIGIN = 'https://site.test';
export const SECRET = 'test-secret-0123456789-0123456789-abcdef';
export const SALT = 'test-salt-0123456789';
export const KEY = 'nb-TESTKEY-must-never-be-logged';
export const MARKER = 'ZEBRA-MARKER-9931'; // stands in for visitor text
export const IP = '203.0.113.77';

export const ALIAS_MAP = JSON.stringify({
  'ss-concierge': {
    provider: 'nebius', model: 'nebius-test', max_tokens: 600, temperature: 0.3,
    fallback: { provider: 'workers-ai', model: 'llama-test' },
  },
  'ss-writer': { provider: 'nebius', model: 'nebius-writer', max_tokens: 800, temperature: 0.2 },
});

export const testEnv = (o: Env = {}): Env => ({
  SS_ENV: 'local', SS_SID_SECRET: SECRET, SS_IP_SALT: SALT, SS_SITE_ORIGINS: ORIGIN,
  SS_ALIAS_MAP: ALIAS_MAP, NEBIUS_API_KEY: KEY, CF_AI_TOKEN: 'cf-token', CF_ACCOUNT_ID: 'acct',
  ...o,
});

// testEnv minus some variables (exactOptionalPropertyTypes forbids setting them to undefined).
export function envWithout(o: Env, ...names: (keyof Env)[]): Env {
  const e: Env = { ...testEnv(o) };
  for (const n of names) delete e[n];
  return e;
}

export function testConfig(o: Env = {}): Config {
  const r = parseConfig(testEnv(o));
  if (!r.ok) throw new Error(`bad test env: ${r.missing.join(',')}`);
  return r.cfg;
}

export class FakeClock implements Clock {
  t = 1_800_000_000_000;
  now = () => this.t;
  sleep = (ms: number) => {
    this.t += ms;
    return Promise.resolve();
  };
}

export const cookie = async (nowMs: number, secret = SECRET) => `ss_sid=${await issueSession(secret, nowMs)}`;

export interface Rig {
  deps: Deps;
  clock: FakeClock;
  logs: LogEntry[];
  core: LimiterCore;
}
export function rig(providers: ProviderTable, env: Env = {}): Rig {
  const cfg = testConfig(env);
  const clock = new FakeClock();
  const core = new LimiterCore(clock);
  const logs: LogEntry[] = [];
  return {
    deps: { cfg, limiter: memoryLimiter(core, cfg.limits), providers, log: (e) => logs.push(e), now: clock.now },
    clock, logs, core,
  };
}

export async function chatRequest(
  clock: FakeClock,
  body: unknown = { model: 'ss-concierge', stream: true, messages: [{ role: 'user', content: MARKER }] },
  o: { origin?: string | null; cookie?: string | null; ip?: string; raw?: string; headers?: Record<string, string>; signal?: AbortSignal } = {},
): Promise<Request> {
  const h = new Headers({ 'Content-Type': 'application/json', 'CF-Connecting-IP': o.ip ?? IP, ...o.headers });
  if (o.origin !== null) h.set('Origin', o.origin ?? ORIGIN);
  const ck = o.cookie === undefined ? await cookie(clock.t) : o.cookie;
  if (ck !== null) h.set('Cookie', ck);
  return new Request('https://site.test/llm/v1/chat/completions', {
    method: 'POST', headers: h, body: o.raw ?? JSON.stringify(body), ...(o.signal ? { signal: o.signal } : {}),
  });
}

const enc = new TextEncoder();
export const frame = (obj: unknown) => `data: ${JSON.stringify(obj)}\n\n`;
export const textFrame = (content: string) => frame({ choices: [{ index: 0, delta: { content }, finish_reason: null }] });
export const sseResponse = (frames: string[]) =>
  new Response(new ReadableStream<Uint8Array>({
    start(c) {
      for (const f of frames) c.enqueue(enc.encode(f));
      c.close();
    },
  }), { status: 200, headers: { 'Content-Type': 'text/event-stream' } });

export interface Fake { call: ProviderCall; seen: UpstreamReq[] }
export function fake(make: (req: UpstreamReq, signal: AbortSignal) => Response | Promise<Response>): Fake {
  const seen: UpstreamReq[] = [];
  return { seen, call: async (req, signal) => (seen.push(req), make(req, signal)) };
}
export const okProvider = (text = 'hello') => fake(() => sseResponse([textFrame(text), 'data: [DONE]\n\n']));
export const statusProvider = (status: number) => fake(() => new Response('upstream says no', { status }));
// 200, one good frame, then the body errors: a failure AFTER the first byte.
export const midStreamFailProvider = () => fake(() => new Response(new ReadableStream<Uint8Array>({
  start(c) { c.enqueue(enc.encode(textFrame('partial'))); },
  pull(c) { c.error(new Error('provider died')); },
}), { status: 200 }));
export const hangingProvider = () => fake((_r, signal) => new Promise<Response>((_res, rej) => {
  signal.addEventListener('abort', () => rej(new Error('aborted')));
}));

export async function readAll(res: Response): Promise<string> {
  return res.text();
}

// Port of the runtime's SSE reader (runtime/llm.js:179-254, 198-224): what the runtime would
// make of a stream. Kept deliberately close to the original; if llm.js changes, update both.
export interface RuntimeView {
  content: string;
  toolCalls: { id: string | undefined; name: string; arguments: string }[];
  finishReason: string | null;
  usage: unknown;
  model: string | null;
  done: boolean;
}
export function runtimeRead(sse: string): RuntimeView {
  const v: RuntimeView = { content: '', toolCalls: [], finishReason: null, usage: null, model: null, done: false };
  for (const raw of sse.split('\n')) {
    const line = raw.trim();
    if (!line || !line.startsWith('data:')) continue;
    const payload = line.slice(5).trim();
    if (payload === '[DONE]') { v.done = true; continue; }
    let j: Record<string, unknown>;
    try { j = JSON.parse(payload) as Record<string, unknown>; } catch { continue; }
    if (typeof j['model'] === 'string') v.model = j['model'];
    if (j['usage']) v.usage = j['usage'];
    const choice = (j['choices'] as { delta?: Record<string, unknown>; finish_reason?: string }[] | undefined)?.[0];
    if (!choice) continue;
    const d = choice.delta ?? {};
    if (typeof d['content'] === 'string') v.content += d['content'];
    for (const tc of (d['tool_calls'] as { index?: number; id?: string; function?: { name?: string; arguments?: string } }[] | undefined) ?? []) {
      const slot = (v.toolCalls[tc.index ?? 0] ??= { id: undefined, name: '', arguments: '' });
      if (tc.id) slot.id = tc.id;
      slot.name += tc.function?.name ?? '';
      slot.arguments += tc.function?.arguments ?? '';
    }
    if (choice.finish_reason) v.finishReason = choice.finish_reason;
  }
  return v;
}
