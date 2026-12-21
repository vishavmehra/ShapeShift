import { afterEach, describe, expect, it, vi } from 'vitest';
import { createAskGauge } from '../../src/ports/ask-guards';
import { createConfirmHandler } from '../../src/ports/confirm-port';
import type { ConfirmPresenter, RuntimeConfirmItem } from '../../src/types/presenter';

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
  const handler = createConfirmHandler({ presenter, reviewDetails, fallback, ...over });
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
