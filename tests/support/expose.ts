/**
 * A read-only window into the running shell for the privacy specs (sentinel.spec.ts), made without touching the site:
 * the page's script that starts the shaped booking (sites/hotel/js/shaped-start.js) is served with two extra lines.
 *   - the vault startShaped was given (the glue makes it, shaped.js) gets a spy on set() that records the key names and
 *     whether a value held the sentinel; the values themselves are never stored
 *   - the booted shell (FlowStore, DataStore, ports) is put on window
 * If the script changes so that a line is not found the helper throws, so a spec can never pass because it saw nothing.
 */
import type { Page } from '@playwright/test';

export interface Exposed {
  /** Vault keys written, and whether the value held the sentinel. */
  sets: { key: string; sentinel: boolean }[];
  boot?: {
    site: { store: { events(): unknown[]; state(): { receipts: Record<string, unknown> } }; data: { get(action: string): unknown } };
  };
  sentinel: string;
}
declare global {
  interface Window {
    __b18Shell: Exposed;
  }
}

const VAULT_LINE = 'const boot = core.startSite(booted, {';
const BOOT_LINE = 'const handBack = handOffTo(boot.ports);';

export async function exposeShell(page: Page, sentinel: string): Promise<void> {
  await page.addInitScript((s) => { window.__b18Shell = { sets: [], sentinel: s }; }, sentinel);
  await page.route('**/js/shaped-start.js', async (route) => {
    const response = await route.fetch();
    const source = await response.text();
    if (!source.includes(VAULT_LINE) || !source.includes(BOOT_LINE)) throw new Error('shaped-start.js changed: update tests/support/expose.ts');
    const patched = source
      // The glue (shaped.js) makes the vault and passes it to startShaped so "Forget me" can empty the same one, and startShaped hands that one on with
      // the spread ...(vault ? { vault } : {}) AFTER any property written here, so a vault made here would be overridden and the spy would see nothing (found by
      // fix round 2). So spy on the vault startShaped was given (it is a destructured parameter, so assignable), and make one only when there is none.
      // A restart hands the same vault again: wrap it once.
      .replace(VAULT_LINE, `vault ??= core.createVault();
  window.__b18Wrapped ??= new WeakSet();
  if (!window.__b18Wrapped.has(vault)) {
    window.__b18Wrapped.add(vault);
    const realSet = vault.set.bind(vault);
    vault.set = (key, value) => { window.__b18Shell.sets.push({ key, sentinel: String(value).includes(window.__b18Shell.sentinel) }); return realSet(key, value); };
  }
  ${VAULT_LINE}`)
      .replace(BOOT_LINE, `window.__b18Shell.boot = boot;\n  ${BOOT_LINE}`);
    await route.fulfill({ response, body: patched });
  });
}
