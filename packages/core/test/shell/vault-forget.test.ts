// Privacy (B13 R-A, privacy.md §7): "Forget me" leaves no guest value in the shell's memory. Stopping the shell empties its
// vault (the typed name and email), whether the vault was the shell's own or the site's (the glue's wiper holds the same one).
import { describe, expect, it } from 'vitest';
import { createWiper } from '../../src/controller/wipe';
import { createVault } from '../../src/vault/vault';
import { makeSite, toGuest } from './fake-site';

const NAME = 'Canary Quillon 8f3a';
const EMAIL = 'canary.8f3a@example.test';

describe('Forget me empties the shell vault', () => {
  it('stopping the shell clears the guest details typed on the page', async () => {
    const vault = createVault();
    const t = await makeSite({ mode: 'lean', options: { vault } });
    await toGuest(t);
    await t.tap('$flow.continue', { guestName: NAME, guestEmail: EMAIL });
    expect(vault.size).toBeGreaterThan(0); // the canary is in the vault before the stop, so the next line proves something
    t.boot.stop();
    expect(vault.size).toBe(0);
    expect(vault.has('guestName')).toBe(false);
    expect(vault.has('guestEmail')).toBe(false);
  });

  it('the glue wiper, handed the same vault, empties it on its own too', async () => {
    const vault = createVault();
    const t = await makeSite({ mode: 'lean', options: { vault } });
    await toGuest(t);
    await t.tap('$flow.continue', { guestName: NAME, guestEmail: EMAIL });
    expect(vault.size).toBeGreaterThan(0);
    createWiper({ vault, session: null, local: null })();
    expect(vault.size).toBe(0);
  });
});
