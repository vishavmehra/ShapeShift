// The shell's side of `ss-mode-switch` (shell/ext/mode-switch.ts; T-698): the one `ss-mode-change` a page-level switch fires applies the mode through
// `site.setMode`; anything else with that name changes nothing; switches inside onboarding and My settings stop their own event, so they are not applied
// twice; after each screen every page-level switch shows the mode really in force.
import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { modeSwitchExtension } from '../../../src/shell/ext/mode-switch';
import type { ScreenShown } from '../../../src/shell/extensions';
import type { Mode } from '../../../src/shell/modes';

/** A page that is an EventTarget with the switches it holds (`querySelectorAll('ss-mode-switch')`). */
function page(switches: { value: string }[] = []) {
  const target = new EventTarget();
  const doc = Object.assign(target, { querySelectorAll: (tag: string) => (tag === 'ss-mode-switch' ? switches : []) });
  return { doc, switches };
}
function boot(mode: Mode, doc: object, setMode: (m: Mode) => Promise<void> = () => Promise.resolve()) {
  const site = { mode: vi.fn(() => mode), setMode: vi.fn(setMode) };
  const stop = modeSwitchExtension.onBoot?.({ root: { ownerDocument: doc }, site } as never);
  return { site, stop: stop as () => void };
}
const fire = (doc: EventTarget, detail: unknown, type = 'ss-mode-change'): void => void doc.dispatchEvent(new CustomEvent(type, { detail, bubbles: true }));
const shown = (doc: object, mode: Mode): ScreenShown => ({ step: 's', mode, locale: 'en-IN', root: { ownerDocument: doc } }) as unknown as ScreenShown;

const stops: (() => void)[] = [];
afterEach(() => stops.splice(0).forEach((s) => s()));

describe('mode switch extension', () => {
  it.each(['lean', 'large-simple', 'one-step'] as const)('a choice of %s from another mode is applied once, through setMode', (mode) => {
    const { doc } = page();
    const other: Mode = mode === 'lean' ? 'one-step' : 'lean';
    const { site, stop } = boot(other, doc);
    stops.push(stop);
    fire(doc, { mode });
    expect(site.setMode).toHaveBeenCalledTimes(1);
    expect(site.setMode).toHaveBeenCalledWith(mode);
  });

  it('the mode already in force is not applied again', () => {
    const { doc } = page();
    const { site, stop } = boot('lean', doc);
    stops.push(stop);
    fire(doc, { mode: 'lean' });
    expect(site.setMode).not.toHaveBeenCalled();
  });

  it.each([undefined, null, 'lean', {}, { mode: 'dark' }, { mode: 'Lean' }, { mode: 3 }, { mode: null }, { mode: '__proto__' }])('an event of that name carrying %j changes nothing', (detail) => {
    const { doc } = page();
    const { site, stop } = boot('lean', doc);
    stops.push(stop);
    fire(doc, detail);
    expect(site.setMode).not.toHaveBeenCalled();
  });

  it('other events are not listened to', () => {
    const { doc } = page();
    const { site, stop } = boot('lean', doc);
    stops.push(stop);
    fire(doc, { mode: 'one-step' }, 'change');
    fire(doc, { mode: 'one-step' }, 'ss-mode-changed');
    expect(site.setMode).not.toHaveBeenCalled();
  });

  it('stopping the shell stops listening', () => {
    const { doc } = page();
    const { site, stop } = boot('lean', doc);
    stop();
    fire(doc, { mode: 'one-step' });
    expect(site.setMode).not.toHaveBeenCalled();
  });

  it('a rejection from setMode is handled and swallowed: the shell fails open by itself, and none is left unhandled', () => {
    const { doc } = page();
    const handlers: ((reason: unknown) => unknown)[] = [];
    const pending = { catch: (handler: (reason: unknown) => unknown) => (handlers.push(handler), undefined) } as unknown as Promise<void>;
    const { site, stop } = boot('lean', doc, () => pending);
    stops.push(stop);
    fire(doc, { mode: 'one-step' });
    expect(site.setMode).toHaveBeenCalledTimes(1);
    expect(handlers).toHaveLength(1);
    expect(handlers[0]?.(new Error('x'))).toBeUndefined();
  });

  it('after a screen every page-level switch shows the mode in force (set from code, so it fires nothing)', () => {
    const { doc, switches } = page([{ value: 'lean' }, { value: 'one-step' }, { value: '' }]);
    modeSwitchExtension.onScreen?.(shown(doc, 'large-simple'));
    expect(switches.map((s) => s.value)).toEqual(['large-simple', 'large-simple', 'large-simple']);
  });

  it('a page with no switch is left alone', () => {
    const { doc } = page();
    expect(() => modeSwitchExtension.onScreen?.(shown(doc, 'lean'))).not.toThrow();
  });
});

describe('the contract with the element', () => {
  const read = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8');

  it('the event name and the tag are the catalog\'s own', () => {
    const element = read('../../../src/catalog/ss-mode-switch.ts');
    const mine = read('../../../src/shell/ext/mode-switch.ts');
    expect(element).toContain("MODE_CHANGE_EVENT = 'ss-mode-change'");
    expect(mine).toContain("MODE_CHANGE_EVENT = 'ss-mode-change'");
    expect(mine).toContain("SWITCH_TAG = 'ss-mode-switch'");
  });

  it('the settings and onboarding dialogs stop the event of the switch they hold, so it is not applied twice', () => {
    expect(read('../../../src/catalog/ss-preferences.ts')).toMatch(/#picked\(event: Event\): void \{\s*event\.stopPropagation\(\)/);
    expect(read('../../../src/catalog/ss-onboard.ts')).toMatch(/event\.stopPropagation\(\); \/\/ the choice is onboarding's/);
  });

  it('the module does not import the element (it extends HTMLElement when loaded; the shell tests have no DOM)', () => {
    const code = read('../../../src/shell/ext/mode-switch.ts').split('\n').filter((l) => !l.trimStart().startsWith('//')).join('\n');
    expect(code).not.toMatch(/from '[^']*catalog\//);
  });
});
