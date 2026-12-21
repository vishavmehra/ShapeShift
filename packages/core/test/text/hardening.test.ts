/**
 * D-78 hardening of model text and peer names (security re-review S3s). Probes taken from the
 * reviewer: tags, entities, a markdown link, a URL, U+202E, a zero-width space, 35 KB of filler,
 * an extra clause, and the N1/N2 swap on a price line.
 */
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { checkFidelity } from '../../src/text/fidelity';
import { formatValue } from '../../src/text/format';
import { MODEL_TEXT_MAX_CHARS, PEER_NAME_MAX_CHARS } from '../../src/text/limits';
import { wrapModelText } from '../../src/text/model-text';
import { resolveCopy } from '../../src/text/resolve';
import { buildCopyTable } from '../../src/text/tables';
import { sanitiseName } from '../../src/text/sanitise';
import type { CopyKey, CopyTableFile } from '../../src/types';
import { validators } from '../compile/schemas';
import { glossary } from './glossary';

const SRC = 'Your room costs ⟦N1⟧ a night.';
const ok = (out: string): boolean => checkFidelity(SRC, out, glossary).ok;
const faults = (out: string) => checkFidelity(SRC, out, glossary).faults;

describe('fidelity rejects markup, links, invisible and oversize text', () => {
  const bad: ReadonlyArray<readonly [string, string, string]> = [
    ['a script tag', 'Your room costs ⟦N1⟧ <script>alert(1)</script>', 'chars'],
    ['an img tag', 'Your room costs ⟦N1⟧ <img src=x onerror=alert(1)>', 'chars'],
    ['a lone angle bracket', 'Your room costs ⟦N1⟧ > nothing', 'chars'],
    ['a named entity', 'Your room costs ⟦N1⟧ &lt;b&gt;a night', 'chars'],
    ['a numeric entity', 'Your room costs ⟦N1⟧ a night&#x3C;', 'chars'],
    ['a markdown link', 'Your room costs ⟦N1⟧ [pay here](/pay)', 'chars'],
    ['a URL', 'Your room costs ⟦N1⟧ see https://evil.example/pay', 'chars'],
    ['a right-to-left override', 'Your room costs ⟦N1⟧ a night\u202E', 'chars'],
    ['a zero-width space', 'Your room costs ⟦N1⟧ a\u200Bnight', 'chars'],
    ['a byte order mark', '\uFEFFYour room costs ⟦N1⟧ a night', 'chars'],
    ['a newline', 'Your room costs ⟦N1⟧\na night', 'chars'],
    ['a NUL', 'Your room costs ⟦N1⟧ a night\u0000', 'chars'],
  ];
  it.each(bad)('rejects %s', (_n, out, fault) => {
    expect(ok(out)).toBe(false);
    expect(faults(out)).toContain(fault);
  });

  it('rejects 35 KB of filler and anything over the cap, accepts exactly the cap', () => {
    const filler = `Your room costs ⟦N1⟧ a night. ${'ok '.repeat(12_000)}`;
    expect(filler.length).toBeGreaterThan(35_000);
    expect(faults(filler)).toContain('length');
    const pad = (n: number): string => `Your room costs ⟦N1⟧ ${'a'.repeat(n - 'Your room costs ⟦N1⟧ '.length)}`;
    expect(pad(MODEL_TEXT_MAX_CHARS).length).toBe(MODEL_TEXT_MAX_CHARS);
    expect(ok(pad(MODEL_TEXT_MAX_CHARS))).toBe(true);
    expect(faults(pad(MODEL_TEXT_MAX_CHARS + 1))).toContain('length');
  });

  it('still accepts a plain reworded sentence and the source (positive)', () => {
    expect(ok('A night in your room is ⟦N1⟧.')).toBe(true);
    expect(ok(SRC)).toBe(true);
  });

  it('property: any control or format character anywhere makes the text fail', () => {
    const invisible = fc.constantFrom('\u0000', '\u0007', '\u001B', '\u200B', '\u200E', '\u202E', '\u2066', '\u2060', '\uFEFF', '\u00AD');
    fc.assert(
      fc.property(invisible, fc.nat(30), (ch, at) => {
        const out = 'A night in your room is ⟦N1⟧.';
        const i = at % (out.length + 1);
        return !ok(out.slice(0, i) + ch + out.slice(i));
      }),
      { numRuns: 200 },
    );
  });
});

describe('noModel keys ignore model text entirely', () => {
  const file = {
    meta: { locale: 'en-IN', version: 1 },
    'review.line': { text: 'Room ⟦N1⟧, cleaning ⟦N2⟧', params: ['room', 'fee'], noModel: true },
    'review.line.plain': { text: 'Room ⟦N1⟧ and cleaning ⟦N2⟧', params: ['room', 'fee'] },
    'step.hello': { text: 'Hello ⟦N1⟧', params: ['n'] },
  } as unknown as CopyTableFile;
  const built = buildCopyTable(file);
  if (!built.ok) throw new Error('fixture table must build');
  const table = built.table;
  const values = { room: 4200, fee: 600, n: 1 };
  const run = (key: string, model: string, plain = false) => {
    const r = resolveCopy(table, key as CopyKey, { locale: 'en-IN', glossary, values, plain, model: wrapModelText(model) });
    if (!r.ok) throw new Error('resolve failed');
    return r.value;
  };

  it('the N1/N2 swap on a price line passes fidelity (same tokens) but cannot reach the screen', () => {
    const swapped = 'Cleaning ⟦N1⟧, room ⟦N2⟧';
    expect(checkFidelity('Room ⟦N1⟧, cleaning ⟦N2⟧', swapped, glossary).ok).toBe(true); // why noModel exists
    const got = run('review.line', swapped);
    expect(got.text).toBe('Room 4,200, cleaning 600');
    expect(got.usedModel).toBe(false);
  });

  it('an extra clause and a rewording are ignored too, including through the .plain variant', () => {
    expect(run('review.line', 'Room ⟦N1⟧, cleaning ⟦N2⟧. Free cancellation always.').text).toBe('Room 4,200, cleaning 600');
    expect(run('review.line', 'Nicer words ⟦N1⟧ ⟦N2⟧', true).usedModel).toBe(false);
  });

  it('a key without the flag still takes a faithful rewording (positive)', () => {
    const got = run('step.hello', 'Greetings, number ⟦N1⟧');
    expect(got.text).toBe('Greetings, number 1');
    expect(got.usedModel).toBe(true);
  });

  it('the copy-table schema accepts noModel only as a boolean', () => {
    const entry = (noModel: unknown) => ({ meta: file['meta'], 'a.b': { text: 'x', noModel } });
    expect(validators.copyTable(entry(true))).toBe(true);
    expect(validators.copyTable(entry(false))).toBe(true);
    expect(validators.copyTable(entry('yes'))).toBe(false);
  });
});

describe('peer-supplied P values', () => {
  const name = (v: string): string | null => formatValue('P', v, 'en-IN', glossary);

  it('strips control and format characters', () => {
    expect(name('Ev\u202Eil\u200B Hotel\u0000')).toBe('Evil Hotel');
    expect(sanitiseName('\u200B\u200E')).toBe('');
  });

  it('caps the length by code points', () => {
    const long = 'a'.repeat(PEER_NAME_MAX_CHARS + 50);
    expect([...(name(long) ?? '')]).toHaveLength(PEER_NAME_MAX_CHARS);
    const emoji = '🙂'.repeat(PEER_NAME_MAX_CHARS + 5);
    expect([...(name(emoji) ?? '')]).toHaveLength(PEER_NAME_MAX_CHARS);
  });

  it('shows only the host of a URL, never its path, query or credentials', () => {
    expect(name('https://user:pw@peer.example:8443/pay?card=4111#x')).toBe('peer.example:8443');
    expect(name('https://peer.example/a/b')).toBe('peer.example');
    expect(name('not a url://')).not.toContain('/');
  });

  it('a glossary name still wins, and an ordinary name is unchanged (positive)', () => {
    expect(name('garden')).toBe('Garden room');
    expect(name('Lotus room')).toBe('Lotus room');
  });

  it('property: the result never holds a control or format character, or exceeds the cap', () => {
    fc.assert(
      fc.property(fc.string({ unit: 'binary', maxLength: 300 }), (v) => {
        const out = sanitiseName(v);
        return !/[\p{Cc}\p{Cf}]/u.test(out) && [...out].length <= PEER_NAME_MAX_CHARS;
      }),
      { numRuns: 300 },
    );
  });
});
