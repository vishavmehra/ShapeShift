// The Concierge on the shell's extension hooks (shell/ext/concierge.ts): when the panel appears, what the model is
// told, what a sentence may state, how a tap on a suggestion goes through the flow, and that it fails closed.
// The module itself (concierge/) is tested on its own; here it is a fake that records how it was wired.
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import type { Concierge, ConciergeDeps } from '../../../src/concierge';
import { createDataStore } from '../../../src/data/store';
import type { BootContext, ConciergeSite, ScreenShown } from '../../../src/shell/extensions';
import { dataOptionNames, makeConciergeExtension } from '../../../src/shell/ext/concierge';
import { speechOf } from '../../../src/shell/speech-extension';
import type { FlowGraph, Glossary, ScreenPlan } from '../../../src/types';

vi.mock('../../../src/shell/speech-extension', () => ({ speechOf: vi.fn(() => null) }));
// The real module pulls in ss-log (extends HTMLElement); this suite runs in Node. Every test
// injects its own `mount`, so the default is never called.
vi.mock('../../../src/concierge', () => ({ mountConcierge: vi.fn() }));

const GLOSSARY = { version: 1, names: {}, locked: {} } as unknown as Glossary;
const TABLE: Record<string, string> = {
  'step.room.title': 'Choose your room',
  'opt.garden': 'Garden room',
  'opt.harbour': 'Harbour suite',
  'conv.suggestNotYet': 'That step is not open yet.',
  'conv.dataLink': "See this on the site's own page.",
};

const graph = {
  version: 1,
  flow: 'hotel',
  title_key: 'flow.title',
  suggestable: ['review', 'choose_room'],
  steps: [
    { id: 'choose_room', kind: 'choose', title_key: 'step.room.title', next: 'review' },
    { id: 'search', kind: 'read', action: 'search_rooms', next: 'choose_room' },
    { id: 'review', kind: 'review', for: 'book_room' },
  ],
} as unknown as FlowGraph;

const plan = (nodes: unknown[]): ScreenPlan => ({ step: 'choose_room', nodes }) as unknown as ScreenPlan;
const choose = plan([
  { c: 'ss-heading', level: 1, text: 'step.room.title' },
  { c: 'ss-choice-list', legend: 'step.room.legend', options: [{ value: 'garden', label: 'opt.garden' }, { value: 'harbour', label: 'opt.harbour' }] },
  { c: 'ss-choice-cards', items_from: '$data.search_rooms.rooms', item: { title: '$item.name', lines: [], button: 'x' } },
]);

interface Rig {
  readonly ext: ReturnType<typeof makeConciergeExtension>;
  readonly ctx: BootContext;
  readonly host: Record<string, unknown> & { hidden: boolean; remove: Mock };
  readonly dispatch: Mock;
  readonly status: Mock;
  readonly state: { gen: number; step: string };
  readonly data: ReturnType<typeof createDataStore>;
  readonly concierge: { say: Mock; screenChanged: Mock; destroy: Mock; stop: Mock; setUnavailable: Mock };
  readonly abandon: Mock;
  readonly mount: Mock;
  readonly deps: () => ConciergeDeps;
  readonly doc: { title: string };
}

function rig(options: { glossary?: Glossary | undefined; dispatchOk?: boolean; site?: ConciergeSite; abandon?: boolean } = {}): Rig {
  const doc = { title: 'Seabreeze Hotel' };
  const host = { hidden: false, remove: vi.fn(), ownerDocument: doc, setAttribute: vi.fn() } as unknown as Rig['host'];
  const state = { gen: 7, step: 'choose_room' };
  const dispatch = vi.fn(() => (options.dispatchOk === false ? { ok: false, reason: 'not_allowed' } : { ok: true }));
  const status = vi.fn();
  const data = createDataStore();
  const concierge = { say: vi.fn(), screenChanged: vi.fn(), destroy: vi.fn(), focus: vi.fn(), setUnavailable: vi.fn(), stop: vi.fn() };
  const abandon = vi.fn(() => true);
  let captured: ConciergeDeps | undefined;
  const mount = vi.fn((deps: ConciergeDeps): Concierge => ((captured = deps), concierge));
  const ctx = {
    surface: { status },
    store: { graph, state: () => state, dispatch },
    bus: {},
    mode: 'lean',
    locale: 'en-IN',
    root: { ownerDocument: { createElement: () => host, title: doc.title } },
    site: { data, locale: () => 'en-IN', mode: () => 'lean' },
    turn: { run: vi.fn(), ...(options.abandon === false ? {} : { abandon }) },
    ...(options.site === undefined ? {} : { conciergeSite: options.site }),
    copyFor: () => (key: string) => TABLE[key],
    ...('glossary' in options ? { glossary: options.glossary } : { glossary: GLOSSARY }),
  } as unknown as BootContext;
  const out = {
    ext: makeConciergeExtension({ mount }),
    ctx,
    host,
    dispatch,
    status,
    state,
    data,
    concierge,
    abandon,
    mount,
    doc,
    deps: () => {
      if (captured === undefined) throw new Error('not mounted');
      return captured;
    },
  } as unknown as Rig;
  return out;
}

const shown = (p: ScreenPlan = choose, locale = 'en-IN', step = 'choose_room'): ScreenShown =>
  ({ step, mode: 'lean', locale, root: {}, plan: p, source: { lines: (ref: string) => [TABLE[ref] ?? `bound ${ref}`] } }) as unknown as ScreenShown;

/** Boots, shows the first screen, and returns what the module was given. */
function run(r: Rig): () => void {
  const stop = r.ext.onBoot?.(r.ctx);
  r.ext.footerControls?.();
  r.ext.onScreen?.(shown());
  return typeof stop === 'function' ? stop : () => undefined;
}

let stops: (() => void)[] = [];
beforeEach(() => {
  stops = [];
  (speechOf as Mock).mockReturnValue(null);
});
afterEach(() => stops.splice(0).forEach((stop) => stop()));
const go = (r: Rig): void => void stops.push(run(r));

describe('the panel: when it appears', () => {
  it('makes a hidden host at boot and puts it in the footer strip; nothing is mounted before a screen is shown', () => {
    const r = rig();
    const stop = r.ext.onBoot?.(r.ctx);
    stops.push(typeof stop === 'function' ? stop : () => undefined);
    expect(r.ext.footerControls?.()).toEqual([r.host]);
    expect(r.host.hidden).toBe(true);
    expect(r.mount).not.toHaveBeenCalled();
  });

  it('mounts once after the first screen, shows the host, and tells the log about every screen change', () => {
    const r = rig();
    go(r);
    expect(r.mount).toHaveBeenCalledTimes(1);
    expect(r.host.hidden).toBe(false);
    const d = r.deps();
    expect(d.host).toBe(r.host);
    expect(d.turn).toBe(r.ctx.turn);
    expect(d.glossary).toBe(GLOSSARY);
    expect(d.locale).toBe('en-IN');
    r.ext.onScreen?.(shown(choose));
    r.ext.onScreen?.(shown(choose));
    expect(r.mount).toHaveBeenCalledTimes(1);
    expect(r.concierge.screenChanged).toHaveBeenCalledTimes(3);
  });

  it('mounts again when the screens change language, since the panel fixes its words when it is made', () => {
    const r = rig();
    go(r);
    r.ext.onScreen?.(shown(choose, 'hi-IN'));
    expect(r.concierge.destroy).toHaveBeenCalledTimes(1);
    expect(r.mount).toHaveBeenCalledTimes(2);
    expect(r.deps().locale).toBe('hi-IN');
  });

  it('fails closed with no glossary: no host, no panel, no throw (an answer could not be checked)', () => {
    const r = rig({ glossary: undefined });
    expect(r.ext.onBoot?.(r.ctx)).toBeUndefined();
    expect(r.ext.footerControls?.()).toEqual([]);
    expect(() => r.ext.onScreen?.(shown())).not.toThrow();
    r.ext.onIntent?.({ kind: 'say', text: 'hello' });
    expect(r.mount).not.toHaveBeenCalled();
  });

  it('a mount that throws (a missing key, an unregistered element) turns the panel off and keeps the host hidden', () => {
    const r = rig();
    r.mount.mockImplementation(() => {
      throw new Error('Concierge copy key missing: conv.heading');
    });
    go(r);
    expect(r.host.hidden).toBe(true);
    expect(() => r.ext.onScreen?.(shown())).not.toThrow();
    expect(r.mount).toHaveBeenCalledTimes(1); // not retried on every screen
  });

  it('on stop: the panel is destroyed, the host is removed, the data listener is gone, and a second boot starts clean', () => {
    const r = rig();
    const stop = run(r);
    stop();
    expect(r.concierge.destroy).toHaveBeenCalledTimes(1);
    expect(r.host.remove).toHaveBeenCalledTimes(1);
    expect(r.ext.footerControls?.()).toEqual([]);
    r.ext.onIntent?.({ kind: 'say', text: 'after stop' });
    expect(r.concierge.say).not.toHaveBeenCalled();
  });
});

describe('the say intent', () => {
  it('a question reaches the panel; the other intents are the shell\'s, and a question before the first screen is not queued', () => {
    const r = rig();
    const stop = r.ext.onBoot?.(r.ctx);
    stops.push(typeof stop === 'function' ? stop : () => undefined);
    r.ext.onIntent?.({ kind: 'say', text: 'too early' });
    r.ext.onScreen?.(shown());
    r.ext.onIntent?.({ kind: 'say', text: 'Is breakfast included?' });
    r.ext.onIntent?.({ kind: 'repeat' });
    r.ext.onIntent?.({ kind: 'help' });
    expect(r.concierge.say.mock.calls).toEqual([['Is breakfast included?']]);
  });
});

describe('what the model is told (T-073, T-072)', () => {
  it('the step context: ids it may suggest, the English title, the names on the screen, and nothing else', () => {
    const r = rig();
    go(r);
    r.data.put('search_rooms', { rooms: [{ id: 'garden', name: 'Garden room' }, { id: 'sea', name: 'Sea view room' }] } as never);
    const ctx = r.deps().context?.() ?? {};
    expect(ctx).toEqual({ allowedSteps: ['review', 'choose_room'], stepTitle: 'Choose your room', visibleOptions: ['Garden room', 'Harbour suite', 'Sea view room'] });
    expect(Object.keys(ctx).sort()).toEqual(['allowedSteps', 'stepTitle', 'visibleOptions']);
  });

  it('a screen with no choice lists no options, whatever the data holds', () => {
    const r = rig();
    go(r);
    r.data.put('search_rooms', { rooms: [{ name: 'Garden room' }] } as never);
    r.ext.onScreen?.(shown(plan([{ c: 'ss-heading', level: 1, text: 'step.room.title' }, { c: 'ss-review', groups: [] }]), 'en-IN', 'review'));
    expect(r.deps().context?.()).toMatchObject({ visibleOptions: [] });
  });

  it('reads the title in English even when the screens are in another language', () => {
    const r = rig();
    const copyFor = vi.fn((locale: string) => (key: string) => (locale === 'en' ? TABLE[key] : 'हिन्दी'));
    (r.ctx as { copyFor: unknown }).copyFor = copyFor;
    go(r);
    expect(r.deps().context?.()).toMatchObject({ stepTitle: 'Choose your room' });
    expect(copyFor).toHaveBeenCalledWith('en');
  });
});

describe('what an answer may state (evidence)', () => {
  it('holds the data the reads returned (those already there and those that come later), the screen\'s words, the option names and the page title', () => {
    const r = rig();
    r.data.put('search_rooms', { rooms: [{ name: 'Garden room', pricePerNight: 4200 }] } as never); // before boot
    go(r);
    r.data.put('get_policies', { cancellation: 'Free until 48 hours before' } as never); // after boot
    const text = JSON.stringify(r.deps().evidence?.());
    expect(text).toContain('Garden room');
    expect(text).toContain('4200');
    expect(text).toContain('Free until 48 hours before');
    expect(text).toContain('Choose your room'); // the h1 as the screen shows it
    expect(text).toContain('Harbour suite'); // a static option
    expect(text).toContain('Seabreeze Hotel'); // the page's own name
  });

  it('never holds a vault line: the screen\'s words come from the speech path, which skips them', () => {
    const r = rig();
    go(r);
    const review = plan([
      { c: 'ss-heading', level: 1, text: 'step.room.title' },
      { c: 'ss-review', groups: [{ id: 'guest', lines: [{ term: 'review.name', value: '$vault.guestName' }, { term: 'review.room', value: 'opt.garden' }] }] },
    ]);
    const source = { lines: (ref: string) => (ref === '$vault.guestName' ? ['Asha Verma'] : [TABLE[ref] ?? ref]) };
    r.ext.onScreen?.({ ...shown(review, 'en-IN', 'review'), source } as ScreenShown);
    expect(JSON.stringify(r.deps().evidence?.())).not.toContain('Asha Verma');
  });
});

describe('suggestions and the flow (T-055, T-064, T-074)', () => {
  it('the generation is read from the store when the question is sent, and handed back with the proposal', () => {
    const r = rig();
    go(r);
    const { suggest } = r.deps();
    expect(suggest?.gen()).toBe(7);
    r.state.gen = 9;
    expect(suggest?.gen()).toBe(9);
    suggest?.propose('review', 7);
    expect(r.dispatch).toHaveBeenCalledWith({ type: 'ConciergeProposed', stepId: 'review', gen: 7 });
  });

  it('only the graph\'s suggestable ids are allowed', () => {
    const r = rig();
    go(r);
    expect(r.deps().suggest?.allowed()).toEqual(['review', 'choose_room']);
  });

  it('a tap on a suggestion enters the step through the store, as a tap on its own control does', () => {
    const r = rig();
    go(r);
    r.deps().suggest?.accept('review');
    expect(r.dispatch).toHaveBeenCalledWith({ type: 'StepEntered', stepId: 'review' });
    expect(r.status).not.toHaveBeenCalled();
  });

  it('a step the flow will not open yet says so in the page status, and nothing else happens', () => {
    const r = rig({ dispatchOk: false });
    go(r);
    r.deps().suggest?.accept('review');
    expect(r.dispatch).toHaveBeenCalledTimes(1);
    expect(r.status).toHaveBeenCalledWith('That step is not open yet.');
  });

  it('the extension has no way to act: it was given the turn port and the store, not the action queue', () => {
    const r = rig();
    go(r);
    const d = r.deps() as unknown as Record<string, unknown>;
    expect(Object.keys(d).filter((k) => /queue|runDirect|execute|book/i.test(k))).toEqual([]);
  });
});

describe('speech (D-163)', () => {
  it('each vetted sentence and the start of an answer go to the speech controller when there is one', () => {
    const r = rig();
    go(r);
    const speech = { beginAnswer: vi.fn(), speakSentence: vi.fn() };
    (speechOf as Mock).mockReturnValue(speech);
    r.deps().onAnswerStart?.();
    r.deps().onSentence?.('The garden room sleeps two.' as never);
    expect(speech.beginAnswer).toHaveBeenCalledTimes(1);
    expect(speech.speakSentence).toHaveBeenCalledWith('The garden room sleeps two.', true);
  });

  it('with no controller (speech never started, or an old page) nothing is spoken and nothing throws', () => {
    const r = rig();
    go(r);
    expect(() => {
      r.deps().onAnswerStart?.();
      r.deps().onSentence?.('x' as never);
    }).not.toThrow();
  });
});

describe('dataOptionNames', () => {
  const rows = (items: unknown): ReturnType<typeof createDataStore> => {
    const store = createDataStore();
    store.put('search_rooms', { rooms: items } as never);
    return store;
  };
  const cards = (limit?: number): ScreenPlan =>
    plan([{ c: 'ss-choice-cards', items_from: '$data.search_rooms.rooms', item: { title: '$item.name', lines: [], button: 'x' }, ...(limit === undefined ? {} : { limit }) }]);

  it('reads the row field the card title is bound to, up to the node\'s limit', () => {
    expect(dataOptionNames(cards(), rows([{ name: 'A' }, { name: 'B' }, { name: 'C' }]))).toEqual(['A', 'B', 'C']);
    expect(dataOptionNames(cards(2), rows([{ name: 'A' }, { name: 'B' }, { name: 'C' }]))).toEqual(['A', 'B']);
  });

  it('skips what is not a string name: a missing field, a number, a copy key, a path that is not the row\'s own, a non-array', () => {
    expect(dataOptionNames(cards(), rows([{ name: 3 }, {}, 'x', null, { nested: { name: 'no' } }]))).toEqual([]);
    expect(dataOptionNames(plan([{ c: 'ss-choice-cards', items_from: '$data.search_rooms.rooms', item: { title: 'opt.garden', lines: [], button: 'x' } }]), rows([{ name: 'A' }]))).toEqual([]);
    expect(dataOptionNames(plan([{ c: 'ss-choice-cards', items_from: '$data.search_rooms.rooms', item: { title: '$item.a.b', lines: [], button: 'x' } }]), rows([{ a: { b: 'deep' } }]))).toEqual([]);
    expect(dataOptionNames(cards(), rows('not a list'))).toEqual([]);
    expect(dataOptionNames(plan([{ c: 'ss-text-block', items_from: '$data.search_rooms.rooms', item: { title: '$item.name', lines: [], button: 'x' } }]), rows([{ name: 'A' }]))).toEqual([]);
  });

  it('reads a list row by its label, and never walks a prototype name', () => {
    const list = plan([{ c: 'ss-choice-list', items_from: '$data.search_rooms.rooms', item: { value: '$item.id', label: '$item.name' } }]);
    expect(dataOptionNames(list, rows([{ id: 'g', name: 'Garden room' }]))).toEqual(['Garden room']);
    const proto = plan([{ c: 'ss-choice-list', items_from: '$data.search_rooms.rooms', item: { value: '$item.id', label: '$item.constructor' } }]);
    expect(dataOptionNames(proto, rows([{ id: 'g' }]))).toEqual([]);
  });
});

describe('what the site knows: currency and the same-site data link', () => {
  it('passes neither when the site gave none: the check is looser, not off, and there is no link', () => {
    const r = rig();
    go(r);
    expect('currency' in r.deps()).toBe(false);
    expect('dataLink' in r.deps()).toBe(false);
  });

  it('passes the currency, and the link with its words from the copy table in the screens\' language', () => {
    const r = rig({ site: { currency: 'INR', dataHref: 'rooms.html' } });
    go(r);
    expect(r.deps().currency).toBe('INR');
    expect(r.deps().dataLink).toEqual({ href: 'rooms.html', label: "See this on the site's own page." });
  });

  it('shows no link when its words are missing: a link without a label is never shown', () => {
    const r = rig({ site: { dataHref: 'rooms.html' } });
    (r.ctx as { copyFor: BootContext['copyFor'] }).copyFor = () => () => undefined;
    go(r);
    expect('dataLink' in r.deps()).toBe(false);
  });
});

describe('letting a turn go (flow.md S-20): stop, and the TurnAbandoned record', () => {
  it('stop asks the turn port to let the turn go, and says whether it did', () => {
    const r = rig();
    go(r);
    expect(r.deps().stop?.()).toBe(true);
    expect(r.abandon).toHaveBeenCalledTimes(1);
    r.abandon.mockReturnValueOnce(false);
    expect(r.deps().stop?.()).toBe(false);
  });

  it('with a port that cannot abandon yet, stop does nothing and says so (no throw)', () => {
    const r = rig({ abandon: false });
    go(r);
    expect(r.deps().stop?.()).toBe(false);
  });

  it('records every abandoned turn as TurnAbandoned with the flow generation as it is now, and the reason', () => {
    const r = rig();
    go(r);
    r.deps().onAbandoned?.('user');
    r.state.gen = 8;
    r.deps().onAbandoned?.('timeout');
    expect((r.dispatch.mock.calls as unknown[][]).map(([e]) => e)).toEqual([
      { type: 'TurnAbandoned', gen: 7, reason: 'user' },
      { type: 'TurnAbandoned', gen: 8, reason: 'timeout' },
    ]);
  });

  it('a move to another step lets the running turn go; a redraw of the same step does not; the first screen does not', () => {
    const r = rig();
    go(r);
    expect(r.concierge.stop).not.toHaveBeenCalled(); // the first screen
    r.ext.onScreen?.(shown(choose, 'en-IN', 'choose_room')); // the same step again (a page, a mode change)
    expect(r.concierge.stop).not.toHaveBeenCalled();
    r.ext.onScreen?.(shown(choose, 'en-IN', 'review')); // another step
    expect(r.concierge.stop).toHaveBeenCalledTimes(1);
  });
});

describe('the tier signal from the turn port (T-no-models, flow.md F-10)', () => {
  /** A port that offers `onUnavailable`: the test calls the listener itself. */
  function withTier(r: Rig): { say: (on: boolean) => void; unsubscribe: Mock } {
    const unsubscribe = vi.fn();
    let listener: (on: boolean) => void = () => undefined;
    (r.ctx.turn as unknown as { onUnavailable: unknown }).onUnavailable = vi.fn((l: (on: boolean) => void) => {
      listener = l;
      return unsubscribe;
    });
    return { say: (on) => listener(on), unsubscribe };
  }

  it('tells the panel when the models become unavailable and when they are back', () => {
    const r = rig();
    const tier = withTier(r);
    go(r);
    tier.say(true);
    expect(r.concierge.setUnavailable).toHaveBeenLastCalledWith(true);
    tier.say(false);
    expect(r.concierge.setUnavailable).toHaveBeenLastCalledWith(false);
  });

  it('a panel made again after a language change is told at once if the models are still unavailable', () => {
    const r = rig();
    const tier = withTier(r);
    go(r);
    tier.say(true);
    r.concierge.setUnavailable.mockClear();
    r.ext.onScreen?.(shown(choose, 'hi-IN'));
    expect(r.mount).toHaveBeenCalledTimes(2);
    expect(r.concierge.setUnavailable).toHaveBeenCalledWith(true);
  });

  it('stops listening when the shell stops; a port with no such signal is simply never told', () => {
    const r = rig();
    const tier = withTier(r);
    const stop = run(r);
    stop();
    expect(tier.unsubscribe).toHaveBeenCalledTimes(1);
    const plain = rig();
    go(plain);
    expect(plain.concierge.setUnavailable).not.toHaveBeenCalled();
  });
});
