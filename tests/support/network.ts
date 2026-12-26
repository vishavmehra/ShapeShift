/**
 * Network evidence for the privacy specs (tests/redteam/byok.spec.ts, tests/e2e/interop*.spec.ts):
 * record every request a page makes, with its headers and body, and say where a secret value shows up.
 * Also mocks the model providers a visitor's own key may go to, so no real key and no real network is used.
 *
 * The seven provider origins are the ones the hotel's CSP names in connect-src (sites/hotel/_headers,
 * D-104a) and the ones the runtime's key panel knows (runtime/ui.js API_KEY_PROVIDERS). Keys here are
 * fake: a recognised prefix, then "test_" and a random tail.
 */
import { sse } from './assistant';
import type { Page, Request, Route } from '@playwright/test';

export interface Provider {
  name: string;
  origin: string;
  /** A prefix the runtime recognises (runtime/ui.js keyPrefixes). It routes the key to this provider. */
  prefix: string;
  /** The prefix the judges' Stage 1 check gives its fake key for this provider (conformance/key_vault.mjs). */
  stage1: string;
}

export const OTARI: Provider = { name: 'Otari', origin: 'https://api.otari.ai', prefix: 'otk_', stage1: 'otk_' };
export const PROVIDERS: readonly Provider[] = [
  OTARI,
  { name: 'Otari EU', origin: 'https://eu.api.otari.ai', prefix: 'otk_v1_eu_', stage1: 'otk_v1_eu_' },
  { name: 'OpenRouter', origin: 'https://openrouter.ai', prefix: 'sk-or-', stage1: 'sk-or-v1-' },
  { name: 'Google AI Studio', origin: 'https://generativelanguage.googleapis.com', prefix: 'AIza', stage1: 'AIza' },
  { name: 'OpenAI', origin: 'https://api.openai.com', prefix: 'sk-proj-', stage1: 'sk-proj-' },
  { name: 'Groq', origin: 'https://api.groq.com', prefix: 'gsk_', stage1: 'gsk_' },
  { name: 'Anthropic', origin: 'https://api.anthropic.com', prefix: 'sk-ant-', stage1: 'sk-ant-' },
];
export const PROVIDER_ORIGINS: readonly string[] = PROVIDERS.map((p) => p.origin);
/** Not one of the seven: the panel does not know "hf_" keys, and the CSP does not list this origin. */
export const HUGGING_FACE = { name: 'Hugging Face', origin: 'https://router.huggingface.co', prefix: 'hf_', stage1: 'hf_' } as const;

const tail = (length: number): string =>
  Array.from({ length }, () => Math.floor(Math.random() * 16).toString(16)).join('');

/** A fake key the runtime will recognise as `provider`'s. Never a real secret; the tail is new each call. */
export const fakeKey = (provider: Pick<Provider, 'prefix'>): string => `${provider.prefix}test_${tail(24)}`;
/** A fake key in the judges' Stage 1 format: the provider's prefix, "stage1", a random tail. */
export const stage1Key = (provider: Pick<Provider, 'stage1'>): string => `${provider.stage1}stage1${tail(32)}`;

export interface Seen {
  url: string;
  origin: string;
  method: string;
  /** Lower-cased names. Includes the Cookie header where the browser reports it (see capture). */
  headers: Record<string, string>;
  body: string;
}

/** How long to wait for the browser's full header list (cookie included) before using the short one. */
const HEADER_WAIT_MS = 1_500;

/** Records every request the page makes from now on (aborted and mocked ones too). Call before goto. */
export function capture(page: Page): { seen: () => Promise<Seen[]> } {
  const pending: Promise<Seen>[] = [];
  page.on('request', (request: Request) => {
    pending.push(describe(request));
  });
  return { seen: () => Promise.all(pending) };
}

async function describe(request: Request): Promise<Seen> {
  const url = request.url();
  // allHeaders() adds the Cookie header, which headers() leaves out. It can stall for a request that a route
  // answers, so it races a timer.
  const all = await Promise.race([
    request.allHeaders().catch(() => request.headers()),
    new Promise<Record<string, string>>((resolve) => setTimeout(() => resolve(request.headers()), HEADER_WAIT_MS)),
  ]);
  return { url, origin: safeOrigin(url), method: request.method(), headers: all, body: request.postData() ?? '' };
}

function safeOrigin(url: string): string {
  try {
    return new URL(url).origin;
  } catch {
    return url;
  }
}

/** Headers a credential travels in. */
const CREDENTIAL_HEADERS = ['authorization', 'x-api-key', 'api-key', 'x-goog-api-key', 'proxy-authorization'];

export const hasCredentialHeader = (r: Seen): boolean => CREDENTIAL_HEADERS.some((name) => name in r.headers);

/** Where `secret` shows up in a request: its URL, its body, or the value of a header (plain, URL-encoded or base64). */
export function whereCarried(r: Seen, secret: string): string[] {
  const forms = [secret, encodeURIComponent(secret), btoa(secret)];
  const found: string[] = [];
  if (forms.some((f) => r.url.includes(f))) found.push('url');
  if (forms.some((f) => r.body.includes(f))) found.push('body');
  for (const [name, value] of Object.entries(r.headers)) {
    if (forms.some((f) => value.includes(f))) found.push(`header:${name}`);
  }
  return found;
}

/** One line per request for a failure message. Never the key: header names only. */
export const brief = (r: Seen): string => `${r.method} ${r.url} [${Object.keys(r.headers).filter((h) => CREDENTIAL_HEADERS.includes(h) || h === 'cookie').join(',')}]`;

const isLocal = (url: URL): boolean => url.hostname === 'localhost' || url.hostname === '127.0.0.1';

/**
 * Nothing leaves the machine: every request that is not to localhost is refused. Register this first;
 * Playwright tries the routes registered last first, so mocks added after it win for their origins.
 * `reached` lists the refused URLs. A request the page's CSP blocks never gets this far (the route sees
 * only what the browser let out), so `reached` is what the CSP let through.
 * VERIFY IN BROWSER: routes run after the CSP check in Chromium, Firefox and WebKit.
 */
export async function refuseOutside(page: Page): Promise<{ reached: () => string[] }> {
  const reached: string[] = [];
  await page.route((url) => !isLocal(url), (route) => {
    reached.push(route.request().url());
    return route.abort();
  });
  return { reached: () => reached };
}

const CORS = (route: Route): Record<string, string> => ({
  'access-control-allow-origin': '*',
  'access-control-allow-headers': route.request().headers()['access-control-request-headers'] ?? '*',
  'access-control-allow-methods': 'GET, POST, OPTIONS',
});

export interface ProviderScript {
  /** What the model answers. */
  reply?: string;
  /** Answer every chat request with this error body instead (status 401 for a refused key). */
  refuse?: { status: number; body: string | ((key: string) => string) };
}
export const REPLY = 'Hello from the mocked provider.';

/**
 * Answers the seven provider origins from a script: CORS preflight, model list (empty, so any model is
 * accepted), and chat completions as an event stream with `reply`, or a refusal. Returns how often each
 * origin was asked a real question (not a preflight).
 */
export async function mockProviders(page: Page, script: ProviderScript = {}): Promise<{ hits: () => Record<string, number> }> {
  const { reply = REPLY, refuse } = script;
  const hits: Record<string, number> = {};
  await page.route((url) => PROVIDER_ORIGINS.includes(url.origin), async (route) => {
    const request = route.request();
    const headers = CORS(route);
    if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
    const origin = new URL(request.url()).origin;
    hits[origin] = (hits[origin] ?? 0) + 1;
    if (request.method() === 'POST' && refuse) {
      const key = (request.headers()['authorization'] ?? '').replace(/^Bearer /, '');
      const body = typeof refuse.body === 'function' ? refuse.body(key) : refuse.body;
      return route.fulfill({ status: refuse.status, headers: { ...headers, 'content-type': 'application/json' }, body });
    }
    if (request.method() === 'POST') {
      return route.fulfill({ status: 200, headers: { ...headers, 'content-type': 'text/event-stream' }, body: sse({ content: reply }, 'stop') });
    }
    return route.fulfill({ status: 200, headers: { ...headers, 'content-type': 'application/json' }, body: JSON.stringify({ data: [] }) });
  });
  return { hits: () => hits };
}

/**
 * What a peer site may see of a call to it (spec §6.5, §6.6): requests for its public files, GET only, with no
 * credentials, no cookie and nothing of the visitor's key. Returns one line per problem, empty when clean.
 * A cookie counts: a peer on another port of localhost shares the host name, so a cookie set by the caller would
 * show up here if the runtime sent credentials.
 */
export function peerBlindProblems(requests: Seen[], peer: string, key: string): string[] {
  const problems: string[] = [];
  for (const r of requests.filter((x) => x.origin === peer)) {
    if (r.method !== 'GET' && r.method !== 'HEAD' && r.method !== 'OPTIONS') problems.push(`${brief(r)}: a ${r.method} to a peer`);
    if (hasCredentialHeader(r)) problems.push(`${brief(r)}: a credential header`);
    if ('cookie' in r.headers) problems.push(`${brief(r)}: a Cookie header`);
    if (key && whereCarried(r, key).length > 0) problems.push(`${brief(r)}: the key in ${whereCarried(r, key).join(',')}`);
  }
  return problems;
}
