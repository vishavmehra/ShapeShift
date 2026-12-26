// The CRUSE mapper, case by case (D-132): what each kind becomes on the real renderer, with the
// real core copy table. The rules over everything a peer can send are in mapper.property.test.ts.
import { describe, expect, it } from 'vitest';
import { PEER_CHOICE_CARDS_MAX, PEER_NAME_MAX_CHARS, PEER_TEXT_MAX_CHARS, PLAN_MAX_BYTES } from '../../src/config/thresholds';
import { mapPeer } from '../../src/cruse/mapper';
import { choiceReply, choiceValue, choiceWords } from '../../src/cruse/reply';
import type { MappedPeer, PeerOption } from '../../src/cruse/types';
import type { Tree } from '../../src/compile/render';
import { COPY, CTX, input, renderMapped } from './oracle';

const map = (presentation: unknown, name?: string): MappedPeer => mapPeer(input(presentation, name), CTX);
const comps = (...components: unknown[]) => ({ version: 1, components });
const all = (t: Tree): Tree[] => [t, ...(t.children ?? []).flatMap(all)];
const tree = (m: MappedPeer): Tree => {
  const r = renderMapped(m);
  if (r.tree === undefined) throw new Error(r.error);
  return r.tree;
};
const tags = (t: Tree, tag: string): Tree[] => all(t).filter((x) => x.tag === tag);
const texts = (t: Tree): string[] => tags(t, 'ss-text-block').map((x) => x.attrs['text'] ?? '');
const nodeKinds = (m: MappedPeer): string[] => m.plan.nodes.map((n) => n.c);

describe('mapper: report and info', () => {
  it('a short report is one block under a heading that names the peer', () => {
    const m = map(comps({ kind: 'report', markdown: 'Rooms are free.' }));
    expect(nodeKinds(m)).toEqual(['ss-heading', 'ss-text-block']);
    expect(m.data).toMatchObject({ name: 'Seabreeze Hotel', blocks: ['Rooms are free.'], more: [], options: [] });
    expect(m.plan).toMatchObject({ source: 'live', moreDetails: [], catalog: CTX.catalog, step: CTX.step, class: CTX.class });
    expect(m.unadapted).toEqual([]);
    const t = tree(m);
    expect(tags(t, 'ss-heading')[0]?.attrs['text']).toBe('Reply from Seabreeze Hotel');
    expect(texts(t)).toEqual(['Rooms are free.']);
  });

  it('a long report is cut at paragraph breaks, loses nothing and counts what is under More', () => {
    const para = (n: number) => `${String(n).repeat(900)}\n\n`;
    const markdown = [1, 2, 3, 4, 5].map(para).join('');
    const m = map(comps({ kind: 'report', markdown }));
    expect([...m.data.blocks, ...m.data.more].join('')).toBe(markdown);
    expect(m.data.blocks).toHaveLength(1);
    expect(m.data.blocks[0]?.length ?? 0).toBeLessThanOrEqual(PEER_TEXT_MAX_CHARS);
    expect(m.data.more.length).toBeGreaterThanOrEqual(2);
    expect(m.plan.moreDetails).toEqual(['peer.more']);
    const details = tags(tree(m), 'ss-more-details')[0];
    expect(details?.attrs).toMatchObject({ count: String(m.data.more.length), text: `More from this site (${m.data.more.length})` });
    expect(details?.children).toHaveLength(m.data.more.length);
  });

  it('info becomes one line per field, joined with the copy-table separator; non-text values are listed', () => {
    const m = map(comps({ kind: 'info', title: 'Your stay', fields: { 'Check-in': '12 Jan', Guests: 3, Breakfast: true, Tags: ['a'], Gone: null } }));
    expect(m.data.blocks).toEqual(['Your stay', 'Check-in: 12 Jan', 'Guests: 3']);
    expect(m.unadapted).toEqual(['part']);
  });

  it('keeps a field named __proto__ as text, not as a prototype', () => {
    const fields = JSON.parse('{"__proto__": "x", "ok": "y"}') as unknown;
    const m = map(comps({ kind: 'info', fields }));
    expect(m.data.blocks).toEqual(['__proto__: x', 'ok: y']);
    expect(Object.getPrototypeOf(m.data)).toBe(Object.prototype);
  });

  it('turns every line ending into a line feed, so none is shown as a code', () => {
    const m = map(comps({ kind: 'report', markdown: 'a\r\nb\rc' }));
    expect(m.data.blocks).toEqual(['a\nb\nc']);
    expect(texts(tree(m))).toEqual(['a\nb\nc']);
  });

  it('keeps markup as text and out of the plan', () => {
    const m = map(comps({ kind: 'report', markdown: '<script>alert(1)</script> **bold**' }));
    expect(JSON.stringify(m.plan)).not.toContain('script');
    expect(texts(tree(m))).toEqual(['<script>alert(1)</script> **bold**']);
  });
});

describe('mapper: confirm', () => {
  it('shows what the peer wants confirmed as text, with no button: its own action runs in its own window', () => {
    const m = map(comps({ kind: 'confirm', title: 'Book it?', confirmText: 'Yes, book the Garden room', confirmLabel: 'Book', cancelLabel: 'No' }));
    expect(m.data.blocks).toEqual(['Book it?', 'Yes, book the Garden room']);
    const t = tree(m);
    // SEC-17: no ACTIONABLE button. The hidden per-block read-aloud buttons (`data-ss-read-block`) are the only ss-button allowed; a confirm or act button still fails here.
    expect(tags(t, 'ss-button').filter((b) => !('data-ss-read-block' in b.attrs))).toHaveLength(0);
    expect(nodeKinds(m)).toEqual(['ss-heading', 'ss-text-block']);
    expect(JSON.stringify(t)).not.toContain('"Book"');
  });

  it('the read-aloud buttons in a peer confirm only read: none carries an action, none can tap, none says Book or No', () => {
    const m = map(comps({ kind: 'confirm', title: 'Book it?', confirmText: 'Yes, book the Garden room', confirmLabel: 'Book', cancelLabel: 'No' }));
    const t = tree(m);
    const buttons = tags(t, 'ss-button');
    // Positive control: this renderer does draw them (one per block), so the checks below look at real nodes.
    expect(buttons.length).toBeGreaterThan(0);
    expect(buttons.every((b) => 'data-ss-read-block' in b.attrs)).toBe(true);
    // A tap reaches the flow only through `ss-button[data-ss-action]` (shell/intents.ts): a read button has no such attribute.
    expect(buttons.filter((b) => 'data-ss-action' in b.attrs)).toEqual([]);
    // Nothing in a confirm acts, whatever the node: no action attribute anywhere in the tree.
    expect(all(t).filter((n) => 'data-ss-action' in n.attrs)).toEqual([]);
    // The peer's own confirm and cancel labels are not on any button.
    for (const b of buttons) expect(JSON.stringify(b)).not.toMatch(/"Book"|"No"/);
  });

  it('a confirm or act button in the same tree is still caught by the narrowed check', () => {
    const t = tree(map(comps({ kind: 'confirm', title: 'Book it?', confirmText: 'Yes', confirmLabel: 'Book', cancelLabel: 'No' })));
    const acting: Tree = { tag: 'ss-button', attrs: { 'data-ss-action': 'book' }, children: [] };
    const withActing: Tree = { ...t, children: [...(t.children ?? []), acting] };
    expect(tags(withActing, 'ss-button').filter((b) => !('data-ss-read-block' in b.attrs))).toHaveLength(1);
    expect(all(withActing).filter((n) => 'data-ss-action' in n.attrs)).toHaveLength(1);
  });
});

const opt = (title: string, extra: Record<string, unknown> = {}) => ({ title, ...extra });

describe('mapper: choice', () => {
  const rooms = [opt('Standard', { subtitle: 'Garden view', meta: 4500 }), opt('Deluxe', { value: 'deluxe' }), { value: 'suite' }];

  it('up to the card limit becomes cards, each named by title, subtitle and meta', () => {
    const m = map(comps({ kind: 'choice', options: rooms.slice(0, PEER_CHOICE_CARDS_MAX) }));
    expect(nodeKinds(m)).toEqual(['ss-heading', 'ss-choice-cards']);
    expect(m.data.options.map((o) => [o.id, o.label])).toEqual([['0', 'Standard, Garden view, 4500'], ['1', 'Deluxe'], ['2', 'suite']]);
    const cards = tags(tree(m), 'ss-choice-cards')[0];
    expect(cards?.attrs['data-ss-action']).toBe('choose');
    expect((cards?.props?.['items'] as { value: string; title: string }[]).map((i) => [i.value, i.title])).toEqual([
      ['0', 'Standard, Garden view, 4500'], ['1', 'Deluxe'], ['2', 'suite'],
    ]);
  });

  it('over the card limit becomes a list that fires the same intent', () => {
    const many = Array.from({ length: PEER_CHOICE_CARDS_MAX + 1 }, (_, i) => opt(`Room ${i}`));
    const m = map(comps({ kind: 'choice', options: many }));
    expect(nodeKinds(m)).toEqual(['ss-heading', 'ss-choice-list']);
    const list = tags(tree(m), 'ss-choice-list')[0];
    expect(list?.attrs['data-ss-action']).toBe('choose');
    expect((list?.props?.['items'] as { value: string }[]).map((i) => i.value)).toEqual(many.map((_, i) => String(i)));
  });

  it('an option with nothing to name it by is listed, and the others keep their own positions', () => {
    const m = map(comps({ kind: 'choice', options: [opt('A'), { subtitle: 'no title' }, 7, opt('C')] }));
    expect(m.data.options.map((o) => o.id)).toEqual(['0', '3']);
    expect(m.unadapted).toEqual(['part']);
  });

  it('a second set of choices is listed, not mixed into the first', () => {
    const m = map(comps({ kind: 'choice', options: [opt('A')] }, { kind: 'choice', options: [opt('B')] }));
    expect(m.data.options.map((o) => o.label)).toEqual(['A']);
    expect(m.unadapted).toEqual(['part']);
  });

  it('a pick is answered in the peer\'s own words with the copy-table prefix', () => {
    const copy = { prefix: COPY['peer.choose.reply'].text, sep: COPY['peer.join.field'].text };
    const [first, second] = map(comps({ kind: 'choice', options: [opt('Standard', { value: 'std' }), { value: 'deluxe' }] })).data.options as [PeerOption, PeerOption];
    expect(choiceReply(first, copy)).toBe("I'll go with: Standard");
    expect(choiceReply(second, copy)).toBe("I'll go with: deluxe");
    expect(choiceWords({ id: '0', label: 'x', title: 'Ro\u202eom\u200b', value: '' })).toBe('Room'); // no hidden character reaches a model
  });
});

describe('mapper: the id of the choice, for the reply that answers it', () => {
  const choice = (extra: Record<string, unknown>, options: unknown[] = [opt('A', { value: 'a-value' })]) => map(comps({ kind: 'choice', options, ...extra }));

  it('is the component id the runtime gave, and only when a choice is shown', () => {
    expect(choice({ id: 'component-2' }).choiceComponent).toBe('component-2');
    expect(choice({}).choiceComponent).toBeUndefined();
    expect(choice({ id: 'has space' }).choiceComponent).toBeUndefined();
    expect(choice({ id: 7 }).choiceComponent).toBeUndefined();
    expect(choice({ id: 'x' }, [{ nothing: true }]).choiceComponent).toBeUndefined();
    expect(map(comps({ kind: 'report', id: 'r1', markdown: 'm' })).choiceComponent).toBeUndefined();
  });

  it('names the pick as the runtime does: its value, else its title, without hidden characters', () => {
    const [a, b] = choice({}, [opt('A', { value: 'a-value' }), opt('B\u202e')]).data.options as [PeerOption, PeerOption];
    expect([choiceValue(a), choiceValue(b)]).toEqual(['a-value', 'B']);
  });
});

describe('mapper: what it does not adapt', () => {
  const payloads = [
    { kind: 'table', columns: ['a'], rows: [['b']] },
    { kind: 'chart', chartType: 'bar', summary: 's', labels: ['a'], series: [{ name: 'n', values: [1] }] },
    { kind: 'form', schema: { properties: { x: { type: 'string' } } } },
    { kind: 'html', html: '<b>x</b>' },
    { kind: 'action', action: 'book' },
  ];

  it('lists each kind under its own words, in a fixed order, and shows none of it', () => {
    const m = map(comps(...[...payloads].reverse(), 7, { kind: 'mystery' }, { kind: 'report', markdown: 'Hello' }));
    expect(m.unadapted).toEqual(['table', 'chart', 'form', 'html', 'action', 'unknown']);
    expect(nodeKinds(m)).toEqual(['ss-heading', 'ss-text-block', 'ss-heading', ...Array(6).fill('ss-text-block')]);
    const t = tree(m);
    expect(tags(t, 'ss-heading').map((h) => h.attrs['text'])).toEqual(['Reply from Seabreeze Hotel', 'Content we could not adapt']);
    expect(texts(t)).toEqual(['Hello', 'A table', 'A chart', 'A form', 'Web page content', 'A button or action', 'Content in a form this screen cannot read']);
    expect(JSON.stringify(t)).not.toMatch(/<b>|book/);
  });

  it('a screen with only unadapted content still has its heading and says so', () => {
    const m = map(comps(payloads[0]));
    expect(nodeKinds(m)).toEqual(['ss-heading', 'ss-heading', 'ss-text-block']);
  });

  it.each([
    ['null', null], ['a number', 7], ['a string', 'text'], ['an array', []], ['an object', {}],
    ['a version it does not know', { version: 2, components: [{ kind: 'info', fields: {} }] }],
    ['no components and no kind', { version: 1 }],
  ])('%s is a screen that says it could not adapt it', (_name, presentation) => {
    const m = map(presentation);
    expect(m.unadapted).toEqual(['unknown']);
    expect(texts(tree(m))).toEqual(['Content in a form this screen cannot read']);
  });

  it('an empty list of components says so too, and a hidden component stays hidden', () => {
    expect(map(comps()).unadapted).toEqual(['unknown']);
    expect(map(comps({ kind: 'html', html: 'x', display: false }, { kind: 'report', markdown: 'Shown' })).unadapted).toEqual([]);
  });

  it('accepts one bare component, as the runtime does', () => {
    expect(map({ kind: 'report', markdown: 'Alone' }).data.blocks).toEqual(['Alone']);
  });
});

describe('mapper: the peer, the plan and the input', () => {
  it('names the peer by its origin when it has no name, and clips a long name by code points', () => {
    expect(map(comps({ kind: 'report', markdown: 'x' }), '  ').data.name).toBe('https://hotel.example');
    const long = '\u{1F3E8}'.repeat(PEER_NAME_MAX_CHARS + 20);
    expect([...map(comps({ kind: 'report', markdown: 'x' }), long).data.name]).toHaveLength(PEER_NAME_MAX_CHARS);
  });

  it('shows a name with a link in it as the link\'s host only (the renderer sanitises names)', () => {
    const m = map(comps({ kind: 'report', markdown: 'x' }), 'Hotel https://evil.example/path?q=1');
    expect(tags(tree(m), 'ss-heading')[0]?.attrs['text']).toBe('Reply from Hotel evil.example');
  });

  it('keeps even the largest screen under the plan size limit', () => {
    const big = comps(
      { kind: 'report', markdown: 'x'.repeat(5000) },
      { kind: 'choice', options: Array.from({ length: 8 }, (_, i) => opt(`Room ${i}`)) },
      { kind: 'table', columns: [], rows: [] }, { kind: 'chart' }, { kind: 'form' }, { kind: 'html' }, { kind: 'action' }, { kind: 'x' }, { kind: 'info', fields: { a: [] } },
    );
    const m = map(big);
    expect(m.unadapted).toHaveLength(7);
    expect(new TextEncoder().encode(JSON.stringify(m.plan)).length).toBeLessThan(PLAN_MAX_BYTES / 2);
  });

  it('does not touch its input', () => {
    const frozen = (v: unknown): unknown => {
      if (typeof v === 'object' && v !== null) Object.values(v).forEach(frozen);
      return typeof v === 'object' && v !== null ? Object.freeze(v) : v;
    };
    const p = frozen(comps({ kind: 'info', fields: { a: 'b' } }, { kind: 'choice', options: [opt('A')] }, { kind: 'report', markdown: 'm'.repeat(5000) }));
    expect(() => map(p)).not.toThrow();
    expect(map(p)).toEqual(map(p));
  });
});
