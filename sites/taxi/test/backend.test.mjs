// The demo backend's rules: fares that add up, the pickup window and notice, quotes bound to their
// ride, booking, reconcile by quoteId, cancellation, and the passenger's details never kept.
import assert from "node:assert/strict";
import test from "node:test";
import { createTaxiBackend, TaxiError } from "../backend/taxi-backend.js";
import { memoryStore } from "../backend/stores.js";
import { loadSite } from "./load-site.js";

const data = loadSite();
// Taxi time is 12:00 on 2026-12-21 (06:30 UTC). The last bookable day is 60 days on: 2027-02-19.
const NOW = Date.parse("2026-12-21T06:30:00Z");
const at = (now = NOW) => ({ ...data, store: memoryStore(), clock: () => new Date(now) });
const make = (now) => createTaxiBackend(at(now));
const RIDE = { pickup: "airport", dropoff: "seabreeze", pickupDate: "2027-02-10", pickupTime: "14:30", passengers: 2 };
const DETAILS = { passengerName: "Asha Verma", passengerPhone: "+91 98765 43210" };
const code = (fn) => {
  try {
    fn();
  } catch (error) {
    assert.ok(error instanceof TaxiError, `expected a TaxiError, got ${error}`);
    return error.code;
  }
  return undefined;
};
const book = (b, ride = RIDE) => b.actions.book_ride({ quoteId: b.actions.get_ride_quote(ride).quoteId, ...ride }, DETAILS);

test("the fare is the base fare plus whole kilometres times the rate: airport to Seabreeze is 546 rupees", () => {
  const quote = make().actions.get_ride_quote(RIDE);
  assert.equal(quote.distanceKm, 18);
  assert.equal(quote.baseFare, 150);
  assert.equal(quote.perKm, 22);
  assert.equal(quote.distanceFare, 396);
  assert.equal(quote.total, 546);
  assert.equal(quote.total, quote.baseFare + quote.distanceFare);
  assert.equal(quote.currency, "INR");
  assert.match(quote.cancellationTerm, /1 hour/);
});

test("every pair of stops has a distance, in both directions, and a fare that adds up", () => {
  const b = make();
  const { places, distanceKm, baseFare, perKm } = data.taxi;
  let pairs = 0;
  for (const from of places) {
    for (const to of places) {
      if (from === to) continue;
      const q = b.actions.get_ride_quote({ ...RIDE, pickup: from, dropoff: to });
      assert.ok(Number.isInteger(q.distanceKm) && q.distanceKm > 0, `${from} to ${to}`);
      assert.equal(q.total, baseFare + q.distanceKm * perKm);
      assert.equal(q.total, b.actions.get_ride_quote({ ...RIDE, pickup: to, dropoff: from }).total, "the fare is the same both ways");
      pairs += 1;
    }
  }
  assert.equal(pairs, places.length * (places.length - 1));
  assert.equal(Object.keys(distanceKm).length, pairs / 2);
});

test("the service info gives today, the last bookable day and the places with their ids", () => {
  const info = make().actions.get_service_info({});
  assert.equal(info.today, "2026-12-21");
  assert.equal(info.bookableTo, "2027-02-19");
  assert.deepEqual(info.places.map((p) => p.id), data.taxi.places);
  assert.equal(info.baseFare, 150);
  assert.equal(info.perKm, 22);
});

test("the pickup must be 30 minutes away, a wheelchair-accessible vehicle 2 hours, and within 60 days", () => {
  const b = make();
  const on = (pickupTime, extra = {}) => ({ ...RIDE, pickupDate: "2026-12-21", pickupTime, ...extra });
  assert.equal(code(() => b.actions.get_ride_quote(on("12:29"))), "TOO_SOON");
  assert.equal(b.actions.get_ride_quote(on("12:30")).total, 546);
  assert.equal(code(() => b.actions.get_ride_quote(on("13:59", { stepFree: true }))), "TOO_SOON_STEP_FREE");
  const accessible = b.actions.get_ride_quote(on("14:00", { stepFree: true }));
  assert.equal(accessible.total, 546, "the accessible vehicle costs the same fare");
  assert.match(accessible.stepFreeNotice, /2 hours/);
  assert.equal(code(() => b.actions.get_ride_quote({ ...RIDE, pickupDate: "2026-12-20" })), "DATE_RANGE");
  assert.equal(code(() => b.actions.get_ride_quote({ ...RIDE, pickupDate: "2027-02-20" })), "DATE_RANGE");
  assert.equal(b.actions.get_ride_quote({ ...RIDE, pickupDate: "2027-02-19" }).total, 546);
});

test("a ride needs two different known stops and sane arguments", () => {
  const b = make();
  assert.equal(code(() => b.actions.get_ride_quote({ ...RIDE, dropoff: "airport" })), "SAME_PLACE");
  assert.equal(code(() => b.actions.get_ride_quote({ ...RIDE, pickup: "moon" })), "PLACE_UNKNOWN");
  assert.equal(code(() => b.actions.get_ride_quote({ ...RIDE, passengers: 5 })), "VALIDATION");
  assert.equal(code(() => b.actions.get_ride_quote({ ...RIDE, pickupTime: "25:00" })), "VALIDATION");
  assert.equal(code(() => b.actions.get_ride_quote({ ...RIDE, pickupDate: "2027-02-30" })), "VALIDATION");
  assert.equal(code(() => b.actions.get_ride_quote({ ...RIDE, extra: 1 })), "VALIDATION");
});

test("a quote is a stateless read: the same ride gives the same quoteId, in any backend, and nothing is held", () => {
  const one = make();
  const two = make();
  assert.equal(one.actions.get_ride_quote(RIDE).quoteId, two.actions.get_ride_quote(RIDE).quoteId);
  assert.match(one.actions.get_ride_quote(RIDE).quoteId, /^Q-[0-9A-F]{8}$/);
  assert.notEqual(one.actions.get_ride_quote(RIDE).quoteId, one.actions.get_ride_quote({ ...RIDE, passengers: 3 }).quoteId);
  assert.notEqual(one.actions.get_ride_quote(RIDE).quoteId, one.actions.get_ride_quote({ ...RIDE, stepFree: true }).quoteId);
  assert.deepEqual(one.actions.get_booking({ quoteId: one.actions.get_ride_quote(RIDE).quoteId }), { found: false });
});

test("booking confirms the ride at the quoted total, with booking ids from HT-3150", () => {
  const b = make();
  const first = book(b);
  assert.deepEqual(first, { bookingId: "HT-3150", total: 546, status: "confirmed" });
  assert.equal(book(b, { ...RIDE, pickupTime: "15:00" }).bookingId, "HT-3151");
});

test("a booking must carry the quoteId of exactly that ride", () => {
  const b = make();
  const other = b.actions.get_ride_quote({ ...RIDE, passengers: 3 }).quoteId;
  assert.equal(code(() => b.actions.book_ride({ quoteId: other, ...RIDE }, DETAILS)), "QUOTE_CHANGED");
  assert.equal(code(() => b.actions.book_ride({ quoteId: "Q-00000000", ...RIDE }, DETAILS)), "QUOTE_CHANGED");
  assert.equal(code(() => b.actions.book_ride({ quoteId: "nonsense", ...RIDE }, DETAILS)), "QUOTE_CHANGED");
});

test("a quote books once: asking again is refused, and reading by quoteId reconciles the first booking", () => {
  const b = make();
  const quoteId = b.actions.get_ride_quote(RIDE).quoteId;
  const booked = b.actions.book_ride({ quoteId, ...RIDE }, DETAILS);
  assert.equal(code(() => b.actions.book_ride({ quoteId, ...RIDE }, DETAILS)), "QUOTE_USED");
  const found = b.actions.get_booking({ quoteId });
  assert.equal(found.found, true);
  assert.equal(found.bookingId, booked.bookingId);
  assert.equal(found.total, 546);
  assert.equal(found.status, "confirmed");
  assert.equal(b.actions.get_booking({ bookingId: booked.bookingId }).bookingId, booked.bookingId);
  assert.deepEqual(b.actions.get_booking({ bookingId: "HT-9999" }), { found: false });
  assert.equal(code(() => b.actions.get_booking({})), "VALIDATION");
  assert.equal(code(() => b.actions.get_booking({ bookingId: booked.bookingId, quoteId })), "VALIDATION");
});

test("the passenger's name and phone are checked, never stored, never returned", () => {
  const store = memoryStore();
  const b = createTaxiBackend({ ...data, store, clock: () => new Date(NOW) });
  const quoteId = b.actions.get_ride_quote(RIDE).quoteId;
  for (const bad of [{}, { passengerName: "", passengerPhone: DETAILS.passengerPhone }, { passengerName: "A", passengerPhone: "12" }, { passengerName: "A", passengerPhone: "call me" }]) {
    assert.equal(code(() => b.actions.book_ride({ quoteId, ...RIDE }, bad)), "DETAILS_INVALID");
  }
  assert.equal(store.load(), null, "a refused booking changes nothing");
  const result = b.actions.book_ride({ quoteId, ...RIDE }, DETAILS);
  const kept = JSON.stringify(store.load());
  const everything = kept + JSON.stringify(result) + JSON.stringify(b.actions.get_booking({ bookingId: result.bookingId }));
  for (const secret of ["Asha", "Verma", "98765", "43210"]) assert.ok(!everything.includes(secret), `${secret} was kept or returned`);
  // Not in an error either: the error names the field, never the value.
  try {
    b.actions.book_ride({ quoteId, ...RIDE }, { passengerName: "Secret Name", passengerPhone: "12" });
    assert.fail("expected an error");
  } catch (error) {
    assert.ok(!`${error.message} ${error.field} ${error.rule}`.includes("Secret"), "the error repeats the name");
  }
});

test("a booking can be cancelled free until an hour before pickup, and the same ride can then be booked again", () => {
  const b = make();
  const booked = book(b);
  const info = b.actions.get_booking({ bookingId: booked.bookingId });
  assert.equal(info.canCancel, true);
  assert.equal(info.freeCancelUntil, "2027-02-10T13:30");
  assert.deepEqual(b.actions.cancel_booking({ bookingId: booked.bookingId }), { bookingId: booked.bookingId, status: "cancelled" });
  assert.equal(b.actions.get_booking({ bookingId: booked.bookingId }).status, "cancelled");
  assert.equal(b.actions.get_booking({ bookingId: booked.bookingId }).canCancel, false);
  assert.equal(code(() => b.actions.cancel_booking({ bookingId: booked.bookingId })), "ALREADY_CANCELLED");
  assert.equal(code(() => b.actions.cancel_booking({ bookingId: "HT-9999" })), "BOOKING_UNKNOWN");
  assert.equal(book(b).bookingId, "HT-3151", "the ride can be booked again, with a new reference");
});

test("cancelling is refused once less than an hour remains", () => {
  const store = memoryStore();
  const early = createTaxiBackend({ ...data, store, clock: () => new Date(NOW) });
  const ride = { ...RIDE, pickupDate: "2026-12-21", pickupTime: "14:00" };
  const booked = early.actions.book_ride({ quoteId: early.actions.get_ride_quote(ride).quoteId, ...ride }, DETAILS);
  const later = (minutes) => createTaxiBackend({ ...data, store, clock: () => new Date(NOW + minutes * 60_000) });
  assert.equal(later(60).actions.get_booking({ bookingId: booked.bookingId }).canCancel, true, "13:00 is the last free minute");
  assert.equal(code(() => later(61).actions.cancel_booking({ bookingId: booked.bookingId })), "CANCEL_TOO_LATE");
  assert.equal(later(61).actions.get_booking({ bookingId: booked.bookingId }).canCancel, false);
  assert.equal(later(60).actions.cancel_booking({ bookingId: booked.bookingId }).status, "cancelled");
});

test("preview throws the refusal an action would, and changes nothing", () => {
  const store = memoryStore();
  const b = createTaxiBackend({ ...data, store, clock: () => new Date(NOW) });
  const quoteId = b.actions.get_ride_quote(RIDE).quoteId;
  const facts = b.helpers.preview("book_ride", { quoteId, ...RIDE });
  assert.equal(facts.total, 546);
  assert.equal(store.load(), null);
  assert.equal(code(() => b.helpers.preview("book_ride", { quoteId: "Q-00000000", ...RIDE })), "QUOTE_CHANGED");
  assert.equal(code(() => b.helpers.preview("cancel_booking", { bookingId: "HT-3150" })), "BOOKING_UNKNOWN");
});
