/**
 * interop (spec §6, docs/worldwide_agentic_web_mvp_spec.md lines 427-445): the seven checks a judge makes
 * of a site on the Open Agentic Web. One test group per check, numbered as the spec numbers them.
 *   6.1  a two-agent network and its manifest are published            (runs on every site that exists)
 *   6.2  it runs with the site's default router, and with a visitor's key (runs on the hotel)
 *   6.3  an internal agent calls a grounded site action                 (runs on the hotel)
 *   6.4 to 6.7  a second origin, key and context privacy, stopped requests: interop-peers.spec.ts
 * No model, proxy or key is real: the model is a script (tests/support/agents.ts), providers are route
 * mocks (tests/support/network.ts), nothing leaves the machine.
 */
import { expect, test } from '@playwright/test';
import { ask, openAssistant, stubModel } from '../support/assistant';
import { stubAgents } from '../support/agents';
import { chatWithKey, inUseText, startSession } from '../support/byok-ui';
import { brief, fakeKey, hasCredentialHeader, OTARI, REPLY } from '../support/network';
import { sitePresent, SITE_URLS } from '../support/sites';

interface Manifest {
  networks: { name: string; front_man: string; hocon: string }[];
}
interface Network {
  tools: { name: string; instructions?: string; tools?: string[] }[];
}

test.describe('6.1 a two-agent network and its manifest are published', () => {
  for (const site of ['hotel', 'taxi', 'steward'] as const) {
    test(`${site}: the manifest names a front agent, and the network has an internal agent the front agent calls`, async ({ request }) => {
      test.skip(!sitePresent(site), `sites/${site} is not in this checkout`);
      const base = SITE_URLS[site];
      const found = await request.get(`${base}/agent-manifest.json`);
      expect(found.ok(), `${site} publishes agent-manifest.json`).toBe(true); // a site that is here must publish it
      const manifest = (await found.json()) as Manifest;
      const entry = manifest.networks[0];
      expect(entry, 'the manifest lists a network').toBeDefined();
      const network = (await (await request.get(new URL(entry?.hocon ?? '', `${base}/`).toString())).json()) as Network;
      const agents = network.tools.filter((t) => (t.instructions ?? '').length > 0);
      expect(agents.length, `agents in ${entry?.name}`).toBeGreaterThanOrEqual(2);
      const front = agents.find((a) => a.name === entry?.front_man);
      expect(front, 'the manifest front_man is an agent in the network').toBeDefined();
      expect((front?.tools ?? []).filter((t) => agents.some((a) => a.name === t)), 'internal agents the front agent calls').not.toEqual([]);
    });
  }
});

const SITE_REPLY = 'Hello from the site model.';

test.describe('6.2 it runs with the default router, and with the visitor\'s key', () => {
  test('default router: the site pays, so the request goes to our /llm/v1 with no Authorization and no provider is asked', async ({ page }) => {
    const session = await startSession(page);
    await stubModel(page, [], SITE_REPLY);
    await openAssistant(page);
    await ask(page, 'hello');
    await expect(page.getByText(SITE_REPLY)).toBeVisible();
    const requests = await session.requests();
    const ours = requests.filter((r) => new URL(r.url).pathname.startsWith('/llm/'));
    expect(ours.length, 'requests to /llm/v1').toBeGreaterThan(0);
    expect(ours.filter(hasCredentialHeader).map(brief)).toEqual([]);
    expect(await inUseText(page)).toMatch(/paid for by this site, no key needed/);
    expect(session.hits(), 'providers asked').toEqual({});
  });

  test('BYOK: with a key the request goes to the visitor\'s provider, and the "In use" line names it and shows the key\'s last four only', async ({ page }) => {
    const key = fakeKey(OTARI);
    const session = await startSession(page);
    await chatWithKey(page, key);
    await expect(page.getByText(REPLY)).toBeVisible();
    const line = await inUseText(page);
    expect(line).toMatch(/Otari/);
    expect(line).toContain(key.slice(-4));
    expect(line).not.toContain(key);
    expect(Object.keys(session.hits()), 'providers asked').toEqual([OTARI.origin]);
    const requests = await session.requests();
    expect(requests.filter((r) => new URL(r.url).pathname.startsWith('/llm/')).map(brief), 'requests to our /llm/v1').toEqual([]);
  });
});

test.describe('6.3 an internal agent and a grounded site action', () => {
  test('the front agent asks rates_desk, which reads the hotel through a registered site action; the answer comes back', async ({ page }) => {
    const model = await stubAgents(page, [
      { offers: 'rates_desk', calls: [{ name: 'rates_desk', args: { request: 'What time is check-in?' } }], reply: 'Check-in is from 2 pm.' },
      { offers: 'website_get_policies', calls: [{ name: 'website_get_policies', args: {} }], reply: 'Check-in from 14:00.' },
    ]);
    await openAssistant(page);
    await ask(page, 'What time is check-in?');
    await expect(page.getByText('Check-in is from 2 pm.')).toBeVisible();
    expect(model.unmatched(), 'turns from an agent the test did not script').toBe(0);
    expect(model.asked(), 'each agent was asked twice: to call, and to answer').toEqual({ rates_desk: 2, website_get_policies: 2 });
    const read = model.results()['website_get_policies']?.[0] ?? {};
    expect(Object.keys(read).length, 'the site action returned data').toBeGreaterThan(0);
    expect(JSON.stringify(model.results()['rates_desk']?.[0]), 'the front agent got the internal agent\'s answer').toContain('Check-in from 14:00.');
  });
});
