import { afterEach, describe, expect, it, vi } from 'vitest';
import { createAskGauge } from '../../src/ports/ask-guards';
import { createConsentHandler, RUNTIME_CARD_CHARS } from '../../src/ports/consent-port';
import type {
  ConsentPresenter,
  RuntimeConsentHandler,
  RuntimeConsentInfo,
} from '../../src/types/presenter';
import { FakeEngine } from './fake-engine';

const info = (requestText = '[preset: large-simple, en-GB] Show rooms for 2 nights'): RuntimeConsentInfo => ({
  kind: 'network',
  phase: 'call',
  peerLabel: 'Seabreeze Hotel',
  peerOrigin: 'seabreeze.test',
  requestText,
  est: { totalTokens: 900, costText: '$0.00' },
});

function make(over: Partial<Parameters<typeof createConsentHandler>[0]> = {}) {
  return createConsentHandler({ fallback: null, ...over });
}

afterEach(() => vi.useRealTimers());

describe('consent-port is fail-CLOSED', () => {
  it('allow only on an explicit true from the presenter', async () => {
    expect(await make({ presenter: async () => true })(info())).toBe('allow');
  });

  it.each([
    ['Esc / close / Decline (false)', false],
    ['undefined', undefined],
    ['null', null],
    ['the string "allow"', 'allow'],
    ['the string "always"', 'always'],
    ['1', 1],
  ])('presenter result %s is "decline"', async (_label, result) => {
    expect(await make({ presenter: async () => result as never })(info())).toBe('decline');
  });

  it('a presenter that never answers is "decline" after the timeout', async () => {
    vi.useFakeTimers();
    const pending = make({ presenter: () => new Promise(() => undefined), timeoutMs: 500 })(info());
    await vi.advanceTimersByTimeAsync(500);
    expect(await pending).toBe('decline');
  });

  it('a presenter error with no runtime handler is "decline"', async () => {
    const presenter: ConsentPresenter = async () => { throw new Error('boom'); };
    expect(await make({ presenter })(info())).toBe('decline');
  });

  it('no presenter and no runtime handler is "decline" (the runtime alone would allow)', async () => {
    expect(await make()(info())).toBe('decline');
  });

  it('malformed info is "decline"', async () => {
    expect(await make({ presenter: async () => true })(null as never)).toBe('decline');
  });

  describe('when our presenter errors, the runtime handler decides, and its answer is normalised', () => {
    const presenter: ConsentPresenter = async () => { throw new Error('boom'); };
    it.each([
      ['allow', 'allow'],
      ['always', 'allow'],
      ['decline', 'decline'],
      [undefined, 'decline'],
      ['', 'decline'],
      [null, 'decline'],
      ['maybe', 'decline'],
    ])('runtime says %j -> %s', async (said, expected) => {
      const fallback: RuntimeConsentHandler = async () => said as never;
      expect(await make({ presenter, fallback })(info())).toBe(expected);
    });

    it('a runtime handler that throws is "decline"', async () => {
      const fallback: RuntimeConsentHandler = async () => { throw new Error('x'); };
      expect(await make({ presenter, fallback })(info())).toBe('decline');
    });

    it('a runtime handler that never answers is "decline" after the timeout', async () => {
      vi.useFakeTimers();
      const fallback: RuntimeConsentHandler = () => new Promise(() => undefined);
      const pending = make({ presenter, fallback, timeoutMs: 500 })(info());
      await vi.advanceTimersByTimeAsync(500);
      expect(await pending).toBe('decline');
    });
  });

  it('with no presenter of ours, the runtime card is used but its odd answers still decline', async () => {
    const fallback = vi.fn<RuntimeConsentHandler>(async () => undefined as never);
    expect(await make({ fallback })(info())).toBe('decline');
    fallback.mockResolvedValue('always');
    expect(await make({ fallback })(info())).toBe('allow');
  });

  it('S2-1: never returns "always", so the runtime cannot remember the peer (engine.js:187,190)', async () => {
    const engine = new FakeEngine();
    engine.onConsent = make({ fallback: async () => 'always' });
    for (let i = 0; i < 3; i++) expect(await engine.requestConsent(info())).toBe('allow');
    expect(engine.rememberedPeers()).toEqual([]);
  });

  it('S2-1: the runtime card truncates at 140 chars, so a longer request is declined unseen', async () => {
    const fallback = vi.fn<RuntimeConsentHandler>(async () => 'allow');
    const edge = 'x'.repeat(RUNTIME_CARD_CHARS);
    expect(await make({ fallback })(info(edge))).toBe('allow');
    expect(await make({ fallback })(info(`${edge}y`))).toBe('decline');
    expect(fallback).toHaveBeenCalledTimes(1);
  });

  it('S2-1: the length cap does not apply to our own presenter, which shows the full text', async () => {
    const presenter = vi.fn<ConsentPresenter>(async () => true);
    expect(await make({ presenter })(info('x'.repeat(RUNTIME_CARD_CHARS + 500)))).toBe('allow');
  });

  it.each([
    ['undefined', undefined],
    ['null', null],
    ['a number', 12345],
    ['an object', { toString: () => 'ok' }],
    ['an array', ['ok']],
    ['empty', ''],
  ])('S3-3: requestText that is %s declines before any card (presenter and fallback)', async (_l, bad) => {
    const presenter = vi.fn<ConsentPresenter>(async () => true);
    const fallback = vi.fn<RuntimeConsentHandler>(async () => 'allow');
    const handler = make({ presenter, fallback });
    expect(await handler({ ...info(), requestText: bad } as never)).toBe('decline');
    expect(presenter).not.toHaveBeenCalled();
    expect(fallback).not.toHaveBeenCalled();
  });

  it('does not reopen the runtime card after the visitor said No', async () => {
    const fallback = vi.fn<RuntimeConsentHandler>(async () => 'allow');
    expect(await make({ presenter: async () => false, fallback })(info())).toBe('decline');
    expect(fallback).not.toHaveBeenCalled();
  });
});

describe('consent card content', () => {
  it('receives the FULL request text, not a 140-character cut', async () => {
    const long = `[preset: lean, en-GB] ${'x'.repeat(5000)}END`;
    const presenter = vi.fn<ConsentPresenter>(async () => true);
    await make({ presenter })(info(long));
    expect(presenter).toHaveBeenCalledWith({
      peerName: 'Seabreeze Hotel',
      peerOrigin: 'seabreeze.test',
      requestText: long,
    });
    expect(presenter.mock.calls[0]?.[0].requestText.length).toBe(long.length);
  });

  it('vetRequest false declines before any card is shown', async () => {
    const presenter = vi.fn<ConsentPresenter>(async () => true);
    const vetRequest = vi.fn(() => false);
    expect(await make({ presenter, vetRequest })(info('call me on 07700 900123'))).toBe('decline');
    expect(vetRequest).toHaveBeenCalledWith('call me on 07700 900123');
    expect(presenter).not.toHaveBeenCalled();
  });

  it('counts as an open visitor prompt while the card is up', async () => {
    const gauge = createAskGauge();
    let answer: (v: boolean) => void = () => undefined;
    const pending = make({ presenter: () => new Promise<boolean>((r) => (answer = r)), gauge })(info());
    expect(gauge.busy()).toBe(true);
    answer(true);
    await pending;
    expect(gauge.busy()).toBe(false);
  });
});

describe('against the runtime\'s fail-open requestConsent (engine.js:185)', () => {
  it('baseline: the runtime allows when the handler returns nothing', async () => {
    const engine = new FakeEngine();
    engine.onConsent = async () => undefined as never;
    expect(await engine.requestConsent(info())).toBe('allow');
  });

  it('with the port installed the same non-answer blocks the peer call', async () => {
    const engine = new FakeEngine();
    engine.onConsent = make({ presenter: async () => undefined as never });
    expect(await engine.requestConsent(info())).toBe('decline');
  });
});

describe('a refusal with a reason (D-106)', () => {
  const WHY = 'Your request is too long. Shorten it and try again.';

  it('throws the site\'s words so they reach the agent: no card, no runtime card, no allow', async () => {
    const presenter = vi.fn<ConsentPresenter>(async () => true);
    const fallback = vi.fn<RuntimeConsentHandler>(async () => 'allow');
    const handler = make({ presenter, fallback, refuse: () => WHY });
    await expect(handler(info())).rejects.toThrow(WHY);
    expect(presenter).not.toHaveBeenCalled();
    expect(fallback).not.toHaveBeenCalled();
  });

  it('undefined goes on to the card, which the visitor answers as before', async () => {
    const presenter = vi.fn<ConsentPresenter>(async () => true);
    expect(await make({ presenter, refuse: () => undefined })(info())).toBe('allow');
    expect(presenter).toHaveBeenCalledTimes(1);
  });

  it('a refuse that itself throws refuses too: never an allow', async () => {
    const presenter = vi.fn<ConsentPresenter>(async () => true);
    const handler = make({ presenter, refuse: () => { throw new Error('check broke'); } });
    await expect(handler(info())).rejects.toThrow('check broke');
    expect(presenter).not.toHaveBeenCalled();
  });

  it('is asked with the whole request, and a visitor saying No is still a decline', async () => {
    const seen: RuntimeConsentInfo[] = [];
    const handler = make({ presenter: async () => false, refuse: (i) => (seen.push(i), undefined) });
    expect(await handler(info('hello'))).toBe('decline');
    expect(seen[0]?.requestText).toBe('hello');
  });
});
