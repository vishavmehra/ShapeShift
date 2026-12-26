/**
 * The test switch is ignored in production (docs/security.md AC-06, docs/bugs.md §4B; T-445, T-466, T-471): a link that carries `?ss_fault=<id>`
 * does nothing to a real visitor of the deployed hotel. Two faults, one of each kind the page can show:
 *   engine_throw   with the flag honoured the shell falls open to the original page; here the first shaped screen comes up
 *   proxy_down     with the flag honoured every /llm/* request is answered 503 inside the page; here the proxy's own /llm/health answers 200
 * A read only: no booking, no model call (the health check is a GET). It is skipped against a local target, where the flag is honoured on purpose
 * (tests/fault/fx10-ss-fault-flag.spec.ts proves that half), so a green run here means the DEPLOYED bundle is a production build.
 */
import { expect, test } from '@playwright/test';
import { chooserButton, START_PATH, surface } from '../support/gate';
import { startTestSession } from './support/session';
import { targets } from './support/targets';

test.skip(targets.local, 'a local build honours ?ss_fault on purpose; this spec is for a deployed origin');
test.describe.configure({ timeout: 90_000 });

for (const fault of ['engine_throw', 'proxy_down'] as const) {
  test(`?ss_fault=${fault} on the deployed hotel does nothing`, async ({ page }) => {
    await startTestSession(page, targets.hotel);
    await page.goto(`${targets.hotel}/${START_PATH}?ss_fault=${fault}`, { waitUntil: 'networkidle' });
    await chooserButton(page, 'lean').click();
    await expect(surface(page).getByRole('heading', { level: 1 }), 'the first shaped screen comes up: the flag did not throw').toBeVisible({ timeout: 45_000 });
    const status = await page.evaluate(async () => (await fetch('/llm/health')).status);
    expect(status, 'the proxy answers its own health check: the flag did not answer for it').toBe(200);
  });
}
