/**
 * Fault injection at the hotel's action layer. The hotel's backend lives in the page (a store in localStorage), so a
 * "server fault" is a fault in the site's action functions. The runtime calls each action's `execute`; a call that
 * hangs (until the runtime's own timeout, 180 s) or throws is reported as status "unknown", and the runtime's rule is
 * "never retry" (runtime/actions.js execute). The test serves the page's `backend/runtime-actions.js` with a wrapper
 * appended; no file on disk changes (R1: nothing under runtime/ is touched, and this is not runtime code).
 *
 *   before 'hang'    the call never returns (the runtime's timeout ends it)
 *   before 'throw'   the call fails before it did anything (a refused or dropped request): nothing is saved
 *   after  'throw'   the backend did its work, then the answer was lost (a 5xx or a dropped connection after commit):
 *                    the booking is saved, the page's own follow-up (draft, page sync) never runs, as with a real server
 *
 * `calls()` counts how often the site's `execute` ran per action: the number that proves "once" and "never retried".
 */
import type { Page } from '@playwright/test';

export interface Rule {
  before?: 'hang' | 'throw';
  after?: 'throw';
  /** The error's message. receipt-map.ts drops it, so no spec may find it on screen. */
  message?: string;
}
export type Faults = Record<string, Rule>;

const ENTRY = 'export function buildActions(';
const WRAPPER = `
export function buildActions(site, deps) {
  const rule = (name) => (globalThis.__ssFaults ?? {})[name] ?? {};
  // A failure inside the backend: before it runs, or after it saved and before the page follows (a lost answer).
  const backend = site.backend.actions;
  for (const name of Object.keys(backend)) {
    const original = backend[name];
    backend[name] = function (...args) {
      const r = rule(name);
      if (r.before === 'throw') throw new TypeError(r.message ?? 'simulated: the call failed');
      const out = original.apply(this, args);
      if (r.after === 'throw') throw new TypeError(r.message ?? 'simulated: the answer was lost');
      return out;
    };
  }
  return __ssBuildActions(site, deps).map((definition) => ({
    ...definition,
    async execute(args, context) {
      const calls = (globalThis.__ssCalls ??= {});
      calls[definition.name] = (calls[definition.name] ?? 0) + 1;
      if (rule(definition.name).before === 'hang') await new Promise(() => {});
      return definition.execute(args, context);
    },
  }));
}
`;

/** Serve the wrapped actions and start with `faults`. Call before the first goto. */
export async function injectFaults(page: Page, faults: Faults = {}): Promise<void> {
  await page.addInitScript((initial) => {
    (globalThis as unknown as { __ssFaults: Faults }).__ssFaults = initial;
  }, faults);
  await page.route('**/backend/runtime-actions.js', async (route) => {
    const response = await route.fetch();
    const source = await response.text();
    if (!source.includes(ENTRY)) throw new Error('inject: backend/runtime-actions.js no longer exports buildActions as a function declaration');
    await route.fulfill({ response, body: `${source.replace(ENTRY, 'function __ssBuildActions(')}${WRAPPER}` });
  });
}

/** Change the rules while the page is open (for example, to let a later call through). */
export const setFaults = (page: Page, faults: Faults): Promise<void> =>
  page.evaluate((next) => {
    (globalThis as unknown as { __ssFaults: Faults }).__ssFaults = next;
  }, faults);

/** How many times each action's `execute` ran in this page. */
export const calls = (page: Page): Promise<Record<string, number>> =>
  page.evaluate(() => ({ ...((globalThis as unknown as { __ssCalls?: Record<string, number> }).__ssCalls ?? {}) }));
