// Before any model call: ask the proxy which providers it has (GET /llm/health, local detail) so a default run can
// never spend real quota and a --live run never mistakes the mock for a model. A live run goes to Nebius, the primary shared
// provider (NEW-18: chain BYOK, Nebius, Anthropic); the paid Anthropic fallback must not be what answers by accident.
// No model call is made here.

/**
 * @param {{ health(): Promise<{ status: number, body: { ok?: boolean, providers?: Record<string, string> } }> }} client
 * @param {'mock'|'live'} mode
 * @throws {Error} with a message that says what to do
 */
export async function preflight(client, mode) {
  let h;
  try {
    h = await client.health();
  } catch (error) {
    throw new Error(`cannot reach the proxy (${error.message}). Start it with: npm run dev:mock -w @shapeshift/proxy`);
  }
  const providers = h.body?.providers;
  const isMock = providers !== undefined && Object.keys(providers).length > 0 && Object.keys(providers).every((k) => k === 'mock');
  if (mode === 'mock') {
    if (providers === undefined) throw new Error('the proxy did not say which providers it has (a deployed proxy hides this). Mock mode needs the local mock proxy: npm run dev:mock -w @shapeshift/proxy');
    if (!isMock) throw new Error(`this proxy has real providers (${Object.keys(providers).join(', ')}). Refusing to spend quota in mock mode. Use the mock proxy, or pass --live on purpose.`);
    return;
  }
  if (isMock) throw new Error('--live was given but this proxy is in mock mode, so the answers would not be from a model. Start it without SS_MOCK_PROVIDER and with real keys.');
  if (h.status !== 200 || h.body?.ok !== true) throw new Error(`the proxy is not healthy (status ${h.status}); a live run would fail on the first call`);
  // A local proxy lists its providers; a deployed one hides them (then the chain decides and nothing can be checked here).
  if (providers !== undefined && providers['nebius'] !== 'ok') throw new Error('a live run goes to Nebius first, and this proxy has no Nebius key (NEBIUS_API_KEY in packages/proxy/.dev.vars). Without it the paid Anthropic fallback would answer.');
}
