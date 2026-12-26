// The shared fast-check arbitraries (T-549, docs/testing.md §4.3). Test-only. One import for the generators the property
// tests share; the older single-file helpers stay where they are and are re-exported here, so a test has one place to look:
//   arbProfile, arbHostileProfile   a needs profile, well formed / hostile            (derive/arbitraries.ts)
//   arbCruse                        a peer's answer in any of the shapes it may take   (cruse/arb-cruse.ts)
//   arbQuote                        a price quote: room cost, optional fees, total
//   arbCopy                         a copy table with placeholders
//   arbFlowEvent, arbFlowEvents     well-formed events with random content, ids from a small pool so receipts can match requests
//   arbFlowGraph                    the shipped hotel graph (a fixture, not a generated graph)
//   arbSmallFlowGraph               a small valid graph, generated: a chain of 1 to 12 steps that passes the loader (flow-graph.ts)
//   arbScreenPlan                   a plan with one h1, 0 to 4 body nodes, an optional status and an optional page; it draws on the copy keys of ARB_PLAN_KEYS
import fc from 'fast-check';
import type { FlowGraph, FlowEvent, JsonValue, ScreenNode } from '../../src/types';
import { PRESET_IDS } from '../../src/types';
import { node, planOf } from '../compile/fixtures';
import { HOTEL_ACTIONS, RECEIPT_STATUSES } from '../flow/driver';
import { hotelGraph } from '../flow/hotel';

export { arbSmallFlowGraph } from './flow-graph';
export { arbCruse } from '../cruse/arb-cruse';
export { hostileProfileArb as arbHostileProfile, profileArb as arbProfile } from '../derive/arbitraries';

/** A price quote: the fields the review shows, some optional. */
export const arbQuote = fc
  .record({
    roomCost: fc.integer({ min: 1, max: 99999 }),
    cleaningFee: fc.option(fc.integer({ min: 0, max: 5000 }), { nil: undefined }),
    taxes: fc.option(fc.integer({ min: 0, max: 5000 }), { nil: undefined }),
    total: fc.integer({ min: 1, max: 99999 }),
  })
  .map((q) => Object.fromEntries(Object.entries(q).filter(([, v]) => v !== undefined)) as { [k: string]: JsonValue });

/** A copy table: a key, its words (with ⟦N1⟧ style placeholders now and then) and whether a model may write it. */
const arbCopyKey = fc.stringMatching(/^[a-z][a-z0-9]{0,8}(\.[a-z][a-z0-9_]{0,8}){1,2}$/);
const arbWords = fc.oneof(
  fc.string({ minLength: 1, maxLength: 40 }),
  fc.tuple(fc.string({ maxLength: 10 }), fc.integer({ min: 1, max: 3 }), fc.string({ maxLength: 10 })).map(([a, n, b]) => `${a}⟦N${n}⟧${b}`),
);
export const arbCopy = fc.dictionary(arbCopyKey, fc.record({ text: arbWords, noModel: fc.boolean() }, { requiredKeys: ['text'] }), { minKeys: 1, maxKeys: 8 });

const graph = hotelGraph();
const STEP_IDS = [...graph.steps.map((s) => s.id), 'reconcile', 'nope'];
const FIELDS = ['checkIn', 'nights', 'guests', 'room', 'guestName', 'guestEmail', 'zzz'];
const ACTIONS = [...HOTEL_ACTIONS, 'nope'];
const EVENT_IDS = Array.from({ length: 12 }, (_, i) => `e${i}`);
const arbJson = fc.oneof(fc.string({ maxLength: 12 }), fc.integer(), fc.boolean(), fc.constant(null), fc.emailAddress(), fc.array(fc.integer(), { maxLength: 3 }));
const arbValue = fc.oneof(arbJson, fc.constantFrom(...FIELDS).map((f) => ({ $vault: f })));
const base = { id: fc.constantFrom(...EVENT_IDS), t: fc.nat(100_000) };
const arbReceipt = fc.record({
  action: fc.constantFrom(...ACTIONS),
  status: fc.constantFrom(...RECEIPT_STATUSES),
  receiptId: fc.string({ minLength: 1, maxLength: 6 }),
});

/** One well-formed event with random content. */
export const arbFlowEvent: fc.Arbitrary<FlowEvent> = fc.oneof(
  fc.record({ ...base, type: fc.constant('StepEntered' as const), stepId: fc.constantFrom(...STEP_IDS), at: fc.nat(100_000) }),
  fc.record({ ...base, type: fc.constant('FieldAnswered' as const), field: fc.constantFrom(...FIELDS), value: arbValue, via: fc.constantFrom('touch', 'keyboard', 'voice', 'head', 'switch') }),
  fc.record({ ...base, type: fc.constant('ActionRequested' as const), action: fc.constantFrom(...ACTIONS), idemKey: fc.constantFrom('k1', 'k2', 'k3') }),
  fc.record({ ...base, type: fc.constant('ReceiptReceived' as const), receipts: fc.array(arbReceipt, { minLength: 1, maxLength: 3 }), flowEventId: fc.constantFrom(...EVENT_IDS) }),
  fc.record({ ...base, type: fc.constant('ConciergeProposed' as const), stepId: fc.constantFrom(...STEP_IDS), gen: fc.nat(2) }),
  fc.record({ ...base, type: fc.constant('ModeChanged' as const), preset: fc.constantFrom(...PRESET_IDS) }),
  fc.record({ ...base, type: fc.constant('TurnAbandoned' as const), gen: fc.nat(2), reason: fc.constantFrom('timeout' as const, 'user' as const) }),
  fc.record({ ...base, type: fc.constant('ReconcileResult' as const), action: fc.constantFrom(...ACTIONS), outcome: fc.constantFrom('succeeded' as const, 'not_found' as const, 'unknown' as const) }),
) as unknown as fc.Arbitrary<FlowEvent>;

/** A log: up to `maxLength` events. */
export const arbFlowEvents = (maxLength = 40): fc.Arbitrary<FlowEvent[]> => fc.array(arbFlowEvent, { maxLength });

/** The shipped hotel graph. */
export const arbFlowGraph: fc.Arbitrary<FlowGraph> = fc.constant(graph);

/** The copy keys arbScreenPlan's nodes use: the table a test renders it with must have both. */
export const ARB_PLAN_KEYS = ['review.title', 'body.text'] as const;
const h1 = node({ c: 'ss-heading', level: 1, text: 'review.title' });
const body = node({ c: 'ss-text-block', text: 'body.text' });
const status = node({ c: 'ss-status' });
export const arbScreenPlan = fc
  .record({ body: fc.integer({ min: 0, max: 4 }), withStatus: fc.boolean(), part: fc.boolean() })
  .map(({ body: n, withStatus, part }) => {
    const nodes: ScreenNode[] = [h1, ...Array.from({ length: n }, () => body), ...(withStatus ? [status] : [])];
    return planOf(nodes, part ? { page: { index: 0, count: 2 } } : {});
  });
