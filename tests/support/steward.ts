/**
 * Steps for the specs that drive the Steward to a peer (byok-capture.spec.ts, spec6-stops.spec.ts): the scripted agents of the
 * steward network, the consent card, and the hotel moved to its own host name when a key is active (a loopback cookie is
 * scoped by host, not port, so on `localhost` the runtime's mirrored key profile would ride along to the hotel's bridge frame:
 * docs/testing.md §13K.2a, B-084, B-113). The same set-up as tests/e2e/interop-peers.spec.ts, which keeps its own copy.
 */
import type { Page } from '@playwright/test';
import { stubAgents } from './agents';
import type { AgentScript } from './agents';
import { openAssistant } from './assistant';
import { saveAndStart, typeKey } from './byok-ui';
import { capture, mockProviders, refuseOutside } from './network';
import type { Provider } from './network';
import { SITE_URLS } from './sites';

export const TASK = 'What time is check-in at the hotel?';
export const REPLIED = 'The hotel says check-in is from 2 pm.';
/** A peer run fetches the hotel's files, loads its bridge frame and takes several model turns: slow in WebKit under load. */
export const PEER_RUN_MS = 20_000;
/** The hotel on its own host name (127.0.0.1) while a key is active. */
export const PEER = SITE_URLS.hotel.replace('localhost', '127.0.0.1');

/** The steward's front agent asks directory_desk to prepare the request, passes it to the hotel, and the hotel answers from its policies. */
export const scripts = (tag = ''): AgentScript[] => [
  { offers: 'directory_desk', calls: [{ name: 'directory_desk', args: { request: TASK } }, { name: 'seabreeze_hotel', args: { request: `${tag}${TASK}` } }], reply: REPLIED },
  { offers: 'website_prepare_request', calls: [{ name: 'website_prepare_request', args: { task: TASK } }], reply: `${tag}${TASK}` },
  { offers: 'rates_desk', calls: [{ name: 'rates_desk', args: { request: TASK } }], reply: 'Check-in is from 2 pm.' },
  { offers: 'website_get_policies', calls: [{ name: 'website_get_policies', args: {} }], reply: 'Check-in from 14:00.' },
];

export const consentCard = (page: Page) => page.getByRole('group', { name: /Contact .* on your behalf/ });
export const approve = (page: Page) => consentCard(page).getByRole('button', { name: 'Allow', exact: true }).click();

/**
 * Serve the hotel's manifest, the steward's network and the steward's own list of sites with the hotel at `to`. The list (data/peers.json) is what the
 * consent check reads before any card is shown (B-114: an origin that is not listed gets no card and no contact), so it has to move with the network:
 * left behind, the hotel on 127.0.0.1 is "not listed" and the run ends without the card (fix round 2; interop-peers.spec.ts moves it too).
 */
export async function moveHotel(page: Page, to: string): Promise<void> {
  for (const file of ['agent-manifest.json', 'steward.network.json', 'peers.json']) {
    await page.route(`**/${file}`, async (route) => {
      const response = await route.fetch();
      await route.fulfill({ response, body: (await response.text()).split(SITE_URLS.hotel).join(to) });
    });
  }
}

/** Where a provider's chat completions go (the path differs by provider). */
export const chatOf = (provider: Pick<Provider, 'origin'>): string => `${provider.origin}/**/chat/completions`;

export interface Steward {
  seen: ReturnType<typeof capture>['seen'];
  model: Awaited<ReturnType<typeof stubAgents>>;
  outside: { reached: () => string[] };
}

/**
 * The steward with `key` active for `provider` (typed into the runtime's own panel and saved), every provider mocked, nothing
 * leaving the machine, the hotel on its own host name, and the scripted agents answering at the provider's chat path.
 */
export async function stewardWithKey(page: Page, provider: Provider, key: string, options: { tag?: string; before?: () => Promise<void> } = {}): Promise<Steward> {
  const outside = await refuseOutside(page);
  await mockProviders(page);
  await moveHotel(page, PEER);
  const model = await stubAgents(page, scripts(options.tag), chatOf(provider));
  const net = capture(page);
  await options.before?.();
  await openAssistant(page);
  await typeKey(page, key);
  await saveAndStart(page);
  return { seen: net.seen, model, outside };
}
