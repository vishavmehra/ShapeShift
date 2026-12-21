// visible(): nothing a peer or a data field sends is invisible to the visitor (D-78, S3 displayOf).
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { visible } from '../../src/text/visible';

const HIDDEN = /(?![\n\t])[\p{Cc}\p{Cf}]/u;

describe('visible', () => {
  it('shows each control or format character by its code point, and keeps line breaks and tabs', () => {
    expect(visible('a\u202Eb')).toBe('a[U+202E]b'); // right-to-left override
    expect(visible('a\u200Bb\u200Dc')).toBe('a[U+200B]b[U+200D]c'); // zero-width space, joiner
    expect(visible('a\u0007b')).toBe('a[U+0007]b'); // bell
    expect(visible('a\u{E0041}b')).toBe('a[U+E0041]b'); // tag character, outside the BMP
    expect(visible('line one\nline two\tend')).toBe('line one\nline two\tend');
  });

  it('leaves text with nothing hidden exactly as it is, markup included (it is only ever text)', () => {
    for (const s of ['', 'Garden room', '<img src=x onerror=alert(1)>', 'कमरा', '₹600 (taxes extra)']) expect(visible(s)).toBe(s);
  });

  it('property: no control or format character survives except a line break or tab, and a second pass changes nothing', () => {
    fc.assert(
      fc.property(fc.string({ unit: 'binary' }), (s) => {
        const once = visible(s);
        return !HIDDEN.test(once) && visible(once) === once;
      }),
      { numRuns: 500 },
    );
  });

  it('property: text without such characters is returned unchanged', () => {
    fc.assert(fc.property(fc.string(), (s) => HIDDEN.test(s) || visible(s) === s), { numRuns: 300 });
  });
});
