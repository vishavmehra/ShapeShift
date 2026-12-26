import { test } from "node:test";
import assert from "node:assert/strict";
import { createHotelBackend, HotelError } from "../backend/hotel-backend.js";
import { memoryStore } from "../backend/stores.js";
import { check } from "../backend/schema.js";
import { contracts } from "../backend/contracts.js";
import { loadSite } from "./load-site.js";

// Hotel time: 12:00 on 2026-12-21 (06:30 UTC). Bookable check-in: 2026-12-22 to 2027-06-19.
const START = Date.parse("2026-12-21T06:30:00Z");

function setup() {
  let now = START;
  const store = memoryStore();
  const backend = createHotelBackend({ ...loadSite(), store, clock: () => new Date(now) });
  return { ...backend, store, advance: (ms) => (now += ms) };
}
const stay = { room: "garden", checkIn: "2027-02-10", nights: 2, guests: 2 };
const sly = { guestName: "Asha Verma", guestEmail: "asha@example.com" };
const throwsCode = (fn, code, field) =>
  assert.throws(fn, (e) => e instanceof HotelError && e.code === code && (field === undefined || e.field === field));

test("review details per write and irreversible action (api-contracts 10C, I8, D-39, D-42)", () => {
  const details = (name) => contracts[name].reviewDetails;
  assert.deepEqual(details("hold_room"), ["room", "checkIn", "nights", "guests", "holdMinutes"]);
  assert.deepEqual(details("release_hold"), ["room", "holdId"]);
  assert.deepEqual(details("extend_hold"), ["room", "holdId", "extraMinutes"]);
  // book_room shows every fee, so the cleaning fee is never hidden.
  assert.deepEqual(details("book_room"), [
    "room", "checkIn", "nights", "guests", "roomCost", "cleaningFee", "total", "cancellation", "guestName", "guestEmail",
  ]);
  // The guest's name and email are reviewed (WCAG 3.3.4, D-111) and read from the vault: exactly the slyReads.
  assert.deepEqual(details("book_room").slice(-2), contracts.book_room.slyReads);
  // Reads are never confirmed, so they have no review details.
  for (const name of ["search_rooms", "get_room_details", "get_policies", "quote_stay", "find_booking"]) {
    assert.equal(details(name), undefined);
  }
  // Every label comes from the copy table.
  const { copy } = loadSite();
  for (const name of ["hold_room", "release_hold", "extend_hold", "book_room"]) {
    for (const field of details(name)) assert.ok(`assistant.label.${field}` in copy, `missing label for ${field}`);
  }
});

test("data contracts carry a version and no null date (CLAUDE 4.6)", () => {
  const { glossary, copy } = loadSite();
  assert.equal(glossary.version, 1);
  assert.equal(copy.meta.version, 1);
  assert.ok(!("reviewedOn" in copy.meta), "reviewedOn is left out until a review date exists");
});

test("effect levels are honest (api-contracts 10C)", () => {
  const effects = Object.fromEntries(Object.entries(contracts).map(([k, v]) => [k, v.effect]));
  assert.deepEqual(effects, {
    search_rooms: "read",
    get_room_details: "read",
    get_policies: "read",
    quote_stay: "read",
    hold_room: "write",
    release_hold: "write",
    extend_hold: "write",
    book_room: "irreversible",
    find_booking: "read",
  });
  assert.deepEqual(contracts.book_room.slyReads, ["guestName", "guestEmail"]);
});

test("price fields carry x-ss-kind price (I8)", () => {
  const rooms = contracts.search_rooms.outputSchema.properties.rooms.items.properties;
  assert.equal(rooms.pricePerNight["x-ss-kind"], "price");
  assert.equal(contracts.get_room_details.outputSchema.properties.cleaningFee["x-ss-kind"], "price");
  assert.equal(contracts.book_room.outputSchema.properties.total["x-ss-kind"], "price");
  for (const name of ["roomCost", "cleaningFee", "total"]) assert.equal(contracts.quote_stay.outputSchema.properties[name]["x-ss-kind"], "price", name);
});

test("search_rooms returns exactly {count, rooms:[{id,name,pricePerNight,maxGuests}], nearestDates}", () => {
  const { actions } = setup();
  const out = actions.search_rooms({ checkIn: "2027-02-10", nights: 2, guests: 2 });
  assert.deepEqual(check(contracts.search_rooms.outputSchema, out), []);
  assert.equal(out.count, 3);
  assert.deepEqual(out.rooms, [
    { id: "garden", name: "Garden room", pricePerNight: 4200, maxGuests: 2 },
    { id: "seaview", name: "Sea view room", pricePerNight: 5800, maxGuests: 3 },
    { id: "harbour", name: "Harbour suite", pricePerNight: 9500, maxGuests: 4 },
  ]);
  assert.deepEqual(out.nearestDates, [], "free rooms: no alternatives are looked for");
});

test("search_rooms on a full day lists the nearest free days as records with a checkIn leaf (T-742)", () => {
  const { actions } = setup();
  const out = actions.search_rooms({ checkIn: "2027-03-20", nights: 1, guests: 2 });
  assert.equal(out.count, 0);
  assert.deepEqual(check(contracts.search_rooms.outputSchema, out), []);
  assert.deepEqual(out.nearestDates, [{ checkIn: "2027-03-19" }, { checkIn: "2027-03-22" }]);
  assert.equal(contracts.search_rooms.outputSchema.properties.nearestDates.maxItems, 2);
  // Too many guests for any room: nothing to offer, and the list is empty rather than missing.
  const tooMany = actions.search_rooms({ checkIn: "2027-02-10", nights: 1, guests: 6 });
  assert.equal(tooMany.count, 0);
  assert.deepEqual(tooMany.nearestDates, []);
});

test("search_rooms filters by guests", () => {
  const { actions } = setup();
  const ids = (guests) => actions.search_rooms({ checkIn: "2027-02-10", nights: 1, guests }).rooms.map((r) => r.id);
  assert.deepEqual(ids(1), ["garden", "seaview", "harbour", "budget"]);
  assert.deepEqual(ids(3), ["seaview", "harbour"]);
  assert.deepEqual(ids(4), ["harbour"]);
  assert.deepEqual(ids(5), []);
});

test("full dates (2027-03-20, 2027-03-21) return no rooms, including stays that cross them", () => {
  const { actions } = setup();
  const count = (checkIn, nights) => actions.search_rooms({ checkIn, nights, guests: 1 }).count;
  assert.equal(count("2027-03-20", 1), 0);
  assert.equal(count("2027-03-21", 1), 0);
  assert.equal(count("2027-03-19", 2), 0);
  assert.equal(count("2027-03-19", 1), 4);
  assert.equal(count("2027-03-22", 3), 4);
});

test("nearestFreeDates suggests the nearest free check-in day before and after", () => {
  const { helpers } = setup();
  const near = (checkIn, nights, guests) => helpers.nearestFreeDates({ checkIn, nights, guests });
  assert.deepEqual(near("2027-03-20", 1, 2), ["2027-03-19", "2027-03-22"]);
  assert.deepEqual(near("2027-03-19", 2, 2), ["2027-03-18", "2027-03-22"]);
  assert.deepEqual(near("2027-03-20", 1, 5), []);
  // At the edge of the window only the later side is open.
  assert.deepEqual(near("2026-12-22", 1, 1), ["2026-12-23"]);
});

test("bookable window is today+1 to today+180 in hotel time", () => {
  const { actions } = setup();
  const search = (checkIn) => actions.search_rooms({ checkIn, nights: 1, guests: 1 });
  throwsCode(() => search("2026-12-21"), "DATE_RANGE", "checkIn");
  assert.equal(search("2026-12-22").count, 4);
  assert.equal(search("2027-06-19").count, 4);
  throwsCode(() => search("2027-06-20"), "DATE_RANGE", "checkIn");
});

test("inputs are validated strictly and errors name fields, not values", () => {
  const { actions } = setup();
  const bad = (args, field) => throwsCode(() => actions.search_rooms(args), "VALIDATION", field);
  bad({ checkIn: "2027-02-10", nights: 0, guests: 1 }, "nights");
  bad({ checkIn: "2027-02-10", nights: 15, guests: 1 }, "nights");
  bad({ checkIn: "2027-02-10", nights: 1, guests: 7 }, "guests");
  bad({ checkIn: "2027-02-30", nights: 1, guests: 1 }, "checkIn");
  bad({ checkIn: "2027-02-10", nights: 1 }, "guests");
  bad({ checkIn: "2027-02-10", nights: 1, guests: 1, extra: 1 }, "extra");
  try {
    actions.search_rooms({ checkIn: "secret-value", nights: 1, guests: 1 });
  } catch (e) {
    assert.ok(!e.message.includes("secret-value"));
  }
});

test("get_room_details states the doc facts plainly", () => {
  const { actions } = setup();
  const d = (room) => actions.get_room_details({ room });
  for (const id of ["garden", "seaview", "harbour", "budget"]) {
    assert.deepEqual(check(contracts.get_room_details.outputSchema, d(id)), []);
  }
  assert.deepEqual(d("garden"), {
    id: "garden",
    name: "Garden room",
    floor: 0,
    stepFree: true,
    shower: "Roll-in shower",
    breakfast: "Breakfast included",
    cancellationTerm: "Non-refundable",
    cleaningFee: 600,
    accessibility: ["Ground floor", "Step-free entrance", "Roll-in shower"],
  });
  // Not stated means null, never false: the docs state step-free access and a roll-in shower
  // for the Garden room only.
  for (const id of ["seaview", "harbour", "budget"]) {
    assert.equal(d(id).stepFree, null);
    assert.equal(d(id).shower, null);
  }
  assert.deepEqual(d("seaview").accessibility, ["2nd floor", "Lift", "Grab bars"]);
  assert.equal(d("seaview").breakfast, "Breakfast is extra: ₹450 per person per day. It is not in the total.");
  assert.equal(d("seaview").cancellationTerm, "Free cancellation until 48 hours before arrival");
  assert.deepEqual(d("harbour").accessibility, ["3rd floor", "Lift", "Visual fire alarm"]);
  assert.equal(d("harbour").cancellationTerm, "Free cancellation until 7 days before arrival");
  assert.equal(d("harbour").cleaningFee, 900);
  assert.deepEqual(d("budget").accessibility, ["1st floor", "Stairs only"]);
  assert.equal(d("budget").breakfast, "Breakfast is not available.");
  throwsCode(() => d("nope"), "ROOM_UNKNOWN", "room");
});

test("get_policies gives the model a clock: today and the bookable window, in hotel time (D-44)", () => {
  const { actions, advance } = setup();
  const out = actions.get_policies({});
  assert.deepEqual(check(contracts.get_policies.outputSchema, out), []);
  assert.equal(out.taxesIncluded, true);
  assert.deepEqual([out.today, out.bookableFrom, out.bookableTo], ["2026-12-21", "2026-12-22", "2027-06-19"]);
  // The hotel's midnight (IST), not UTC's: 18:30 UTC on the 21st is 00:00 on the 22nd.
  advance(12 * 3_600_000);
  assert.deepEqual(actions.get_policies({}), { ...out, today: "2026-12-22", bookableFrom: "2026-12-23", bookableTo: "2027-06-20" });
});

test("the bookable window get_policies states is the window hold_room enforces (D-44)", () => {
  const { actions } = setup();
  const { bookableFrom, bookableTo } = actions.get_policies({});
  assert.equal(actions.hold_room({ ...stay, checkIn: bookableFrom }).holdId, "H-1001");
  assert.equal(actions.hold_room({ ...stay, checkIn: bookableTo }).holdId, "H-1002");
  throwsCode(() => actions.hold_room({ ...stay, checkIn: "2026-12-21" }), "DATE_RANGE", "checkIn");
  throwsCode(() => actions.hold_room({ ...stay, checkIn: "2027-06-20" }), "DATE_RANGE", "checkIn");
});

test("hold_room returns {holdId, expiresAt} 10 minutes ahead", () => {
  const { actions } = setup();
  const out = actions.hold_room(stay);
  assert.deepEqual(check(contracts.hold_room.outputSchema, out), []);
  assert.equal(out.holdId, "H-1001");
  assert.equal(out.expiresAt, new Date(START + 600_000).toISOString());
  assert.equal(actions.hold_room(stay).holdId, "H-1002");
});

test("hold_room refuses too many guests, full dates and unknown rooms", () => {
  const { actions } = setup();
  throwsCode(() => actions.hold_room({ ...stay, guests: 3 }), "GUESTS_EXCEEDED", "guests");
  throwsCode(() => actions.hold_room({ ...stay, checkIn: "2027-03-20" }), "DATE_FULL", "checkIn");
  throwsCode(() => actions.hold_room({ ...stay, room: "nope" }), "ROOM_UNKNOWN", "room");
});

test("release_hold and extend_hold", () => {
  const ctx = setup();
  const { actions } = ctx;
  const { holdId } = actions.hold_room(stay);
  ctx.advance(9 * 60_000);
  const { expiresAt } = actions.extend_hold({ holdId });
  assert.equal(expiresAt, new Date(START + 19 * 60_000).toISOString());
  assert.deepEqual(actions.release_hold({ holdId }), { ok: true });
  throwsCode(() => actions.extend_hold({ holdId }), "HOLD_ENDED");
  assert.deepEqual(actions.release_hold({ holdId: "H-9999" }), { ok: false });
});

test("book_room: worked total, reference format, status (content 6.3)", () => {
  const { actions } = setup();
  const { holdId } = actions.hold_room(stay);
  const out = actions.book_room({ holdId, ...stay }, sly);
  assert.deepEqual(check(contracts.book_room.outputSchema, out), []);
  assert.deepEqual(out, { bookingId: "SB-4821", total: 9000, status: "confirmed" });
});

test("book_room never double-books a hold (outcome unknown means reconcile, not retry)", () => {
  const { actions } = setup();
  const { holdId } = actions.hold_room(stay);
  actions.book_room({ holdId, ...stay }, sly);
  throwsCode(() => actions.book_room({ holdId, ...stay }, sly), "HOLD_USED");
  assert.deepEqual(actions.find_booking({ holdId }), { found: true, bookingId: "SB-4821", total: 9000, status: "confirmed" });
});

test("find_booking returns the stored booking: its total and status, as book_room did, and passes its own schema (D-160)", () => {
  const { actions } = setup();
  const { holdId } = actions.hold_room(stay);
  const booked = actions.book_room({ holdId, ...stay }, sly);
  const found = actions.find_booking({ holdId });
  assert.deepEqual(found, { found: true, ...booked });
  assert.deepEqual(check(contracts.find_booking.outputSchema, found), []);
});

test("find_booking answers found:false without a bookingId key", () => {
  const { actions } = setup();
  const { holdId } = actions.hold_room(stay);
  const out = actions.find_booking({ holdId });
  assert.deepEqual(out, { found: false });
  assert.deepEqual(check(contracts.find_booking.outputSchema, out), []);
  assert.deepEqual(actions.find_booking({ holdId: "H-0000" }), { found: false });
});

test("book_room rejects a changed stay, an ended hold and an unknown hold", () => {
  const ctx = setup();
  const { actions } = ctx;
  const { holdId } = actions.hold_room(stay);
  throwsCode(() => actions.book_room({ holdId, ...stay, nights: 3 }, sly), "HOLD_MISMATCH");
  throwsCode(() => actions.book_room({ holdId: "H-0000", ...stay }, sly), "HOLD_UNKNOWN");
  ctx.advance(600_001);
  throwsCode(() => actions.book_room({ holdId, ...stay }, sly), "HOLD_ENDED");
  assert.deepEqual(actions.find_booking({ holdId }), { found: false });
});

test("PII is accepted only through slyData", () => {
  const { actions, store } = setup();
  const { holdId } = actions.hold_room(stay);
  // In the main args: refused, and the error names the field only.
  assert.throws(
    () => actions.book_room({ holdId, ...stay, guestName: "Asha Verma" }, sly),
    (e) => e.code === "VALIDATION" && e.field === "guestName" && !e.message.includes("Asha"),
  );
  // Missing or bad slyData: refused.
  throwsCode(() => actions.book_room({ holdId, ...stay }), "DETAILS_INVALID", "guestName");
  throwsCode(() => actions.book_room({ holdId, ...stay }, { ...sly, guestEmail: "nope" }), "DETAILS_INVALID", "guestEmail");
  throwsCode(() => actions.book_room({ holdId, ...stay }, { ...sly, guestName: "" }), "DETAILS_INVALID", "guestName");
  throwsCode(() => actions.book_room({ holdId, ...stay }, { ...sly, nickname: "x" }), "DETAILS_INVALID", "nickname");
  // Accepted, then dropped: nothing in the stored state or the output carries it.
  const out = actions.book_room({ holdId, ...stay }, sly);
  const dump = JSON.stringify(store.load()) + JSON.stringify(out);
  assert.ok(!dump.includes("Asha") && !dump.includes("asha@example.com"));
});

test("state persists through the store across backend instances", () => {
  const store = memoryStore();
  const make = () => createHotelBackend({ ...loadSite(), store, clock: () => new Date(START) });
  const a = make();
  const { holdId } = a.actions.hold_room(stay);
  a.actions.book_room({ holdId, ...stay }, sly);
  assert.deepEqual(make().actions.find_booking({ holdId }), { found: true, bookingId: "SB-4821", total: 9000, status: "confirmed" });
  assert.equal(make().actions.hold_room(stay).holdId, "H-1002");
});

test("quote matches the doc's worked total", () => {
  const { helpers } = setup();
  assert.deepEqual(helpers.quote("garden", 2), { roomCost: 8400, cleaningFee: 600, total: 9000 });
});

test("quote_stay: the doc's worked total, the echoed stay and the currency, and it matches its output contract (D-89)", () => {
  const { actions } = setup();
  const out = actions.quote_stay(stay);
  assert.deepEqual(out, { roomCost: 8400, cleaningFee: 600, total: 9000, currency: "INR", nights: 2, checkIn: "2027-02-10", guests: 2 });
  assert.deepEqual(check(contracts.quote_stay.outputSchema, out), []);
  assert.equal(out.roomCost + out.cleaningFee, out.total);
});

test("quote_stay is a read: it changes nothing and prices a stay without saying it is free", () => {
  const { actions, store } = setup();
  assert.equal(store.load(), null);
  // 2027-03-20 is a full date: hold_room refuses it, the quote is still the price of those nights.
  assert.equal(actions.quote_stay({ ...stay, checkIn: "2027-03-20" }).total, 9000);
  assert.equal(store.load(), null);
});

test("quote_stay refuses what it cannot price: an unknown room, too many guests, bad arguments (names the field, never the value)", () => {
  const { actions } = setup();
  throwsCode(() => actions.quote_stay({ ...stay, room: "penthouse" }), "ROOM_UNKNOWN", "room");
  throwsCode(() => actions.quote_stay({ ...stay, room: "budget", guests: 2 }), "GUESTS_EXCEEDED", "guests");
  throwsCode(() => actions.quote_stay({ ...stay, nights: 0 }), "VALIDATION", "nights");
  throwsCode(() => actions.quote_stay({ ...stay, extra: 1 }), "VALIDATION");
  throwsCode(() => actions.quote_stay({}), "VALIDATION");
});
