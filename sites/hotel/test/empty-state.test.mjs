// T-742 (the empty state offers the nearest free dates as one-tap choices) and T-758 (a hold that fails because
// there are too many guests says so, on the guests field). Both read the real backend and copy table.
import assert from "node:assert/strict";
import test from "node:test";
import { createHotelBackend, HotelError } from "../backend/hotel-backend.js";
import { memoryStore } from "../backend/stores.js";
import { makeCopy, makeFormat } from "../js/copy.js";
import { holdFailure, nearestStays } from "../js/stay-form.js";
import { loadSite } from "./load-site.js";

const START = Date.parse("2026-12-21T06:30:00Z");
const data = loadSite();
const backend = createHotelBackend({ ...data, store: memoryStore(), clock: () => new Date(START) });
const site = { ...makeCopy(data.copy), fmt: makeFormat(data.hotel), helpers: backend.helpers, rooms: data.rooms.rooms, actions: backend.actions };

test("a full date offers the nearest free days as links that repeat the search", () => {
  const stays = nearestStays(site, { checkIn: "2027-03-20", nights: 1, guests: 2 });
  assert.deepEqual(stays.map(({ query }) => Object.fromEntries(new URLSearchParams(query))), [
    { checkIn: "2027-03-19", nights: "1", guests: "2" },
    { checkIn: "2027-03-22", nights: "1", guests: "2" },
  ]);
  assert.deepEqual(stays.map(({ label }) => label), ["Show rooms from 19 March", "Show rooms from 22 March"]);
});

test("too many guests for any room offers no dates, since another day would not help", () => {
  assert.deepEqual(nearestStays(site, { checkIn: "2027-03-20", nights: 1, guests: backend.helpers.maxCapacity + 1 }), []);
});

test("GUESTS_EXCEEDED names the room's limit and belongs to the guests field", () => {
  const room = site.rooms[0];
  const error = (() => {
    try {
      backend.actions.hold_room({ room: room.id, checkIn: "2027-02-10", nights: 2, guests: room.maxGuests + 1 });
    } catch (e) {
      return e;
    }
  })();
  assert.ok(error instanceof HotelError && error.code === "GUESTS_EXCEEDED");
  const failure = holdFailure(site, error, {}, { roomId: room.id, limits: {} });
  assert.equal(failure.field, "guests");
  assert.equal(failure.message, site.t("error.guests.tooMany", { N1: room.maxGuests }));
  assert.ok(failure.message.includes(String(room.maxGuests)));
  assert.ok(site.has("error.guests.tooMany.plain"), "the plain variant exists");
});
