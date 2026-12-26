/**
 * "Why this screen" in the browser (T-284, cr §8A, §11A): on the real hotel the report says where the plan came from and what the
 * audit gate said, and the two lines agree with the evidence the gate gave (a signed record verified on this device, or the live audit).
 * Read from the dialog a visitor opens ("Why this screen" in the strip), in each of the three modes; nothing is injected.
 *
 * The audit line is not guessed: the test reads `ShapeShift.debug.currentAuditRecord()` (T-701) for the same screen. A screen the gate
 * let through on a signature has a record, and the dialog says "verified"; a screen audited live has none, and the dialog says it was
 * checked on this device. The dialog must never say "verified" without a record, nor omit it when there is one. The copy comes from the
 * core table (whyscreen.*), so a changed word fails here rather than passing by accident.
 */
import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { MODES } from '../support/gate';
import { openHotel, personaliseAs, stripButton } from '../support/personalise';

const copy = JSON.parse(readFileSync(new URL('../../packages/core/src/copy/en.json', import.meta.url), 'utf8')) as Record<string, { text?: string }>;
const words = (key: string): string => {
  const entry = copy[key];
  if (typeof entry?.text !== 'string') throw new Error(`core copy has no ${key}`);
  return entry.text;
};
const VERIFIED = words('whyscreen.audit.verified');
const LIVE = words('whyscreen.audit.live');
const SOURCE = { shipped: words('whyscreen.source.shipped'), cache: words('whyscreen.source.cache'), live: words('whyscreen.source.live') };

interface SignedFacts { readonly planHash: string; readonly catalogHash: string }
/** A record of the screen on show, or null: the shell's own read-only door (api-contracts §9, security.md §9L). */
const currentRecord = (page: Page): Promise<SignedFacts | null> =>
  page.evaluate(() => (window as unknown as { ShapeShift?: { debug?: { currentAuditRecord?: () => SignedFacts | null } } }).ShapeShift?.debug?.currentAuditRecord?.() ?? null);

for (const mode of MODES) {
  test(`Why this screen (${mode}): the source, the audit line and the two codes match the gate's evidence`, async ({ page }) => {
    await openHotel(page);
    await personaliseAs(page, mode);
    await stripButton(page, words('personalise.why')).click();
    const dialog = page.locator('ss-why-screen');
    await expect(dialog.getByRole('heading', { level: 1, name: words('whyscreen.title') })).toBeFocused();
    const text = (await dialog.textContent()) ?? '';
    const record = await currentRecord(page);
    const verified = text.includes(VERIFIED);
    expect(text.includes(LIVE) || verified, 'the audit line says the screen was checked before it was shown').toBe(true);
    expect(verified, `"verified" only for a screen that has a signed record (record: ${record === null ? 'none' : 'present'})`).toBe(record !== null);
    // Two true things can hold at once: a plan the solver built this visit can still hash to one the build signed. So the source line is
    // checked on its own (exactly one of the three), not tied to the audit line.
    expect(Object.values(SOURCE).filter((s) => text.includes(s)), 'one source line').toHaveLength(1);
    // The codes in the dialog are the record's own: the plan on show is the plan that was signed, the parts are the parts it was signed for.
    if (record !== null) {
      expect(text, 'plan code').toContain(record.planHash);
      expect(text, 'parts code').toContain(record.catalogHash);
    }
    expect(text, 'the dialog holds two 64-hex codes').toMatch(/[0-9a-f]{64}[\s\S]*[0-9a-f]{64}/);
  });
}
