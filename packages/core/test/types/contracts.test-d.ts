// Compile-time contract tests. `tsc -p packages/core --noEmit` is the runner: an unused
// `@ts-expect-error` is itself an error, so each negative case below is proven.
import type {
  ActionRequested,
  CopyKey,
  Derived,
  FieldAnswered,
  FlowEvent,
  FlowGraph,
  JsonValue,
  ModelText,
  NeedsProfile,
  PiiValue,
  PlanHash,
  SafeText,
  ScreenPlan,
  StepEntered,
  VaultKey,
  VaultRef,
  WhyShown,
} from '../../src/types';

declare const modelText: ModelText;
declare const safeText: SafeText;
declare const pii: PiiValue;
declare const vaultKey: VaultKey;
declare const copyKey: CopyKey;
declare const planHash: PlanHash;
declare const uuid: StepEntered['id'];

// --- ModelText can never become renderable text ---------------------------------------------
// @ts-expect-error ModelText is not assignable to SafeText
export const a1: SafeText = modelText;
// @ts-expect-error ModelText is not assignable to string (cannot reach textContent)
export const a2: string = modelText;
// @ts-expect-error a plain string is not SafeText
export const a3: SafeText = 'hello';
// @ts-expect-error SafeText and CopyKey are distinct brands
export const a4: CopyKey = safeText;
// @ts-expect-error a plan hash is not a copy key
export const a5: CopyKey = planHash;
export const a6: string = safeText; // SafeText is renderable as a string

// --- PII can only live in vault/slyData types -------------------------------------------------
// @ts-expect-error a boxed personal value is not JSON, so it cannot be an event value
export const b1: JsonValue = pii;
// @ts-expect-error nor a FieldAnswered value
export const b2: FieldAnswered['value'] = pii;
// @ts-expect-error a raw string is not a vault key
export const b3: VaultKey = 'guestName';
export const b4: VaultRef = { $vault: vaultKey };
export const b5: FieldAnswered['value'] = b4; // the pointer is allowed instead
// @ts-expect-error ModelText cannot be an event value either
export const b6: FieldAnswered['value'] = modelText;

// --- Docs examples compile --------------------------------------------------------------------
export const profile: NeedsProfile = {
  v: 1,
  preset: 'large-simple-hi',
  needs: {
    'cognition.chunking': { value: 'few', src: 'user' },
    'motor.pointer': { value: { a: 210, b: 240, errorRate: 0.06 }, src: 'measured' },
    'language.read': { value: 'hi-IN', src: 'user' },
    'presentation.contrast': { value: 'normal', src: 'browser' },
    'presentation.motion': { value: 'reduced', src: 'browser' },
  },
  share: true,
  updated: '2027-01-02',
};
export const profileBad: NeedsProfile = {
  v: 1,
  // @ts-expect-error unknown need keys are rejected (additionalProperties: false)
  needs: { 'person.name': { value: 'x', src: 'user' } },
  updated: '2027-01-02',
};

export const graph: FlowGraph = {
  version: 1,
  flow: 'book_room',
  title_key: 'flow.book.title' as CopyKey,
  steps: [
    { id: 'hold', kind: 'write', action: 'hold_room', undo: 'release_hold', next: 'guest_details' },
    {
      id: 'guest_details',
      kind: 'collect',
      fields: [
        { name: 'guestName', vault: true, autocomplete: 'name' },
        { name: 'checkIn', action: 'search_rooms', arg: 'checkIn' },
      ],
      next: 'review',
    },
    { id: 'review', kind: 'review', for: 'book_room', next: 'commit' },
    {
      id: 'commit',
      kind: 'irreversible',
      action: 'book_room',
      reconcile_with: 'find_booking',
      next: 'result',
    },
    { id: 'result', kind: 'result' },
  ],
  suggestable: ['review'],
};
// @ts-expect-error an irreversible step must name its reconcile_with read
export const stepBad: FlowGraph['steps'][number] = {
  id: 'c',
  kind: 'irreversible',
  action: 'book_room',
  next: 'r',
};

export const plan: ScreenPlan = {
  v: 2,
  catalog: '1',
  step: 'choose_room',
  class: 'C3',
  nodes: [
    { c: 'ss-heading', level: 1, text: copyKey, params: { N1: '$data.search_rooms.count' } },
    {
      c: 'ss-choice-cards',
      bind: { action: '$flow.choose', field: 'room' },
      items_from: '$data.search_rooms.rooms',
      limit: 3,
      item: { title: '$item.name', lines: [copyKey], button: copyKey },
    },
    { c: 'ss-footer' },
  ],
  moreDetails: ['room.accessibilityNotes'],
  source: 'shipped',
};
// @ts-expect-error a plan text field cannot be a literal sentence
export const planBadText: ScreenPlan['nodes'][number] = { c: 'ss-heading', text: 'Choose a room' };
// @ts-expect-error nodes must be catalog elements (ss-*)
export const planBadNode: ScreenPlan['nodes'][number] = { c: 'div' };
// @ts-expect-error binding roots are limited to $data, $flow, $item, $hidden
export const planBadRoot: ScreenPlan['nodes'][number] = { c: 'ss-text', count: '$secret.x' };

// --- ScreenNode follows catalog.schema.json 0.2.0 (decision D-45) ---------------------------------
type Node = ScreenPlan['nodes'][number];
// Each component's own shape is accepted.
export const nodeButton: Node = { c: 'ss-button', label: copyKey, bind: { action: '$flow.continue' }, variant: 'primary' };
export const nodeText: Node = { c: 'ss-text', label: copyKey, hint: copyKey, bind: { field: 'guestName' }, type: 'email', autocomplete: 'email', required: true };
export const nodeStepper: Node = { c: 'ss-stepper', label: copyKey, bind: { field: 'nights' }, min: 1, max: 14 };
export const nodeDate: Node = { c: 'ss-date', label: copyKey, bind: { field: 'checkIn' }, min: '$flow.today' };
export const nodeList: Node = {
  c: 'ss-choice-list',
  legend: copyKey,
  mode: 'radio',
  bind: { field: 'room', action: '$flow.choose' },
  items_from: '$data.search_rooms.rooms',
  item: { value: '$item.id', label: '$item.name' },
};
export const nodeOptions: Node = { c: 'ss-choice-list', legend: copyKey, bind: { field: 'meal' }, options: [{ value: 'veg', label: copyKey }] };
export const nodeCards: Node = {
  c: 'ss-choice-cards',
  bind: { action: '$flow.choose' },
  items_from: '$data.search_rooms.rooms',
  headingLevel: 2,
  item: { title: copyKey, lines: [copyKey], button: copyKey },
};
export const nodeReview: Node = {
  c: 'ss-review',
  groups: [{ id: 'stay', lines: [{ term: copyKey, value: '$data.hold.total', kind: 'total' }], change: { label: copyKey, action: '$flow.edit' } }],
};
// Text stays copy keys or bindings, on every new property.
// @ts-expect-error a button label cannot be a literal sentence
export const nodeBadLabel: Node = { c: 'ss-button', label: 'Book now' };
// @ts-expect-error nor a legend
export const nodeBadLegend: Node = { c: 'ss-choice-list', legend: 'Pick a room' };
// @ts-expect-error nor a hint
export const nodeBadHint: Node = { c: 'ss-text', label: copyKey, hint: 'Use your own email' };
// @ts-expect-error a list row label is a copy key or binding, not a sentence
export const nodeBadRow: Node = { c: 'ss-choice-list', item: { value: '$item.id', label: 'Garden room' } };
// @ts-expect-error a review term is a copy key
export const nodeBadReview: Node = { c: 'ss-review', groups: [{ id: 'x', lines: [{ term: 'Total', value: copyKey }] }] };
// Bindings keep their four roots on every new property.
// @ts-expect-error a button action binding root
export const nodeBadAction: Node = { c: 'ss-button', label: copyKey, bind: { action: '$secret.x' } };
// @ts-expect-error a date bound
export const nodeBadMin: Node = { c: 'ss-date', label: copyKey, bind: { field: 'd' }, min: '$secret.today' };
// @ts-expect-error a row value binding root
export const nodeBadValue: Node = { c: 'ss-choice-list', item: { value: '$secret.id', label: copyKey } };
// Closed value sets stay closed.
// @ts-expect-error variant is primary or secondary
export const nodeBadVariant: Node = { c: 'ss-button', label: copyKey, variant: 'danger' };
// @ts-expect-error mode is radio or immediate
export const nodeBadMode: Node = { c: 'ss-choice-list', mode: 'chips' };
// @ts-expect-error input type is text, email or tel
export const nodeBadType: Node = { c: 'ss-text', type: 'password' };
// @ts-expect-error card heading level is 2 or 3
export const nodeBadHeadingLevel: Node = { c: 'ss-choice-cards', headingLevel: 4 };
// @ts-expect-error a bind field is a name, not a number
export const nodeBadField: Node = { c: 'ss-text', bind: { field: 5 } };
// A list row has no card fields and a card has no row fields.
// @ts-expect-error a card item needs title, lines and button
export const nodeHalfCard: Node = { c: 'ss-choice-cards', item: { title: copyKey } };
// Lean has no chunk limit: null, never Infinity (D-45).
export const leanAbility: Derived['ability'] = { fittsA: 200, fittsB: 150, errorRate: 0.04, chunkLimit: null };
// @ts-expect-error a chunk limit is a number or null
export const badAbility: Derived['ability'] = { fittsA: 200, fittsB: 150, errorRate: 0.04, chunkLimit: 'none' };

// --- D-64: a split step's plans carry a page; the key is optional --------------------------------
export const pagedPlan: ScreenPlan = { ...plan, page: { index: 1, count: 3 } };
export const unpagedPlan: ScreenPlan = plan; // an unsplit step omits `page`
// @ts-expect-error a page needs both index and count
export const pageNoCount: ScreenPlan = { ...plan, page: { index: 0 } };
// @ts-expect-error index is a number
export const pageBadIndex: ScreenPlan = { ...plan, page: { index: '0', count: 2 } };
// @ts-expect-error no other keys on a page
export const pageExtra: ScreenPlan = { ...plan, page: { index: 0, count: 2, label: 'Part 1' } };

// --- D-73: "Why this screen" reports lean's unlimited chunk limit as null -------------------------
// (WhyReport is now `WhyShown | WhyNone`; `ability` is optional on a shown report, which the shell's own report leaves out, R6.)
export const whyLean: WhyShown['ability'] = { targetPx: 44, chunkLimit: null };
export const whyFew: WhyShown['ability'] = { targetPx: 56, chunkLimit: 3 };
// @ts-expect-error a chunk limit is a number or null
export const whyBad: WhyShown['ability'] = { targetPx: 44, chunkLimit: 'all' };

// --- FlowEvent is a discriminated union -------------------------------------------------------
export function describe(e: FlowEvent): string {
  switch (e.type) {
    case 'StepEntered':
      return e.stepId;
    case 'FieldAnswered':
      return e.field;
    case 'ActionRequested':
      return e.idemKey;
    case 'ReceiptReceived':
      return String(e.receipts.length);
    case 'AlternativeChosen':
      return e.field;
    case 'ConciergeProposed':
      return e.stepId;
    case 'ModeChanged':
      return e.preset;
    case 'TurnAbandoned':
      return e.reason;
    case 'ReconcileResult':
      return e.outcome; // exhaustive: no default branch needed
  }
}
export const req: ActionRequested = {
  id: uuid,
  t: 0,
  type: 'ActionRequested',
  action: 'x',
  idemKey: 'k',
};
