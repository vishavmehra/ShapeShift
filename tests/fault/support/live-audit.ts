/**
 * Make every screen of the hotel be audited live, for a fault that acts on the live audit.
 *
 * The hotel ships signed audit records (attest/records.json, 110 of them since the release commit 62c31fe). A screen whose plan has a
 * record with a valid signature is NOT audited live (audit/gate.ts, D-77): it is shown on the record alone. So a spec that fakes the
 * audit (a failing axe, a held axe, an audit that cannot load offline) never reaches its fault, and passes or fails for the wrong reason.
 * This serves the hotel as a site that ships none: the 404 is the answer (sites/hotel/js/shaped-start.js, the record store is null), so
 * every screen goes through the sandbox audit, as the spec's text says. Nothing on disk changes. Call before the first goto.
 * A record that is forged on purpose is another thing: tests/redteam/support/forge.ts `serveRecords` (its route is registered later, so it wins).
 */
import type { Page } from '@playwright/test';

export async function auditLive(page: Page): Promise<void> {
  await page.route('**/attest/records.json', (route) => route.fulfill({ status: 404, contentType: 'text/plain', body: '' }));
}
