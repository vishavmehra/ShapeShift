// Compile-time contract tests. `tsc -p packages/core --noEmit` is the runner: an unused
// `@ts-expect-error` is itself an error, so each negative case below is proven.
import type {
  ActionRequested,
  CopyKey,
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
  v: 1,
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
