/**
 * Fixture peers for the section 6.7 stops (tests/e2e/spec6-stops.spec.ts; docs/testing.md §13K.1, D-106). No production site
 * carries a broken network or a link back to the caller, and Stage 1 would list one as a real peer. So these live on test-only
 * origins that exist only inside one page's routes: the page.route below answers them, `refuseOutside` blocks the rest, and
 * nothing is added to tests/support/sites.ts or the static server.
 *
 * A fixture takes the place of Harbour Taxis in the Steward's own network (the tool's URL is swapped, as the denied-origin test
 * in interop-peers.spec.ts does) and its origin is added to the Steward manifest's allowed_peers, so the Steward may contact it.
 */
import type { Page, Route } from '@playwright/test';
import { SITE_URLS } from './sites';

/** The origin the Steward gives its own network a name under: a peer that links back to it forms a cycle. */
export const STEWARD_NETWORK = `${SITE_URLS.steward}/steward`;

export interface FixturePeer {
  /** A test-only https origin. */
  origin: string;
  /** The network's name, and the last segment of the URL the Steward calls. */
  name: string;
  /** The network file the manifest points to. */
  network: Record<string, unknown>;
}

/** One agent that answers with the tools it is given; `tools` is what the validator and the runner see. */
const agent = (name: string, tools: string[]): Record<string, unknown> => ({
  name,
  function: { description: 'A fixture agent for the section 6.7 stop tests.', parameters: { type: 'object', properties: { request: { type: 'string', description: 'The request.' } }, required: ['request'] } },
  instructions: 'You are a fixture. Use your tools.',
  tools,
});
const base = (tools: Record<string, unknown>[], extra: Record<string, unknown> = {}): Record<string, unknown> => ({
  llm_config: { model_name: 'ss-concierge' },
  max_steps: 4,
  ...extra,
  tools,
});

/** A network whose front agent names a tool that nothing defines: the validator rejects it before it runs. */
export const BROKEN: FixturePeer = {
  origin: 'https://fixture-broken.test',
  name: 'broken_net',
  network: base([agent('fx_front', ['ghost_tool'])]),
};
/**
 * The rental listing at its real production origin (D-152): the Steward lists it as a peer, and a test answers that origin
 * from here, so the real site is never contacted. Its real front agent is called listing_assistant; this fixture's is the
 * one serveFixture names in the manifest, and it has no tools, so it only answers.
 */
export const LISTING: FixturePeer = {
  origin: 'https://shapeshift-listing.vercel.app',
  name: 'listing_assistant',
  network: base([agent('fx_front', [])]),
};
/** The tool the loop fixture's front agent calls: a published link slot that points back at the Steward. */
export const LOOP_TOOL = 'go_back';
/** A valid network whose only tool is a link to the Steward, which is already running this request. */
export const LOOP: FixturePeer = {
  origin: 'https://fixture-loop.test',
  name: 'loop_net',
  network: base([agent('fx_front', [LOOP_TOOL])], { link_slots: { [LOOP_TOOL]: {} }, links: { [LOOP_TOOL]: STEWARD_NETWORK } }),
};

const headers = { 'access-control-allow-origin': '*', 'content-type': 'application/json' };

/** Answer the fixture origin: its manifest and its network file, and 404 for the rest (links.json, bridge, tools). */
export async function serveFixture(page: Page, peer: FixturePeer): Promise<void> {
  const manifest = {
    brand: { name: 'Fixture' },
    networks: [{ name: peer.name, front_man: 'fx_front', hocon: `./${peer.name}.network.json`, description: 'A fixture for the section 6.7 stop tests.', tags: [], sample_queries: [] }],
    llm_router: { base_url: '/llm/v1', publisher_funded: true, mock: false },
    allowed_peers: [SITE_URLS.steward],
    peer_policy: { mode: 'closed', deny_origins: [], note: 'A test fixture.' },
  };
  await page.route(`${peer.origin}/**`, (route: Route) => {
    const { pathname } = new URL(route.request().url());
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers: { ...headers, 'access-control-allow-headers': '*' } });
    if (pathname === '/agent-manifest.json') return route.fulfill({ status: 200, headers, body: JSON.stringify(manifest) });
    if (pathname === `/${peer.name}.network.json`) return route.fulfill({ status: 200, headers, body: JSON.stringify(peer.network) });
    return route.fulfill({ status: 404, headers, body: '{}' });
  });
}

/** Let the Steward contact the fixture: its manifest and its own list name the origin, and its network calls the fixture where it called the taxi. */
export async function replaceTaxi(page: Page, peer: FixturePeer): Promise<void> {
  await page.route(`${SITE_URLS.steward}/agent-manifest.json`, async (route) => {
    const response = await route.fetch();
    const manifest = (await response.json()) as { allowed_peers: string[] };
    await route.fulfill({ response, json: { ...manifest, allowed_peers: [...manifest.allowed_peers, peer.origin] } });
  });
  // The Steward asks its own list before it shows a card: a request to a site that is not on it is declined with no card (B-114, T-130). The fixture is listed where the taxi was.
  await page.route(`${SITE_URLS.steward}/data/peers.json`, async (route) => {
    const response = await route.fetch();
    const list = (await response.json()) as { peers: { id: string; network: string; origin: string }[] };
    await route.fulfill({ response, json: { ...list, peers: list.peers.map((p) => (p.id === 'taxi' ? { ...p, network: peer.name, origin: peer.origin } : p)) } });
  });
  await page.route(`${SITE_URLS.steward}/steward.network.json`, async (route) => {
    const response = await route.fetch();
    await route.fulfill({ response, body: (await response.text()).split(`${SITE_URLS.taxi}/harbour_taxis`).join(`${peer.origin}/${peer.name}`) });
  });
}
