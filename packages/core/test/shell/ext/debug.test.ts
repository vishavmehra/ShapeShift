// The `?ss_debug=1` panel as a shell extension (shell/ext/debug.ts; T-696, T-701): off unless the build allows it and the link asks for it; then one panel
// in the footer that follows the store and the screens, replays a dropped `.ssreplay` file without running anything, saves the session's log, never breaks
// the flow, and is gone from a production bundle (proved by building the extension with the production flag).
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { REPLAY_FILE_MAX_BYTES } from '../../../src/config/thresholds';
import en from '../../../src/copy/en.json';
import { PANEL_ATTR } from '../../../src/debug/debug-panel';
import { exportReplay } from '../../../src/debug/replay';
import { debugExtension } from '../../../src/shell/ext/debug';
import type { BootContext, ScreenShown } from '../../../src/shell/extensions';
import { byTag, fakeDoc, FakeEl, texts } from '../../debug/fake-dom';
import { answer, enter, newStore, toReview } from '../../flow/driver';

const allow = (value: unknown): void => void vi.stubGlobal('__SS_DEBUG__', value);
const table = en as Record<string, { text?: string }>;
const LINK = '?ss_debug=1';

function ctxFor(search: string, over: { copy?: (key: string) => string | undefined; store?: ReturnType<typeof newStore> } = {}) {
  const { doc } = fakeDoc(search);
  const store = over.store ?? newStore();
  const asked: string[] = [];
  const copy = over.copy ?? ((key: string) => table[key]?.text);
  const ctx = {
    store, mode: 'lean', locale: 'en-IN', surface: {}, bus: {}, site: {}, turn: {},
    root: { ownerDocument: doc },
    copyFor: () => (key: string) => (asked.push(key), copy(key)),
  } as unknown as BootContext;
  return { ctx, store, asked, doc };
}
const stops: (() => void)[] = [];
const boot = (ctx: BootContext) => {
  const stop = debugExtension.onBoot?.(ctx);
  if (typeof stop === 'function') stops.push(stop);
  return stop;
};
const panel = (): FakeEl | undefined => debugExtension.footerControls?.()[0] as unknown as FakeEl | undefined;
const dd = (scope: FakeEl, name: string): string | undefined => {
  const kids = byTag(scope, 'dl').flatMap((dl) => dl.kids);
  const at = kids.findIndex((k) => k.tag === 'dt' && k.textContent === name);
  return at < 0 ? undefined : kids[at + 1]?.textContent;
};
const later = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

afterEach(() => {
  stops.splice(0).forEach((stop) => stop());
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('when it is off', () => {
  it.each([['production (false)', false], ['a build that defines no flag', undefined], ['a flag that is not a boolean', 'true'], ['a flag that is a number', 1]])('%s: no panel, and the copy table is not even asked', (_name, flag) => {
    allow(flag);
    const { ctx, asked } = ctxFor(LINK);
    expect(boot(ctx)).toBeUndefined();
    expect(panel()).toBeUndefined();
    expect(asked).toEqual([]);
  });

  it('faults allowed is not enough: a local build that did not ask for the panel (SS_DEBUG unset) has none (env.template.md 10A)', () => {
    vi.stubGlobal('__SS_ALLOW_FAULTS__', true);
    allow(false);
    const { ctx, asked } = ctxFor(LINK);
    expect(boot(ctx)).toBeUndefined();
    expect(panel()).toBeUndefined();
    expect(asked).toEqual([]);
  });

  it.each(['', '?ss_debug=0', '?ss_debug=true', '?ss_debug=1&ss_debug=1', '?ss_fault=proxy_down'])('a build that allows it, but the link %j does not ask: no panel', (search) => {
    allow(true);
    const { ctx, asked } = ctxFor(search);
    boot(ctx);
    expect(panel()).toBeUndefined();
    expect(asked).toEqual([]);
  });

  it('a copy table that lacks a panel word gives no panel: a string is never made up', () => {
    allow(true);
    const { ctx } = ctxFor(LINK, { copy: (key) => (key === 'debug.panel.audit' ? undefined : table[key]?.text) });
    boot(ctx);
    expect(panel()).toBeUndefined();
  });

  it('with no panel the hooks do nothing and never throw', () => {
    allow(true);
    expect(debugExtension.footerControls?.()).toEqual([]);
    expect(() => debugExtension.onScreen?.({ step: 's', plan: {}, mode: 'lean' } as unknown as ScreenShown)).not.toThrow();
  });
});

describe('when it is on', () => {
  it('puts one panel in the footer, painted with the flow state at once', () => {
    allow(true);
    const { ctx } = ctxFor(LINK);
    boot(ctx);
    const root = panel();
    expect(root?.tag).toBe('details');
    expect(root?.attrs.has(PANEL_ATTR)).toBe(true);
    expect(debugExtension.footerControls?.()).toHaveLength(1);
    expect(dd(root as FakeEl, 'step')).toBe(ctx.store.state().step);
  });

  it('follows the store: each accepted event repaints it, and the answers show as names only', () => {
    allow(true);
    const store = newStore();
    const { ctx } = ctxFor(LINK, { store });
    boot(ctx);
    answer(store, 'checkIn');
    enter(store, 'nights');
    const root = panel() as FakeEl;
    expect(dd(root, 'step')).toBe('nights');
    expect(dd(root, 'answered')).toBe('checkIn');
    expect(texts(root).join(' ')).not.toContain('2027-03-14');
    expect(dd(root, 'applied')).toBe(String(store.events().length));
  });

  it('reports the screen on show once its hash is known: class, source, hash, and how the gate passed it', async () => {
    allow(true);
    const { ctx } = ctxFor(LINK);
    boot(ctx);
    const plan = { v: 1, catalog: '1', step: 'dates', class: 'C4', nodes: [], moreDetails: [], source: 'cache' };
    debugExtension.onScreen?.({ step: 'dates', mode: 'lean', locale: 'en-IN', root: {}, plan, source: {}, gate: { via: 'live', catalogHash: 'c'.repeat(64) } } as unknown as ScreenShown);
    const root = panel() as FakeEl;
    expect(dd(root, 'classId')).toBe(en['debug.panel.none'].text); // the new screen is not reported until its hash is known
    for (let i = 0; i < 200 && dd(root, 'classId') !== 'C4'; i += 1) await new Promise((resolve) => setTimeout(resolve, 5));
    expect(dd(root, 'classId')).toBe('C4');
    expect(dd(root, 'planSource')).toBe('cache');
    expect(dd(root, 'via')).toBe('live');
    expect(dd(root, 'catalogHash')).toBe('c'.repeat(64));
    expect(dd(root, 'planHash')).toMatch(/^[0-9a-f]{64}$/);
  });

  it('a hash that finishes for an older screen is dropped', async () => {
    allow(true);
    const { ctx } = ctxFor(LINK);
    boot(ctx);
    const shown = (cls: string): ScreenShown => ({ step: 's', mode: 'lean', locale: 'en-IN', root: {}, source: {}, plan: { v: 1, catalog: '1', step: 's', class: cls, nodes: [], moreDetails: [], source: 'live' } }) as unknown as ScreenShown;
    debugExtension.onScreen?.(shown('C1'));
    debugExtension.onScreen?.(shown('C2'));
    const root = panel() as FakeEl;
    for (let i = 0; i < 200 && dd(root, 'classId') !== 'C2'; i += 1) await new Promise((resolve) => setTimeout(resolve, 5));
    await later();
    expect(dd(root, 'classId')).toBe('C2');
  });

  it('stopping removes the panel and stops following the store', () => {
    allow(true);
    const store = newStore();
    const { ctx } = ctxFor(LINK, { store });
    const stop = boot(ctx) as () => void;
    const root = panel() as FakeEl;
    stop();
    expect(debugExtension.footerControls?.()).toEqual([]);
    const painted = byTag(root, 'dt').length;
    answer(store, 'checkIn');
    expect(byTag(root, 'dt').length).toBe(painted);
    expect(dd(root, 'answered')).not.toBe('checkIn');
  });

  it('an extra must never break the booking: a repaint that throws is swallowed and the dispatch still succeeds', () => {
    allow(true);
    const real = newStore();
    let listener: (() => void) | undefined;
    const store = { ...real, state: () => { throw new Error('boom'); }, subscribe: (l: () => void) => ((listener = l), () => undefined), events: () => real.events() };
    const { ctx } = ctxFor(LINK, { store: store as never });
    expect(() => boot(ctx)).not.toThrow();
    expect(() => listener?.()).not.toThrow();
    expect(real.dispatch({ type: 'FieldAnswered', field: 'checkIn', value: '2027-03-14', via: 'touch' }).ok).toBe(true);
  });
});

describe('replay and save', () => {
  const drop = (root: FakeEl, file: unknown): void => root.fire('drop', { preventDefault: () => undefined, dataTransfer: { files: { item: () => file } } });

  it('a dropped replay of this session\'s flow is run through the reducer and shown, row by row; the live store is not touched', async () => {
    allow(true);
    const store = newStore();
    toReview(store);
    const { ctx } = ctxFor(LINK, { store });
    boot(ctx);
    const text = exportReplay(store.graph, store.events());
    const eventsBefore = store.events().length;
    drop(panel() as FakeEl, { text: () => Promise.resolve(text) });
    await later();
    const root = panel() as FakeEl;
    expect(byTag(root, 'tr')).toHaveLength(store.events().length + 1);
    expect(dd(root, 'accepted')).toBe(String(store.events().length));
    expect(dd(root, 'stoppedAt')).toBe(en['debug.panel.none'].text);
    expect(store.events()).toHaveLength(eventsBefore); // a replay only reads
  });

  it.each([
    ['not_json', 'nonsense {'],
    ['not_replay', '{"hello":1}'],
    ['other_flow', JSON.stringify({ ssreplay: 1, flow: 'another', events: [] })],
  ] as const)('a dropped file that is %s shows that reason', async (reason, text) => {
    allow(true);
    const { ctx } = ctxFor(LINK);
    boot(ctx);
    drop(panel() as FakeEl, { text: () => Promise.resolve(text) });
    await later();
    expect(texts(panel() as FakeEl)).toContain(en[`debug.panel.replay.refused.${reason}`].text);
  });

  it('a dropped file over the size bound is refused as too long, and its text is never read', async () => {
    allow(true);
    const { ctx } = ctxFor(LINK);
    boot(ctx);
    let read = false;
    drop(panel() as FakeEl, { size: REPLAY_FILE_MAX_BYTES + 1, text: () => ((read = true), Promise.resolve('{}')) });
    await later();
    expect(read).toBe(false);
    expect(texts(panel() as FakeEl)).toContain(en['debug.panel.replay.refused.too_long'].text);
  });

  it('a file that cannot be read says so with the not-JSON reason, and nothing is thrown', async () => {
    allow(true);
    const { ctx } = ctxFor(LINK);
    boot(ctx);
    drop(panel() as FakeEl, { text: () => Promise.reject(new Error('read failed')) });
    await later();
    expect(texts(panel() as FakeEl)).toContain(en['debug.panel.replay.refused.not_json'].text);
  });

  it('Save offers this session\'s log as a .ssreplay download: the flow name and the accepted events, from a blob on this page', async () => {
    allow(true);
    const store = newStore();
    toReview(store);
    const { ctx, doc } = ctxFor(LINK, { store });
    boot(ctx);
    const blobs: Blob[] = [];
    vi.spyOn(URL, 'createObjectURL').mockImplementation((b) => (blobs.push(b as Blob), 'blob:test'));
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
    const links: FakeEl[] = [];
    const body = (doc as unknown as { body: FakeEl }).body;
    const append = body.append.bind(body);
    body.append = (...c: FakeEl[]) => (links.push(...c), append(...c));
    byTag(panel() as FakeEl, 'button')[0]?.click();
    expect(links).toHaveLength(1);
    expect(links[0]?.attrs.get('download')).toBe('session.ssreplay');
    expect(links[0]?.attrs.get('href')).toBe('blob:test');
    expect(await blobs[0]?.text()).toBe(exportReplay(store.graph, store.events()));
  });
});

describe('production bundle', () => {
  // The real entry of the shipped bundle, built the way tools/build-core.mjs builds it: the panel is registered by start.ts as a built-in, so this proves the registration folds away too.
  const ENTRY = fileURLToPath(new URL('../../../src/index.ts', import.meta.url));
  const SOURCE = fileURLToPath(new URL('../../../src/shell/ext/debug.ts', import.meta.url));
  const bundle = async (define: Record<string, 'true' | 'false'>): Promise<string> => {
    const out = await build({ entryPoints: [ENTRY], bundle: true, write: false, minify: true, legalComments: 'none', format: 'esm', platform: 'browser', target: 'es2022', define, logLevel: 'silent' });
    return out.outputFiles[0]?.text ?? '';
  };
  // Code markers only: the panel's words are rows of the core copy table, which ships whole (the table is data, not the panel).
  const PANEL_MARKERS = [PANEL_ATTR, 'ss-debug-replay-file'];

  it('with the production defines the code of the panel (its element, replay file input and download) is not in the shipped bundle at all, and the audit record the page offers is', async () => {
    const code = await bundle({ __SS_ALLOW_FAULTS__: 'false', __SS_DEBUG__: 'false' });
    for (const marker of PANEL_MARKERS) expect(code, marker).not.toContain(marker);
    expect(code).toContain('currentAuditRecord'); // ShapeShift.debug.currentAuditRecord and ShapeShift.publicKey stay on in production (security.md 9L)
  }, 120_000);

  it('a local build that allows faults but does not ask for the panel has none either', async () => {
    const code = await bundle({ __SS_ALLOW_FAULTS__: 'true', __SS_DEBUG__: 'false' });
    for (const marker of PANEL_MARKERS) expect(code, marker).not.toContain(marker);
  }, 120_000);

  it('with SS_DEBUG=1 in a local build they are (so the checks above can fail)', async () => {
    const code = await bundle({ __SS_ALLOW_FAULTS__: 'true', __SS_DEBUG__: 'true' });
    for (const marker of PANEL_MARKERS) expect(code, marker).toContain(marker);
  }, 120_000);

  it('the flag is read the closed way, first in the hook', () => {
    const code = readFileSync(SOURCE, 'utf8').split('\n').filter((l) => !l.trimStart().startsWith('//')).join('\n');
    expect(code).toContain("typeof __SS_DEBUG__ === 'boolean' && __SS_DEBUG__");
    expect(code).not.toMatch(/localStorage|sessionStorage|indexedDB|cookie|fetch\(|XMLHttpRequest|sendBeacon|\.focus\(|innerHTML|insertAdjacentHTML/);
  });
});
