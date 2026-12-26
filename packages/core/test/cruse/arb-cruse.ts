// `arbCruse()` (testing.md §13 helpers): peer presentations of every CRUSE kind in the shape the
// pinned runtime produces (runtime/cruse.js `validComponent`), plus what a hostile or broken peer
// sends. Strings include markup, placeholder look-alikes, hidden characters and lone surrogates.
import fc from 'fast-check';

/** Planted in every string a peer sends, so a test can find it where it must not be. */
export const CANARY = 'zq9canary';
/** Planted in what the mapper does not adapt (table, chart, form, html, action): it must never be shown. */
export const PAYLOAD = 'zq9payload';

const fragment = fc.oneof(
  fc.string({ unit: 'binary', maxLength: 24 }),
  fc.constantFrom(' ', '\n', '\n\n', '\t', '⟦P1⟧', '<script>x</script>', '**bold**', '\u202e', '\u{1F600}', 'T.nonRefundable'),
);
/** Short and long texts; the long ones cross `PEER_TEXT_MAX_CHARS` and break at spaces and blank lines. */
export const peerText = fc
  .array(fragment, { maxLength: 10 })
  .map((a) => `${CANARY} ${a.join('')}`);
export const longPeerText = fc
  .array(fragment, { minLength: 120, maxLength: 420 })
  .map((a) => `${CANARY} ${a.join(' ')}`);
/** Tens of thousands of characters: past `PEER_TOTAL_MAX_CHARS` on its own, or together with another component. */
const hugePeerText = fc
  .array(fragment, { minLength: 1500, maxLength: 5000 })
  .map((a) => `${CANARY} ${a.join(' ')}`);
const anyText = fc.oneof({ weight: 12, arbitrary: peerText }, { weight: 2, arbitrary: longPeerText }, { weight: 1, arbitrary: hugePeerText });
const scalar = fc.oneof(anyText, fc.integer(), fc.double({ noNaN: true, noDefaultInfinity: true }));
const junk = fc.oneof(fc.boolean(), fc.constant(null), fc.array(fc.integer(), { maxLength: 3 }), fc.constant({ x: 1 }));

const maybe = <T>(a: fc.Arbitrary<T>) => fc.option(a, { nil: undefined });
const head = fc.record({ title: maybe(anyText), description: maybe(anyText) }, { requiredKeys: [] });

const info = fc.record({ kind: fc.constant('info'), fields: fc.dictionary(peerText, fc.oneof(scalar, junk), { maxKeys: 6 }) });
const report = fc.record({ kind: fc.constant('report'), markdown: anyText });
const confirm = fc.record({ kind: fc.constant('confirm'), confirmText: anyText, confirmLabel: maybe(peerText) });
const option = fc.record(
  { title: scalar, subtitle: scalar, meta: scalar, value: scalar, extra: junk },
  { requiredKeys: [] },
);
const someOptions = fc.array(fc.oneof({ weight: 5, arbitrary: option }, { weight: 1, arbitrary: junk }), { maxLength: 9 });
/** Past `PEER_OPTIONS_MAX` on its own. */
const manyOptions = fc.array(option, { minLength: 40, maxLength: 130 });
const choice = fc.record({ kind: fc.constant('choice'), options: fc.oneof({ weight: 8, arbitrary: someOptions }, { weight: 1, arbitrary: manyOptions }) });

/** The kinds the mapper does not adapt, each with the payload the runtime requires of it. */
const table = fc.record({ kind: fc.constant('table'), columns: fc.constant([PAYLOAD]), rows: fc.constant([[PAYLOAD]]) });
const chart = fc.record({ kind: fc.constant('chart'), chartType: fc.constant('bar'), summary: fc.constant(PAYLOAD), labels: fc.constant([PAYLOAD]), series: fc.constant([{ name: PAYLOAD, values: [1] }]) });
const form = fc.record({ kind: fc.constant('form'), schema: fc.constant({ properties: { [PAYLOAD]: { type: 'string' } } }) });
const html = fc.record({ kind: fc.constant('html'), html: fc.constant(`<b>${PAYLOAD}</b>`) });
const action = fc.record({ kind: fc.constant('action'), action: fc.constant(PAYLOAD) });
const strange = fc.oneof(
  fc.record({ kind: peerText }),
  fc.constant({}),
  fc.constant(null),
  fc.constant(7),
  fc.constant(`${CANARY}`),
  fc.array(fc.integer(), { maxLength: 2 }),
);

const withHead = (body: fc.Arbitrary<Record<string, unknown>>) =>
  fc.tuple(head, body, fc.boolean()).map(([h, b, hidden]) => ({ ...h, ...b, ...(hidden ? { display: false } : {}) }));

export const componentArb = fc.oneof(
  { weight: 3, arbitrary: withHead(info) },
  { weight: 3, arbitrary: withHead(report) },
  { weight: 3, arbitrary: withHead(choice) },
  { weight: 2, arbitrary: withHead(confirm) },
  { weight: 1, arbitrary: withHead(table) },
  { weight: 1, arbitrary: withHead(chart) },
  { weight: 1, arbitrary: withHead(form) },
  { weight: 1, arbitrary: withHead(html) },
  { weight: 1, arbitrary: withHead(action) },
  { weight: 1, arbitrary: strange },
);

/** A presentation as the trace note carries it, a bare component, a version the mapper does not know, or anything at all. */
export const arbCruse = (): fc.Arbitrary<unknown> =>
  fc.oneof(
    { weight: 8, arbitrary: fc.array(componentArb, { maxLength: 6 }).map((components) => ({ version: 1, components })) },
    { weight: 1, arbitrary: componentArb },
    { weight: 1, arbitrary: fc.array(componentArb, { maxLength: 2 }).map((components) => ({ version: 2, components })) },
    { weight: 1, arbitrary: fc.anything() },
  );
