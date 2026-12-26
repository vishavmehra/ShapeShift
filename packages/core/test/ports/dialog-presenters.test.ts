import fc from 'fast-check';
import { describe, expect, it, vi } from 'vitest';
import { createConfirmHandler } from '../../src/ports/confirm-port';
import { createConsentHandler } from '../../src/ports/consent-port';
import { createDialogConfirm, createDialogConsent, visible as visibleHere, type CopyText } from '../../src/ports/dialog-presenters';
import { visible as visibleOnce } from '../../src/text/visible';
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

describe('a disclosed earlier action shares the next dialog (D-67, D-91)', () => {
  const disclosed = (): ConfirmRequest => ({ action: 'release_hold', effect: 'write', reviewDetails: {}, site: 'https://hotel.test', disclosed: true });
  const hold = (): ConfirmRequest => ({ action: 'hold_room', effect: 'write', reviewDetails: {}, site: 'https://hotel.test' });

  it('shows one dialog: the new write\'s, with a paragraph saying the earlier step is undone first', async () => {
    const { host, getHost, copy } = setup();
    expect(await createDialogConfirm(getHost, copy)([disclosed(), hold()])).toBe(true);
    expect(host.requests).toHaveLength(1);
    expect(host.requests[0]?.paragraphs).toContain('First, this undoes an earlier step you made on this site.');
    expect(host.requests[0]?.heading).toBe('Make this change?');
  });

  it('a No stops everything: still one dialog', async () => {
    const { host, getHost, copy } = setup();
    host.answer = 'decline';
    expect(await createDialogConfirm(getHost, copy)([disclosed(), hold()])).toBe(false);
    expect(host.requests).toHaveLength(1);
  });

  it('a disclosed item with nothing after it throws, so the runtime\'s own dialog decides', async () => {
    const { host, getHost, copy } = setup();
    await expect(createDialogConfirm(getHost, copy)([disclosed()])).rejects.toThrow();
    expect(host.requests).toHaveLength(0);
  });
});

describe('a peer\'s item (D-76): generic words and a visible host, never the site\'s own wording', () => {
  const foreign = (over: Partial<ConfirmRequest> = {}): ConfirmRequest =>
    confirmReq({ site: 'https://taxi.test', reviewDetails: {}, foreign: true, ...over });

  it('a peer\'s book_room does not borrow the site\'s book_room words', async () => {
    const { host, getHost, copy } = setup();
    expect(await createDialogConfirm(getHost, copy)([foreign()])).toBe(true);
    expect(host.requests).toEqual([
      {
        heading: 'Confirm this action?',
        paragraphs: ['It cannot be undone from here.', 'Site: taxi.test'],
        lines: [],
        declineLabel: 'No, go back',
        acceptLabel: 'Yes, go ahead',
      },
    ]);
    expect(JSON.stringify(host.requests)).not.toMatch(/Book this room|Yes, book it/);
  });

  it('a write gets the write words, and a port shows in the host line', async () => {
    const { host, getHost, copy } = setup();
    await createDialogConfirm(getHost, copy)([foreign({ effect: 'write', site: 'https://taxi.test:8443' })]);
    expect(host.requests[0]).toMatchObject({ heading: 'Make this change?', paragraphs: ['Site: taxi.test:8443'] });
  });

  it('the page\'s own item is unchanged by any of this', async () => {
    const { host, getHost, copy } = setup();
    await createDialogConfirm(getHost, copy)([confirmReq()]);
    expect(host.requests[0]?.heading).toBe('Book this room?');
    expect(JSON.stringify(host.requests[0])).not.toMatch(/Site:/);
  });

  it('throws, so the runtime\'s own dialog (which names the origin) is used, when the origin is not a URL', async () => {
    const { host, getHost, copy } = setup();
    await expect(createDialogConfirm(getHost, copy)([foreign({ site: 'taxi' })])).rejects.toThrow();
    expect(host.requests).toEqual([]);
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


  // D-78: what the peer will receive must look like what it is. Invisible characters are shown by code.
  it('shows control and format characters by code, so none is invisible (bidi override, zero-width)', async () => {
    const { host, getHost, copy } = setup();
    const text = 'Show rooms\u202Eevil\u200B\u200D\uFEFF\u0007\u009F\u{E0041} end';
    await createDialogConsent(getHost, copy)(consentReq(text));
    const quote = host.requests[0]?.quote ?? '';
    for (const code of ['U+202E', 'U+200B', 'U+200D', 'U+FEFF', 'U+0007', 'U+009F', 'U+E0041']) expect(quote, code).toContain(code);
    expect(quote).not.toMatch(/[\u202E\u200B\u200D\uFEFF\u0007\u009F\u{E0041}]/u);
    expect(quote.startsWith('Show rooms')).toBe(true);
    expect(quote.endsWith(' end')).toBe(true);
  });

  it('is the one visible() of text/visible, not a second copy that could drift', () => {
    expect(visibleHere).toBe(visibleOnce);
  });

  it('keeps ordinary line breaks and tabs, and leaves plain text exactly as it was', async () => {
    const { host, getHost, copy } = setup();
    const text = 'line one\n\tline two, ₹5,400 – café 日本語 🙂';
    await createDialogConsent(getHost, copy)(consentReq(text));
    expect(host.requests[0]?.quote).toBe(text);
  });

  it('property: no control or format character other than newline and tab survives in the quote', async () => {
    await fc.assert(
      fc.asyncProperty(fc.string({ unit: 'binary', maxLength: 60 }), async (text) => {
        const host = new FakeHost();
        await createDialogConsent(() => host, testCopy())(consentReq(text));
        expect(host.requests[0]?.quote ?? '').not.toMatch(/(?![\n\t])[\p{Cc}\p{Cf}]/u);
      }),
      { numRuns: 60 },
    );
  });

  it('shows them in the peer\'s name and host too, which are peer-supplied', async () => {
    const { host, getHost, copy } = setup();
    await createDialogConsent(getHost, copy)({ ...consentReq(), peerName: 'Seabreeze\u202E Hotel', peerOrigin: 'sea\u200Bbreeze.test' });
    const shown = JSON.stringify(host.requests[0]);
    expect(shown).toContain('U+202E');
    expect(shown).toContain('U+200B');
    expect(shown).not.toMatch(/[\u202E\u200B]/);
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
      pageOrigin: () => 'https://hotel.test',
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
