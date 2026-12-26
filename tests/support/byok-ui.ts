/**
 * Steps for the red-team specs on the visitor's own AI key (tests/redteam/byok-*.spec.ts), through the
 * reference runtime's own settings panel on the hotel home page: open "AI model settings", type the key
 * into "API key", press "Save and start", let the page reload, then chat. Located by role and
 * accessible name. The page is served with the hotel's real Content-Security-Policy so connect-src is
 * enforced as in production (sites/hotel/_headers, D-104a), and nothing leaves the machine
 * (tests/support/network.ts).
 */
import { expect } from '@playwright/test';
import type { Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { ask, chat, MODEL_PATH, openAssistant } from './assistant';
import { capture, mockProviders, refuseOutside } from './network';
import type { ProviderScript, Seen } from './network';

const BOOT_MS = 20_000;

/** The Content-Security-Policy the hotel ships for its pages (sites/hotel/_headers, rule /index*). */
export function hotelCsp(): string {
  const file = readFileSync(new URL('../../sites/hotel/_headers', import.meta.url), 'utf8');
  const csp = /^\/index\*\s*\r?\n\s*Content-Security-Policy:\s*(.+)$/m.exec(file)?.[1]?.trim();
  if (!csp) throw new Error('sites/hotel/_headers has no Content-Security-Policy for /index*');
  return csp;
}

/** The manifest's byok_router: where a key goes when the panel does not recognise its provider (D-105). */
export function manifestByokRouter(): string {
  const manifest = JSON.parse(readFileSync(new URL('../../sites/hotel/agent-manifest.json', import.meta.url), 'utf8')) as {
    llm_router?: { byok_router?: string };
  };
  return manifest.llm_router?.byok_router ?? '';
}

/** Serve index.html with the hotel's real CSP, and record every violation the page reports (directive and blocked URL). */
export async function withHotelCsp(page: Page): Promise<void> {
  const csp = hotelCsp();
  await page.addInitScript(() => {
    const w = window as unknown as { __csp: { directive: string; blocked: string }[] };
    w.__csp = [];
    document.addEventListener('securitypolicyviolation', (e) =>
      w.__csp.push({ directive: e.effectiveDirective, blocked: e.blockedURI }),
    );
  });
  await page.route((url) => url.pathname === '/index.html', async (route) => {
    const response = await route.fetch();
    await route.fulfill({ response, headers: { ...response.headers(), 'content-security-policy': csp } });
  });
}
export const cspViolations = (page: Page): Promise<{ directive: string; blocked: string }[]> =>
  page.evaluate(() => (window as unknown as { __csp?: { directive: string; blocked: string }[] }).__csp ?? []);

/** Open "AI model settings", unless it is open already: it stays open after "Save and start" (the page reloads with it open). */
export const openSettings = async (page: Page): Promise<void> => {
  const summary = page.getByText('⚙ AI model settings');
  if (await summary.evaluate((el) => (el.parentElement as HTMLDetailsElement | null)?.open === true)) return;
  await summary.click();
};
const keyBox = (page: Page) => page.getByLabel(/^API key/);

/** Type the key into the panel (the runtime fills in its provider's address and model). Does not save. */
export async function typeKey(page: Page, key: string): Promise<void> {
  await openSettings(page);
  await keyBox(page).fill(key);
}

/** Press "Save and start": the page reloads with the key applied to this tab. Returns once the chat is back. */
export async function saveAndStart(page: Page): Promise<void> {
  const reloaded = page.waitForEvent('load');
  await page.getByRole('button', { name: 'Save and start' }).click();
  await reloaded;
  await expect(chat(page).input).toBeVisible({ timeout: BOOT_MS });
}

/** The "In use:" line (runtime/in-use-line.js). It names the provider and shows only the key's last four characters. */
export const inUseText = async (page: Page): Promise<string> =>
  (await page.getByText(/^In use:/).first().textContent()) ?? '';

/** Set the Provider URL by hand (under "Advanced settings"). */
export async function typeProviderUrl(page: Page, url: string): Promise<void> {
  await page.getByText('Advanced settings (optional)').click();
  await page.getByLabel(/^Provider URL/).fill(url);
}

export interface Session {
  requests: () => Promise<Seen[]>;
  hits: () => Record<string, number>;
  /** Non-local URLs that got past the CSP to the network layer (all refused). */
  reached: () => string[];
}

/**
 * The common set-up: nothing leaves the machine, the seven providers are mocked, our own proxy path is
 * counted, the hotel's CSP applies, every request is recorded. Call before the first goto.
 */
export async function startSession(page: Page, script: ProviderScript = {}): Promise<Session> {
  const outside = await refuseOutside(page);
  const mocks = await mockProviders(page, script);
  await withHotelCsp(page);
  await page.route(`**${MODEL_PATH}`, (route) => route.abort()); // our own proxy: a request here is a finding, never answered
  const net = capture(page);
  return { requests: net.seen, hits: mocks.hits, reached: outside.reached };
}

/** Open the home page, enter and save `key`, and ask one question. The reply (or error) is the caller's to check. */
export async function chatWithKey(page: Page, key: string, question = 'hello'): Promise<void> {
  await openAssistant(page);
  await typeKey(page, key);
  await saveAndStart(page);
  await ask(page, question);
}
