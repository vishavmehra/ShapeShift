/**
 * The four spec 6.7 stops on the Steward page (docs/testing.md §13K.1), shared by spec6-stops.spec.ts (what the runtime says)
 * and stop-notice.spec.ts (what the visitor is told, B-131). Each `Stop` can be driven to the point where its refusal has happened
 * and the front agent has finished. The broken and cycling networks are fixtures on test-only origins (fixture-peers.ts).
 */
import { readFileSync } from 'node:fs';
import { expect } from '@playwright/test';
import type { Page } from '@playwright/test';
import { stubAgents } from './agents';
import type { AgentScript } from './agents';
import { ask, openAssistant } from './assistant';
import { BROKEN, LOOP, LOOP_TOOL, replaceTaxi, serveFixture } from './fixture-peers';
import type { FixturePeer } from './fixture-peers';
import { refuseOutside } from './network';
import { SITE_URLS } from './sites';
import { approve, consentCard, PEER_RUN_MS, scripts, TASK } from './steward';

export const FINISHED = 'finished';
export const SKIPPED_TAIL = 'Continue with available results and do not retry it.';
export const DENIED = (host: string): string => `Policy: ${host} is not in steward's allowed_peers; refusing to contact it.`;

/** The steward's front agent asks its directory desk first, then calls these peers in order. */
export const front = (calls: { name: string }[]): AgentScript => ({
  offers: 'directory_desk',
  calls: [{ name: 'directory_desk', args: { request: TASK } }, ...calls.map((c) => ({ name: c.name, args: { request: TASK } }))],
  reply: FINISHED,
});
export const helpers = (): AgentScript[] => scripts().filter((s) => s.offers !== 'directory_desk');

/** The card for one peer, by the name it shows. */
export const cardOf = (page: Page, name: RegExp) => consentCard(page).filter({ hasText: name });
export const allow = (page: Page, name: RegExp) => cardOf(page, name).getByRole('button', { name: 'Allow', exact: true }).click();
export const finished = (page: Page) => expect(page.getByText(FINISHED, { exact: true })).toBeVisible({ timeout: PEER_RUN_MS });

/** The result the front agent was given for its n-th tool call (0 is the directory desk). */
export const told = (model: Awaited<ReturnType<typeof stubAgents>>, index: number): string => JSON.stringify(model.results()['directory_desk']?.[index] ?? {});

/** A fixture peer at the taxi's place in the Steward's network. */
export async function withFixture(page: Page, peer: FixturePeer): Promise<{ outside: { reached: () => string[] } }> {
  const outside = await refuseOutside(page);
  await serveFixture(page, peer);
  await replaceTaxi(page, peer);
  return { outside };
}

/** The Steward's network with the taxi's address swapped for one outside `allowed_peers`. */
export async function aimTaxiOutside(page: Page): Promise<void> {
  await page.route(`${SITE_URLS.steward}/steward.network.json`, async (route) => {
    const response = await route.fetch();
    await route.fulfill({ response, body: (await response.text()).split(`${SITE_URLS.taxi}/harbour_taxis`).join('http://evil.test/harbour_taxis') });
  });
}

export type CopyLocale = 'en' | 'hi';
type Table = Record<string, { text?: string }>;
/** Where an engine-owned stop key may live: the core table the page is built with, or the Steward's own. */
const TABLES = (locale: CopyLocale): URL[] => [
  new URL(`../../packages/core/src/copy/${locale}.json`, import.meta.url),
  new URL(`../../sites/steward/copy/${locale}.json`, import.meta.url),
];
/** The words of one copy key, from the first table that has it (undefined: no table has it yet). */
export function copyOf(key: string, locale: CopyLocale): string | undefined {
  for (const table of TABLES(locale)) {
    const text = (JSON.parse(readFileSync(table, 'utf8')) as Table)[key]?.text;
    if (text !== undefined && text !== '') return text;
  }
  return undefined;
}

export interface Stop {
  readonly id: 'denied' | 'budget' | 'invalid' | 'cycle';
  /** The copy key the visitor's notice is made from (B-131: one engine-owned key per stop; no model-written text). */
  readonly key: string;
  /** A piece of the runtime's own wording that must NOT be what the visitor reads. */
  readonly runtimeWords: string;
  /** Run the scenario until the stop has happened and the front agent has said it finished. */
  drive(page: Page): Promise<void>;
}

export const STOPS: readonly Stop[] = [
  {
    id: 'denied',
    key: 'stop.denied',
    runtimeWords: 'is not in steward',
    drive: async (page) => {
      await refuseOutside(page);
      await aimTaxiOutside(page);
      await stubAgents(page, [front([{ name: 'harbour_taxis' }]), ...helpers()]);
      await openAssistant(page);
      await ask(page, 'Ask the taxi');
      await finished(page); // the Steward refuses an unlisted origin before any card (B-114, T-130)
    },
  },
  {
    id: 'budget',
    key: 'stop.budget',
    runtimeWords: 'already consulted for this query',
    drive: async (page) => {
      await refuseOutside(page);
      await stubAgents(page, [front([{ name: 'seabreeze_hotel' }, { name: 'seabreeze_hotel' }]), ...helpers()]);
      await openAssistant(page);
      await ask(page, 'Ask the hotel twice');
      await approve(page);
      await finished(page);
    },
  },
  {
    id: 'invalid',
    key: 'stop.invalid',
    runtimeWords: 'failed validation',
    drive: async (page) => {
      await withFixture(page, BROKEN);
      await stubAgents(page, [front([{ name: BROKEN.name }]), ...helpers()]);
      await openAssistant(page);
      await ask(page, 'Ask the broken network');
      await allow(page, /./);
      await finished(page);
    },
  },
  {
    id: 'cycle',
    key: 'stop.cycle',
    runtimeWords: 'already in this request',
    drive: async (page) => {
      await withFixture(page, LOOP);
      const fixtureAgent: AgentScript = { offers: LOOP_TOOL, calls: [{ name: LOOP_TOOL, args: { request: TASK } }], reply: 'The loop network is done.' };
      await stubAgents(page, [front([{ name: LOOP.name }]), fixtureAgent, ...helpers()]);
      await openAssistant(page);
      await ask(page, 'Ask the loop network');
      await allow(page, /./); // the Steward to the fixture
      await allow(page, new RegExp(LOOP_TOOL)); // the fixture, back to the Steward: its card, then the skip
      await finished(page);
    },
  },
];
