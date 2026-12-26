// The test-session banner extension (shell/ext/session-banner.ts; T-356): off unless the build allows it, one banner for a good link, nothing for a bad one,
// words from the copy table, and a faulty document never breaks the boot. The DOM itself (first in the page, named region, no live region) is proven in
// tests/catalog/session-banner.pw.ts; here the document is a stand-in that records what the hook does to it.
import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import en from '../../../src/copy/en.json';
import hi from '../../../src/copy/hi.json';
import { BANNER_ATTR } from '../../../src/debug/session-banner';
import { registerExtension, startExtensions } from '../../../src/shell/extensions';
import type { BootContext } from '../../../src/shell/extensions';
import { sessionBannerExtension } from '../../../src/shell/ext/session-banner';
import type { SafeText } from '../../../src/types';

class FakeEl {
  readonly attrs = new Map<string, string>();
  readonly kids: unknown[] = [];
  textContent = '';
  readonly style = { setProperty: () => undefined };
  constructor(readonly tag: string) {}
  setAttribute(name: string, value: string): void {
    this.attrs.set(name, value);
  }
  append(...c: unknown[]): void {
    this.kids.push(...c);
  }
}
function fakeDoc(search: string) {
  const placed: FakeEl[] = [];
  const doc = {
    defaultView: { location: { search } },
    body: { prepend: (el: FakeEl) => void placed.push(el) },
    createElement: (tag: string) => new FakeEl(tag),
    querySelector: () => placed.find((el) => el.attrs.has(BANNER_ATTR)) ?? null,
  };
  return { doc, placed };
}
type Table = Record<string, { text?: string }>;
const ctxFor = (doc: unknown, table: Table = en as Table, locale = 'en-IN'): BootContext & { asked: string[] } => {
  const asked: string[] = [];
  return {
    surface: {} as never, store: {} as never, bus: {} as never, mode: 'lean', locale, site: {} as never, turn: {} as never,
    root: { ownerDocument: doc } as unknown as HTMLElement,
    copyFor: () => (key: string) => (asked.push(key), table[key]?.text as SafeText | undefined),
    asked,
  };
};
const allow = (value: boolean | undefined): void => void vi.stubGlobal('__SS_ALLOW_FAULTS__', value);
const LINK = '?ss_session=P3&x=1';
const stops: (() => void)[] = [];
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  stops.splice(0).forEach((stop) => stop());
});

describe('session banner extension', () => {
  it('production, or a build that defines no flag: the link shows nothing and the copy table is not even asked', () => {
    for (const flag of [undefined, false]) {
      allow(flag);
      const { doc, placed } = fakeDoc(LINK);
      const ctx = ctxFor(doc);
      sessionBannerExtension.onBoot?.(ctx);
      expect(placed, String(flag)).toEqual([]);
      expect(ctx.asked).toEqual([]);
    }
  });

  it('a flag that is not a boolean true allows nothing (closed read)', () => {
    for (const odd of ['true', 1, {}]) {
      vi.stubGlobal('__SS_ALLOW_FAULTS__', odd);
      const { doc, placed } = fakeDoc(LINK);
      sessionBannerExtension.onBoot?.(ctxFor(doc));
      expect(placed, String(odd)).toEqual([]);
    }
  });

  it('a build that allows it: a good link puts one banner first in the page, with the copy-table words, and no label', () => {
    allow(true);
    const { doc, placed } = fakeDoc(LINK);
    const ctx = ctxFor(doc);
    sessionBannerExtension.onBoot?.(ctx);
    expect(placed).toHaveLength(1);
    const banner = placed[0];
    expect(banner?.attrs.get('role')).toBe('region');
    expect(banner?.attrs.get('aria-label')).toBe(en['debug.session.banner'].text);
    expect((banner?.kids[0] as FakeEl).textContent).toBe(en['debug.session.banner'].text);
    expect(JSON.stringify([...banner!.attrs, (banner!.kids[0] as FakeEl).textContent])).not.toContain('P3');
    expect(ctx.asked).toEqual(['debug.session.banner']);
  });

  it('a second boot on the same page finds the banner instead of adding another', () => {
    allow(true);
    const { doc, placed } = fakeDoc(LINK);
    sessionBannerExtension.onBoot?.(ctxFor(doc));
    sessionBannerExtension.onBoot?.(ctxFor(doc));
    expect(placed).toHaveLength(1);
  });

  it('a bad link shows nothing: no parameter, a bad label, a repeated parameter, an empty page address', () => {
    allow(true);
    for (const search of ['', '?x=1', '?ss_session=', '?ss_session=p3', '?ss_session=P3x', '?ss_session=P1&ss_session=P2']) {
      const { doc, placed } = fakeDoc(search);
      sessionBannerExtension.onBoot?.(ctxFor(doc));
      expect(placed, search).toEqual([]);
    }
    const noView = { defaultView: null, body: { prepend: vi.fn() }, createElement: () => new FakeEl('x'), querySelector: () => null };
    sessionBannerExtension.onBoot?.(ctxFor(noView));
    expect(noView.body.prepend).not.toHaveBeenCalled();
  });

  it('the banner is in the visitor\'s language; a missing key shows nothing instead of a made-up line', () => {
    allow(true);
    const hindi = fakeDoc(LINK);
    sessionBannerExtension.onBoot?.(ctxFor(hindi.doc, hi as Table, 'hi-IN'));
    expect((hindi.placed[0]?.kids[0] as FakeEl).textContent).toBe(hi['debug.session.banner'].text);
    expect(hi['debug.session.banner'].text).not.toBe(en['debug.session.banner'].text);
    const none = fakeDoc(LINK);
    sessionBannerExtension.onBoot?.(ctxFor(none.doc, {}));
    expect(none.placed).toEqual([]);
  });

  it('through the shell: it runs at boot, and a document that throws is skipped, never the booking', () => {
    allow(true);
    stops.push(registerExtension(sessionBannerExtension));
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const ok = fakeDoc(LINK);
    startExtensions(ctxFor(ok.doc));
    expect(ok.placed).toHaveLength(1);
    const broken = { defaultView: { location: { search: LINK } }, get body(): never { throw new Error('no body'); }, createElement: () => new FakeEl('x'), querySelector: () => null };
    expect(() => startExtensions(ctxFor(broken))).not.toThrow();
    expect(warn).toHaveBeenCalledWith('shell extension failed:', 'Error');
  });

  it('source rules: the flag is read the closed way inside the hook, and the file touches no storage, network, focus or label', () => {
    const source = readFileSync(new URL('../../../src/shell/ext/session-banner.ts', import.meta.url), 'utf8');
    const code = source.split('\n').filter((line) => !line.trimStart().startsWith('//')).join('\n');
    expect(code).toContain("typeof __SS_ALLOW_FAULTS__ === 'boolean' && __SS_ALLOW_FAULTS__");
    expect(code).not.toMatch(/localStorage|sessionStorage|indexedDB|cookie|fetch\(|XMLHttpRequest|sendBeacon|\.focus\(|innerHTML|insertAdjacentHTML|ss_session/);
  });
});
