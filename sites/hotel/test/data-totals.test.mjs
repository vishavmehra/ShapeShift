// Self-check: every price, fee and total the site can display adds up exactly.
// Uses only node:test and node:assert. The oracle below is typed by hand from
// docs/content.md 6.1 to 6.3, so a wrong number in data/*.json cannot hide behind itself.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { loadSite, siteDir } from "./load-site.js";
import { createHotelBackend } from "../backend/hotel-backend.js";
import { memoryStore } from "../backend/stores.js";
import { makeFormat } from "../js/copy.js";

// id: [price per night, cleaning fee, max guests]
const ORACLE = {
  garden: [4200, 600, 2],
  seaview: [5800, 600, 3],
  harbour: [9500, 900, 4],
  budget: [2600, 300, 1],
};
const site = loadSite();
const backend = createHotelBackend({ ...site, store: memoryStore(), clock: () => new Date("2026-12-21T06:30:00Z") });

test("room data matches the documented table", () => {
  assert.deepEqual(site.rooms.rooms.map((r) => r.id), Object.keys(ORACLE));
  for (const room of site.rooms.rooms) {
    assert.deepEqual([room.pricePerNight, room.cleaningFee, room.maxGuests], ORACLE[room.id], room.id);
  }
  assert.equal(site.rooms.rooms.find((r) => r.id === "seaview").breakfastPerPersonPerDay, 450);
});

test("every stay: room cost + cleaning fee = total, for every room and 1 to 14 nights", () => {
  for (const [id, [price, fee]] of Object.entries(ORACLE)) {
    let running = 0; // summed night by night, not multiplied, so this is independent of the code
    for (let nights = 1; nights <= 14; nights += 1) {
      running += price;
      const q = backend.helpers.quote(id, nights);
      assert.equal(q.roomCost, running, `${id} ${nights} nights room cost`);
      assert.equal(q.cleaningFee, fee, `${id} cleaning fee`);
      assert.equal(q.total, running + fee, `${id} ${nights} nights total`);
    }
  }
});

test("the worked example in content 6.3: Garden room, 2 nights = 8400 + 600 = 9000", () => {
  assert.deepEqual(backend.helpers.quote("garden", 2), { roomCost: 8400, cleaningFee: 600, total: 9000 });
  const fmt = makeFormat(site.hotel);
  assert.deepEqual([8400, 600, 9000].map(fmt.money), ["₹8,400", "₹600", "₹9,000"]);
  assert.equal(fmt.money(120000), "₹1,20,000"); // Indian grouping, content rule 14
});

test("quote_stay equals the oracle for every room and 1 to 14 nights, and its parts add up (D-89)", () => {
  for (const [id, [price, fee, max]] of Object.entries(ORACLE)) {
    let running = 0;
    for (let nights = 1; nights <= 14; nights += 1) {
      running += price;
      const out = backend.actions.quote_stay({ room: id, checkIn: "2027-05-10", nights, guests: max });
      assert.deepEqual([out.roomCost, out.cleaningFee, out.total], [running, fee, running + fee], `${id} ${nights}`);
      assert.deepEqual([out.currency, out.nights, out.checkIn, out.guests], [site.hotel.currency, nights, "2027-05-10", max]);
    }
  }
});

test("book_room totals equal the quoted totals", () => {
  let n = 0;
  for (const [id, [price, fee, max]] of Object.entries(ORACLE)) {
    for (const nights of [1, 2, 7, 14]) {
      const stay = { room: id, checkIn: "2027-05-10", nights, guests: max };
      const { holdId } = backend.actions.hold_room(stay);
      const out = backend.actions.book_room({ holdId, ...stay }, { guestName: "A B", guestEmail: "a@example.com" });
      assert.equal(out.total, nights * price + fee, `${id} ${nights}`);
      n += 1;
    }
  }
  assert.equal(n, 16);
});

test("every rupee amount printed in the static pages is a known price, fee or breakfast rate", () => {
  const known = new Set(
    [...Object.values(ORACLE).flatMap(([price, fee]) => [price, fee]), 450].map((n) => makeFormat(site.hotel).money(n)),
  );
  const pages = readdirSync(siteDir).filter((f) => f.endsWith(".html"));
  assert.ok(pages.length >= 10);
  let seen = 0;
  for (const file of pages) {
    for (const [amount] of readFileSync(siteDir + file, "utf8").matchAll(/₹[\d,]+/g)) {
      assert.ok(known.has(amount), `${file} shows ${amount}, which is not in the data`);
      seen += 1;
    }
  }
  assert.ok(seen > 10);
});

test("locked terms are exactly as the owner wrote them (content 10A)", () => {
  const locked = Object.fromEntries(Object.entries(site.glossary.locked).map(([k, v]) => [k, v.en]));
  assert.deepEqual(locked, {
    "T.nonRefundable": "Non-refundable",
    "T.freeCancel48": "Free cancellation until 48 hours before arrival",
    "T.freeCancel7d": "Free cancellation until 7 days before arrival",
    "T.taxesIncluded": "Taxes included",
    "T.breakfastIncluded": "Breakfast included",
  });
  const terms = Object.fromEntries(site.rooms.rooms.map((r) => [r.id, r.cancellation]));
  assert.deepEqual(terms, {
    garden: "T.nonRefundable",
    seaview: "T.freeCancel48",
    harbour: "T.freeCancel7d",
    budget: "T.nonRefundable",
  });
});

test("availability and hold rules match content 6.2", () => {
  const h = site.hotel;
  assert.deepEqual(h.fullDates, ["2027-03-20", "2027-03-21"]);
  assert.equal(h.holdMinutes, 10);
  assert.equal(h.bookableFromDays, 1);
  assert.equal(h.bookableToDays, 180);
  assert.equal(h.bookingPrefix, "SB-");
  assert.equal(h.taxesIncluded, true);
  // The warning says how many minutes are left from this number, so the copy and the timer cannot disagree.
  assert.equal(h.holdWarnSeconds, 120);
  assert.deepEqual(site.copy["hold.warning"].params, ["minutes"]);
});
