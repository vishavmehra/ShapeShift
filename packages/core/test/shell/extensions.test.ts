// The shell's extension hook (shell/extensions.ts): what an extension is told, when, and that a faulty one never
// breaks the booking.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { dialogOpening, intentSaid, registerExtension, screenShown, screenStarting, startExtensions, wantsIntents, type BootContext, type ScreenShown, type ShellExtension } from '../../src/shell/extensions';
import { makeSite, STAY } from './fake-site';

const stops: (() => void)[] = [];
const add = (ext: ShellExtension): void => void stops.push(registerExtension(ext));
afterEach(() => {
  stops.splice(0).forEach((stop) => stop());
  vi.restoreAllMocks();
});

/** Just enough of a root for the strips: an owner document that makes elements, `before` and `after`. */
function fakeRoot() {
  const header = { attrs: new Map<string, string>(), children: [] as unknown[], removed: false, setAttribute(n: string, v: string) { this.attrs.set(n, v); }, append(...c: unknown[]) { this.children.push(...c); }, remove() { this.removed = true; } };
  const placed: unknown[] = [];
  const root = { ownerDocument: { createElement: () => header }, before: (el: unknown) => void placed.push(['before', el]), after: (el: unknown) => void placed.push(['after', el]) };
  return { root: root as unknown as HTMLElement, header, placed };
}
const ctxWith = (root: HTMLElement): BootContext => ({ surface: {} as never, store: {} as never, bus: {} as never, mode: 'lean', locale: 'en-IN', root, site: {} as never, turn: {} as never, copyFor: (() => undefined) as never });
const shown = (step: string, root: HTMLElement): ScreenShown => ({ step, mode: 'lean', locale: 'en-IN', root, plan: {} as never, source: { lines: () => [] } });

describe('registerExtension', () => {
  it('runs onBoot with the context, and the stop it returns when the site stops', () => {
    const stop = vi.fn();
    const seen: BootContext[] = [];
    add({ onBoot: (ctx) => (seen.push(ctx), stop) });
    const { root } = fakeRoot();
    const ctx = ctxWith(root);
    const off = startExtensions(ctx);
    expect(seen).toEqual([ctx]);
    off();
    expect(stop).toHaveBeenCalledTimes(1);
  });

  it('mounts the header controls of every extension once, above the screens, and removes them on stop', () => {
    const a = { name: 'a' } as unknown as HTMLElement;
    const b = { name: 'b' } as unknown as HTMLElement;
    add({ headerControls: () => [a] });
    add({ headerControls: () => [b] });
    add({});
    const { root, header, placed } = fakeRoot();
    const off = startExtensions(ctxWith(root));
    expect(placed).toEqual([['before', header]]);
    expect(header.children).toEqual([a, b]);
    expect(header.attrs.has('data-ss-header')).toBe(true);
    off();
    expect(header.removed).toBe(true);
  });

  it('adds no header at all when no extension has a control', () => {
    add({ onBoot: () => undefined });
    const { root, placed } = fakeRoot();
    startExtensions(ctxWith(root));
    expect(placed).toEqual([]);
  });

  it('an extension that throws is skipped; the others still run', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const ran: string[] = [];
    add({ onBoot: () => { throw new Error('secret value 0123456789'); }, onScreen: () => { throw new TypeError('x'); } });
    add({ onBoot: () => void ran.push('boot'), onScreen: () => void ran.push('screen') });
    const { root } = fakeRoot();
    startExtensions(ctxWith(root));
    screenShown(shown('dates', root));
    expect(ran).toEqual(['boot', 'screen']);
    expect(warn).toHaveBeenCalledWith('shell extension failed:', 'Error');
    expect(warn).toHaveBeenCalledWith('shell extension failed:', 'TypeError');
    expect(JSON.stringify(warn.mock.calls)).not.toContain('0123456789'); // the error type only, never its message
  });

  it('unregister removes it', () => {
    const onScreen = vi.fn();
    const off = registerExtension({ onScreen });
    screenShown(shown('dates', fakeRoot().root));
    off();
    screenShown(shown('nights', fakeRoot().root));
    expect(onScreen).toHaveBeenCalledTimes(1);
  });
});

describe('the footer, intents, dialogs and the start of a screen', () => {
  it('mounts footer controls once, below the screens (after the root), and removes them on stop', () => {
    const a = { id: 'a' } as unknown as HTMLElement;
    add({ footerControls: () => [a] });
    const { root, header, placed } = fakeRoot();
    const off = startExtensions(ctxWith(root));
    expect(placed).toEqual([['after', header]]);
    expect(header.children).toEqual([a]);
    expect(header.attrs.has('data-ss-footer')).toBe(true);
    off();
    expect(header.removed).toBe(true);
  });

  it('screenStarting, intentSaid and dialogOpening reach every extension; wantsIntents says whether anyone listens', () => {
    expect(wantsIntents()).toBe(false);
    const a = { onScreenStart: vi.fn(), onIntent: vi.fn(), onDialog: vi.fn() };
    const b = { onScreenStart: vi.fn(), onDialog: () => { throw new Error('x'); } };
    add(a);
    add(b);
    expect(wantsIntents()).toBe(true);
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    screenStarting();
    intentSaid({ kind: 'repeat' });
    dialogOpening();
    expect(a.onScreenStart).toHaveBeenCalledTimes(1);
    expect(b.onScreenStart).toHaveBeenCalledTimes(1);
    expect(a.onIntent).toHaveBeenCalledWith({ kind: 'repeat' });
    expect(a.onDialog).toHaveBeenCalledTimes(1); // a faulty b does not stop a
  });
});

describe('onScreen from Site mode', () => {
  it('is told the step of each screen that is shown, and nothing the visitor typed', async () => {
    const seen: string[] = [];
    const t = await makeSite({ options: { onScreen: (screen) => void seen.push(screen.step) } });
    expect(seen).toEqual(['dates']);
    await t.tap('$flow.continue', { checkIn: STAY.checkIn, nights: STAY.nights, guests: STAY.guests });
    expect(seen).toEqual(['dates', 'choose_room']); // lean: one screen for arrival, nights and guests (D-156)
    expect(JSON.stringify(seen)).not.toContain(STAY.checkIn);
  });

  it('carries the plan, the locale and the words of the screen, and onScreenStart comes first, once per screen', async () => {
    const events: string[] = [];
    let plan: unknown;
    const t = await makeSite({
      options: {
        onScreenStart: () => void events.push('start'),
        onScreen: (screen) => (events.push(`shown ${screen.step}`), (plan = screen.plan), expect(screen.locale).toBe('en-IN')),
      },
    });
    expect(events).toEqual(['start', 'shown dates']);
    expect((plan as { step: string }).step).toBe('dates');
    expect(t.site.locale()).toBe('en-IN');
  });
});
