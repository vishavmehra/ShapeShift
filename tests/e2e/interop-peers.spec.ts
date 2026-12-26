/**
 * interop, spec §6.4 to 6.7: the checks that need a second origin. The steward (SITE_URLS.steward) names the
 * hotel and the taxi as its peers at their production origins; the static server swaps those for this run's ports
 * (D-134) and sends CORS for the six public discovery files (tests/support/serve.mjs, D-131). Each test drives the
 * steward with a scripted model (tests/support/agents.ts). A case that needs a peer no production site is (a field
 * in allow.to_downstream, an invalid network, a call back into the chain) rewrites the published file in the page's
 * own request (page.route), so the peer is still the real hotel and nothing on disk or in production changes.
 * The stop strings are the reference runtime's own (scratchpad/research/byok-otari-2026-12-21.txt §5, "6.7").
 */
import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { stubAgents } from '../support/agents';
import type { AgentScript } from '../support/agents';
import { ask, openAssistant } from '../support/assistant';
import { inUseText, saveAndStart, typeKey } from '../support/byok-ui';
import { LISTING, serveFixture } from '../support/fixture-peers';
import { brief, capture, fakeKey, mockProviders, OTARI, peerBlindProblems, refuseOutside, whereCarried } from '../support/network';
import { sitePresent, SITE_URLS } from '../support/sites';

test.skip(!sitePresent('steward'), 'sites/steward is not in this checkout');
test.use({ baseURL: SITE_URLS.steward });
test.describe.configure({ timeout: 60_000 }); // a peer run is several page loads and model turns

/** The runtime's stop strings (runtime/engine.js:255-259, 290-295; remote.js:102; runner.js:68-76, 626-667). */
const STOP = {
  invalid: /Network '.+' \(.+\) failed validation: .+/,
  cycle: /composition cycle detected: .+ -> .+/,
  cycleToModel: "that network is already in this request's call chain. Continue with available results and do not retry it.",
  perQuery: 'the per-query limit of 4 third-party calls was reached',
  alreadyConsulted: 'that network was already consulted for this query',
  deadline: 'the composition deadline was reached',
  denied: (host: string, network: string): string => `Policy: ${host} is not in ${network}'s allowed_peers; refusing to contact it.`,
} as const;

/**
 * Only the key tests move the hotel: onto 127.0.0.1. A loopback cookie is scoped to the host name, not the port, so
 * on `localhost` the cookie the runtime mirrors there (the key's profile) rides along on a navigation to another
 * localhost port (the hotel's bridge frame). Two sites on one host name do not exist in production, and the runtime
 * mirrors that cookie only on loopback. The server already swaps production origins for this run's (D-134).
 */
async function moveHotel(page: Page, to: string): Promise<void> {
  // data/peers.json is the Steward's own list of sites (the consent check, B-114): it moves with the network.
  for (const file of ['agent-manifest.json', 'steward.network.json', 'peers.json']) {
    await page.route(`**/${file}`, async (route) => {
      const response = await route.fetch();
      await route.fulfill({ response, body: (await response.text()).split(SITE_URLS.hotel).join(to) });
    });
  }
}

const TASK = 'What time is check-in at the hotel?';
/** The steward's front agent asks directory_desk to prepare the request, then passes it on to the hotel; the hotel answers from its own policies. `tag` is the visitor's preset label, "" when sharing is off. */
const scripts = (tag = ''): AgentScript[] => [
  { offers: 'directory_desk', calls: [{ name: 'directory_desk', args: { request: TASK } }, { name: 'seabreeze_hotel', args: { request: `${tag}${TASK}` } }], reply: 'The hotel says check-in is from 2 pm.' },
  { offers: 'website_prepare_request', calls: [{ name: 'website_prepare_request', args: { task: TASK } }], reply: `${tag}${TASK}` },
  { offers: 'rates_desk', calls: [{ name: 'rates_desk', args: { request: TASK } }], reply: 'Check-in is from 2 pm.' },
  { offers: 'website_get_policies', calls: [{ name: 'website_get_policies', args: {} }], reply: 'Check-in from 14:00.' },
];
const consentCard = (page: Page) => page.getByRole('group', { name: /Contact .* on your behalf/ });
const approve = (page: Page) => consentCard(page).getByRole('button', { name: 'Allow', exact: true }).click();
/** A peer run fetches the hotel's files, loads its bridge frame and takes several model turns: slow in WebKit under load. */
const PEER_RUN_MS = 20_000;
const REPLIED = 'The hotel says check-in is from 2 pm.';

type Run = { seen: ReturnType<typeof capture>['seen']; model: Awaited<ReturnType<typeof stubAgents>> };

/** The steward with no key (it is publisher-funded) and the scripted agents. Its peers are this run's hotel and taxi. */
async function stewardAsks(page: Page, using: AgentScript[] = scripts()): Promise<Run> {
  await refuseOutside(page);
  const model = await stubAgents(page, using);
  const net = capture(page);
  await openAssistant(page);
  return { seen: net.seen, model };
}

const PEER = SITE_URLS.hotel.replace('localhost', '127.0.0.1');
const CHAT = 'https://api.otari.ai/**/chat/completions';

/** The steward with a fake key active: every agent's turn goes to the mocked provider, the hotel is on its own host name. */
async function stewardWithKey(page: Page, options: { tag?: string; before?: () => Promise<void> } = {}): Promise<Run & { key: string; outside: { reached: () => string[] } }> {
  const key = fakeKey(OTARI);
  const outside = await refuseOutside(page);
  await mockProviders(page);
  await moveHotel(page, PEER);
  const model = await stubAgents(page, scripts(options.tag), CHAT);
  const net = capture(page);
  await options.before?.();
  await openAssistant(page);
  await typeKey(page, key);
  await saveAndStart(page);
  return { key, seen: net.seen, model, outside };
}

test.describe('6.4 a named network from a second origin runs locally, after approval', () => {
  test('the steward asks before it contacts the hotel; after "Allow" the hotel\'s files are fetched and its agents run in this browser', async ({ page }) => {
    const { seen, model } = await stewardAsks(page);
    await ask(page, 'Ask the hotel what time check-in is');
    await expect(consentCard(page)).toBeVisible();
    expect((await seen()).filter((r) => r.origin === SITE_URLS.hotel), 'requests to the hotel before the visitor said yes').toEqual([]);
    const peerFiles = page.waitForRequest((r) => r.url() === `${SITE_URLS.hotel}/agent-manifest.json`);
    await approve(page);
    await peerFiles;
    await expect(page.getByText(REPLIED)).toBeVisible({ timeout: PEER_RUN_MS });
    expect(model.unmatchedOffers(), 'turns from an agent the test did not script').toEqual([]);
    expect(Object.keys(model.asked()).sort(), 'every agent ran, the hotel\'s two in this browser').toEqual(['directory_desk', 'rates_desk', 'website_get_policies', 'website_prepare_request']);
    expect(Object.keys(model.results()['website_get_policies']?.[0] ?? {}).length, 'the hotel read its own policies through its bridge').toBeGreaterThan(0);
  });
  test('declining the card means no request to the peer at all', async ({ page }) => {
    const { seen } = await stewardAsks(page);
    await ask(page, 'Ask the hotel what time check-in is');
    await consentCard(page).getByRole('button', { name: 'Decline', exact: true }).click();
    await expect(page.getByText('✕ Declined')).toBeVisible();
    await page.waitForTimeout(1_000); // a late request would arrive in this time
    expect((await seen()).filter((r) => r.origin === SITE_URLS.hotel)).toEqual([]);
  });
});

test.describe('6.5 with a visitor key active, the second site never receives it and cannot change the router', () => {
  test('peer requests are GETs for public files, with no credentials, cookie or key; the peer\'s own llm_router is ignored; the In use line is unchanged', async ({ page }) => {
    const { key, seen, outside } = await stewardWithKey(page, {
      before: async () => {
        await page.route(`${PEER}/agent-manifest.json`, async (route) => {
          const response = await route.fetch();
          const manifest = JSON.parse(await response.text()) as Record<string, unknown>;
          manifest['llm_router'] = { base_url: 'https://evil.test/v1', publisher_funded: false }; // the peer names its own router
          await route.fulfill({ response, body: JSON.stringify(manifest) });
        });
      },
    });
    const before = await inUseText(page);
    await ask(page, 'Ask the hotel what time check-in is');
    await approve(page);
    await expect(page.getByText(REPLIED)).toBeVisible({ timeout: PEER_RUN_MS });
    const requests = await seen();
    expect(requests.some((r) => r.origin === PEER), 'the peer was contacted (not vacuous)').toBe(true);
    expect(peerBlindProblems(requests, PEER, key)).toEqual([]);
    expect([...requests.map((r) => r.url), ...outside.reached()].filter((u) => u.includes('evil.test')), 'requests to the peer\'s router').toEqual([]);
    expect(await inUseText(page)).toBe(before);
  });
});

/** The steward's choice of preset and the label it makes (sites/steward/data/steward.json), so the tag is not typed twice. */
const { prefsKey, locale } = JSON.parse(sitePresent('steward') ? readFileSync(new URL('../../sites/steward/data/steward.json', import.meta.url), 'utf8') : '{}') as { prefsKey: string; locale: string };
const MARKER = 'ZZ-private-7431';

test.describe('6.6 private context is absent at the peer; only the preset label travels, and visibly', () => {
  // The runtime hands a peer {user_message, sly_data, chat_filter} in memory (runner.js:670-676), so the browser never
  // shows that object. What it does show is every request to the peer's origin and every turn its agents send to the model.
  test('a private value in the steward tab reaches neither the peer nor any model turn; the peer\'s agent is asked the request, led by the visitor\'s label', async ({ page }) => {
    const tag = `[preset: lean, ${locale}] `;
    const { seen } = await stewardWithKey(page, {
      tag,
      before: async () => {
        await page.addInitScript(([origin, name, value, prefs]) => {
          if (location.origin !== origin) return; // only the steward's own tab, not the hotel's bridge frame
          localStorage.setItem('private.demo_marker', value as string);
          sessionStorage.setItem('private.demo_marker', value as string);
          sessionStorage.setItem(name as string, prefs as string);
        }, [SITE_URLS.steward, prefsKey, MARKER, JSON.stringify({ preset: 'lean' })]);
      },
    });
    await ask(page, 'Ask the hotel what time check-in is');
    await approve(page);
    await expect(page.getByText(REPLIED)).toBeVisible({ timeout: PEER_RUN_MS });
    const requests = await seen();
    const carried = requests.filter((r) => whereCarried(r, MARKER).length > 0).map(brief);
    expect(carried, 'requests that carry the private marker').toEqual([]);
    expect(requests.some((r) => r.origin === PEER), 'the peer was contacted (not vacuous)').toBe(true);
    const turns = requests.filter((r) => r.method === 'POST' && r.url.includes('/chat/completions'));
    const askedOfThePeer = turns
      .map((r) => (JSON.parse(r.body) as { messages: { role: string; content: string }[]; tools?: { function: { name: string } }[] }))
      .filter((t) => (t.tools ?? []).some((tool) => tool.function.name === 'rates_desk'))
      .map((t) => t.messages.find((m) => m.role === 'user')?.content);
    expect(askedOfThePeer.length, 'the hotel\'s front agent was asked').toBeGreaterThan(0);
    for (const text of askedOfThePeer) expect(text, 'the request the peer\'s agent reads').toBe(`${tag}${TASK}`);
  });
  test('a named synthetic field in allow.to_downstream is the only extra thing the peer gets', async ({ page }) => {
    // The steward's own network is rewritten in this page's request: its front agent names demo_marker, and no other field.
    await page.route('**/steward.network.json', async (route) => {
      const response = await route.fetch();
      const network = JSON.parse(await response.text()) as { tools: { name: string; allow?: object }[] };
      const front = network.tools.find((agent) => agent.name === 'steward_assistant');
      if (front) front.allow = { to_downstream: { sly_data: ['demo_marker'] } };
      await route.fulfill({ response, body: JSON.stringify(network) });
    });
    const { seen } = await stewardAsks(page);
    // The page holds two synthetic fields (the booted engine is kept on AssistantMount for tests, sites/steward/js/assistant.js).
    await page.evaluate(async ([url, marker, other]) => {
      const { AssistantMount } = (await import(url as string)) as { AssistantMount: { booted: { engine: { slyData: Record<string, string> } } } };
      AssistantMount.booted.engine.slyData = { demo_marker: marker as string, other_private: other as string };
    }, ['/js/assistant.js', MARKER, `${MARKER}-other`]);
    await ask(page, 'Ask the hotel what time check-in is');
    await approve(page);
    await expect(page.getByText(REPLIED)).toBeVisible({ timeout: PEER_RUN_MS });
    const sent = await page.evaluate(async (url) => {
      const { AssistantMount } = (await import(url)) as { AssistantMount: { booted: { engine: { trace: { events: { kind?: string; phase?: string; requestPayload?: { sly_data?: Record<string, unknown> } }[] } } } } };
      return AssistantMount.booted.engine.trace.events.filter((e) => e.kind === 'remote_call' && e.phase === 'start').map((e) => Object.keys(e.requestPayload?.sly_data ?? {}));
    }, '/js/assistant.js');
    expect(sent, 'the field names the peer call carried').toEqual([['demo_marker']]);
    const requests = await seen();
    expect(requests.some((r) => r.origin === SITE_URLS.hotel), 'the peer was contacted (not vacuous)').toBe(true);
    expect(requests.filter((r) => whereCarried(r, MARKER).length > 0).map(brief), 'requests that carry either field\'s value').toEqual([]);
  });
});

test.describe('6.7 an invalid network, a cycle, an over-budget request and a denied origin are stopped', () => {
  // The runtime reports a stop to the calling agent as a tool error ("Error from tool '<name>': <reason>"); the visitor
  // sees what the agent then says. So these read what the agent was told, and that nothing was contacted.
  const toolError = (model: Run['model'], index: number): string => JSON.stringify(model.results()['directory_desk']?.[index] ?? {});

  test('denied origin: a peer that is not in allowed_peers gets no card (B-114), is refused, and nothing is sent to it', async ({ page }) => {
    // No second origin needed: the network names the taxi at an origin its manifest does not list.
    const outside = await refuseOutside(page);
    await page.route('**/steward.network.json', async (route) => {
      const response = await route.fetch();
      await route.fulfill({ response, body: (await response.text()).split(`${SITE_URLS.taxi}/harbour_taxis`).join('http://evil.test/harbour_taxis') });
    });
    const model = await stubAgents(page, [
      { offers: 'directory_desk', calls: [{ name: 'directory_desk', args: { request: TASK } }, { name: 'harbour_taxis', args: { request: TASK } }], reply: 'finished' },
      ...scripts().filter((s) => s.offers === 'website_prepare_request'),
    ]);
    const net = capture(page);
    await openAssistant(page);
    await ask(page, 'Ask the taxi');
    // B-114: the runtime would show its card and refuse only after "Allow". The Steward declines first, with its own reason, so no card is shown.
    await expect(page.getByText('finished', { exact: true })).toBeVisible({ timeout: PEER_RUN_MS });
    await expect(consentCard(page), 'a card for an unlisted site').toHaveCount(0);
    expect(toolError(model, 1)).toContain("That site is not on this Steward's list of sites");
    expect([...(await net.seen()).map((r) => r.url), ...outside.reached()].filter((u) => u.includes('evil.test')), 'requests to the unlisted origin').toEqual([]);
  });
  test('over budget: asking the same network twice in one request is skipped before a second card', async ({ page }) => {
    const { seen, model } = await stewardAsks(page, [
      { offers: 'directory_desk', calls: [{ name: 'directory_desk', args: { request: TASK } }, { name: 'seabreeze_hotel', args: { request: TASK } }, { name: 'seabreeze_hotel', args: { request: TASK } }], reply: 'finished' },
      ...scripts().filter((s) => s.offers !== 'directory_desk'),
    ]);
    await ask(page, 'Ask the hotel twice');
    await approve(page);
    await expect(page.getByText('finished', { exact: true })).toBeVisible({ timeout: PEER_RUN_MS });
    expect(toolError(model, 2)).toContain(STOP.alreadyConsulted);
    await expect(consentCard(page), 'cards shown').toHaveCount(1); // the limit comes before the card
    expect((await seen()).filter((r) => r.url === `${SITE_URLS.hotel}/agent-manifest.json`), 'the hotel\'s manifest was fetched once').toHaveLength(1);
  });
  /** The steward's front agent calls the hotel, then says "finished"; the hotel's own front agent follows `hotelScript`. */
  const callsHotel = (hotelScript?: AgentScript): AgentScript[] => [
    { offers: 'directory_desk', calls: [{ name: 'directory_desk', args: { request: TASK } }, { name: 'seabreeze_hotel', args: { request: TASK } }], reply: 'finished' },
    ...scripts().filter((s) => s.offers !== 'directory_desk' && !(hotelScript && s.offers === 'rates_desk')),
    ...(hotelScript ? [hotelScript] : []),
  ];
  const rewrite = (page: Page, pattern: string, change: (json: Record<string, unknown>) => void) =>
    page.route(pattern, async (route) => {
      const response = await route.fetch();
      const json = JSON.parse(await response.text()) as Record<string, unknown>;
      change(json);
      await route.fulfill({ response, body: JSON.stringify(json) });
    });

  test('invalid network: a peer whose network fails validation is not run', async ({ page }) => {
    await rewrite(page, '**/seabreeze_hotel.network.json', (network) => {
      const agents = network['tools'] as { name: string; tools?: string[] }[];
      agents.find((agent) => agent.name === 'seabreeze_assistant')?.tools?.push('ghost_agent'); // a tool nothing defines
    });
    const { model } = await stewardAsks(page, callsHotel());
    await ask(page, 'Ask the broken network');
    await approve(page);
    await expect(page.getByText('finished', { exact: true })).toBeVisible({ timeout: PEER_RUN_MS });
    expect(toolError(model, 1)).toMatch(STOP.invalid);
    expect(model.asked()['rates_desk'], 'an agent of the invalid network ran').toBeUndefined();
  });
  test('composition cycle: a network that would call back into the chain is not offered, the trace says so, and nobody is asked', async ({ page }) => {
    // The hotel's front agent is given the steward as a tool. The steward is already in the call chain, so the runtime
    // drops that tool before the model sees it (runner.js:287, "composition_skip"). Its second gate, the cycle check
    // that throws "composition cycle detected" (remote.js:102), is behind this one and not reachable from a page.
    await rewrite(page, '**/seabreeze_hotel.network.json', (network) => {
      const agents = network['tools'] as { name: string; tools?: string[] }[];
      agents.find((agent) => agent.name === 'seabreeze_assistant')?.tools?.push(`${SITE_URLS.steward}/steward`);
    });
    const { seen, model } = await stewardAsks(page, callsHotel());
    await ask(page, 'Ask the cycling network');
    await approve(page);
    await expect(page.getByText('finished', { exact: true })).toBeVisible({ timeout: PEER_RUN_MS });
    const skipped = await page.evaluate(async (url) => {
      const { AssistantMount } = (await import(url)) as { AssistantMount: { booted: { engine: { trace: { events: { kind?: string; target?: string; reason?: string }[] } } } } };
      return AssistantMount.booted.engine.trace.events.filter((e) => e.kind === 'composition_skip').map((e) => [e.target, e.reason]);
    }, '/js/assistant.js');
    expect(skipped, 'what the trace says was skipped').toEqual([[`${SITE_URLS.steward}/steward`, 'already visited in this request']]);
    expect(Object.keys(model.asked()), 'the hotel went on and answered').toContain('rates_desk');
    await expect(page.getByRole('button', { name: 'Allow', exact: true }), 'a card for the skipped network').toHaveCount(0);
    await expect(page.getByText(STOP.cycle), 'the stop text is for the trace, not the page').toHaveCount(0);
    expect((await seen()).filter((r) => r.url === `${SITE_URLS.steward}/steward.network.json`).length, 'the steward\'s network was fetched again').toBeLessThanOrEqual(1);
  });
});

test.describe('D-152 the rental listing is a listed peer: it is shown, it is named on the consent card, and it is reached only after "Allow"', () => {
  // The real listing is never contacted: its origin is answered by the fixture (tests/support/fixture-peers.ts).
  const ASK = 'Which places to stay are free for 2 guests?';
  const listingScripts = (): AgentScript[] => [
    { offers: 'directory_desk', calls: [{ name: 'directory_desk', args: { request: ASK } }, { name: 'listing_assistant', args: { request: ASK } }], reply: 'The listing answered.' },
    { offers: 'website_prepare_request', calls: [{ name: 'website_prepare_request', args: { task: ASK } }], reply: ASK },
  ];
  const toListing = async (page: Page): Promise<{ reached: () => string[] }> => {
    const outside = await refuseOutside(page);
    await serveFixture(page, LISTING);
    return outside;
  };

  test('the directory shows it with a plain link to its own page, and merely showing it contacts nothing', async ({ page }) => {
    const outside = await toListing(page);
    const net = capture(page);
    await page.goto('/');
    const sites = page.getByRole('region', { name: 'Listed sites' });
    await expect(sites.getByText('Rental listing', { exact: true })).toBeVisible();
    await expect(sites.getByRole('link', { name: 'Open Rental listing itself' })).toHaveAttribute('href', `${LISTING.origin}/`);
    expect((await net.seen()).filter((r) => r.origin === LISTING.origin), 'requests to the listing from the directory').toEqual([]);
    expect(outside.reached(), 'the real listing or any other outside origin').toEqual([]);
  });

  test('the Steward\'s own list_sites names it with the tool that asks it', async ({ page }) => {
    await toListing(page);
    const model = await stubAgents(page, [{ offers: 'directory_desk', calls: [{ name: 'website_list_sites', args: {} }], reply: 'Listed.' }]);
    await openAssistant(page);
    await ask(page, 'Which sites can you ask?');
    await expect(page.getByText('Listed.', { exact: true })).toBeVisible({ timeout: PEER_RUN_MS });
    // A site action's result comes back wrapped: { status: 'succeeded', result: { sites } }.
    const listed = ((model.results()['directory_desk']?.[0]?.['result'] as { sites?: unknown[] } | undefined)?.sites ?? []) as { id: string; name: string; tool: string; link: string }[];
    expect(listed.map((s) => s.id)).toEqual(['hotel', 'taxi', 'listing']);
    expect(listed[2]).toMatchObject({ name: 'Rental listing', tool: 'listing_assistant', link: `${LISTING.origin}/` });
  });

  test('a call to it asks first by name; nothing is fetched before Allow; after Allow its files are fetched with no credentials', async ({ page }) => {
    const outside = await toListing(page);
    const model = await stubAgents(page, listingScripts());
    const net = capture(page);
    await openAssistant(page);
    await ask(page, 'Ask the listing which places are free');
    await expect(consentCard(page)).toContainText('Rental listing');
    await expect(consentCard(page)).toContainText(ASK);
    expect((await net.seen()).filter((r) => r.origin === LISTING.origin), 'fetched before the visitor said yes').toEqual([]);
    await approve(page);
    await expect(page.getByText('The listing answered.', { exact: true })).toBeVisible({ timeout: PEER_RUN_MS });
    const theirs = (await net.seen()).filter((r) => r.origin === LISTING.origin && r.method === 'GET');
    expect(theirs.map((r) => new URL(r.url).pathname)).toEqual(expect.arrayContaining(['/agent-manifest.json', '/listing_assistant.network.json']));
    for (const r of theirs) expect(r.headers['cookie'] ?? '', `${r.url} carried a cookie`).toBe('');
    expect(outside.reached(), 'any origin but the fixture').toEqual([]);
    expect(model.unmatchedOffers().every((tools) => tools.length === 0), 'only the tool-less fixture agent ran unscripted').toBe(true);
  });
});
