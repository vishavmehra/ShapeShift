// The vault's personal values reach an action only as sly_data, only for the keys it reads, and
// only through ports/direct-action-port.ts (privacy.md §10I.1, R6, PQ-4).
import { readFileSync, readdirSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { createDirectActionPort } from '../../src/ports/direct-action-port';
import { createVault } from '../../src/vault/vault';
import { asEngine, FakeEngine, type FakeActionDef } from './fake-engine';

const NAME = 'PII-NAME-Ada-Lovelace';
const EMAIL = 'PII-EMAIL-ada@example.test';

function setup(def: Partial<FakeActionDef> = {}) {
  const engine = new FakeEngine();
  engine.onActionConfirm = async () => true;
  const execute = vi.fn(def.execute ?? (() => ({ bookingId: 'SB-1' })));
  engine.register({ name: 'book_room', effect: 'irreversible', slyData: { reads: ['guestName', 'guestEmail'] }, ...def, execute });
  const vault = createVault();
  vault.set('guestName', NAME);
  vault.set('guestEmail', EMAIL);
  vault.set('arrival', '14:32');
  const { runDirect } = createDirectActionPort({ engine: asEngine(engine), vault });
  return { engine, vault, runDirect, execute };
}

describe('vault -> sly_data', () => {
  it('opens the vault for the keys the action reads and no others', async () => {
    const t = setup();
    await t.runDirect('book_room', {});
    expect(t.engine.actions.ran[0]?.slyData).toEqual({ guestName: NAME, guestEmail: EMAIL }); // not `arrival`
  });

  it('an explicit value wins over the vault, and a key the vault lacks is simply absent', async () => {
    const t = setup();
    t.vault.clear();
    t.vault.set('guestName', NAME);
    await t.runDirect('book_room', {}, { guestEmail: 'explicit@x.test' });
    expect(t.engine.actions.ran[0]?.slyData).toEqual({ guestName: NAME, guestEmail: 'explicit@x.test' });
  });

  it('never delivers the reserved keys http_headers and backend_token', async () => {
    const t = setup({ slyData: { reads: ['http_headers', 'backend_token', 'guestName'] } });
    expect(t.vault.set('http_headers', '{"x":"y"}').ok).toBe(false);
    expect(t.vault.set('backend_token', 'secret').ok).toBe(false);
    await t.runDirect('book_room', {});
    expect(t.engine.actions.ran[0]?.slyData).toEqual({ guestName: NAME });
  });

  it('after "forget me" nothing is delivered', async () => {
    const t = setup();
    t.vault.clear();
    await t.runDirect('book_room', {});
    expect(t.engine.actions.ran[0]?.slyData).toEqual({});
  });

  it('works without a vault (the explicit values only)', async () => {
    const engine = new FakeEngine();
    engine.onActionConfirm = async () => true;
    engine.register({ name: 'book_room', effect: 'irreversible', slyData: { reads: ['guestName'] }, execute: () => ({}) });
    await createDirectActionPort({ engine: asEngine(engine) }).runDirect('book_room', {}, { guestName: 'x' });
    expect(engine.actions.ran[0]?.slyData).toEqual({ guestName: 'x' });
  });

  it('an action that echoes a vault value leaves it out of the model-readable history', async () => {
    const t = setup({ execute: () => ({ bookingId: 'SB-1', guest: NAME, mail: EMAIL }) });
    const { receipt, summary } = await t.runDirect('book_room', {});
    expect(JSON.stringify(t.engine.history)).not.toMatch(/PII-/);
    expect(JSON.stringify([receipt.status, summary])).not.toMatch(/PII-/);
    expect(JSON.stringify(receipt.output)).toContain(NAME); // the flow still gets the full result
  });
});

describe('S3-14: the history never carries what an action that reads sly_data returned', () => {
  const history = (t: ReturnType<typeof setup>): string => JSON.stringify(t.engine.history);

  it.each([
    ['lower case', 'pii-name-ada-lovelace'],
    ['upper case', 'PII-NAME-ADA-LOVELACE'],
    ['mixed', 'Pii-Name-Ada-Lovelace'],
  ])('an echo in %s is caught', async (_l, echoed) => {
    const t = setup({ execute: () => ({ bookingId: 'SB-1', guest: echoed }) });
    await t.runDirect('book_room', {});
    expect(history(t)).not.toMatch(/pii-name/i);
  });

  it.each([
    ['extra spaces', 'ada    lovelace'],
    ['a tab and a newline', 'ADA\t\nLovelace'],
    ['padding', '  Ada Lovelace  '],
  ])('an echo with %s is caught', async (_l, echoed) => {
    const t = setup({ execute: () => ({ note: `for ${echoed} please` }) });
    t.vault.set('guestName', 'Ada Lovelace');
    await t.runDirect('book_room', {});
    expect(history(t)).not.toMatch(/ada\s+lovelace/i);
  });

  it('an echo inside a number field or an error is caught too', async () => {
    const t = setup({ execute: () => { throw new Error('no room for PII-EMAIL-ada@example.test'); } });
    await t.runDirect('book_room', {});
    expect(history(t)).not.toMatch(/pii-email/i);
  });

  it('whatever it returns, an action that declares slyData.reads leaves result and error out', async () => {
    const t = setup({ execute: () => ({ bookingId: 'SB-9', total: 412, nights: 2 }) });
    await t.runDirect('book_room', {});
    const h = history(t);
    expect(h).toContain('succeeded'); // the model still learns the outcome
    expect(h).not.toMatch(/SB-9|412|bookingId|nights/);
  });

  it('an action that reads no sly_data keeps its result in the history', async () => {
    const t = setup({ slyData: { reads: [] }, execute: () => ({ rooms: ['garden', 'sea'] }) });
    t.engine.register({ name: 'search_rooms', effect: 'read', execute: () => ({ rooms: ['garden', 'sea'] }) });
    await t.runDirect('search_rooms', {});
    expect(history(t)).toContain('garden');
  });

  it('the flow still gets the full output', async () => {
    const t = setup({ execute: () => ({ bookingId: 'SB-9' }) });
    const { receipt } = await t.runDirect('book_room', {});
    expect(receipt.output).toEqual({ bookingId: 'SB-9' });
  });
});

describe('PII containment in the source', () => {
  function sources(dir: URL, out: { name: string; text: string }[] = []): { name: string; text: string }[] {
    for (const entry of readdirSync(dir)) {
      if (entry.endsWith('.ts')) out.push({ name: `${dir.pathname}${entry}`, text: readFileSync(new URL(entry, dir), 'utf8') });
      else if (!entry.includes('.')) {
        try {
          sources(new URL(`${entry}/`, dir), out);
        } catch {
          /* not a directory */
        }
      }
    }
    return out;
  }

  it('only ports/direct-action-port.ts opens a boxed value (reveal)', () => {
    const files = sources(new URL('../../src/', import.meta.url));
    expect(files.length).toBeGreaterThan(20);
    const users = files
      .filter((f) => /\breveal\b/.test(f.text) && /from '[^']*\/pii'/.test(f.text))
      .map((f) => f.name.split('/src/')[1]);
    expect(users).toEqual(['ports/direct-action-port.ts']);
  });
});
