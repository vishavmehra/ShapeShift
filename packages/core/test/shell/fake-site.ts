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
/** The hotel's copy as a site without the lean room page has it (no `step.room.title.hold`): lean keeps the room's details screen and its hold button. */
export const noStayCopy = Object.fromEntries(Object.entries(hotelCopyFile).filter(([k]) => k !== 'step.room.title.hold')) as unknown as CopyTableFile;
/** The hotel's own spec file (D-69), as parsed. */
export const specFile = hotelFile('shapeshift-spec.json') as unknown as {
  review: { review: { id: string; step?: string; lines: { term: string; value: string; kind?: string }[] }[] };
} & Record<string, unknown>;
/**
 * The same spec without its teach-back entry: the fixtures' default, so a one-step booking goes straight from Book to the runtime's dialog. The question is covered
 * where it is the subject (teachback-run.test.ts brings `teachBack` itself, and asks with the hotel's own `specFile`).
 */
export const specNoTeach = Object.fromEntries(Object.entries(specFile).filter(([k]) => k !== 'teachBack')) as typeof specFile;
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

/** A DOM-free render root: attributes and custom properties land in maps. */
export class FakeSurface implements Surface {
  readonly attrs = new Map<string, string>();
  readonly styles = new Map<string, string>();
  /** `roomName` is what the room read had put in the DataStore when the screen was drawn (undefined: none yet). */
  readonly shown: { plan: ScreenPlan; io: ScreenIO; roomName: unknown }[] = [];
  readonly statuses: (SafeText | null)[] = [];
  /** What the assertive region was told, in order (null clears it). */
  readonly alerts: (SafeText | null)[] = [];
  readonly root = {
    setAttribute: (n: string, v: string) => void this.attrs.set(n, v),
    removeAttribute: (n: string) => void this.attrs.delete(n),
    style: { setProperty: (n: string, v: string) => void this.styles.set(n, v) },
  };
  /** The page's own root element (<html>), where the real surface also receives the mode's look (T-721). */
  readonly pageAttrs = new Map<string, string>();
  readonly pageStyles = new Map<string, string>();
  readonly page = {
    setAttribute: (n: string, v: string) => void this.pageAttrs.set(n, v),
    removeAttribute: (n: string) => void this.pageAttrs.delete(n),
    style: { setProperty: (n: string, v: string) => void this.pageStyles.set(n, v), removeProperty: (n: string) => this.pageStyles.delete(n) },
  };
  show(plan: ScreenPlan, io: ScreenIO): Promise<void> {
    this.shown.push({ plan, io, roomName: io.data.at('get_room_details.name') });
    io.committed?.({ plan, source: { lines: () => [] } }); // a real surface says so once the screen is on show
    return Promise.resolve();
  }
  status(text: SafeText | null): void {
    this.statuses.push(text);
  }
  alert(text: SafeText | null): void {
    this.alerts.push(text);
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
  readonly details?: Run;
  readonly quote?: Run;
}

export const ROOMS = [
  { id: 'garden', name: 'Garden room', pricePerNight: 2700, maxGuests: 2 },
  { id: 'lake', name: 'Lake room', pricePerNight: 3600, maxGuests: 3 },
];
/** The lean list reads each listed room's details before it is drawn (room-details.ts): one read per room, ahead of the chosen room's own. */
export const LISTED = ROOMS.map(() => 'get_room_details');

export function registerHotel(engine: FakeEngine, b: SiteBehaviour = {}): void {
  const reply: Record<string, Run> = {
    search_rooms: b.search ?? (() => ({ count: ROOMS.length, rooms: ROOMS })),
    get_policies: () => ({ checkInFrom: '14:00', checkOutBy: '11:00', taxesIncluded: true, today: '2027-01-01', bookableFrom: '2027-01-02', bookableTo: '2027-06-30' }),
    get_room_details: b.details ?? (() => ({ id: 'garden', name: 'Garden room', floor: 0, stepFree: true, shower: 'roll-in', breakfast: 'included', cancellationTerm: 'free until 2 days before', cleaningFee: 300, accessibility: [] })),
    hold_room: b.hold ?? (() => ({ holdId: 'H-1', expiresAt: '2027-01-01T10:15:00Z' })),
    release_hold: b.release ?? (() => ({ ok: true })),
    // The quote is worked out here, as the site does (D-89), from the room, the nights and the fee.
    quote_stay: b.quote ?? ((a) => {
      const night = ROOMS.find((r) => r.id === a['room'])?.pricePerNight ?? 0;
      const roomCost = night * Number(a['nights']);
      return { roomCost, cleaningFee: 300, total: roomCost + 300, currency: 'INR', nights: a['nights'], checkIn: a['checkIn'], guests: a['guests'] };
    }),
    extend_hold: () => ({ expiresAt: '2027-01-01T10:30:00Z' }),
    book_room: b.book ?? (() => ({ bookingId: 'SB-1234', total: 5700, status: 'confirmed' })),
    find_booking: b.findBooking ?? (() => ({ found: true, bookingId: 'SB-1234', total: 5700, status: 'confirmed' })),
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
    spec: specNoTeach,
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

export async function makeSite(over: { mode?: Mode; behaviour?: SiteBehaviour; options?: Partial<SiteOptions>; engine?: FakeEngine } = {}): Promise<TestSite> {
  const engine = over.engine ?? new FakeEngine();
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
    siteOptions(surface, host, { ...(over.mode ? { mode: over.mode } : {}), onFailOpen: (e) => failures.push(e), ...over.options }),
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

/**
 * Arrival, nights and guests. Lean asks all three on one screen (D-156), large-simple the arrival with the nights and then
 * the guests (design-doc §28), one-step a question a screen: whatever fields the screen shown holds are sent with Continue.
 */
export async function enterStay(t: TestSite, stay: { checkIn: string; nights: number | string; guests: number | string } = STAY): Promise<void> {
  for (let i = 0; i < 3 && ['dates', 'nights', 'guests'].includes(t.at()); i++) {
    const asked = fieldsOf(t.surface.last.plan);
    await t.tap('$flow.continue', Object.fromEntries(asked.map((f) => [f, stay[f as keyof typeof stay]])));
  }
}

/** The actions the buttons of a plan fire. */
export const buttonsOf = (plan: ScreenPlan): string[] => plan.nodes.flatMap((n) => (n.c === 'ss-button' && n.bind?.action !== undefined ? [n.bind.action] : []));

/**
 * dates, nights, guests, the room, the hold: the visitor is at the guest details. Lean holds from the list of rooms
 * (the room page, D-156); large-simple holds with the button of the room's details (D-125); one-step asks the hold alone
 * on the screen after the details (design-doc §28).
 */
export async function toGuest(t: TestSite): Promise<void> {
  await enterStay(t);
  if (buttonsOf(t.surface.last.plan).includes('$flow.hold_room')) return void (await t.tap('$flow.hold_room', { room: 'garden' }));
  await t.tap('$flow.choose', { room: 'garden' });
  if (!buttonsOf(t.surface.last.plan).includes('$flow.hold_room')) await t.tap('$flow.continue'); // one-step: on to the screen that asks for the hold
  await t.tap('$flow.hold_room');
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
