/**
 * MEASUREMENT ONLY. Serves the hotel's engine bundle with the sandbox audit's timeout lifted, so a slow engine's real durations show instead of a
 * refused first screen. The bundle on disk is not touched. The minified bundle names the constant (`Ia=4e3;`), so it is found by where it is
 * used (`timeoutMs:<name>,minTargetPx`); if that changes, a problem is recorded instead of silently leaving the timeout in.
 */
import type { Page } from '@playwright/test';

/** Long enough to see how slow an engine really is (a test choice). */
export const LIFTED_TIMEOUT_MS = 120_000;

export async function liftAuditTimeout(page: Page, problems: string[]): Promise<void> {
  await page.route('**/shapeshift/shapeshift.js', async (route) => {
    const response = await route.fetch();
    const source = await response.text();
    const name = /timeoutMs:(\w+),minTargetPx/.exec(source)?.[1];
    const patched = name === undefined ? source : source.replace(new RegExp(`\\b${name}=4e3([;,])`), `${name}=${LIFTED_TIMEOUT_MS}$1`);
    if (patched === source) problems.push('the audit timeout constant was not found in the engine bundle');
    return route.fulfill({ response, body: patched });
  });
}
