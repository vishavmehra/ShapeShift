// Fixtures for the non-form screens (G1): the hotel book_room review (D-39 reviewDetails), an info
// step, a result step, and the plan context that runs invariants I1-I8 over what the solver wrote.
// Test-only. Copy text is plain English here because tests never reach a real copy table.
import { D34_ROUTE } from '../../src/compile/invariants/commitment';
import type { PlanContext } from '../../src/compile/check-plan';
import type { CopyMap } from '../../src/compile/plan-walk';
import { buildValidators } from '../../src/compile/validators-build';
import { catalogViewFromSchema } from '../../src/layout/catalog-view';
import type { ButtonSpec, HoldSpec, InfoSpec, ReviewSpec } from '../../src/layout/spec';
import type { BindingPath, CopyEntry, FlowStep, ReviewGroup, ReviewLine, ScreenPlan } from '../../src/types';
import { actionMap, contract, copyOf, key } from '../compile/fixtures';
import { realCatalog, schemaSet } from '../compile/schemas';

/** The live catalog.schema.json: the solver's only source of "which components exist". */
export const LIVE_CATALOG = catalogViewFromSchema(realCatalog());
export const liveValidators = buildValidators({ ...schemaSet, catalog: realCatalog() });

const path = (p: string): BindingPath => p as BindingPath;
const price = { type: 'integer', minimum: 0, 'x-ss-kind': 'price' } as const;
const str = { type: 'string' } as const;

export const ACTIONS = actionMap(
  contract('get_quote', 'read', { type: 'object', properties: {} }, {
    type: 'object',
    properties: {
      room: str,
      checkIn: str,
      nights: { type: 'integer' },
      guests: { type: 'integer' },
      roomCost: price,
      cleaningFee: price,
      total: price,
      cancellationTerm: str,
    },
  }),
  contract('get_room_details', 'read', { type: 'object', properties: {} }, {
    type: 'object',
    properties: { name: str, breakfast: str, accessibility: { type: 'array', items: str } },
  }),
  contract('book_room', 'irreversible', { type: 'object', properties: {} }, {
    type: 'object',
    properties: { bookingId: str },
  }),
  contract('hold_room', 'write', { type: 'object', properties: { guestNote: str, room: str } }, {
    type: 'object',
    properties: { holdId: str, expiresAt: str },
  }),
  contract('extend_hold', 'write', { type: 'object', properties: {} }, { type: 'object', properties: { expiresAt: str } }),
  contract('search_rooms', 'read', { type: 'object', properties: {} }, {
    type: 'object',
    properties: { rooms: { type: 'array', items: { type: 'object', properties: { id: str, name: str } } } },
  }),
);

const REVIEW_TERMS = ['room', 'checkIn', 'nights', 'guests', 'roomCost', 'cleaningFee', 'total', 'cancellation'] as const;
/** D-39: book_room.reviewDetails, in order. */
export const REVIEW_DETAILS: readonly string[] = REVIEW_TERMS;

const entries: Record<string, CopyEntry> = {
  'step.review.title': { text: 'Check your booking' },
  'step.details.title': { text: 'About this room' },
  'step.result.title': { text: 'Booking confirmed' },
  'step.guest.title': { text: 'Anything we should know' },
  'step.details.name': { text: 'Room ⟦N1⟧', params: ['name'] },
  'step.details.more': { text: '⟦N1⟧ more details', params: ['count'] },
  'step.result.body': { text: 'Your booking number is ⟦N1⟧', params: ['bookingId'] },
  'field.guestNote.label': { text: 'Note for the hotel' },
  'step.room.more': { text: '⟦N1⟧ more rooms', params: ['count'] },
  'step.room.card.price': { text: 'Per night' },
  'field.room.label': { text: 'Room' },
  'action.book.label': { text: 'Book this room', boundTo: 'book_room' },
  'action.next.label': { text: 'Next', boundTo: 'next' },
  'action.continue.label': { text: 'Continue', boundTo: 'continue' },
  'action.back.label': { text: 'Back', boundTo: 'back' },
  'action.cancel.label': { text: 'Cancel', boundTo: 'cancel' },
  'action.choose.label': { text: 'Choose', boundTo: 'choose' },
  'hold.until': { text: 'Your room is held until ⟦D1⟧. Choose More time if you need longer.', params: ['expiresAt'] },
  'hold.more': { text: 'More time', boundTo: 'extend' },
  'hold.more.direct': { text: 'More time', boundTo: 'extend_hold' },
  'review.change.stay': { text: 'Change stay details', boundTo: 'change' },
  'review.change.price': { text: 'Change price options', boundTo: 'change' },
};
for (const t of REVIEW_TERMS) entries[`review.term.${t}`] = { text: t };
export const COPY: CopyMap = copyOf(entries);

const TARGETS = new Map([
  ['guestNote', { action: 'hold_room', arg: 'guestNote' }],
  ['room', { action: 'hold_room', arg: 'room' }],
]);

export const INTENTS = new Set(['next', 'continue', 'back', 'cancel', 'change', 'choose', 'extend']);

export const BUTTON = {
  book: { label: key('action.book.label'), action: path('$flow.book_room') },
  next: { label: key('action.next.label'), action: path('$flow.next') },
  continue: { label: key('action.continue.label'), action: path('$flow.continue') },
  back: { label: key('action.back.label'), action: path('$flow.back') },
  cancel: { label: key('action.cancel.label'), action: path('$flow.cancel') },
} as const satisfies Record<string, ButtonSpec>;

const line = (leaf: (typeof REVIEW_TERMS)[number], kind?: ReviewLine['kind']): ReviewLine => ({
  term: key(`review.term.${leaf}`),
  value: path(`$data.get_quote.${leaf === 'cancellation' ? 'cancellationTerm' : leaf}`),
  ...(kind === undefined ? {} : { kind }),
});

/** The book_room review, grouped as a visitor reads it: the stay, what it costs, the rules. */
export const HOTEL_GROUPS: readonly ReviewGroup[] = [
  {
    id: 'stay',
    lines: [line('room'), line('checkIn'), line('nights'), line('guests')],
    change: { label: key('review.change.stay'), action: path('$flow.change') },
  },
  {
    id: 'price',
    lines: [line('roomCost', 'price'), line('cleaningFee', 'price'), line('total', 'total')],
    change: { label: key('review.change.price'), action: path('$flow.change') },
  },
  { id: 'policy', lines: [line('cancellation')] },
];

export const reviewSpec = (over: Partial<ReviewSpec> = {}): ReviewSpec => ({
  kind: 'review',
  step: 'review',
  title: key('step.review.title'),
  groups: HOTEL_GROUPS,
  submit: BUTTON.book,
  advance: BUTTON.next,
  secondary: [BUTTON.back, BUTTON.cancel],
  ...over,
});

/** The info step without long text: nothing goes under More details. */
export const infoPlain = (over: Partial<InfoSpec> = {}): InfoSpec => ({
  kind: 'info',
  step: 'room_details',
  title: key('step.details.title'),
  blocks: [
    { text: key('step.details.name'), params: { N1: path('$data.get_room_details.name') } },
    { text: path('$data.get_room_details.breakfast') },
  ],
  submit: BUTTON.continue,
  secondary: [BUTTON.back],
  ...over,
});

export const infoSpec = (over: Partial<InfoSpec> = {}): InfoSpec => ({
  ...infoPlain(),
  details: { text: key('step.details.more'), fields: ['get_room_details.accessibility'] },
  ...over,
});

export const resultSpec = (): InfoSpec => ({
  kind: 'info',
  step: 'result',
  title: key('step.result.title'),
  blocks: [{ text: key('step.result.body'), params: { N1: path('$data.book_room.bookingId') } }],
});

export const STEPS = {
  review: { id: 'review', kind: 'review', for: 'book_room', next: 'commit' },
  info: { id: 'room_details', kind: 'info', data_from: 'get_room_details', next: 'hold' },
  result: { id: 'result', kind: 'result' },
  collect: { id: 'guest_details', kind: 'collect', fields: [{ name: 'guestNote', action: 'hold_room', arg: 'guestNote' }], next: 'review' },
} as const satisfies Record<string, FlowStep>;

/** What compile needs to judge one step's plans (`pages` = every page of that step). */
export function ctxFor(step: FlowStep, pages: readonly ScreenPlan[], over: Partial<PlanContext> = {}): PlanContext {
  return {
    catalog: LIVE_CATALOG.components,
    bindings: { actions: ACTIONS, intents: INTENTS, targets: TARGETS },
    commitment: { step, routeOf: D34_ROUTE },
    copy: COPY,
    pages,
    originalFields: [],
    ...over,
  };
}

export const REVIEW_CONTEXT = {
  reviewDetails: REVIEW_DETAILS,
  priceFields: ['roomCost', 'cleaningFee', 'total'],
  aliases: { cancellation: 'cancellationTerm' },
} as const;

/** A hold is live: the status says until when, and "More time" is the `extend` intent. */
export const HOLD: HoldSpec = {
  status: { text: key('hold.until'), params: { D1: path('$data.hold_room.expiresAt') } },
  more: { label: key('hold.more'), action: path('$flow.extend') },
};

/** The same, bound straight to the registered write (the compiler then needs `alsoOwned`). */
export const HOLD_DIRECT: HoldSpec = { ...HOLD, more: { label: key('hold.more.direct'), action: path('$flow.extend_hold') } };
