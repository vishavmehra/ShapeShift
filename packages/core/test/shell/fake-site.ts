// Site mode over the hotel's real FlowGraph, contracts, spec and copy, on the fake engine (the real
// runtime is proven in tests/e2e). Two stand-ins only: the engine's actions (fakes below) and the
// Surface (the DOM render, audit and commit are proven in tests/e2e). Everything else is shipped code.
import { readFileSync } from 'node:fs';
import { contracts as hotelContracts } from '../../../../sites/hotel/backend/contracts.js';
import en from '../../src/copy/en.json';
import { priceFieldsOf } from '../../src/compile/schema-path';
import Ajv2020 from 'ajv/dist/2020';
import type { GraphValidator } from '../../src/flow/load';
import type { SpecValidator } from '../../src/flow/site-spec';
import flowSchema from '../../schemas/flow-graph.schema.json';
import specSchema from '../../schemas/site-spec.schema.json';
import type { ReviewBasis } from '../../src/shell/screens';
import { bootSite, type SiteBoot, type SiteOptions } from '../../src/shell/boot-site';
import type { Mode } from '../../src/shell/modes';
import type { ScreenIO, Surface } from '../../src/shell/surface';
import type { ActionContract, CopyTableFile, Glossary, SafeText, ScreenPlan, StepId } from '../../src/types';
import type { SiteMode } from '../../src/shell/site-mode';
import { hotelActions, hotelJson } from '../flow/hotel';
import { FakeHost } from '../ports/fake-dialog';
import { FakeEngine, FakeTrace, asEngine } from '../ports/fake-engine';
import { realCatalog } from '../compile/schemas';
import { liveValidators } from '../layout/screen-fixtures';

// The browser gets these two precompiled; the tests compile the same schemas at run time.
const graphValidator = new Ajv2020({ strict: true, allErrors: true, discriminator: true }).compile(flowSchema) as GraphValidator;
const specValidator = new Ajv2020({ strict: true, allErrors: true }).compile(specSchema) as SpecValidator;

const hotelFile = (rel: string): Record<string, unknown> =>
  JSON.parse(readFileSync(new URL(`../../../../sites/hotel/${rel}`, import.meta.url), 'utf8')) as Record<string, unknown>;

export const hotelCopyFile = { ...en, ...hotelFile('copy/en.json') } as unknown as CopyTableFile;
/** The hotel's own spec file (D-69), as parsed. */
export const specFile = hotelFile('shapeshift-spec.json') as unknown as {
  review: { review: { id: string; step?: string; lines: { term: string; value: string; kind?: string }[] }[] };
} & Record<string, unknown>;
export const contracts: readonly ActionContract[] = hotelActions;
export const realContracts = contracts;
export const glossary = hotelFile('glossary.json') as unknown as Glossary;

export const STAY = { checkIn: '2027-02-01', nights: 2, guests: 2 } as const;
export const GUEST = { guestName: 'Asha Rao', guestEmail: 'asha@example.com' } as const;

/**
 * What invariant I8 judges the hotel review against: contracts.js `reviewDetails` (D-39), their data
 * fields (the spec binds room to the details' name and cancellation to cancellationTerm), and the
 * quote's prices (D-89).
 */
const bookDetails = (hotelContracts as unknown as Record<string, { reviewDetails?: string[] }>)['book_room']?.reviewDetails;
if (!bookDetails) throw new Error('book_room has no reviewDetails in contracts.js');
export const reviewBasis: ReviewBasis = {
  reviewDetails: bookDetails,
  aliases: { room: 'name', cancellation: 'cancellationTerm' },
  priceFields: priceFieldsOf(contracts.find((c) => c.name === 'quote_stay')?.outputSchema as never),
};

/**
 * KNOWN GAP (flow/form-spec.ts row, layout/nodes.ts; see 'the hotel as it ships' in booking.test.ts): the lean
 * list row shows only the room's name, so the real search_rooms contract cannot pass I6 in lean mode.
 * Lean runs here with rooms that carry an id and a name only. The other modes use the real contract.
 */
function leanContracts(): readonly ActionContract[] {
  const copy = JSON.parse(JSON.stringify(contracts)) as ActionContract[];
  const search = copy.find((c) => c.name === 'search_rooms');
  const items = (search?.outputSchema as { properties: { rooms: { items: { properties: Record<string, unknown>; required: string[] } } } }).properties.rooms.items;
  items.properties = { id: items.properties['id'], name: items.properties['name'] };
  items.required = ['id', 'name'];
  return copy;
}

/** A DOM-free render root: attributes and custom properties land in maps. */
export class FakeSurface implements Surface {
  readonly attrs = new Map<string, string>();
  readonly styles = new Map<string, string>();
  readonly shown: { plan: ScreenPlan; io: ScreenIO }[] = [];
  readonly statuses: (SafeText | null)[] = [];
  readonly root = {
    setAttribute: (n: string, v: string) => void this.attrs.set(n, v),
    removeAttribute: (n: string) => void this.attrs.delete(n),
    style: { setProperty: (n: string, v: string) => void this.styles.set(n, v) },
  };
  show(plan: ScreenPlan, io: ScreenIO): Promise<void> {
    this.shown.push({ plan, io });
    return Promise.resolve();
  }
  status(text: SafeText | null): void {
    this.statuses.push(text);
  }
  originals = 0;
  showOriginal(): void {
    this.originals += 1;
  }
  get last(): { plan: ScreenPlan; io: ScreenIO } {
    const s = this.shown.at(-1);
    if (!s) throw new Error('nothing shown yet');
    return s;
  }
  get status_(): SafeText | null {
    return this.statuses.at(-1) ?? null;
  }
}

type Run = (args: Record<string, unknown>, ctx: { slyData: Record<string, unknown> }) => unknown;
export interface SiteBehaviour {
  readonly search?: Run;
  readonly book?: Run;
  readonly findBooking?: Run;
  readonly hold?: Run;
  readonly release?: Run;
}

export const ROOMS = [
  { id: 'garden', name: 'Garden room', pricePerNight: 2700, maxGuests: 2 },
  { id: 'lake', name: 'Lake room', pricePerNight: 3600, maxGuests: 3 },
];

export function registerHotel(engine: FakeEngine, b: SiteBehaviour = {}): void {
  const reply: Record<string, Run> = {
    search_rooms: b.search ?? (() => ({ count: ROOMS.length, rooms: ROOMS })),
    get_policies: () => ({ checkInFrom: '14:00', checkOutBy: '11:00', taxesIncluded: true, today: '2027-01-01', bookableFrom: '2027-01-02', bookableTo: '2027-06-30' }),
    get_room_details: () => ({ id: 'garden', name: 'Garden room', floor: 0, stepFree: true, shower: 'roll-in', breakfast: 'included', cancellationTerm: 'free until 2 days before', cleaningFee: 300, accessibility: [] }),
    hold_room: b.hold ?? (() => ({ holdId: 'H-1', expiresAt: '2027-01-01T10:15:00Z' })),
    release_hold: b.release ?? (() => ({ ok: true })),
    // The quote is worked out here, as the site does (D-89), from the room, the nights and the fee.
    quote_stay: (a) => {
      const night = ROOMS.find((r) => r.id === a['room'])?.pricePerNight ?? 0;
      const roomCost = night * Number(a['nights']);
      return { roomCost, cleaningFee: 300, total: roomCost + 300, currency: 'INR', nights: a['nights'], checkIn: a['checkIn'], guests: a['guests'] };
    },
    extend_hold: () => ({ expiresAt: '2027-01-01T10:30:00Z' }),
    book_room: b.book ?? (() => ({ bookingId: 'SB-1234', total: 5700, status: 'confirmed' })),
    find_booking: b.findBooking ?? (() => ({ found: true, bookingId: 'SB-1234' })),
  };
  for (const c of hotelActions) {
    const run = reply[c.name];
    if (!run) throw new Error(`no fake for ${c.name}`);
    engine.register({ name: c.name, effect: c.effect, ...(c.slyData ? { slyData: { reads: [...c.slyData.reads], writes: [] } } : {}), execute: run });
  }
}

export interface TestSite {
  readonly engine: FakeEngine;
  readonly trace: FakeTrace;
  readonly surface: FakeSurface;
  readonly host: FakeHost;
  readonly boot: Extract<SiteBoot, { ok: true }>;
  readonly site: SiteMode;
  readonly failures: unknown[];
  /** Tap on the last screen shown, then wait until the shell is quiet. */
  tap(action: string, values?: Record<string, string | number>, arg?: string): Promise<boolean>;
  /** The last screen's step id and the number of dialogs shown. */
  at(): StepId;
}

export function siteOptions(surface: Surface, host: FakeHost, over: Partial<SiteOptions> = {}): SiteOptions {
  return {
    flows: hotelJson,
    validateGraph: graphValidator,
    contracts,
    spec: specFile,
    validateSpec: specValidator,
    copyFile: hotelCopyFile,
    glossary,
    catalogSchema: realCatalog(),
    validatePlan: liveValidators.plan,
    review: (action) => (action === 'book_room' ? reviewBasis : undefined),
    viewportHeightPx: () => 800,
    surface,
    dialogHost: () => host,
    reviewDetails: () => ({}),
    ...over,
  };
}

export async function makeSite(over: { mode?: Mode; behaviour?: SiteBehaviour; options?: Partial<SiteOptions> } = {}): Promise<TestSite> {
  const gap = (over.mode ?? 'lean') === 'lean' && over.options?.contracts === undefined ? { contracts: leanContracts() } : {};
  const engine = new FakeEngine();
  // R2: a tap never reaches a model. Any call is recorded and throws, which fails the flow.
  engine.streamTurn = (text: string) => {
    engine.streamCalls.push({ text, options: undefined });
    throw new Error('model called on a tap path');
  };
  registerHotel(engine, over.behaviour);
  const trace = new FakeTrace();
  const surface = new FakeSurface();
  const host = new FakeHost();
  const failures: unknown[] = [];
  const booted = bootSite(
    { engine: asEngine(engine), trace },
    siteOptions(surface, host, { ...(over.mode ? { mode: over.mode } : {}), onFailOpen: (e) => failures.push(e), ...gap, ...over.options }),
  );
  if (!booted.ok) throw new Error(`bootSite failed: ${booted.errors.map((e) => e.detail).join('; ')}`);
  await booted.site.idle();
  const t: TestSite = {
    engine,
    trace,
    surface,
    host,
    boot: booted,
    site: booted.site,
    failures,
    async tap(action, values, arg) {
      const ok = await surface.last.io.onTap({ action, ...(values ? { values } : {}), ...(arg !== undefined ? { arg } : {}) });
      await booted.site.idle();
      return ok;
    },
    at: () => booted.site.store.state().step,
  };
  return t;
}

/** dates, nights, guests, the room, the hold: the visitor is at the guest details. */
export async function toGuest(t: TestSite): Promise<void> {
  await t.tap('$flow.continue', { checkIn: STAY.checkIn });
  await t.tap('$flow.continue', { nights: STAY.nights });
  await t.tap('$flow.continue', { guests: STAY.guests });
  await t.tap('$flow.choose', { room: 'garden' });
  await t.tap('$flow.continue');
}

/** ...and the guest details given on one page: the visitor is at the review. */
export async function toReview(t: TestSite): Promise<void> {
  await toGuest(t);
  await t.tap('$flow.continue', { ...GUEST });
}

/** The field names a plan binds, in order. */
export const fieldsOf = (plan: ScreenPlan): string[] =>
  plan.nodes.flatMap((n) => (n.bind?.field === undefined ? [] : [n.bind.field]));

/** One real macrotask: lets crypto.subtle and the like finish while fake timers are on. */
export const macrotask = (): Promise<void> =>
  new Promise((resolve) => (globalThis as unknown as { setImmediate: (f: () => void) => void }).setImmediate(resolve));
