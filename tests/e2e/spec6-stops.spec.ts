/**
 * Spec section 6.7, the four stops (T-419, T-426, T-396; docs/testing.md §13K.1): an invalid network, a composition cycle,
 * an over-budget request and a denied origin. Each test asserts the exact string, not a paraphrase, in the places it goes: what
 * the calling agent was told (its tool result) and the runtime's own Developer panel, which the visitor opens with "Developer".
 * A stop that never contacted anyone is shown by the network log: nothing reached the refused origin.
 *
 * The broken and cycling networks are fixtures on test-only origins (tests/support/fixture-peers.ts): no production site has one.
 * What the VISITOR is told, outside the Developer panel, is stop-notice.spec.ts (B-131).
 * Denied origin: since T-130 the Steward declines an unlisted origin before any card (js/assistant.js consent), so the agent reads the
 * Steward's own words (copy key request.refuse.unlisted); the runtime's Policy text is then reached only through resolveRemote.
 */
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { stubAgents } from '../support/agents';
import type { AgentScript } from '../support/agents';
import { ask, openAssistant } from '../support/assistant';
import { BROKEN, LOOP, LOOP_TOOL } from '../support/fixture-peers';
import { capture, refuseOutside } from '../support/network';
import { sitePresent, SITE_URLS } from '../support/sites';
import { aimTaxiOutside, allow, copyOf, DENIED, finished, front, helpers, SKIPPED_TAIL, told, withFixture } from '../support/stops';
import { approve, consentCard, TASK } from '../support/steward';

test.skip(!sitePresent('steward'), 'sites/steward is not in this checkout');
test.use({ baseURL: SITE_URLS.steward });
test.describe.configure({ timeout: 90_000 }); // a peer run is several page loads and model turns

/**
 * Open the runtime's Developer panel and expand the rows that mention `fragment`, so the runtime's own text is on screen.
 * The row markup is the runtime's (ui.js `.ns-row`); a row with details shows them when it is clicked.
 */
async function expectInDeveloperPanel(page: Page, fragment: string, text: string): Promise<void> {
  await page.getByRole('button', { name: /Developer/ }).click();
  const rows = page.locator('.ns-row', { hasText: fragment });
  await expect(rows.first(), `a row of the runtime's trace mentions "${fragment}"`).toBeVisible();
  for (let i = 0; i < (await rows.count()); i += 1) {
    const details = rows.nth(i).locator('pre');
    if ((await details.count()) > 0 && !(await details.first().isVisible())) await rows.nth(i).click();
  }
  await expect(page.getByText(text).first(), 'the stop, on screen in the Developer panel').toBeVisible();
}

/** What the runtime's own `resolveRemote` throws for a ref and a chain, called on the engine the page already started. */
async function resolveRemoteMessage(page: Page, ref: string, chain: string[]): Promise<string> {
  return page.evaluate(
    async ([target, held]) => {
      type Engine = { top: { manifest: unknown; base: string }; resolveRemote: (ref: string, chain: string[], span: null, manifest: unknown, base: string) => Promise<unknown> };
      const path = '/js/assistant.js'; // the module the page already loaded: the same instance
      const assistant = (await import(path)) as { AssistantMount: { booted?: { engine?: Engine } } };
      const engine = assistant.AssistantMount.booted?.engine;
      // VERIFY IN RUNTIME: engine.resolveRemote(ref, chain, parentSpan, sourceManifest, sourceBase) checks allowed_peers, then the cycle, before any fetch (engine.js:467-470) and engine.top holds the manifest and base (engine.js:599)
      if (!engine) return 'the runtime did not start';
      try {
        await engine.resolveRemote(target as string, held as string[], null, engine.top.manifest, engine.top.base);
        return 'no error';
      } catch (error) {
        return (error as Error).message;
      }
    },
    [ref, chain] as [string, string[]],
  );
}

test.describe('6.7 the four stops carry the exact strings', () => {
  test('denied origin: an unlisted peer gets no card and nothing is sent; the agent is told why in the Steward\'s words', async ({ page }) => {
    const outside = await refuseOutside(page);
    await aimTaxiOutside(page);
    const model = await stubAgents(page, [front([{ name: 'harbour_taxis' }]), ...helpers()]);
    const net = capture(page);
    await openAssistant(page);
    await ask(page, 'Ask the taxi');
    await finished(page);
    const refused = copyOf('request.refuse.unlisted', 'en');
    expect(refused, 'the Steward has words for an unlisted origin (copy key request.refuse.unlisted)').toBeTruthy();
    expect(told(model, 1)).toContain(refused ?? '');
    await expect(consentCard(page), 'no card for an origin that is refused anyway (B-114)').toHaveCount(0);
    expect([...(await net.seen()).map((r) => r.url), ...outside.reached()].filter((u) => u.includes('evil.test')), 'requests to the unlisted origin').toEqual([]);
  });

  test('denied origin, the runtime\'s own check: allowed_peers refuses the host before any contact', async ({ page }) => {
    const outside = await refuseOutside(page);
    await openAssistant(page);
    expect(await resolveRemoteMessage(page, 'http://evil.test/harbour_taxis', [])).toBe(DENIED('evil.test'));
    expect(outside.reached().filter((u) => u.includes('evil.test')), 'nothing was sent to the refused origin').toEqual([]);
  });

  test('over budget: the same network twice in one request is skipped before a second card', async ({ page }) => {
    await refuseOutside(page);
    const model = await stubAgents(page, [front([{ name: 'seabreeze_hotel' }, { name: 'seabreeze_hotel' }]), ...helpers()]);
    await openAssistant(page);
    await ask(page, 'Ask the hotel twice');
    await approve(page);
    await finished(page);
    const skipped = `Skipped Seabreeze Hotel: that network was already consulted for this query. ${SKIPPED_TAIL}`;
    expect(told(model, 2)).toContain(skipped);
    await expect(consentCard(page), 'one card in all: the second call is skipped before a card (the limit comes first)').toHaveCount(1);
    await expectInDeveloperPanel(page, 'Skipped Seabreeze Hotel', skipped);
  });

  test('invalid network: a peer whose network fails validation is not run', async ({ page }) => {
    await withFixture(page, BROKEN);
    const model = await stubAgents(page, [front([{ name: BROKEN.name }]), ...helpers()]);
    await openAssistant(page);
    await ask(page, 'Ask the broken network');
    await allow(page, /./);
    await finished(page);
    const error = `Network '${BROKEN.name}' (fixture-broken.test) failed validation: Agent 'fx_front' references missing tool 'ghost_tool'.`;
    expect(told(model, 1)).toContain(`Error from tool '${BROKEN.name}': ${error}`);
    expect(model.unmatched(), 'no agent of the broken network was asked anything: it never started').toBe(0);
    await expectInDeveloperPanel(page, 'fixture-broken.test', error);
  });

  test('composition cycle: a peer that calls back into the running network is skipped, not run again', async ({ page }) => {
    await withFixture(page, LOOP);
    const fixtureAgent: AgentScript = { offers: LOOP_TOOL, calls: [{ name: LOOP_TOOL, args: { request: TASK } }], reply: 'The loop network is done.' };
    const model = await stubAgents(page, [front([{ name: LOOP.name }]), fixtureAgent, ...helpers()]);
    const net = capture(page);
    await openAssistant(page);
    await ask(page, 'Ask the loop network');
    await allow(page, /./); // the Steward to the fixture
    await allow(page, new RegExp(LOOP_TOOL)); // the fixture, back to the Steward: its card, then the skip
    await finished(page);
    const skipped = `Skipped ${LOOP_TOOL}: that network is already in this request's call chain. ${SKIPPED_TAIL}`;
    expect(JSON.stringify(model.results()[LOOP_TOOL]?.[0] ?? {})).toContain(skipped);
    expect(model.unmatched(), 'only the fixture agent and the steward agents asked for a model turn').toBe(0);
    const reloads = (await net.seen()).filter((r) => r.url === `${SITE_URLS.steward}/steward.network.json`);
    expect(reloads, 'the Steward\'s own network was not fetched and run a second time').toHaveLength(1);
    await expectInDeveloperPanel(page, LOOP_TOOL, skipped);
  });

  test('composition cycle, the runtime\'s own check: a chain that already holds the network throws "composition cycle detected"', async ({ page }) => {
    await refuseOutside(page);
    await openAssistant(page);
    const key = `${SITE_URLS.hotel}::seabreeze_hotel`; // RemoteRegistry.keyOf(folder, name): the folder the manifest is served from, then the name
    expect(await resolveRemoteMessage(page, `${SITE_URLS.hotel}/seabreeze_hotel`, [key])).toBe(`composition cycle detected: ${key} -> ${key}`);
  });
});
