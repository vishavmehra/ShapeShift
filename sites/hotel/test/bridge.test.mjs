// The reads the hotel shares over its action bridge (bridge/bridge-actions.js, D-44 phase C).
// Reads only, to exact caller origins, and answering from a store of their own so the bridge never
// touches the visitor's holds or bookings.
import assert from "node:assert/strict";
import test from "node:test";
import { ActionRegistry } from "../runtime/actions.js";
import { STAY, approve, call, holdsAndBookings, readJson, resetTab, scope } from "./site_harness.mjs";
import { CALLERS, SHARED_READS, registerActions } from "../bridge/bridge-actions.js";

const shared = async () => {
  const definitions = [];
  await registerActions({ register: (definition) => definitions.push(definition) });
  return definitions;
};

/** The runtime's own bridge filter (action-transport.js, action-bridge serve): what a caller page sees. */
const visibleTo = (definitions, caller) =>
  definitions.filter((d) => d.availability !== "local-only" && (d.callerOrigins.includes(caller) || d.callerOrigins.includes("*")));

test("the bridge shares exactly the three public reads, to the listed callers", async () => {
  const definitions = await shared();
  assert.deepEqual(definitions.map((d) => d.name).sort(), [...SHARED_READS].sort());
  for (const d of definitions) {
    assert.equal(d.effect, "read", `${d.name} is not a read`);
    assert.equal(d.availability, "bridge", `${d.name} is not offered over the bridge`);
    assert.deepEqual(d.callerOrigins, CALLERS);
  }
});

test("callerOrigins are exact origins: no wildcard, no path, no trailing slash", () => {
  assert.ok(CALLERS.length > 0);
  for (const origin of CALLERS) {
    assert.notEqual(origin, "*");
    assert.equal(new URL(origin).origin, origin, `${origin} is not an exact origin`);
  }
});

test("a listed caller sees the reads; any other origin sees none", async () => {
  const definitions = await shared();
  assert.equal(visibleTo(definitions, CALLERS[0]).length, 3);
  for (const stranger of ["https://evil.example", "http://localhost:9999", "http://127.0.0.1:8783", "null"]) {
    assert.equal(visibleTo(definitions, stranger).length, 0, `${stranger} can call the hotel`);
  }
});

test("no booking read and no write is shared: holds, bookings and guest details stay on the hotel page", async () => {
  const names = (await shared()).map((d) => d.name);
  for (const name of ["find_booking", "hold_room", "extend_hold", "release_hold", "book_room"]) {
    assert.ok(!names.includes(name), `${name} is shared over the bridge`);
  }
});

test("the runtime accepts the definitions, and each read answers its own output check without touching the visitor's state", async () => {
  await resetTab();
  const actions = new ActionRegistry();
  await registerActions({ register: actions.register.bind(actions, scope()) });
  const before = holdsAndBookings();
  const rooms = (await call(actions, "search_rooms", { checkIn: STAY.checkIn, nights: 2, guests: 2 }, approve)).result;
  assert.equal(rooms.count, 3);
  const room = await call(actions, "get_room_details", { room: "garden" }, approve);
  assert.equal(room.status, "succeeded");
  const policies = (await call(actions, "get_policies", {}, approve)).result;
  assert.deepEqual(Object.keys(policies).sort(), ["bookableFrom", "bookableTo", "checkInFrom", "checkOutBy", "taxesIncluded", "today"]);
  assert.equal(holdsAndBookings(), before, "a bridge read changed the hotel's stored state");
  assert.equal(sessionStorage.getItem("seabreeze.assistant.v1"), null);
});

test("the discovery files the callers fetch first are public and carry nothing private", () => {
  const manifest = readJson("bridge/agent-manifest.json");
  assert.equal(manifest.actions.module, "./bridge-actions.js");
  for (const file of ["agent-manifest.json", "links.json", "seabreeze_hotel.network.json"]) {
    const text = JSON.stringify(readJson(file));
    assert.doesNotMatch(text, /guest(Name|Email)|asha@|@example/i, `${file} holds guest details`);
  }
});
