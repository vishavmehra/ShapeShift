import { afterEach, describe, expect, it, vi } from 'vitest';
import { createAskGauge } from '../../src/ports/ask-guards';
import { createSpans } from '../../src/obs/spans';
import { createConfirmHandler } from '../../src/ports/confirm-port';
import type { ConfirmPresenter, RuntimeConfirmItem } from '../../src/types/presenter';
import { FakeTrace } from './fake-engine';

const item: RuntimeConfirmItem = {
  action: 'book_room',
  description: 'Books a room',
  origin: 'https://hotel.test',
  effect: 'irreversible',
  arguments: { room: 'garden' },
};
const details = { Room: 'Garden', Total: 240 };

function make(presenter: ConfirmPresenter, over: Partial<Parameters<typeof createConfirmHandler>[0]> = {}) {
  const fallback = vi.fn(async () => true);
  const reviewDetails = vi.fn(() => details);
  const handler = createConfirmHandler({ presenter, reviewDetails, fallback, pageOrigin: () => 'https://hotel.test', ...over });
  return { handler, fallback, reviewDetails };
}

afterEach(() => vi.useRealTimers());

describe('confirm-port', () => {
  it('shows the site, the effect and the review table, and returns true on Yes', async () => {
    const presenter = vi.fn<ConfirmPresenter>(async () => true);
    const { handler, reviewDetails } = make(presenter);
    expect(await handler([item])).toBe(true);
    expect(reviewDetails).toHaveBeenCalledWith(item);
    expect(presenter).toHaveBeenCalledWith([
      { action: 'book_room', effect: 'irreversible', site: 'https://hotel.test', reviewDetails: details },
    ]);
  });

  it.each([
    ['No / Esc / close', false],
    ['undefined', undefined],
    ['null', null],
    ['a truthy string', 'yes'],
    ['1', 1],
  ])('%s is a No', async (_label, answer) => {
    const { handler, fallback } = make(async () => answer as never);
    expect(await handler([item])).toBe(false);
    expect(fallback).not.toHaveBeenCalled(); // an answer, even a No, never reopens the runtime dialog
  });

  it('a presenter that never answers is a No once the timeout passes', async () => {
    vi.useFakeTimers();
    const { handler } = make(() => new Promise(() => undefined), { timeoutMs: 1000 });
    const pending = handler([item]);
    await vi.advanceTimersByTimeAsync(1000);
    expect(await pending).toBe(false);
  });

  it('with no timeout set it waits for as long as the visitor takes', async () => {
    vi.useFakeTimers();
    let answer: (v: boolean) => void = () => undefined;
    const { handler } = make(() => new Promise<boolean>((r) => (answer = r)));
    const pending = handler([item]);
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    answer(true);
    expect(await pending).toBe(true);
  });

  it('a presenter error shows the runtime dialog instead; its answer decides', async () => {
    for (const runtime of [true, false]) {
      const { handler, fallback } = make(async () => { throw new Error('render failed'); });
      fallback.mockResolvedValue(runtime);
      expect(await handler([item])).toBe(runtime);
      expect(fallback).toHaveBeenCalledWith([item]);
    }
  });

  it('when the runtime dialog fails too, the call rejects so nothing runs', async () => {
    const { handler, fallback } = make(async () => { throw new Error('x'); });
    fallback.mockRejectedValue(new Error('y'));
    await expect(handler([item])).rejects.toThrow('y');
  });

  it('a refusal from reviewDetails rejects: no presenter, no runtime dialog in its place', async () => {
    const presenter = vi.fn<ConfirmPresenter>(async () => true);
    const { handler, fallback } = make(presenter, {
      reviewDetails: () => { throw new Error('Sold out for those dates'); },
    });
    await expect(handler([item])).rejects.toThrow('Sold out');
    expect(presenter).not.toHaveBeenCalled();
    expect(fallback).not.toHaveBeenCalled();
  });

  it('counts as an open visitor prompt while the card is up', async () => {
    const gauge = createAskGauge();
    let answer: (v: boolean) => void = () => undefined;
    const { handler } = make(() => new Promise<boolean>((r) => (answer = r)), { gauge });
    const pending = handler([item]);
    expect(gauge.busy()).toBe(true);
    answer(false);
    await pending;
    expect(gauge.busy()).toBe(false);
  });
});

// D-76: a confirm names the origin it is for. Core, not the site, decides which origins may be asked.
describe('a disclosed earlier action (D-67, D-91)', () => {
  const undo: RuntimeConfirmItem = { ...item, action: 'release_hold', effect: 'write' };
  const hold: RuntimeConfirmItem = { ...item, action: 'hold_room', effect: 'write' };

  it('marks the first item disclosed, asks the site for review lines only for the one that follows, and presents both at once', async () => {
    const presenter = vi.fn<ConfirmPresenter>(async () => true);
    const { handler, reviewDetails } = make(presenter);
    expect(await handler([undo, hold], { disclosed: 1 })).toBe(true);
    expect(presenter).toHaveBeenCalledTimes(1);
    expect(presenter.mock.calls[0]?.[0]).toEqual([
      { action: 'release_hold', effect: 'write', site: 'https://hotel.test', reviewDetails: {}, disclosed: true },
      { action: 'hold_room', effect: 'write', site: 'https://hotel.test', reviewDetails: details },
    ]);
    expect(reviewDetails).toHaveBeenCalledTimes(1);
    expect(reviewDetails).toHaveBeenCalledWith(hold);
  });

  it('without the option nothing is marked: the same two items are two plain requests', async () => {
    const presenter = vi.fn<ConfirmPresenter>(async () => true);
    const { handler } = make(presenter);
    await handler([undo, hold]);
    expect(presenter.mock.calls[0]?.[0].some((r) => r.disclosed === true)).toBe(false);
  });

  it('the last item is never disclosed, whatever the count says', async () => {
    const presenter = vi.fn<ConfirmPresenter>(async () => true);
    const { handler } = make(presenter);
    await handler([hold], { disclosed: 1 });
    expect(presenter.mock.calls[0]?.[0][0]?.disclosed).toBeUndefined();
  });
});

describe('foreign origins (D-76)', () => {
  const peer = (over: Partial<RuntimeConfirmItem> = {}): RuntimeConfirmItem => ({ ...item, origin: 'https://taxi.test', ...over });

  it.each([
    ['irreversible', 'irreversible'],
    ['write', 'write'],
  ] as const)('declines a %s item from another origin: nothing is shown, asked or run', async (_l, effect) => {
    const presenter = vi.fn<ConfirmPresenter>(async () => true);
    const { handler, fallback, reviewDetails } = make(presenter);
    expect(await handler([peer({ effect })])).toBe(false);
    expect(presenter).not.toHaveBeenCalled();
    expect(fallback).not.toHaveBeenCalled(); // the runtime's own dialog does not get a turn either
    expect(reviewDetails).not.toHaveBeenCalled(); // the site's table is for the site's own actions
  });

  it('one foreign item declines the whole confirm, even beside a page-origin item', async () => {
    const presenter = vi.fn<ConfirmPresenter>(async () => true);
    const { handler } = make(presenter);
    expect(await handler([item, peer()])).toBe(false);
    expect(presenter).not.toHaveBeenCalled();
  });

  it('records why, as a name and nothing else', async () => {
    const trace = new FakeTrace();
    const { handler } = make(async () => true, { spans: createSpans(trace) });
    await handler([peer()]);
    expect(trace.events).toEqual([{ phase: 'note', kind: 'ss.fallback', tier: 'guard', reason: 'foreign_origin' }]);
  });

  it('an allowed peer is shown, marked foreign, with no review table from the site', async () => {
    const presenter = vi.fn<ConfirmPresenter>(async () => true);
    const { handler, reviewDetails } = make(presenter, { allowedPeers: ['https://taxi.test'] });
    expect(await handler([peer()])).toBe(true);
    expect(reviewDetails).not.toHaveBeenCalled();
    expect(presenter).toHaveBeenCalledWith([
      { action: 'book_room', effect: 'irreversible', site: 'https://taxi.test', reviewDetails: {}, foreign: true },
    ]);
  });

  it('allowed peers are matched by origin: another port, scheme or look-alike host is not allowed', async () => {
    const { handler } = make(async () => true, { allowedPeers: ['https://taxi.test/'] });
    expect(await handler([peer()])).toBe(true); // a trailing slash or path in the list is only an origin
    for (const origin of ['http://taxi.test', 'https://taxi.test:8443', 'https://taxi.test.evil.test', 'https://xtaxi.test']) {
      expect(await handler([peer({ origin })]), origin).toBe(false);
    }
  });

  it('a page origin of the form the runtime gives (no path) matches; an unknown page origin declines', async () => {
    const { handler } = make(async () => true, { pageOrigin: () => undefined });
    expect(await handler([item])).toBe(false);
  });

  it('a read from another origin is not a commitment: it passes, marked foreign', async () => {
    const presenter = vi.fn<ConfirmPresenter>(async () => true);
    const { handler } = make(presenter);
    expect(await handler([peer({ effect: 'read' })])).toBe(true);
    expect(presenter.mock.calls[0]?.[0][0]).toMatchObject({ foreign: true, reviewDetails: {} });
  });

  it('a malformed origin is foreign', async () => {
    const { handler } = make(async () => true);
    expect(await handler([peer({ origin: 'not a url' })])).toBe(false);
  });
});

// D-79: a confirm must come from a tap in flight or from a turn that is still current.
describe('stale turns (D-79)', () => {
  const stale = (turnCurrent: boolean, directInFlight = false) => ({ directInFlight: () => directInFlight, turnCurrent: () => turnCurrent });

  it('declines a confirm with no direct call in flight and no current turn, and says why', async () => {
    const trace = new FakeTrace();
    const presenter = vi.fn<ConfirmPresenter>(async () => true);
    const { handler, fallback } = make(presenter, { stale: stale(false), spans: createSpans(trace) });
    expect(await handler([item])).toBe(false);
    expect(presenter).not.toHaveBeenCalled();
    expect(fallback).not.toHaveBeenCalled();
    expect(trace.events).toEqual([{ phase: 'note', kind: 'ss.fallback', tier: 'guard', reason: 'stale_turn' }]);
  });

  it('asks when a turn is current', async () => {
    const { handler } = make(async () => true, { stale: stale(true) });
    expect(await handler([item])).toBe(true);
  });

  it('asks when a direct call is in flight, even with no turn', async () => {
    const { handler } = make(async () => true, { stale: stale(false, true) });
    expect(await handler([item])).toBe(true);
  });

  it('is asked fresh each time: a turn that ends in between turns the next confirm away', async () => {
    let current = true;
    const { handler } = make(async () => true, { stale: { directInFlight: () => false, turnCurrent: () => current } });
    expect(await handler([item])).toBe(true);
    current = false;
    expect(await handler([item])).toBe(false);
  });

  it('the foreign reason wins when both apply, and is the only one recorded', async () => {
    const trace = new FakeTrace();
    const { handler } = make(async () => true, { stale: stale(false), spans: createSpans(trace) });
    await handler([{ ...item, origin: 'https://taxi.test' }]);
    expect(trace.events.map((e) => e['reason'])).toEqual(['foreign_origin']);
  });
});

describe('a button a model proposed (D-158)', () => {
  const read: RuntimeConfirmItem = { ...item, action: 'search_rooms', effect: 'read' };
  const undo: RuntimeConfirmItem = { ...item, action: 'release_hold', effect: 'write' };
  const ours = { declineModelWrites: true } as const;

  it('declines a write with no direct flag: no dialog, no runtime dialog, and says why', async () => {
    const trace = new FakeTrace();
    const presenter = vi.fn<ConfirmPresenter>(async () => true);
    const { handler, fallback } = make(presenter, { ...ours, spans: createSpans(trace) });
    expect(await handler([item])).toBe(false);
    expect(presenter).not.toHaveBeenCalled();
    expect(fallback).not.toHaveBeenCalled();
    expect(trace.events).toEqual([{ phase: 'note', kind: 'ss.fallback', tier: 'guard', reason: 'model_write' }]);
  });

  it.each(['write', 'irreversible'] as const)('declines a %s item from the runtime whatever else is in the plan, and the proposal stays declined each time', async (effect) => {
    const presenter = vi.fn<ConfirmPresenter>(async () => true);
    const { handler } = make(presenter, ours);
    expect(await handler([read, { ...item, effect }])).toBe(false);
    expect(await handler([{ ...item, effect }])).toBe(false);
    expect(presenter).not.toHaveBeenCalled();
  });

  it('asks for the direct port: its flag lets the dialog show and Yes through', async () => {
    const presenter = vi.fn<ConfirmPresenter>(async () => true);
    const { handler } = make(presenter, ours);
    expect(await handler([item], { direct: true })).toBe(true);
    expect(presenter).toHaveBeenCalledTimes(1);
  });

  it('an undo that shares the dialog of the write after it is one dialog, direct', async () => {
    const presenter = vi.fn<ConfirmPresenter>(async () => true);
    const { handler } = make(presenter, ours);
    expect(await handler([undo, item], { disclosed: 1, direct: true })).toBe(true);
    expect(presenter).toHaveBeenCalledTimes(1);
  });

  it('a read needs no flag: it is not a commitment', async () => {
    const presenter = vi.fn<ConfirmPresenter>(async () => true);
    const { handler } = make(presenter, ours);
    expect(await handler([read])).toBe(true);
  });

  it('without the option (a site that keeps write tools, the taxi) nothing changes', async () => {
    const presenter = vi.fn<ConfirmPresenter>(async () => true);
    const { handler } = make(presenter);
    expect(await handler([item])).toBe(true);
    expect(presenter).toHaveBeenCalledTimes(1);
  });

  it('the foreign-origin check still comes first and is the one recorded', async () => {
    const trace = new FakeTrace();
    const { handler } = make(async () => true, { ...ours, spans: createSpans(trace) });
    await handler([{ ...item, origin: 'https://taxi.test' }]);
    expect(trace.events.map((e) => e['reason'])).toEqual(['foreign_origin']);
  });
});
