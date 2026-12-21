import fc from 'fast-check';
import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { VAULT_MAX_FIELDS } from '../../src/config/thresholds';
import { box, reveal } from '../../src/vault/pii';
import { RESERVED_VAULT_KEYS, createVault } from '../../src/vault/vault';

afterEach(() => vi.restoreAllMocks());

describe('vault', () => {
  it('stores a value, hands out a pointer and boxed sly_data, and clears', () => {
    const v = createVault();
    const r = v.set('guestName', 'Asha Rao');
    expect(r).toEqual({ ok: true, ref: { $vault: 'guestName' } });
    v.set('guestEmail', 'asha@example.com');
    expect(v.has('guestName')).toBe(true);
    const sly = v.forAction(['guestName', 'guestEmail', 'missing']);
    expect(Object.keys(sly)).toEqual(['guestName', 'guestEmail']);
    expect(reveal(sly['guestName']!)).toBe('Asha Rao');
    expect(v.ref('guestEmail')).toEqual({ $vault: 'guestEmail' });
    v.clear();
    expect(v.size).toBe(0);
    expect(v.forAction(['guestName'])).toEqual({});
  });

  it('only the keys an action reads come out', () => {
    const v = createVault();
    v.set('guestName', 'Asha Rao');
    v.set('guestEmail', 'asha@example.com');
    expect(Object.keys(v.forAction(['guestName']))).toEqual(['guestName']);
  });

  it.each(['http_headers', 'backend_token'])('never uses the runtime-forwarded key %s (privacy PQ-4)', (key) => {
    const v = createVault();
    expect(RESERVED_VAULT_KEYS.has(key)).toBe(true);
    expect(v.set(key, 'secret')).toEqual({ ok: false, reason: 'reserved' });
    expect(v.has(key)).toBe(false);
    expect(v.size).toBe(0);
    // Even when an action declares it in slyData.reads, nothing comes out under that key.
    expect(v.forAction([key])).toEqual({});
  });

  it('rejects unsafe or malformed keys, empty values and too many fields', () => {
    const v = createVault();
    for (const key of ['__proto__', 'constructor', 'prototype']) expect(v.set(key, 'x')).toEqual({ ok: false, reason: 'reserved' });
    for (const key of ['', '1abc', 'has space', 'a'.repeat(65)]) expect(v.set(key, 'x')).toEqual({ ok: false, reason: 'key' });
    expect(v.set('guestName', '')).toEqual({ ok: false, reason: 'empty' });
    for (let i = 0; i < VAULT_MAX_FIELDS; i++) expect(v.set(`field${i}`, 'x').ok).toBe(true);
    expect(v.set('one_more', 'x')).toEqual({ ok: false, reason: 'full' });
    expect(v.set('field0', 'changed').ok).toBe(true); // replacing is not adding
  });

  it('a prototype key can never be smuggled in through forAction', () => {
    const v = createVault();
    v.set('guestName', 'Asha Rao');
    const out = v.forAction(['__proto__', 'guestName']);
    expect(Object.getPrototypeOf(out)).toBe(Object.prototype);
    expect(Object.keys(out)).toEqual(['guestName']);
  });

  it('reader() (D-111): shows a stored value as text, nothing else, and reads live', () => {
    const v = createVault();
    const reader = v.reader(reveal);
    expect(reader.reveal('guestName')).toBeUndefined(); // nothing stored yet
    v.set('guestName', 'Asha Rao');
    expect(reader.reveal('guestName')).toBe('Asha Rao');
    expect(reader.reveal('guestEmail')).toBeUndefined(); // a key that was never stored
    v.set('guestName', 'Asha R');
    expect(reader.reveal('guestName')).toBe('Asha R'); // the view is live, not a copy
    v.clear();
    expect(reader.reveal('guestName')).toBeUndefined(); // "Forget me" empties it too
    expect(Object.keys(reader)).toEqual(['reveal']); // it can neither store, delete nor list
  });

  it('reader() opens a box only through the opener it is handed, and only for a key that is stored and not reserved', () => {
    const v = createVault();
    v.set('guestName', 'Asha Rao');
    const open = vi.fn(() => 'shown');
    const reader = v.reader(open);
    expect(reader.reveal('guestName')).toBe('shown');
    expect(open).toHaveBeenCalledTimes(1);
    for (const key of ['guestEmail', 'toString', ...RESERVED_VAULT_KEYS]) reader.reveal(key);
    expect(open).toHaveBeenCalledTimes(1); // nothing else was opened
  });

  it('reader() never reveals a reserved or inherited key, whatever it is asked', () => {
    const v = createVault();
    v.set('guestName', 'Asha Rao');
    for (const key of [...RESERVED_VAULT_KEYS, 'toString', 'hasOwnProperty', 'valueOf', '']) expect(v.reader(reveal).reveal(key), key).toBeUndefined();
  });

  it('reader() property: it reveals exactly what was set, and the pointer an event carries never holds it', () => {
    fc.assert(
      fc.property(fc.stringMatching(/^[A-Za-z_][A-Za-z0-9_]{0,20}$/), fc.string({ minLength: 1, maxLength: 40 }), (key, value) => {
        fc.pre(!RESERVED_VAULT_KEYS.has(key));
        const v = createVault();
        const r = v.set(key, value);
        expect(r.ok).toBe(true);
        expect(v.reader(reveal).reveal(key)).toBe(value);
        if (r.ok && value.length > 3) expect(JSON.stringify(r.ref)).not.toContain(value);
      }),
    );
  });

  it('never logs and never touches storage', () => {
    const spies = (['log', 'info', 'warn', 'error', 'debug'] as const).map((m) => vi.spyOn(console, m).mockImplementation(() => {}));
    const v = createVault();
    v.set('guestName', 'Asha Rao');
    v.forAction(['guestName']);
    v.reader(reveal).reveal('guestName');
    v.set('http_headers', 'x');
    v.clear();
    for (const s of spies) expect(s).not.toHaveBeenCalled();
    for (const file of ['vault.ts', 'pii.ts', 'reader.ts']) {
      const src = readFileSync(new URL(`../../src/vault/${file}`, import.meta.url), 'utf8');
      expect(src, file).not.toMatch(/console\.|localStorage|sessionStorage|indexedDB|fetch\(|document\./);
    }
  });
});

describe('PiiValue box', () => {
  it('is opaque: it never shows its value to String, JSON, templates or Object.keys', () => {
    fc.assert(
      fc.property(fc.string({ minLength: 1 }), (secret) => {
        const b = box(secret);
        expect(reveal(b)).toBe(secret);
        const shown = [String(b), JSON.stringify(b), `${b as never}`, JSON.stringify({ a: [b] }), Object.keys(b).join(), JSON.stringify(Object.entries(b))];
        for (const s of shown) if (secret !== '[pii]' && secret.length > 4) expect(s).not.toContain(secret);
        expect(Object.isFrozen(b)).toBe(true);
      }),
    );
  });

  it('an object that is not a box reveals nothing', () => {
    expect(reveal({} as never)).toBe('');
  });
});
