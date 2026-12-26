/**
 * Support for tests/e2e/hotel-concierge.spec.ts: puts the Concierge extension on the hotel page the way the shell will
 * (scratchpad/integration/b2/register.txt), at the network edge, until `shell/start.ts` registers it and passes the glossary.
 *
 *   - the engine bundle is served with `conciergeExtension` exported (the same stdin-bundle trick as support/inputs-ext.ts)
 *   - the page's glue (js/shaped-start.js) registers it with the site's glossary, which is what `startSite` will do
 *   - the booted shell is put on window (the store: events, state, dispatch) so a spec can read the flow's own record
 *
 * When the shipped bundle already holds the extension (its host attribute is in the file) the bundle and the
 * registration are left alone and only the window hook is added. A line that is not found makes the helper throw, so a
 * spec can never pass because it saw nothing.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { Page, Route } from '@playwright/test';
import { build } from 'esbuild';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const SHIPPED = `${ROOT}sites/hotel/shapeshift/shapeshift.js`;
/** Present in the shipped bundle only when the shell wires the extension itself. */
const WIRED_MARK = 'data-ss-concierge-host';

const START_LINE = 'const boot = core.startSite(';
const HAND_BACK_LINE = 'const handBack = handOffTo(boot.ports);';
const REGISTER = `
  const conciergeExt = core.conciergeExtension;
  core.registerExtension({ ...conciergeExt, onBoot: (ctx) => conciergeExt.onBoot?.({ ...ctx, glossary: site.glossary }) });
`;

let bundle: Promise<string> | undefined;
/** The engine bundle with the extension exported, for as long as the shipped bundle does not hold it. */
const withExtension = (): Promise<string> =>
  (bundle ??= build({
    stdin: {
      contents: [
        "export * from './packages/core/src/index.ts';",
        "export { conciergeExtension } from './packages/core/src/shell/ext/concierge.ts';",
      ].join('\n'),
      resolveDir: ROOT,
      loader: 'ts',
    },
    bundle: true,
    write: false,
    format: 'esm',
    platform: 'browser',
    target: 'es2022',
    define: { __SS_ALLOW_FAULTS__: 'false' },
    logLevel: 'silent',
  }).then((r) => r.outputFiles[0]?.text ?? ''));

/** The part of the flow store a spec reads and, to abandon a turn, dispatches into. */
export interface StoreView {
  events(): { type: string; stepId?: string; gen?: number }[];
  state(): { gen: number; proposed?: string | null; step?: string };
  dispatch(event: { type: string; gen?: number; reason?: string }): { ok: boolean };
}
declare global {
  interface Window {
    __conciergeShell?: { site: { store: StoreView } };
  }
}

const isWired = (): boolean => readFileSync(SHIPPED, 'utf8').includes(WIRED_MARK);

async function fulfil(route: Route, body: string): Promise<void> {
  const response = await route.fetch();
  await route.fulfill({ response, body, headers: { ...response.headers(), 'content-length': String(new TextEncoder().encode(body).length) } });
}

/** Call before the first goto. Returns whether the shipped bundle already wires the extension. */
export async function putConciergeOnPage(page: Page): Promise<{ wired: boolean }> {
  const wired = isWired();
  if (!wired) {
    await page.route('**/shapeshift/shapeshift.js', async (route) => fulfil(route, await withExtension()));
  }
  await page.route('**/js/shaped-start.js', async (route) => {
    const source = await (await route.fetch()).text();
    if (!source.includes(START_LINE) || !source.includes(HAND_BACK_LINE)) throw new Error('shaped-start.js changed: update tests/support/concierge-ext.ts');
    const patched = source
      .replace(START_LINE, `${wired ? '' : REGISTER}\n  ${START_LINE}`)
      .replace(HAND_BACK_LINE, `window.__conciergeShell = boot;\n  ${HAND_BACK_LINE}`);
    await fulfil(route, patched);
  });
  return { wired };
}
