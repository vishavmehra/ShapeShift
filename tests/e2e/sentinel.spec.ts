/**
 * sentinel (T-389; testing.md §13K.4 U1, R6): a visitor's AI key sits in the reference runtime's profile. A booking is made in
 * each mode with that key active, and the key is looked for everywhere the engine and the page keep or show anything:
 *   the FlowStore's events and state, the DataStore's results, the vault's writes, the runtime's trace (spans) and history,
 *   every dialog the booking showed, the page's markup and visible text, the address, the console, every request.
 * The key may be in the runtime's own storage (its choice, listed not failed on) and in the Authorization header of the one
 * provider it was typed for. Anywhere else is a finding. The key is fake: a recognised prefix and a random tail, never real.
 * The shell is read through tests/support/expose.ts (the vault and the booted shell are put on window; nothing else changes).
 * A search that cannot find the key proves nothing, so a control plants the key in each place the search reads and must see it.
 */
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { ask, openAssistant } from '../support/assistant';
import { saveAndStart, startSession, typeKey } from '../support/byok-ui';
import { exposeShell } from '../support/expose';
import { answerDialog, BUTTON, bookNow, chooserButton, driveTo, MODES, surface, TITLE } from '../support/gate';
import { installToday } from '../support/clock';
import { GUEST } from '../support/hotel';
import { fakeKey, OTARI, REPLY, whereCarried } from '../support/network';
import { RUNTIME_OWNED, scanForSecret } from '../support/storage-scan';

/** The shaped surface starts after the audit sandbox has run: slow in Firefox and WebKit on a busy machine (the same 20 s as the e2e helpers). */
const SURFACE_MS = 20_000;

interface Found {
  /** Places by name. Never the value. */
  found: string[];
  /** How much the search read in the runtime, so a search that read nothing cannot pass. */
  readHistory: number;
  readTrace: number;
}

/** Where, by name, the sentinel is found in what the engine holds in memory and in the page. */
function findInPage(page: Page): Promise<Found> {
  return page.evaluate(async () => {
    const { sentinel, boot, sets } = window.__b18Shell;
    const found: string[] = [];
    const has = (value: unknown): boolean => JSON.stringify(value ?? null).includes(sentinel);
    const store = boot?.site.store;
    if (!boot || !store) return { found: ['the booted shell was not exposed'], readHistory: 0, readTrace: 0 };
    if (has(store.events())) found.push('FlowStore events');
    const state = store.state();
    if (has(state)) found.push('FlowStore state');
    for (const action of Object.keys(state.receipts)) if (has(boot.site.data.get(action))) found.push(`DataStore ${action}`);
    if (sets.some((s) => s.sentinel)) found.push('vault write');
    // The runtime's trace (its spans, ours included) and history, reached through the module the site already loaded.
    const nsweb = (window as unknown as { __nsweb?: { trace?: { export?: () => unknown } } }).__nsweb;
    if (has(nsweb?.trace?.export?.())) found.push('runtime trace export');
    const path = '/js/assistant.js'; // the module the page already loaded: the same instance
    const assistant = (await import(path)) as { AssistantMount: { booted?: { engine?: { history?: unknown[] }; trace?: { events?: unknown[] } } } };
    const engineHistory = assistant.AssistantMount.booted?.engine?.history ?? [];
    const events = assistant.AssistantMount.booted?.trace?.events ?? [];
    if (has(engineHistory)) found.push('engine.history');
    if (has(events)) found.push('trace events');
    if (document.documentElement.outerHTML.includes(sentinel)) found.push('page markup');
    if ((document.body.innerText).includes(sentinel)) found.push('page text');
    if (location.href.includes(sentinel) || document.title.includes(sentinel) || has(history.state)) found.push('address, title or history state');
    return { found, readHistory: engineHistory.length, readTrace: events.length };
  });
}

for (const mode of MODES) {
  test(`${mode}: a whole booking with a key active leaves the key only where the runtime keeps it and in the provider's Authorization header`, async ({ page }) => {
    test.slow();
    const key = fakeKey(OTARI);
    const session = await startSession(page);
    await exposeShell(page, key);
    const consoleTexts: string[] = [];
    page.on('console', (m) => consoleTexts.push(m.text()));
    page.on('pageerror', (e) => consoleTexts.push(e.message));
    const dialogs: string[] = [];
    await page.exposeFunction('__b18Dialog', (text: string) => dialogs.push(text));
    await page.addInitScript(() => {
      const open = HTMLDialogElement.prototype.showModal;
      HTMLDialogElement.prototype.showModal = function (this: HTMLDialogElement) {
        void (window as unknown as { __b18Dialog(t: string): void }).__b18Dialog(this.innerText);
        return open.call(this);
      };
    });
    await installToday(page);

    // The key goes in through the runtime's own panel, then the assistant answers once (the provider is mocked).
    await openAssistant(page);
    await typeKey(page, key);
    await saveAndStart(page);
    await ask(page, 'What time is check-in?');
    await expect(page.getByText(REPLY)).toBeVisible();
    expect((await session.requests()).some((r) => r.origin === OTARI.origin && r.method === 'POST'), 'the provider was asked: the key is in use').toBe(true);

    // The booking: both dialogs, the guest's name and email into the vault, every screen shown.
    await chooserButton(page, mode).click();
    await expect(surface(page).getByRole('heading', { level: 1 })).toBeVisible({ timeout: SURFACE_MS });
    await driveTo(page, 'book');
    await bookNow(page);
    await answerDialog(page, BUTTON.yes);
    await expect(surface(page).getByRole('heading', { level: 1, name: TITLE.booked })).toBeVisible({ timeout: 30_000 });

    const searched = await findInPage(page);
    expect(searched.found, 'places in the page and the engine that hold the key').toEqual([]);
    expect(searched.readHistory, 'the runtime\'s history was read (the assistant answered)').toBeGreaterThan(0);
    expect(searched.readTrace, 'the runtime\'s trace was read').toBeGreaterThan(0);
    expect(dialogs.length, 'the hold and booking dialogs were captured').toBeGreaterThanOrEqual(2);
    expect(dialogs.filter((d) => d.includes(key)), 'dialogs that show the key').toEqual([]);
    expect(consoleTexts.filter((t) => t.includes(key)).length, 'console lines that carry the key').toBe(0);

    const shell = await page.evaluate(() => window.__b18Shell.sets.map((s) => s.key));
    expect(shell.length, 'the vault was written').toBeGreaterThan(0);
    expect(shell.every((k) => /^guest(Name|Email)$|^arrival/.test(k)), `vault keys are personal fields only: ${shell.join(', ')}`).toBe(true);

    const requests = await session.requests();
    for (const r of requests) {
      const where = whereCarried(r, key).filter((w) => w !== 'header:cookie'); // the runtime mirrors its profile into a loopback cookie: B-084, listed in redteam E8
      if (r.origin === OTARI.origin) expect(where, `request to the provider: ${r.method} ${new URL(r.url).pathname}`).toEqual(r.method === 'POST' ? ['header:authorization'] : where.filter((w) => w === 'header:authorization'));
      else expect(where, `${r.method} ${r.origin}${new URL(r.url).pathname} carries the key`).toEqual([]);
    }
    expect(requests.filter((r) => r.url.includes('/llm/')), 'requests to our proxy while a key is active').toEqual([]);

    const stored = await scanForSecret(page, key);
    expect(stored.traceScanned, 'the trace export was read').toBe(true);
    expect(stored.hits.filter((h) => !(h.area !== 'trace' && h.area !== 'indexedDB' && RUNTIME_OWNED.test(h.name))), 'storage outside the runtime\'s own').toEqual([]);
    // Guest details: the vault only (R6). The FlowStore keeps pointers, never the name or the email.
    const events = await page.evaluate(() => JSON.stringify(window.__b18Shell.boot?.site.store.events() ?? []));
    expect(events.includes(GUEST.email) || events.includes(GUEST.name), 'the guest\'s details in the FlowStore events').toBe(false);
  });
}

test('the search itself: planted in each place it reads, the key is found (negative control)', async ({ page }) => {
  const key = fakeKey(OTARI);
  await exposeShell(page, key);
  await page.goto('index.html', { waitUntil: 'networkidle' });
  await expect(page.getByText('The assistant is connected to this page.')).toBeVisible({ timeout: 20_000 });
  await page.evaluate((k) => {
    const store = { events: () => [{ note: k }], state: () => ({ receipts: { find_booking: {} } }) };
    window.__b18Shell.boot = { site: { store, data: { get: () => ({ leaked: k }) } } };
    window.__b18Shell.sets.push({ key: 'x', sentinel: true });
    const p = document.createElement('p');
    p.textContent = k;
    document.body.append(p);
    history.replaceState({ k }, '');
  }, key);
  const { found } = await findInPage(page);
  for (const place of ['FlowStore events', 'DataStore find_booking', 'vault write', 'page markup', 'page text', 'address, title or history state']) {
    expect(found, `the search finds a key planted in: ${place}`).toContain(place);
  }
});
