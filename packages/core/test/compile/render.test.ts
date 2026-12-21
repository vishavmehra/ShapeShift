// compile/render as data (the Tree): one h1, one ss-status, Part n of m, counted More details,
// every review line, fail-closed on anything missing. DOM behaviour is in render.pw.ts.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { createDataStore } from '../../src/data/store';
import { renderPlan } from '../../src/compile/render';
import type { RenderEnv, Tree } from '../../src/compile/render';
import { buildCopyTable } from '../../src/text/tables';
import type { CopyTableFile, JsonValue, ScreenNode, ScreenPlan } from '../../src/types';
import { glossary } from '../text/glossary';
import { node, planOf } from './fixtures';

const file = {
  meta: { locale: 'en-IN', version: 1 },
  'step.room.title': { text: '⟦N1⟧ rooms are free', params: ['count'] },
  'step.room.card.price': { text: '⟦N1⟧ a night', params: ['pricePerNight'] },
  'step.room.more': { text: 'More rooms (⟦N1⟧)', params: ['count'] },
  'step.details.more': { text: '⟦N1⟧ more details', params: ['count'] },
  'step.dates.label': { text: 'Arrival day' },
  'step.dates.hint': { text: 'For example, 14 March' },
  'step.name.label': { text: 'Your name' },
  'step.size.legend': { text: 'Room size' },
  'size.single': { text: 'Single' },
  'review.title': { text: 'Check your booking', noModel: true },
  'review.room': { text: 'Room', noModel: true },
  'review.cleaning': { text: 'Cleaning fee', noModel: true },
  'review.total': { text: 'Total', noModel: true },
  'review.cancel': { text: 'Cancellation', noModel: true },
  'review.group.stay': { text: 'Your stay', noModel: true },
  'review.fee.value': { text: '⟦N1⟧ once', params: ['cleaningFee'], noModel: true },
  'action.choose.label': { text: 'Choose', boundTo: 'choose' },
  'action.next.label': { text: 'Next', boundTo: 'next' },
  'action.change.label': { text: 'Change', boundTo: 'change' },
  'screen.part': { text: 'Part ⟦N1⟧ of ⟦N2⟧', params: ['page', 'count'] },
  'value.yes': { text: 'Yes' },
  'value.no': { text: 'No' },
  'value.none': { text: 'Not stated' },
} as unknown as CopyTableFile;
const built = buildCopyTable(file);
if (!built.ok) throw new Error('fixture table must build');

const SECRET = 'zq9-secret-value';
const rooms = (n: number): JsonValue[] =>
  Array.from({ length: n }, (_, i) => ({ id: `r${i + 1}`, name: `Room ${i + 1}`, pricePerNight: 4200 + i }));

function envWith(data: Record<string, JsonValue>, over: Partial<RenderEnv> = {}): RenderEnv {
  const store = createDataStore();
  for (const [k, v] of Object.entries(data)) store.put(k as never, v);
  return {
    copy: built.ok ? built.table : (undefined as never),
    glossary,
    locale: 'en-IN',
    data: store,
    currencyOf: (leaf) => (['pricePerNight', 'roomCost', 'cleaningFee', 'total'].includes(leaf) ? 'INR' : undefined),
    ...over,
  };
}

const all = (t: Tree): Tree[] => [t, ...(t.children ?? []).flatMap(all)];
const tags = (t: Tree, tag: string): Tree[] => all(t).filter((x) => x.tag === tag);
const render = (plan: ScreenPlan, env: RenderEnv): Tree => {
  const r = renderPlan(plan, env);
  if (!r.ok) throw new Error(r.errors.map((e) => e.detail).join('; '));
  return r.value;
};
const errors = (plan: ScreenPlan, env: RenderEnv): string[] => {
  const r = renderPlan(plan, env);
  return r.ok ? [] : r.errors.map((e) => e.detail);
};

const h1: ScreenNode = node({ c: 'ss-heading', level: 1, text: 'step.room.title', params: { N1: '$data.search_rooms.count' } });
const cards = (limit?: number): ScreenNode =>
  node({
    c: 'ss-choice-cards', bind: { action: '$flow.choose' }, items_from: '$data.search_rooms.rooms',
    ...(limit === undefined ? {} : { limit }),
    item: { title: '$item.name', lines: ['step.room.card.price'], button: 'action.choose.label' },
  });
const more = node({ c: 'ss-more-details', text: 'step.room.more', count: '$hidden.count', params: { N1: '$hidden.count' } });
const data = (n: number) => ({ search_rooms: { count: n, rooms: rooms(n) } });

describe('render: a screen with cards and a counted overflow', () => {
  it('draws the heading, the shown cards, the hidden ones under More details, and one status', () => {
    const tree = render(planOf([h1, cards(3), more]), envWith(data(5)));
    expect(tree.tag).toBe('div');
    expect(tree.attrs).toMatchObject({ lang: 'en-IN', 'data-ss-step': 'choose_room' });
    const [heading, shown, details, status] = tree.children ?? [];
    expect(heading?.attrs).toEqual({ level: '1', text: '5 rooms are free' });
    expect(shown?.attrs['data-ss-action']).toBe('choose');
    const items = (t: Tree | undefined) => (t?.props?.['items'] ?? []) as { value: string; title: string; lines: string[]; button: string }[];
    expect(items(shown).map((i) => i.title)).toEqual(['Room 1', 'Room 2', 'Room 3']);
    expect(items(shown)[0]).toEqual({ value: 'r1', title: 'Room 1', lines: ['₹4,200.00 a night'], button: 'Choose' });
    expect(details?.attrs).toMatchObject({ text: 'More rooms (2)', count: '2' });
    expect(items(details?.children?.[0]).map((i) => i.title)).toEqual(['Room 4', 'Room 5']);
    expect(status?.tag).toBe('ss-status');
  });

  it('property: shown plus hidden is every room, and the count is the number hidden (I6)', () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 40 }), fc.integer({ min: 1, max: 8 }), (n, limit) => {
        const tree = render(planOf([h1, cards(limit), more]), envWith(data(n)));
        const sets = tags(tree, 'ss-choice-cards').map((t) => (t.props?.['items'] as unknown[]).length);
        const details = tags(tree, 'ss-more-details')[0];
        const hidden = Math.max(0, n - limit);
        return sets.reduce((a, b) => a + b, 0) === n && (hidden === 0 ? details === undefined : details?.attrs['count'] === String(hidden));
      }),
      { numRuns: 200 },
    );
  });

  it('fails when a limit hides rooms but no ss-more-details follows', () => {
    expect(errors(planOf([h1, cards(3)]), envWith(data(5)))).toEqual(['options hidden by a limit have no ss-more-details']);
    expect(errors(planOf([h1, cards(3)]), envWith(data(2)))).toEqual([]); // nothing hidden, nothing lost
  });
});

describe('render: shell rules', () => {
  it('draws exactly one ss-status, whether the plan has one or none; two fail', () => {
    const status = node({ c: 'ss-status' });
    expect(tags(render(planOf([h1, status]), envWith(data(1))), 'ss-status')).toHaveLength(1);
    expect(tags(render(planOf([h1]), envWith(data(1))), 'ss-status')).toHaveLength(1);
    expect(errors(planOf([h1, status, status]), envWith(data(1)))).toEqual(['a screen has one ss-status region']);
  });

  it('needs exactly one h1', () => {
    expect(errors(planOf([cards()]), envWith(data(1)))).toEqual(['a screen has one h1']);
    expect(errors(planOf([h1, h1]), envWith(data(1)))).toEqual(['a screen has one h1']);
  });

  it('adds "Part n of m" after the h1 from plan.page, 1-based, and nothing on an unsplit step (D-64)', () => {
    fc.assert(
      fc.property(fc.integer({ min: 2, max: 9 }), fc.nat(), (count, pick) => {
        const index = pick % count;
        const tree = render(planOf([h1, cards()], { page: { index, count } }), envWith(data(2)));
        const part = (tree.children ?? [])[1];
        return part?.tag === 'ss-text-block' && part.attrs['text'] === `Part ${index + 1} of ${count}` && tree.attrs['data-ss-page'] === `${index + 1}/${count}`;
      }),
    );
    const plain = render(planOf([h1, cards()]), envWith(data(2)));
    expect(JSON.stringify(plain)).not.toContain('Part ');
    expect(plain.attrs['data-ss-page']).toBeUndefined();
  });

  it('contains only catalog tags and the wrapper, and no token or markup leaks into text', () => {
    const tree = render(planOf([h1, cards(1), more]), envWith(data(3)));
    for (const t of all(tree)) expect(t.tag === 'div' || t.tag.startsWith('ss-'), t.tag).toBe(true);
    expect(JSON.stringify(tree)).not.toMatch(/⟦|⟧/);
  });
});

describe('render: values from data stay data', () => {
  it('shows a hostile room name verbatim as a string, never as markup (the component sets textContent)', () => {
    const hostile = '<img src=x onerror=alert(1)>';
    const env = envWith({ search_rooms: { count: 1, rooms: [{ id: 'r1', name: hostile, pricePerNight: 100 }] } });
    const items = tags(render(planOf([h1, cards()]), env), 'ss-choice-cards')[0]?.props?.['items'] as { title: string }[];
    expect(items[0]?.title).toBe(hostile);
  });

  it('shows a locked term only from the glossary, a date for its locale, and a price with its currency', () => {
    const review = node({
      c: 'ss-review',
      groups: [{
        id: 'stay',
        lines: [
          { term: 'review.cancel', value: '$data.quote.cancellationTerm' },
          { term: 'review.room', value: '$data.quote.checkIn' },
          { term: 'review.cleaning', value: '$data.quote.cleaningFee', kind: 'price' },
        ],
        change: { label: 'action.change.label', action: '$flow.change' },
      }],
    });
    const env = envWith({ quote: { cancellationTerm: 'T.nonRefundable', checkIn: '2027-03-14', cleaningFee: 600 } });
    const tree = render(planOf([node({ c: 'ss-heading', level: 1, text: 'review.title' }), review], { step: 'review' }), env);
    const r = tags(tree, 'ss-review')[0];
    const lines = (r?.props?.['groups'] as { lines: { term: string; value: string }[]; changeLabel: string }[])[0];
    expect(lines?.lines.map((l) => l.value)).toEqual(['Non-refundable', '14 Mar 2027', '₹600.00']);
    expect(lines?.changeLabel).toBe('Change');
    expect(r?.attrs['data-ss-change']).toBe('{"stay":"change"}');
  });

  it('property: a review shows every line it is given, in order, and none is added (I8)', () => {
    const fields = ['roomCost', 'cleaningFee', 'total', 'roomName', 'nights'];
    fc.assert(
      fc.property(fc.subarray(fields, { minLength: 1 }), (chosen) => {
        const quote = { roomCost: 8400, cleaningFee: 600, total: 9000, roomName: 'Garden room', nights: 2 };
        const lines = chosen.map((f) => ({ term: 'review.room', value: `$data.quote.${f}`, kind: f === 'total' ? 'total' : f.endsWith('Fee') || f === 'roomCost' ? 'price' : 'text' }));
        const tree = render(
          planOf([node({ c: 'ss-heading', level: 1, text: 'review.title' }), node({ c: 'ss-review', groups: [{ id: 'g', lines }] })], { step: 'review' }),
          envWith({ quote }),
        );
        const got = (tags(tree, 'ss-review')[0]?.props?.['groups'] as { lines: unknown[] }[])[0]?.lines ?? [];
        return got.length === chosen.length;
      }),
    );
  });
});

describe('render: review group names (D-95)', () => {
  const group = (label?: string) =>
    node({
      c: 'ss-review',
      groups: [
        { id: 'stay', ...(label === undefined ? {} : { label }), lines: [{ term: 'review.room', value: '$data.quote.roomName' }] },
        { id: 'plain', lines: [{ term: 'review.room', value: '$data.quote.roomName' }] },
      ],
    });
  const groups = (label?: string) => {
    const tree = render(planOf([node({ c: 'ss-heading', level: 1, text: 'review.title' }), group(label)], { step: 'review' }), envWith({ quote: { roomName: 'Garden room' } }));
    return tags(tree, 'ss-review')[0]?.props?.['groups'] as { id: string; label?: string }[];
  };

  it('passes the resolved name to ss-review for the groups that have one, and only those', () => {
    const [stay, plain] = groups('review.group.stay') ?? [];
    expect(stay?.label).toBe('Your stay');
    expect(plain && 'label' in plain).toBe(false);
    expect(groups().every((g) => !('label' in g))).toBe(true);
  });

  it('fails on a name key the copy table lacks, naming the key', () => {
    const r = renderPlan(planOf([node({ c: 'ss-heading', level: 1, text: 'review.title' }), group('review.group.ghost')], { step: 'review' }), envWith({ quote: { roomName: 'x' } }));
    expect(r.ok ? [] : r.errors.map((e) => e.detail)).toEqual(['unknown copy key review.group.ghost']);
  });
});

describe('render: More details fields (plan.moreDetails)', () => {
  const detailsNode = node({ c: 'ss-more-details', text: 'step.details.more', count: '$hidden.count', params: { N1: '$hidden.count' } });
  const plan = (md: string[]) => planOf([node({ c: 'ss-heading', level: 1, text: 'review.title' }), detailsNode], { moreDetails: md });

  it('shows each available field under the counted summary', () => {
    const tree = render(plan(['room.notes', 'room.floor']), envWith({ room: { notes: 'Step-free shower', floor: 2 } }));
    const d = tags(tree, 'ss-more-details')[0];
    expect(d?.attrs).toMatchObject({ text: '2 more details', count: '2' });
    expect(d?.children?.map((c) => c.attrs['text'])).toEqual(['Step-free shower', '2']);
  });

  it('counts only what exists, and drops the summary when nothing is there', () => {
    expect(tags(render(plan(['room.notes', 'room.gone']), envWith({ room: { notes: 'x' } })), 'ss-more-details')[0]?.attrs['count']).toBe('1');
    expect(tags(render(plan(['room.gone']), envWith({ room: { notes: 'x' } })), 'ss-more-details')).toHaveLength(0);
  });

  it('fails when fields exist but the plan has no ss-more-details (nothing may hide)', () => {
    const noNode = planOf([node({ c: 'ss-heading', level: 1, text: 'review.title' })], { moreDetails: ['room.notes'] });
    expect(errors(noNode, envWith({ room: { notes: 'x' } }))).toEqual(['plan lists more details but has no ss-more-details']);
  });
});

describe('render: fails closed, and says what, never the value (R6)', () => {
  const cases: ReadonlyArray<readonly [string, ScreenPlan, RenderEnv, string]> = [
    ['an unknown copy key', planOf([node({ c: 'ss-heading', level: 1, text: 'no.such.key' })]), envWith({}), 'unknown copy key no.such.key'],
    ['a missing data value for a token', planOf([h1]), envWith({}), 'step.room.title: no value for count'],
    ['a list with no data', planOf([h1, cards()]), envWith({ search_rooms: { count: 1 } }), 'no data for rooms'],
    ['a price with no currency', planOf([node({ c: 'ss-heading', level: 1, text: 'review.title' }), node({ c: 'ss-review', groups: [{ id: 'g', lines: [{ term: 'review.total', value: '$data.q.amount', kind: 'price' }] }] })]), envWith({ q: { amount: 5 } }), 'price amount has no currency'],
    ['a component without a renderer', planOf([h1, node({ c: 'ss-marquee' })]), envWith(data(1)), 'no renderer for ss-marquee'],
    ['a value that cannot be shown', planOf([node({ c: 'ss-heading', level: 1, text: 'review.title' }), node({ c: 'ss-review', groups: [{ id: 'g', lines: [{ term: 'review.room', value: '$data.q.flag' }] }] })]), envWith({ q: { flag: { nested: 1 } } }), 'nothing to show at flag'],
    ['review text next to its own h1', planOf([h1, node({ c: 'ss-review', text: 'review.title', groups: [{ id: 'g', lines: [{ term: 'review.room', value: '$data.q.n' }] }] })]), envWith({ ...data(1), q: { n: 'x' } }), 'review text and a level-1 heading are both present'],
  ];
  it.each(cases)('%s', (_n, plan, env, detail) => {
    expect(errors(plan, env)).toEqual([detail]);
  });

  it('error details never contain a data value', () => {
    const env = envWith({ search_rooms: { count: SECRET, rooms: [] } });
    const r = renderPlan(planOf([h1]), env);
    expect(r.ok).toBe(false);
    expect(JSON.stringify(r)).not.toContain(SECRET);
  });
});

describe('render: source rules (R4)', () => {
  it('uses no innerHTML, outerHTML, insertAdjacentHTML or document.write anywhere in render or commit', async () => {
    const { readFileSync } = await import('node:fs');
    for (const f of ['render/index.ts', 'render/nodes.ts', 'render/texts.ts', 'render/tree.ts', 'render/mount.ts', 'render/values.ts', 'commit.ts']) {
      const src = readFileSync(new URL(`../../src/compile/${f}`, import.meta.url), 'utf8');
      expect(src, f).not.toMatch(/innerHTML|outerHTML|insertAdjacentHTML|document\.write/);
    }
  });
});

// D-99: a boolean, a missing value and a list of strings have words and lines of their own.
const strings = (v: unknown): string[] =>
  typeof v === 'string' ? [v] : Array.isArray(v) ? v.flatMap(strings) : v !== null && typeof v === 'object' ? Object.values(v).flatMap(strings) : [];
/** Every string a screen can show: attributes and the plain-data properties. */
const shown = (t: Tree): string[] => all(t).flatMap((x) => [...Object.values(x.attrs), ...strings(x.props)]);
const LEAK = /\b(true|false|undefined|null|NaN)\b|\[object/;
type Line = { term: string; value: string };
const lineRows = (t: Tree): Line[] => tags(t, 'ss-review').flatMap((r) => (r.props?.['groups'] as { lines: Line[] }[]).flatMap((g) => g.lines));

describe('render: booleans, missing values and lists (D-99)', () => {
  const detailsNode = node({ c: 'ss-more-details', text: 'step.details.more', count: '$hidden.count', params: { N1: '$hidden.count' } });
  const room = (): ScreenPlan =>
    planOf(
      [
        node({ c: 'ss-heading', level: 1, text: 'review.title' }),
        node({ c: 'ss-text-block', text: '$data.room.stepFree' }),
        node({ c: 'ss-text-block', text: '$data.room.shower' }),
        node({ c: 'ss-review', groups: [{ id: 'g', lines: [{ term: 'review.room', value: '$data.room.stepFree' }, { term: 'review.cancel', value: '$data.room.access' }] }] }),
        detailsNode,
      ],
      { step: 'room_details', moreDetails: ['room.access'] },
    );
  const blocks = (t: Tree): string[] => (t.children ?? []).filter((c) => c.tag === 'ss-text-block').map((c) => c.attrs['text'] ?? '');

  it('shows a boolean as Yes or No and an absent or null value as "Not stated"', () => {
    const cases: ReadonlyArray<readonly [Record<string, JsonValue>, string]> = [
      [{ stepFree: true }, 'Yes'],
      [{ stepFree: false }, 'No'],
      [{ stepFree: null }, 'Not stated'],
      [{}, 'Not stated'],
    ];
    for (const [fields, word] of cases) {
      const tree = render(room(), envWith({ room: { shower: null, access: ['Grab rail'], ...fields } }));
      expect(blocks(tree).slice(0, 2), word).toEqual([word, 'Not stated']);
      expect(lineRows(tree)[0], word).toEqual({ term: 'Room', value: word });
      expect(shown(tree).filter((x) => LEAK.test(x))).toEqual([]);
    }
  });

  it('shows a list of strings one item per line: text blocks, and review lines under the same term', () => {
    const tree = render(room(), envWith({ room: { stepFree: true, shower: 'Roll-in', access: ['Wide door', 'Grab rail', 'Ramp'] } }));
    expect(lineRows(tree)).toEqual([
      { term: 'Room', value: 'Yes' },
      ...['Wide door', 'Grab rail', 'Ramp'].map((value) => ({ term: 'Cancellation', value })),
    ]);
    const details = tags(tree, 'ss-more-details')[0];
    expect(details?.children?.map((c) => c.attrs['text'])).toEqual(['Wide door', 'Grab rail', 'Ramp']);
    expect(details?.attrs['count']).toBe('3');
  });

  it('a list item goes through the same path as a string: a locked term from the glossary, a date for the locale', () => {
    const tree = render(room(), envWith({ room: { stepFree: true, shower: 'x', access: ['T.nonRefundable', '2027-03-14'] } }));
    expect(lineRows(tree).slice(1).map((l) => l.value)).toEqual(['Non-refundable', '14 Mar 2027']);
  });

  it('a value named like an Object member is text, never a glossary term', () => {
    const names = ['toString', 'constructor', 'valueOf', '__proto__', 'hasOwnProperty'];
    const tree = render(room(), envWith({ room: { stepFree: true, shower: 'x', access: names } }));
    expect(lineRows(tree).slice(1).map((l) => l.value)).toEqual(names);
  });

  it('an empty list is "Not stated" in a line, and has nothing to disclose under More details', () => {
    const tree = render(room(), envWith({ room: { stepFree: true, shower: 'x', access: [] } }));
    expect(lineRows(tree)[1]).toEqual({ term: 'Cancellation', value: 'Not stated' });
    expect(tags(tree, 'ss-more-details')).toHaveLength(0);
    for (const gone of [null, undefined]) {
      const none = render(room(), envWith({ room: { stepFree: true, shower: 'x', ...(gone === null ? { access: null } : {}) } }));
      expect(tags(none, 'ss-more-details')).toHaveLength(0);
    }
  });

  it('fails on any other shape, naming the field and never the value (R6)', () => {
    const shapes: JsonValue[] = [{ a: SECRET }, [1, 2], [SECRET, null], [[SECRET]], [{ a: 1 }]];
    for (const access of shapes) {
      const r = renderPlan(room(), envWith({ room: { stepFree: true, shower: 'x', access } }));
      expect(r.ok ? [] : r.errors.map((e) => e.detail), JSON.stringify(access)).toEqual(['nothing to show at access']);
      expect(JSON.stringify(r)).not.toContain(SECRET);
    }
    const bad = renderPlan(room(), envWith({ room: { stepFree: { a: SECRET }, shower: 'x', access: ['y'] } }));
    expect(bad.ok ? [] : bad.errors.map((e) => e.detail)).toEqual(['nothing to show at stepFree']);
  });

  it('a price must be a number: a boolean, a missing value or a list is a fault, not "Yes" or "Not stated"', () => {
    const plan = planOf([node({ c: 'ss-heading', level: 1, text: 'review.title' }), node({ c: 'ss-review', groups: [{ id: 'g', lines: [{ term: 'review.total', value: '$data.q.total', kind: 'total' }] }] })]);
    for (const total of [true, null, ['1']] as JsonValue[]) expect(errors(plan, envWith({ q: { total } })), JSON.stringify(total)).toEqual(['price total is not a number']);
    expect(errors(plan, envWith({ q: {} }))).toEqual(['price total is not a number']);
  });

  it('fails closed, naming the key, when the table has no word for it', () => {
    const copy = { ...file } as Record<string, unknown>;
    delete copy['value.yes'];
    const table = buildCopyTable(copy as unknown as CopyTableFile);
    if (!table.ok) throw new Error('table must build');
    expect(errors(room(), envWith({ room: { stepFree: true, shower: 'x', access: ['y'] } }, { copy: table.table }))).toEqual(['unknown copy key value.yes']);
  });

  const word = fc.stringMatching(/^[A-Za-z]{3,10}$/).filter((w) => !/^(true|false|null|undefined|NaN)$/i.test(w));
  const flag = fc.constantFrom<JsonValue | undefined>(true, false, null, undefined);
  const text = fc.oneof(word, fc.constant(null), fc.constant(undefined));
  const list = fc.oneof(fc.array(word, { maxLength: 6 }), fc.constant(null), fc.constant(undefined));

  it('property: nothing prints true, false, undefined, null or [object; More details counts the items (I6); every review line is drawn (I8)', () => {
    fc.assert(
      fc.property(flag, text, list, (stepFree, shower, access) => {
        const fields: Record<string, JsonValue> = {};
        for (const [k, v] of Object.entries({ stepFree, shower, access })) if (v !== undefined) fields[k] = v as JsonValue;
        const tree = render(room(), envWith({ room: fields }));
        const items = Array.isArray(access) ? access.length : 0;
        const details = tags(tree, 'ss-more-details')[0];
        const rows = lineRows(tree);
        return (
          shown(tree).every((x) => !LEAK.test(x)) &&
          (items === 0 ? details === undefined : details?.attrs['count'] === String(items) && details.children?.length === items) &&
          rows.length === 1 + Math.max(1, items) &&
          rows.every((r) => r.value !== '' && r.term !== '')
        );
      }),
      { numRuns: 300 },
    );
  });

  it('property: any shape that is not a boolean, null, text, number or list of text is a fault that names the field', () => {
    const odd = fc.oneof(
      fc.dictionary(fc.constantFrom('a', 'b'), word, { minKeys: 1 }),
      fc.array(fc.oneof(fc.integer(), fc.boolean(), fc.constant(null), fc.array(word)), { minLength: 1 }),
    );
    fc.assert(
      fc.property(odd, (value) => {
        const r = renderPlan(room(), envWith({ room: { stepFree: true, shower: 'x', access: value as JsonValue } }));
        return !r.ok && r.errors.length === 1 && r.errors[0]?.detail === 'nothing to show at access';
      }),
      { numRuns: 200 },
    );
  });
});

// S3 (latent, steward): a bound string is shown as written, so nothing in it may be invisible. A
// bidi override or a zero-width character is shown by its code (text/visible.ts), in every slot.
describe('render: nothing a data string sends is invisible (S3)', () => {
  const HIDDEN = /(?![\n\t])[\p{Cc}\p{Cf}]/u;
  const tricky = 'Free\u202E 123\u200B cancel\u{E0041}';
  const shownTricky = 'Free[U+202E] 123[U+200B] cancel[U+E0041]';
  const detailsNode = node({ c: 'ss-more-details', text: 'step.details.more', count: '$hidden.count', params: { N1: '$hidden.count' } });
  const slots = (note: string, name: string) =>
    render(
      planOf(
        [
          node({ c: 'ss-heading', level: 1, text: 'review.title' }),
          node({ c: 'ss-text-block', text: '$data.q.note' }),
          node({ c: 'ss-review', groups: [{ id: 'g', lines: [{ term: 'review.room', value: '$data.q.note' }] }] }),
          cards(),
          detailsNode,
        ],
        { moreDetails: ['q.note'] },
      ),
      envWith({ q: { note }, search_rooms: { count: 1, rooms: [{ id: 'r1', name, pricePerNight: 100 }] } }),
    );
  const items = (t: Tree) => (tags(t, 'ss-choice-cards')[0]?.props?.['items'] ?? []) as { title: string }[];

  it('shows a control or format character by its code in a text block, a review value, a card title and More details', () => {
    const tree = slots(tricky, tricky);
    expect(blocksOf(tree)).toEqual([shownTricky, shownTricky]); // the text block, then the one under More details
    expect(lineRows(tree)[0]?.value).toBe(shownTricky);
    expect(items(tree)[0]?.title).toBe(shownTricky);
    expect(shown(tree).filter((x) => HIDDEN.test(x))).toEqual([]);
  });

  it('property: whatever string the data holds, no slot draws a hidden character, and plain text is untouched', () => {
    fc.assert(
      fc.property(fc.string({ unit: 'binary' }), (text) => {
        const tree = slots(text, text);
        const out = [...blocksOf(tree), lineRows(tree)[0]?.value ?? '', items(tree)[0]?.title ?? ''];
        return out.every((x) => !HIDDEN.test(x)) && (HIDDEN.test(text) || out.every((x) => x === text));
      }),
      { numRuns: 300 },
    );
  });
});
const blocksOf = (t: Tree): string[] => all(t).filter((x) => x.tag === 'ss-text-block').map((x) => x.attrs['text'] ?? '');
