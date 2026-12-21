/** copyTokens with stand-in elements; the real DOM path is proven in sandbox.pw.ts. */
import { describe, expect, it } from 'vitest';
import { copyTokens } from '../../src/audit/frame-tokens';

function fakeEl(attrs: Record<string, string>, props: Record<string, string> = {}) {
  const a = new Map(Object.entries(attrs));
  const p = new Map(Object.entries(props));
  const el = {
    get attributes() { return [...a].map(([name, value]) => ({ name, value })); },
    setAttribute: (n: string, v: string) => void a.set(n, v),
    style: {
      get length() { return p.size; },
      item: (i: number) => [...p.keys()][i] ?? '',
      getPropertyValue: (n: string) => p.get(n) ?? '',
      setProperty: (n: string, v: string) => void p.set(n, v),
    },
  };
  return { el: el as unknown as HTMLElement, a, p };
}

describe('copyTokens', () => {
  it('moves every data-ss-* attribute and --ss-* property, and nothing else', () => {
    const from = fakeEl(
      { 'data-ss-mode': 'large-simple', 'data-ss-theme': 'high-contrast', 'data-ss-motion': 'reduced', id: 'ss-root', lang: 'en-IN', class: 'x' },
      { '--ss-target': '64px', '--ss-text-scale': '1.25', color: 'red', '--other': '1' },
    );
    const to = fakeEl({});
    copyTokens(from.el, to.el);
    expect(Object.fromEntries(to.a)).toEqual({ 'data-ss-mode': 'large-simple', 'data-ss-theme': 'high-contrast', 'data-ss-motion': 'reduced' });
    expect(Object.fromEntries(to.p)).toEqual({ '--ss-target': '64px', '--ss-text-scale': '1.25' });
  });

  it('copies nothing from a root with no tokens, and leaves the source alone', () => {
    const from = fakeEl({ id: 'ss-root' });
    const to = fakeEl({});
    copyTokens(from.el, to.el);
    expect(to.a.size + to.p.size).toBe(0);
    expect([...from.a.keys()]).toEqual(['id']);
  });
});
