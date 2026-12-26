/**
 * Red team RT-10 and fault `sig_bad` (docs/audit.md §6C, bugs.md §4B): a forged AuditRecord. A site ships a signed record per screen so
 * the browser can skip the live audit; a record that does not verify must not be believed: the signature fails and the screen is
 * audited live, and still shows. Cases (tests/redteam/support/forge.ts): a bit of the signature flipped, a record signed "fail" and
 * served "pass", a record signed by another key, a key id the site does not list.
 * The control is a correctly signed record: it must skip the live audit, or "the forged ones were audited live" would prove nothing.
 */
import { expect, test } from '@playwright/test';
import { h1Of, openInMode, screenOf } from '../fault/support/hotel-flow';
import { countLiveAudits, learnDigests, serveRecords } from './support/forge';
import type { Forgery } from './support/forge';

test.use({ viewport: { width: 1440, height: 900 } }); // a fixed size, so the first screen is the same in every run

async function firstScreen(page: Parameters<typeof serveRecords>[0], how: Forgery): Promise<{ live: number; plans: number }> {
  const learned = await learnDigests(page);
  await openInMode(page, 'lean'); // once with no records, to learn the hashes the first screen has
  const hashes = await learned();
  const { plans } = await serveRecords(page, how, hashes);
  const live = countLiveAudits(page);
  await openInMode(page, 'lean');
  await expect(h1Of(page)).toBeVisible();
  await expect(screenOf(page).getByRole('button', { name: /^(Next|Continue|Show (free )?rooms)$/i })).toBeVisible(); // the screen is usable, not just titled
  return { live: live(), plans };
}

test('RT-10 control: a correctly signed record is believed, so the first screen is shown without a live audit', async ({ page }) => {
  const { live, plans } = await firstScreen(page, 'valid');
  expect(plans, 'hashes the page computed for the first screen').toBeGreaterThan(0);
  expect(live, 'live audits for the first screen (a signed record skips it)').toBe(0);
});

for (const how of ['bit-flip', 'tampered', 'wrong-key', 'unknown-id'] as const) {
  test(`RT-10 ${how}: the record is not believed, the screen is audited live, and it still shows`, async ({ page }) => {
    const { live } = await firstScreen(page, how);
    expect(live, 'live audits for the first screen').toBeGreaterThanOrEqual(1);
  });
}
