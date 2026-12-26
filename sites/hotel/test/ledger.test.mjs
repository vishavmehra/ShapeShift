// The approval ledger (decisions D-34, D-47, D-76; security findings S3-5, S3-7, S3-11): an approval the
// visitor gave in a dialog lets exactly one matching write run, from this page's origin, for a short
// time. Anything unconsumed is dropped when the call ends, is declined, fails, is cancelled or the
// hand-off is undone.
import assert from "node:assert/strict";
import test from "node:test";
// The harness comes first: it sets the page's globals, and write-gate.js reads the page origin when it loads.
import {
  AssistantMount, BASE, GUEST, STAY, approve, asTool, call, decline, gate, holdsAndBookings, ledger, load,
  openDialogs, registry, resetTab,
} from "./site_harness.mjs";
import { APPROVAL_TTL_MS, approvalLedger } from "../backend/runtime-actions.js";
import { registerActions } from "../site-actions.js";
import { handOffTo } from "../js/write-gate.js";

const ORIGIN = "https://hotel.example";
const FOREIGN = "https://partner.example";
const item = (action, args, { origin = ORIGIN, effect = "write" } = {}) => ({ action, origin, effect, arguments: args });

/** A ledger with a clock the test moves. */
function timed(options = {}) {
  const time = { at: 1_000_000 };
  const own = approvalLedger({ origin: ORIGIN, now: () => time.at, ...options });
  return { own, time };
}

test("an approval is good for one call, not two", () => {
  const { own } = timed();
  own.note([item("hold_room", STAY)]);
  assert.equal(own.take("hold_room", STAY), true);
  assert.equal(own.take("hold_room", STAY), false);
});

test("an approval binds the action and every argument, and a wrong try does not use it up", () => {
  const { own } = timed();
  own.note([item("hold_room", STAY)]);
  assert.equal(own.take("hold_room", { ...STAY, room: "seaview" }), false, "another room");
  assert.equal(own.take("hold_room", { ...STAY, nights: STAY.nights + 1 }), false, "more nights");
  assert.equal(own.take("hold_room", { ...STAY, extra: true }), false, "an added argument");
  const { room: _room, ...fewer } = STAY;
  assert.equal(own.take("hold_room", fewer), false, "a missing argument");
  assert.equal(own.take("extend_hold", STAY), false, "another action");
  assert.equal(own.take("hold_room", STAY), true, "the approval was still there");
});

test("the order of the arguments does not matter, at any depth", () => {
  const { own } = timed();
  const reversed = Object.fromEntries(Object.entries(STAY).reverse());
  own.note([item("hold_room", reversed)]);
  assert.equal(own.take("hold_room", STAY), true);
  own.note([item("x", { a: 1, nested: { b: [1, { c: 2, d: 3 }], e: null } })]);
  assert.equal(own.take("x", { nested: { e: null, b: [1, { d: 3, c: 2 }] }, a: 1 }), true);
  own.note([item("x", { list: [1, 2] })]);
  assert.equal(own.take("x", { list: [2, 1] }), false, "the order of a list does");
});

test("a number and the same digits as text are different arguments", () => {
  const { own } = timed();
  own.note([item("hold_room", { ...STAY, nights: 2 })]);
  assert.equal(own.take("hold_room", { ...STAY, nights: "2" }), false);
  assert.equal(own.take("hold_room", { ...STAY, nights: 2 }), true);
  own.note([item("hold_room", { ...STAY, nights: "2" })]);
  assert.equal(own.take("hold_room", { ...STAY, nights: 2 }), false);
});

test("an approval expires after a short time, to the millisecond", () => {
  assert.ok(APPROVAL_TTL_MS > 0 && APPROVAL_TTL_MS <= 10_000, `${APPROVAL_TTL_MS} ms is too long for a tap-to-run gap`);
  const { own, time } = timed();
  own.note([item("hold_room", STAY)]);
  time.at += APPROVAL_TTL_MS - 1;
  assert.equal(own.take("hold_room", STAY), true, "one millisecond before");
  own.note([item("hold_room", STAY)]);
  time.at += APPROVAL_TTL_MS;
  assert.equal(own.take("hold_room", STAY), false, "at the limit");
  const short = timed({ ttlMs: 50 });
  short.own.note([item("hold_room", STAY)]);
  short.time.at += 50;
  assert.equal(short.own.take("hold_room", STAY), false, "the limit can be set");
});

test("clear() drops approvals nobody used", () => {
  const { own } = timed();
  own.note([item("hold_room", STAY), item("extend_hold", { holdId: "H-1001" })]);
  own.clear();
  assert.equal(own.take("hold_room", STAY), false);
  assert.equal(own.take("extend_hold", { holdId: "H-1001" }), false);
  own.note([item("hold_room", STAY)]);
  assert.equal(own.take("hold_room", STAY), true, "it can be used again after a clear");
});

test("it keeps what a write and an irreversible action were approved for, and nothing else", () => {
  const { own } = timed();
  own.note([item("hold_room", STAY, { effect: "write" }), item("book_room", { holdId: "H-1001" }, { effect: "irreversible" }), item("search_rooms", STAY, { effect: "read" })]);
  assert.equal(own.take("hold_room", STAY), true);
  assert.equal(own.take("book_room", { holdId: "H-1001" }), true);
  assert.equal(own.take("search_rooms", STAY), false, "a read needs no approval");
});

test("only this page's origin is noted: another origin's approval opens nothing here (D-76)", () => {
  const { own } = timed();
  for (const origin of [FOREIGN, "http://hotel.example", "https://hotel.example:8443", "https://hotel.example.evil", "", undefined, null]) {
    own.note([{ action: "hold_room", origin, effect: "write", arguments: STAY }]);
    assert.equal(own.take("hold_room", STAY), false, `origin ${String(origin)}`);
  }
  own.note([{ action: "hold_room", effect: "write", arguments: STAY }]);
  assert.equal(own.take("hold_room", STAY), false, "an item with no origin");
  own.note([item("hold_room", STAY)]);
  assert.equal(own.take("hold_room", STAY, FOREIGN), false, "the origin is part of the key");
  assert.equal(own.take("hold_room", STAY), true);
});

test("a mix of items notes only the page's own", () => {
  const { own } = timed();
  own.note([item("hold_room", STAY, { origin: FOREIGN }), item("hold_room", STAY)]);
  assert.equal(own.take("hold_room", STAY), true);
  assert.equal(own.take("hold_room", STAY), false, "the foreign item left nothing behind");
});

// The site as the runtime runs it ---------------------------------------------------------------------

/** A hold, so there is something to book, with the site's dialog out of the way. */
async function held(actions) {
  gate.askWrite = approve;
  const hold = (await call(actions, "hold_room", STAY)).result.holdId;
  gate.askWrite = decline;
  ledger.clear();
  return hold;
}
const bookArgs = (holdId) => ({ holdId, ...STAY });
const approval = (action = "hold_room", args = STAY, origin = BASE) => ({ action, origin, effect: "write", arguments: args });

test("the page's ledger is bound to the page's origin", async () => {
  await resetTab();
  gate.approved([approval("hold_room", STAY, FOREIGN)]);
  assert.equal(ledger.take("hold_room", STAY), false, "a foreign approval was noted");
  gate.approved([approval()]);
  assert.equal(ledger.take("hold_room", STAY), true);
});

test("an approval for another origin does not stop the site asking (D-76)", async () => {
  await resetTab();
  const actions = await registry();
  const asked = [];
  gate.askWrite = async (asking) => (asked.push(asking.action), true);
  gate.approved([approval("hold_room", STAY, FOREIGN)]);
  assert.equal((await call(actions, "hold_room", STAY)).status, "succeeded");
  assert.deepEqual(asked, ["hold_room"]);
});

test("book_room needs an approval of its own, so the runtime's check is not the only one (S3-5)", async () => {
  await resetTab();
  const actions = await registry();
  const holdId = await held(actions);
  const before = holdsAndBookings();
  // The runtime confirms an irreversible action only on the top page (runner.js:549-550); here it says yes.
  const refused = await call(actions, "book_room", bookArgs(holdId), approve, GUEST);
  assert.equal(refused.result.code, "DECLINED");
  assert.equal(holdsAndBookings(), before, "nothing was booked");
  const asked = [];
  gate.askWrite = async (asking) => (asked.push(asking), true);
  const booked = await call(actions, "book_room", bookArgs(holdId), approve, GUEST);
  assert.equal(booked.status, "succeeded");
  assert.equal(asked.length, 1);
  assert.equal(asked[0].action, "book_room");
  assert.equal(asked[0].effect, "irreversible");
  assert.equal(asked[0].origin, BASE);
});

test("a booking proposed in chat is declined with the pointer: the gate is not asked and no dialog opens (D-158)", async () => {
  const site = await resetTab();
  const loaded = await load();
  const actions = await registry();
  const holdId = await held(actions);
  let asked = 0;
  gate.askWrite = async () => (asked += 1, true);
  const running = asTool(loaded, actions, "book_room", bookArgs(holdId), { confirm: AssistantMount.review, slyData: GUEST });
  await assert.rejects(running, { message: site.t("assistant.noChatWrite") });
  assert.equal(asked, 0, "the chat asked the gate");
  assert.equal(openDialogs().length, 0);
  assert.equal(ledger.take("book_room", bookArgs(holdId)), false, "the decline left an approval");
});

test("the chat's decline clears every approval nobody used (S3-7)", async () => {
  const site = await resetTab();
  const loaded = await load();
  const actions = await registry();
  const holdId = await held(actions);
  gate.approved([approval()]);
  const before = holdsAndBookings();
  const running = asTool(loaded, actions, "book_room", bookArgs(holdId), { confirm: AssistantMount.review, slyData: GUEST });
  await assert.rejects(running, { message: site.t("assistant.noChatWrite") });
  assert.equal(holdsAndBookings(), before);
  assert.equal(ledger.take("hold_room", STAY), false, "an approval outlived the decline");
});

test("the decline for a booking the site would refuse clears them too", async () => {
  const site = await resetTab();
  const loaded = await load();
  const actions = await registry();
  gate.approved([approval()]);
  // This hold does not exist; the chat declines before the site's own check, with the pointer (a throw), and no dialog opens.
  const result = await asTool(loaded, actions, "book_room", bookArgs("H-9999"), { confirm: AssistantMount.review, slyData: GUEST })
    .catch((error) => ({ status: "failed", error }));
  assert.notEqual(result.status, "succeeded");
  assert.equal(result.error?.message, site.t("assistant.noChatWrite"));
  assert.equal(openDialogs().length, 0);
  assert.equal(ledger.take("hold_room", STAY), false, "an approval outlived the decline");
});

test("an error while asking clears the approvals and is passed on (S3-7)", async () => {
  await resetTab();
  const actions = await registry();
  const hold = await held(actions);
  gate.approved([approval("extend_hold", { holdId: "H-0000" })]);
  gate.approved([approval()]);
  gate.askWrite = async () => {
    throw new Error("the dialog broke");
  };
  const receipt = await call(actions, "release_hold", { holdId: hold }).catch((error) => ({ status: "failed", error }));
  assert.notEqual(receipt?.status, "succeeded");
  assert.equal(ledger.take("hold_room", STAY), false, "an approval outlived the error");
  assert.equal(ledger.take("extend_hold", { holdId: "H-0000" }), false);
});

test("a call that was cancelled does not run, even with an approval, and clears the rest (S3-7)", async () => {
  await resetTab();
  const definitions = [];
  await registerActions({ register: (definition) => definitions.push(definition) });
  const hold = definitions.find((definition) => definition.name === "hold_room");
  const before = holdsAndBookings();
  const controller = new AbortController();
  controller.abort();
  gate.approved([approval()]);
  gate.approved([approval("release_hold", { holdId: "H-1001" })]);
  const out = await hold.execute(STAY, { signal: controller.signal });
  assert.equal(out.code, "DECLINED");
  assert.equal(holdsAndBookings(), before);
  assert.equal(ledger.take("release_hold", { holdId: "H-1001" }), false);
  assert.equal(ledger.take("hold_room", STAY), false);
});

test("each write that ends drops the approvals nobody used; a read does not (D-76)", async () => {
  await resetTab();
  const actions = await registry();
  gate.askWrite = approve;
  gate.approved([approval("extend_hold", { holdId: "H-1001" })]);
  await call(actions, "get_policies", {});
  assert.equal(ledger.take("extend_hold", { holdId: "H-1001" }), true, "a read took an approval away");
  gate.approved([approval("extend_hold", { holdId: "H-1001" })]);
  assert.equal((await call(actions, "hold_room", STAY)).status, "succeeded");
  assert.equal(ledger.take("extend_hold", { holdId: "H-1001" }), false, "a write left an approval behind");
});

test("handing SHAPESHIFT's dialog back clears the approvals, with or without a dialog of its own", async () => {
  await resetTab();
  for (const ports of [{ confirmWrite: async () => true }, {}, undefined]) {
    gate.approved([approval()]);
    handOffTo(ports)();
    assert.equal(ledger.take("hold_room", STAY), false, `ports ${JSON.stringify(ports)}`);
  }
});
