// `npm run smoke:local -w @shapeshift/proxy [baseUrl]`: checks a RUNNING `npm run dev:mock` (default http://127.0.0.1:8881)
// against workerd through wrangler. These are the platform facts the unit tests cannot show (docs/dependencies.md 12C):
// Pages Functions routing, the middleware cookie, _routes.json exclusion, 304 handling, the mock SSE stream. It proves
// nothing about the deployed edge. Node only, no dependencies.
const base = process.argv[2] ?? 'http://127.0.0.1:8881';
const html = { Accept: 'text/html' };
const chat = (headers, body) => fetch(`${base}/llm/v1/chat/completions`, {
  method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body),
});
const ask = { model: 'ss-concierge', stream: true, messages: [{ role: 'user', content: 'hello' }] };
let failed = 0;
const check = (name, ok, got = '') => {
  if (!ok) failed++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok ? '' : `  (got ${got})`}`);
};

const health = await fetch(`${base}/llm/health`);
check('health is 200 and ok', health.status === 200 && (await health.json()).ok === true, health.status);

const page = await fetch(`${base}/`, { headers: html });
const cookie = (page.headers.get('set-cookie') ?? '').split(';')[0];
check('page gets an ss_sid cookie', cookie.startsWith('ss_sid='), cookie);
check('that response is private, revalidated, varies on Cookie',
  page.headers.get('cache-control') === 'private, no-cache' && /cookie/i.test(page.headers.get('vary') ?? ''));

const asset = await fetch(`${base}/favicon.svg`, { headers: html });
check('_routes.json: an excluded asset skips the middleware (no cookie)', asset.status === 200 && !asset.headers.get('set-cookie'), asset.status);

const again = await fetch(`${base}/`, { headers: { ...html, 'If-None-Match': page.headers.get('etag') ?? '' } });
check('a 304 revalidation still carries a cookie', again.status === 304 && (again.headers.get('set-cookie') ?? '').includes('ss_sid='), again.status);

const h = { Origin: base, Cookie: cookie };
check('chat without a cookie is 401', (await chat({ Origin: base }, ask)).status === 401);
check('chat from a foreign origin is 403', (await chat({ Origin: 'https://evil.test', Cookie: cookie }, ask)).status === 403);
check('an alias other than ss-concierge is 400', (await chat(h, { ...ask, model: 'ss-writer' })).status === 400);
const ok = await chat(h, ask);
const text = await ok.text();
check('chat streams SSE from the mock and ends with [DONE]',
  ok.status === 200 && /text\/event-stream/.test(ok.headers.get('content-type') ?? '') && text.trimEnd().endsWith('data: [DONE]'), ok.status);
check('the mock is flagged for the runtime', ok.headers.get('x-nsdeploy-llm-route') === 'mock');
const pre = await fetch(`${base}/llm/v1/chat/completions`, { method: 'OPTIONS', headers: { Origin: base, 'Access-Control-Request-Method': 'POST' } });
check('preflight is 204 for an allowed origin', pre.status === 204 && pre.headers.get('access-control-allow-origin') === base, pre.status);

process.exit(failed ? 1 : 0);
