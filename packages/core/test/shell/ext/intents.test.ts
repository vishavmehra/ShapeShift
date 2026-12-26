// The shell's side of the spoken commands "help" and "pause" (shell/ext/intents.ts; T-056). Help moves focus into the screen's Help group; pause is the
// control strip's own "Show original" press; everything else (say, repeat, next, previous) is left to its owner or to nothing. DOM-free fakes: the
// real elements are in the catalog suites.
import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { intentsExtension } from '../../../src/shell/ext/intents';
import type { OtherIntent } from '../../../src/input/intent-bus';

interface Strip extends EventTarget {
  getAttribute(name: string): string | null;
}
const strip = (state: string | null): Strip => Object.assign(new EventTarget(), { getAttribute: (n: string) => (n === 'state' ? state : null) });

/** A screen root. `help` is the control inside its Help group (null: no Help group; undefined control: a group with nothing to press). */
function page(o: { help?: { focus: () => void } | null | 'empty'; strip?: Strip | null } = {}) {
  const doc = { querySelector: (tag: string) => (tag === 'ss-personalise-button' ? (o.strip ?? null) : null) };
  const group = { querySelector: (sel: string) => (o.help === 'empty' || o.help == null || !sel.includes('ss-button') ? null : o.help) };
  const root = {
    ownerDocument: doc,
    querySelector: (tag: string) => (tag === 'ss-help' && o.help !== null && o.help !== undefined ? group : null),
  };
  return root as unknown as HTMLElement;
}
const start = (root: HTMLElement): (() => void) => intentsExtension.onBoot?.({ root } as never) as () => void;
const say = (intent: OtherIntent): void => intentsExtension.onIntent?.(intent);
const heard = (strip: Strip) => {
  const seen: unknown[] = [];
  strip.addEventListener('ss-personalise-action', (e) => seen.push(Reflect.get(e, 'detail')));
  return seen;
};

const stops: (() => void)[] = [];
afterEach(() => stops.splice(0).forEach((s) => s()));

describe('help', () => {
  it('moves focus to the first control of the Help group, once', () => {
    const focus = vi.fn();
    stops.push(start(page({ help: { focus } })));
    say({ kind: 'help' });
    expect(focus).toHaveBeenCalledTimes(1);
  });

  it.each([['no Help group', null], ['a Help group with nothing to press', 'empty' as const]])('%s: nothing happens and nothing throws', (_name, help) => {
    stops.push(start(page({ help })));
    expect(() => say({ kind: 'help' })).not.toThrow();
  });
});

describe('pause', () => {
  it('presses the strip\'s Show original while the shaped page is on', () => {
    const s = strip('active');
    const seen = heard(s);
    stops.push(start(page({ strip: s })));
    say({ kind: 'pause' });
    expect(seen).toEqual([{ action: 'original' }]);
  });

  it.each(['paused', 'saved', 'none', 'ACTIVE', null])('a strip in state %j gets nothing: there is no shaped page to leave', (state) => {
    const s = strip(state);
    const seen = heard(s);
    stops.push(start(page({ strip: s })));
    say({ kind: 'pause' });
    expect(seen).toEqual([]);
  });

  it('a page with no strip: nothing happens (the shell does not hide the page behind the controller)', () => {
    stops.push(start(page()));
    expect(() => say({ kind: 'pause' })).not.toThrow();
  });
});

describe('the other intents', () => {
  it.each<OtherIntent>([{ kind: 'repeat' }, { kind: 'next' }, { kind: 'previous' }, { kind: 'say', text: 'is the garden room refundable' }])('%j changes nothing here', (intent) => {
    const focus = vi.fn();
    const s = strip('active');
    const seen = heard(s);
    stops.push(start(page({ help: { focus }, strip: s })));
    say(intent);
    expect(focus).not.toHaveBeenCalled();
    expect(seen).toEqual([]);
  });
});

describe('start and stop', () => {
  it('after the shell stops, an intent is ignored', () => {
    const s = strip('active');
    const seen = heard(s);
    const focus = vi.fn();
    const stop = start(page({ help: { focus }, strip: s }));
    stop();
    say({ kind: 'pause' });
    say({ kind: 'help' });
    expect(seen).toEqual([]);
    expect(focus).not.toHaveBeenCalled();
  });

  it('the next shell gets its own page, not the last one', () => {
    const first = vi.fn();
    const second = vi.fn();
    start(page({ help: { focus: first } }))();
    stops.push(start(page({ help: { focus: second } })));
    say({ kind: 'help' });
    expect(first).not.toHaveBeenCalled();
    expect(second).toHaveBeenCalledTimes(1);
  });
});

describe('the contract with the elements', () => {
  const read = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8');
  const mine = read('../../../src/shell/ext/intents.ts');

  it('the tags, the state and the event are the catalog\'s own', () => {
    const help = read('../../../src/catalog/ss-help.ts');
    const strip = read('../../../src/catalog/ss-personalise-button.ts');
    expect(help).toContain("customElements.define('ss-help'");
    expect(strip).toContain("customElements.define('ss-personalise-button'");
    expect(strip).toContain("PERSONALISE_ACTION_EVENT = 'ss-personalise-action'");
    expect(strip).toContain("'original'"); // the action the strip's Show original reports
    expect(strip).toMatch(/'none' \| 'saved' \| 'active' \| 'paused'/);
    for (const name of ["'ss-help'", "'ss-personalise-button'", "'ss-personalise-action'", "'original'", "'active'"]) expect(mine).toContain(name);
  });

  it('it never hides the page, reaches storage or the network, or writes text', () => {
    for (const bad of ['showOriginal', 'innerHTML', 'textContent', 'fetch(', 'localStorage', 'sessionStorage']) expect(mine).not.toContain(bad);
  });
});
