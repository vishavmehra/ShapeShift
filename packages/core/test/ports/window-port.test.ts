import { describe, expect, it, vi } from 'vitest';
import {
  createWindowPrompt,
  installWindowPort,
  POPUP_FEATURES,
  PRESET_PARAM,
  withPreset,
  type WindowPortOptions,
} from '../../src/ports/window-port';
import type { RuntimeActionWindowRequest } from '../../src/types/presenter';
import { FakeHost, testCopy } from './fake-dialog';

const TAXI = 'https://taxi.test';
const peers = new Map([[TAXI, 'Harbour Taxis']]);
const popup = {} as Window;
const request = (url = `${TAXI}/bridge/action-bridge.html`, signal = new AbortController().signal): RuntimeActionWindowRequest => ({
  url,
  origin: new URL(url).origin,
  brand: 'Harbour Taxis Assistant',
  signal,
});

function make(over: Partial<WindowPortOptions> = {}) {
  const host = new FakeHost();
  const open = vi.fn<(url: string, target: string, features: string) => Window | null>(() => popup);
  const prompt = createWindowPrompt({ setPrompt: () => undefined, copy: testCopy(), peers, host: () => host, open, ...over });
  return { host, open, prompt };
}

describe('window port: a real click opens the listed site\'s own page', () => {
  it('asks in words, then opens the page and gives the runtime the window', async () => {
    const { host, open, prompt } = make();
    expect(await prompt(request())).toBe(popup);
    expect(host.requests).toHaveLength(1);
    expect(host.requests[0]).toMatchObject({
      heading: 'Open Harbour Taxis to finish this?',
      declineLabel: 'Not now',
      acceptLabel: 'Open the page',
      realGesture: true, // only a real tap or key may open a window: voice and head dwell skip it
    });
    expect(host.requests[0]?.paragraphs).toEqual([
      'Harbour Taxis needs you to check and finish this on its own page. This page cannot do it for you.',
      'Opens: taxi.test',
    ]);
    expect(open).toHaveBeenCalledExactlyOnceWith(`${TAXI}/bridge/action-bridge.html`, '_blank', POPUP_FEATURES);
  });

  it('adds the visitor\'s preset family to the URL and says so in the dialog, only for a family word', async () => {
    const { host, open, prompt } = make({ preset: () => 'large-simple' });
    await prompt(request(`${TAXI}/bridge/action-bridge.html?x=1#frag`));
    expect(open.mock.calls[0]?.[0]).toBe(`${TAXI}/bridge/action-bridge.html?x=1&${PRESET_PARAM}=large-simple#frag`);
    expect(host.requests[0]?.paragraphs).toContain('The page is told only this word about how you like things shown: large-simple');
  });

  it.each([undefined, '', 'screen-reader', 'hands-free-head', 'large-simple, hi-IN', '<script>', 'none'])(
    'a hint of %j is not sent: nothing is added to the URL and the dialog says nothing about one',
    async (hint) => {
      const { host, open, prompt } = make({ preset: () => hint });
      await prompt(request());
      expect(open.mock.calls[0]?.[0]).toBe(`${TAXI}/bridge/action-bridge.html`);
      expect(host.requests[0]?.paragraphs).toHaveLength(2);
    },
  );

  it('replaces a hint the URL already had, so the page never gets two', () => {
    expect(withPreset(`${TAXI}/?ss_preset=one-step&ss_preset=lean`, 'lean')).toBe(`${TAXI}/?ss_preset=lean`);
    expect(withPreset(`${TAXI}/`, 'bogus')).toBe(`${TAXI}/`);
  });
});

describe('window port is fail-closed', () => {
  const cancelled = /Action window cancelled; action not started\./;

  it.each([
    ['an origin that is not listed', request('https://evil.test/bridge/action-bridge.html')],
    ['a javascript: URL', { ...request(), url: 'javascript:alert(1)', origin: 'null' }],
    ['a URL that is not a URL', { ...request(), url: 'not a url' }],
    ['an origin the runtime named differently from the URL', { ...request(), origin: 'https://evil.test' }],
    ['a look-alike host', request('https://taxi.test.evil.test/bridge/action-bridge.html')],
    ['a listed host on another port', request('https://taxi.test:8443/bridge/action-bridge.html')],
  ])('%s: no dialog, no window, the prompt rejects', async (_label, req) => {
    const { host, open, prompt } = make();
    await expect(prompt(req)).rejects.toThrow(cancelled);
    expect(host.requests).toEqual([]);
    expect(open).not.toHaveBeenCalled();
  });

  it('"Not now" rejects and opens nothing', async () => {
    const { host, open, prompt } = make();
    host.answer = 'decline';
    await expect(prompt(request())).rejects.toThrow(cancelled);
    expect(open).not.toHaveBeenCalled();
  });

  it('the runtime giving up while the dialog is open closes the dialog and opens nothing, even if it answered accept', async () => {
    const abort = new AbortController();
    const { host, open, prompt } = make();
    host.answer = () => {
      abort.abort();
      return 'accept';
    };
    await expect(prompt(request(undefined, abort.signal))).rejects.toThrow(cancelled);
    expect(host.dismissed).toBe(1);
    expect(open).not.toHaveBeenCalled();
  });

  it('an already abandoned request shows nothing', async () => {
    const abort = new AbortController();
    abort.abort();
    const { host, prompt } = make();
    await expect(prompt(request(undefined, abort.signal))).rejects.toThrow(cancelled);
    expect(host.requests).toEqual([]);
  });

  it('a request with no signal (the transport\'s discovery fallback passes none) is still asked', async () => {
    const { prompt } = make();
    expect(await prompt({ ...request(), signal: undefined } as unknown as RuntimeActionWindowRequest)).toBe(popup);
  });

  it('a blocked popup asks again with a note, and each window needs its own click', async () => {
    const { host, open, prompt } = make();
    open.mockReturnValueOnce(null);
    expect(await prompt(request())).toBe(popup);
    expect(host.requests).toHaveLength(2);
    expect(host.requests[0]?.paragraphs).toHaveLength(2);
    expect(host.requests[1]?.paragraphs?.at(-1)).toMatch(/blocked the window/);
    expect(open).toHaveBeenCalledTimes(2);
  });

  it('a blocked popup followed by "Not now" gives up', async () => {
    const { host, open, prompt } = make();
    open.mockReturnValue(null);
    host.answer = (r) => (r.paragraphs?.length === 2 ? 'accept' : 'decline');
    await expect(prompt(request())).rejects.toThrow(cancelled);
    expect(open).toHaveBeenCalledTimes(1);
  });

  it('no dialog host, or a dialog that fails, rejects when there is no fallback and asks the fallback when there is', async () => {
    const none = make({ host: () => null });
    await expect(none.prompt(request())).rejects.toThrow(cancelled);
    const failing = make();
    failing.host.failure = new Error('busy');
    await expect(failing.prompt(request())).rejects.toThrow(cancelled);
    const fallback = vi.fn(async () => popup);
    const withFallback = make({ host: () => null, fallback });
    expect(await withFallback.prompt(request())).toBe(popup);
    expect(fallback).toHaveBeenCalledOnce();
  });

  it('the partner window is opened with no noopener, because the runtime keeps the handle (PQ-2a): the page can read window.opener, and only a listed origin is ever opened', async () => {
    const { open, prompt } = make();
    await prompt(request());
    expect(open.mock.calls[0]?.[2]).toBe(POPUP_FEATURES);
    expect(POPUP_FEATURES).not.toMatch(/noopener|noreferrer/); // docs/privacy.md PQ-2a stays an open question for the security review; this names today's behaviour
    const { open: refused, prompt: refusedPrompt } = make();
    await expect(refusedPrompt(request('https://evil.test/bridge/action-bridge.html'))).rejects.toThrow();
    expect(refused).not.toHaveBeenCalled();
  });

  it('a copy key that does not resolve rejects rather than showing a dialog with a line missing', async () => {
    const copy = testCopy();
    const { host, open, prompt } = make({ copy: (key, values) => (key === 'window.body' ? undefined : copy(key, values)) });
    await expect(prompt(request())).rejects.toThrow(cancelled);
    expect(host.requests).toEqual([]);
    expect(open).not.toHaveBeenCalled();
  });

  it('a peer name that hides characters is shown by code, not hidden (D-78)', async () => {
    const hostile = new Map([[TAXI, 'Harbour\u202eTaxis']]);
    const { host, prompt } = make({ peers: hostile });
    await prompt(request());
    expect(host.requests[0]?.heading).toBe('Open Harbour[U+202E]Taxis to finish this?');
  });
});

describe('install and detach', () => {
  it('puts the prompt on the runtime and, on detach, gives the transport its own dialog back', () => {
    const setPrompt = vi.fn();
    const port = installWindowPort({ setPrompt, copy: testCopy(), peers });
    expect(setPrompt).toHaveBeenCalledTimes(1);
    expect(typeof setPrompt.mock.calls[0]?.[0]).toBe('function');
    port.detach();
    expect(setPrompt).toHaveBeenLastCalledWith(null);
  });
});
