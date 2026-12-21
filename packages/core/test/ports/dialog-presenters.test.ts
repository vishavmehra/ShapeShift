import fc from 'fast-check';
import { describe, expect, it, vi } from 'vitest';
import { createConfirmHandler } from '../../src/ports/confirm-port';
import { createConsentHandler } from '../../src/ports/consent-port';
import { createDialogConfirm, createDialogConsent, type CopyText } from '../../src/ports/dialog-presenters';
import type { SafeText } from '../../src/types/copy';
import type { ConfirmRequest, ConsentRequest, RuntimeConfirmItem } from '../../src/types/presenter';
import { FakeHost, reviewTable, testCopy } from './fake-dialog';

const confirmReq = (over: Partial<ConfirmRequest> = {}): ConfirmRequest => ({
  action: 'book_room', effect: 'irreversible', reviewDetails: reviewTable(), site: 'https://hotel.test', ...over,
});
const consentReq = (requestText = '[preset: lean, en-GB] Show rooms'): ConsentRequest => ({
  peerName: 'Seabreeze Hotel', peerOrigin: 'seabreeze.test', requestText,
});
const setup = () => {
  const host = new FakeHost();
  return { host, getHost: () => host, copy: testCopy() };
};

describe('confirm dialog request (from resolved copy only)', () => {
  it('uses the action\'s own wording when the site defines it, and shows every review line in order', async () => {
    const { host, getHost, copy } = setup();
    expect(await createDialogConfirm(getHost, copy)([confirmReq()])).toBe(true);
    expect(host.requests).toEqual([
      {
        heading: 'Book this room?',
        paragraphs: ['It cannot be undone from here.'],
        lines: [{ term: 'Room', value: 'Garden room' }, { term: 'Total', value: '₹5,400' }],
        declineLabel: 'No, go back',
        acceptLabel: 'Yes, book it',
      },
    ]);
  });

  it('falls back to the generic words for the effect when the site has none', async () => {
    const { host, getHost, copy } = setup();
    await createDialogConfirm(getHost, copy)([confirmReq({ action: 'hold_room', effect: 'write' })]);
    expect(host.requests[0]).toMatchObject({
      heading: 'Make this change?', declineLabel: 'No, go back', acceptLabel: 'Yes, go ahead',
    });
    expect(host.requests[0]?.paragraphs).toBeUndefined();
  });

  it('property: one line per review entry, same order, none dropped (I8)', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.uniqueArray(fc.stringMatching(/^[a-z][a-z0-9]{0,8}$/), { minLength: 0, maxLength: 12 }),
        async (keys) => {
          const copy: CopyText = (k) => `<${k}>` as SafeText;
          const host = new FakeHost();
          const details = Object.fromEntries(keys.map((k, i) => [k, i % 2 === 0 ? `v${i}` : i]));
          await createDialogConfirm(() => host, copy)([confirmReq({ reviewDetails: details })]);
          expect(host.requests[0]?.lines?.map((l) => l.term)).toEqual(keys.map((k) => `<${k}>`));
          expect(host.requests[0]?.lines?.map((l) => l.value)).toEqual(keys.map((_, i) => (i % 2 === 0 ? `v${i}` : String(i))));
        },
      ),
      { numRuns: 40 },
    );
  });

  it('every visible word that is not a review value comes from the copy resolver', async () => {
    const copy: CopyText = (k) => `T(${k})` as SafeText;
    const host = new FakeHost();
    await createDialogConfirm(() => host, copy)([confirmReq()]);
    const request = host.requests[0];
    const words = [request?.heading, ...(request?.paragraphs ?? []), request?.declineLabel, request?.acceptLabel, ...(request?.lines ?? []).map((l) => l.term)];
    expect(words.every((w) => typeof w === 'string' && w.startsWith('T('))).toBe(true);
  });

  it('a decline, Esc or any non-accept is false, and a later item is not shown after a No', async () => {
    const { host, getHost, copy } = setup();
    host.answer = 'decline';
    expect(await createDialogConfirm(getHost, copy)([confirmReq(), confirmReq({ action: 'hold_room', effect: 'write' })])).toBe(false);
    expect(host.requests).toHaveLength(1);
  });

  it('several items: one dialog each, and all must accept', async () => {
    const { host, getHost, copy } = setup();
    expect(await createDialogConfirm(getHost, copy)([confirmReq(), confirmReq({ action: 'hold_room', effect: 'write' })])).toBe(true);
    expect(host.requests).toHaveLength(2);
  });

  it('throws before showing anything when a label key or a value cannot be shown', async () => {
    const { host, getHost, copy } = setup();
    const present = createDialogConfirm(getHost, copy);
    await expect(present([confirmReq({ reviewDetails: { 'review.room': 'x', 'review.unknown': 'y' } })])).rejects.toThrow('copy');
    await expect(present([confirmReq({ reviewDetails: { 'review.room': true } })])).rejects.toThrow('not text');
    await expect(present([confirmReq({ reviewDetails: { 'review.room': null } })])).rejects.toThrow('not text');
    expect(host.requests).toHaveLength(0);
  });

  it('throws when there is no dialog on the page', async () => {
    await expect(createDialogConfirm(() => null, testCopy())([confirmReq()])).rejects.toThrow('no dialog host');
  });
});

describe('consent dialog request', () => {
  it('shows the FULL request text in the quote, never cut', async () => {
    const { host, getHost, copy } = setup();
    const long = `[preset: lean, en-GB] ${'word '.repeat(1000)}END`;
    expect(await createDialogConsent(getHost, copy)(consentReq(long))).toBe(true);
    expect(host.requests[0]?.quote).toBe(long);
    expect(host.requests[0]).toMatchObject({
      heading: 'Send your request to Seabreeze Hotel?',
      paragraphs: ['Seabreeze Hotel will receive exactly this text from you:', 'Site: seabreeze.test'],
      declineLabel: "Don't allow",
      acceptLabel: 'Allow',
    });
  });

  it('only an accept click allows; every other answer is false', async () => {
    const { host, getHost, copy } = setup();
    const present = createDialogConsent(getHost, copy);
    host.answer = 'decline';
    expect(await present(consentReq())).toBe(false);
    host.answer = 'accept';
    expect(await present(consentReq())).toBe(true);
    host.answer = 'maybe' as never;
    expect(await present(consentReq())).toBe(false);
  });

  it('throws when copy or the dialog is missing', async () => {
    await expect(createDialogConsent(() => null, testCopy())(consentReq())).rejects.toThrow('no dialog host');
    const none: CopyText = () => undefined;
    await expect(createDialogConsent(() => new FakeHost(), none)(consentReq())).rejects.toThrow('copy');
  });
});

describe('through the ports: a dialog that cannot open gives way to the runtime\'s own', () => {
  const item: RuntimeConfirmItem = {
    action: 'book_room', description: 'd', origin: 'https://hotel.test', effect: 'irreversible', arguments: {},
  };

  it('confirm: present() rejects (busy) -> the runtime dialog decides', async () => {
    const { host, getHost, copy } = setup();
    host.failure = new Error('ss-dialog-presenter: busy');
    const fallback = vi.fn(async () => true);
    const handler = createConfirmHandler({
      presenter: createDialogConfirm(getHost, copy), reviewDetails: reviewTable, fallback,
    });
    expect(await handler([item])).toBe(true);
    expect(fallback).toHaveBeenCalledWith([item]);
  });

  it('consent: present() rejects -> the runtime card decides, and no card at all is a decline', async () => {
    const { host, getHost, copy } = setup();
    host.failure = new Error('busy');
    const info = { kind: 'network', peerLabel: 'S', peerOrigin: 's.test', requestText: 'hi', est: { totalTokens: 1, costText: '$0' } } as const;
    const runtime = vi.fn(async () => 'allow' as const);
    const presenter = createDialogConsent(getHost, copy);
    expect(await createConsentHandler({ presenter, fallback: runtime })(info)).toBe('allow');
    expect(await createConsentHandler({ presenter, fallback: null })(info)).toBe('decline');
  });

  it('a timeout closes the open dialog (dismiss) and declines', async () => {
    vi.useFakeTimers();
    const dismiss = vi.fn();
    const handler = createConsentHandler({
      presenter: () => new Promise(() => undefined), fallback: null, timeoutMs: 100, onTimeout: dismiss,
    });
    const pending = handler({ kind: 'network', peerLabel: 'S', peerOrigin: 's', requestText: 't', est: { totalTokens: 1, costText: '' } });
    await vi.advanceTimersByTimeAsync(100);
    expect(await pending).toBe('decline');
    expect(dismiss).toHaveBeenCalledTimes(1);
    vi.useRealTimers();
  });
});
