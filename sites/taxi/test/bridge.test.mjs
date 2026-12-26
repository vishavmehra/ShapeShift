// The reads the taxi service shares over its action bridge (bridge/bridge-actions.js).
// Reads only, to exact caller origins, and answering from a store of their own so the bridge never
// touches the visitor's bookings.
import assert from "node:assert/strict";
import test from "node:test";
import { ActionRegistry } from "../runtime/actions.js";
import { RIDE, approve, call, readJson, resetTab, scope, storedState } from "./site_harness.mjs";
import { CALLERS, SHARED_READS, registerActions } from "../bridge/bridge-actions.js";

const shared = async () => {
  const definitions = [];
  await registerActions({ register: (definition) => definitions.push(definition) });
  return definitions;
};

/** The runtime's own bridge filter (action-transport.js, action-bridge serve): what a caller page sees. */
const visibleTo = (definitions, caller) =>
  definitions.filter((d) => d.availability !== "local-only" && (d.callerOrigins.includes(caller) || d.callerOrigins.includes("*")));

test("the bridge shares exactly the two public reads, to the listed callers", async () => {
  const definitions = await shared();
  assert.deepEqual(SHARED_READS, ["get_service_info", "get_ride_quote"]);
  assert.deepEqual(definitions.map((d) => d.name).sort(), [...SHARED_READS].sort());
  for (const d of definitions) {
    assert.equal(d.effect, "read", `${d.name} is not a read`);
    assert.equal(d.availability, "bridge", `${d.name} is not offered over the bridge`);
    assert.deepEqual(d.callerOrigins, CALLERS);
  }
});

test("callerOrigins are exact origins: no wildcard, no path, no trailing slash; the Steward is one", () => {
  assert.ok(CALLERS.length > 0);
  for (const origin of CALLERS) {
    assert.notEqual(origin, "*");
    assert.equal(new URL(origin).origin, origin, `${origin} is not an exact origin`);
  }
  // The Steward's production origin (D-134); a local run swaps it for its port when it serves the file.
  assert.ok(CALLERS.includes("https://shapeshift-steward.pages.dev"), "the Steward cannot call the taxi service");
});

test("a listed caller sees the reads; any other origin sees none (the hotel does not call the taxi service)", async () => {
  const definitions = await shared();
  assert.equal(visibleTo(definitions, CALLERS[0]).length, 2);
  for (const stranger of ["https://evil.example", "http://localhost:8781", "http://localhost:9999", "http://127.0.0.1:8783", "null"]) {
    assert.equal(visibleTo(definitions, stranger).length, 0, `${stranger} can call the taxi service`);
  }
});

test("no booking read and no write is shared: bookings and passenger details stay on the taxi page", async () => {
  const names = (await shared()).map((d) => d.name);
  for (const name of ["get_booking", "book_ride", "cancel_booking"]) assert.ok(!names.includes(name), `${name} is shared over the bridge`);
});

test("the runtime accepts the definitions, and each read answers its own output check without touching the visitor's state", async () => {
  await resetTab();
  const actions = new ActionRegistry();
  await registerActions({ register: actions.register.bind(actions, scope()) });
  const before = storedState();
  const quote = (await call(actions, "get_ride_quote", RIDE, approve)).result;
  assert.equal(quote.total, 546);
  assert.match(quote.bookingPage, /quote\.html\?pickup=airport&dropoff=seabreeze&pickupDate=2027-02-10&pickupTime=14%3A30&passengers=2$/);
  const info = (await call(actions, "get_service_info", {}, approve)).result;
  assert.equal(info.today, "2026-12-21");
  assert.equal(storedState(), before, "a bridge read changed the taxi service's stored state");
  assert.equal(sessionStorage.getItem("harbourtaxis.assistant.v1"), null);
});

test("the discovery files the callers fetch first are public and carry nothing private", () => {
  const manifest = readJson("bridge/agent-manifest.json");
  assert.equal(manifest.actions.module, "./bridge-actions.js");
  assert.equal(manifest.networks[0].name, "harbour_taxis");
  for (const file of ["agent-manifest.json", "links.json", "harbour_taxis.network.json"]) {
    const text = JSON.stringify(readJson(file));
    assert.doesNotMatch(text, /passenger(Name|Phone)|asha@|@example|98765/i, `${file} holds passenger details`);
  }
});
