// B-094 core half: the host stylesheets the audit frame loads.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { hostStylesheets, type StyleDoc } from '../../src/audit/host-styles';

interface Link {
  readonly href?: string;
  readonly media?: string;
  readonly disabled?: boolean;
}
const ORIGIN = 'https://hotel.example';
const doc = (links: readonly Link[], baseURI = `${ORIGIN}/book/`): StyleDoc => ({
  baseURI,
  location: { origin: ORIGIN },
  querySelectorAll: () =>
    links.map((l) => ({
      getAttribute: (n: string) => (n === 'href' ? (l.href ?? null) : n === 'media' ? (l.media ?? null) : null),
      hasAttribute: (n: string) => n === 'disabled' && l.disabled === true,
    })),
});

describe('hostStylesheets', () => {
  it('returns absolute same-origin hrefs in document order, each once', () => {
    const out = hostStylesheets(doc([{ href: '/a.css' }, { href: 'b.css' }, { href: `${ORIGIN}/a.css` }, { href: '../c.css', media: 'screen' }]));
    expect(out).toEqual([`${ORIGIN}/a.css`, `${ORIGIN}/book/b.css`, `${ORIGIN}/c.css`]);
  });

  it('drops another origin, a data: sheet, a print-only sheet, a disabled one and an empty href (negative)', () => {
    const out = hostStylesheets(
      doc([
        { href: 'https://cdn.example/x.css' },
        { href: 'data:text/css,body{color:red}' },
        { href: '/print.css', media: 'print' },
        { href: '/off.css', disabled: true },
        { href: '  ' },
        { href: 'http://hotel.example/other-scheme.css' },
        { href: '/ok.css', media: 'all' },
      ]),
    );
    expect(out).toEqual([`${ORIGIN}/ok.css`]);
  });

  it('property: whatever the links, every result is a same-origin absolute URL and there are no repeats', () => {
    const href = fc.oneof(fc.webPath(), fc.webUrl(), fc.constant('//evil.example/x.css'), fc.constant('javascript:alert(1)'), fc.string());
    fc.assert(
      fc.property(fc.array(fc.record({ href }, { requiredKeys: ['href'] }), { maxLength: 12 }), (links) => {
        const out = hostStylesheets(doc(links));
        expect(new Set(out).size).toBe(out.length);
        for (const u of out) expect(new URL(u).origin).toBe(ORIGIN);
      }),
    );
  });
});
