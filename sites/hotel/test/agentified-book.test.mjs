// Checks for the actions that need the visitor's answer: the booking (irreversible) and the dialogs
// (skill templates/tests/agentified.test.mjs, the irreversible-action tests, shaped for this site).
import assert from "node:assert/strict";
import test from "node:test";
import { dialogContent } from "../js/assistant-review.js";
import { dispatchToolCall } from "../runtime/runner.js";
import {
  AssistantMount, BASE, GUEST, STAY, ScriptedModel, approve, asTool, call, clock, context, decline,
  gate, holdsAndBookings, load, openDialogs, registry, resetTab, tool, withWritesOffered,
} from "./site_harness.mjs";

/** A held room, as a visitor who asked for one has it. */
async function held(actions) {
  gate.askWrite = approve;
  return (await call(actions, "hold_room", STAY)).result.holdId;
}
const bookArgs = (holdId) => ({ holdId, ...STAY });
const item = (action, effect, args) => ({ action, origin: BASE, effect, arguments: args });
const review = { confirm: AssistantMount.review, slyData: GUEST };

test("the booking tool is hidden without a confirmation handler, and a decline changes nothing", async () => {
  await resetTab();
  const loaded = await load();
  const actions = await registry();
  const hidden = context(loaded, actions, new ScriptedModel([]), undefined);
  // D-158: the shipped network offers no booking tool at all, with a confirmation handler or without.
  assert.equal(await tool(loaded, context(loaded, actions, new ScriptedModel([]), approve), "book_room"), undefined);
  // The pre-D-158 copy (withWritesOffered) still hides it without a handler.
  assert.equal(await tool(withWritesOffered(loaded), hidden, "book_room"), undefined);
  const holdId = await held(actions);
  const before = holdsAndBookings();
  const receipt = await asTool(loaded, actions, "book_room", bookArgs(holdId), { confirm: decline, slyData: GUEST });
  assert.equal(receipt.status, "cancelled");
  assert.equal(holdsAndBookings(), before);
});

test("a booking asked for in chat is declined with the pointer and opens no dialog (D-158)", async () => {
  const site = await resetTab();
  const loaded = await load();
  const actions = await registry();
  const holdId = await held(actions);
  const before = holdsAndBookings();
  await assert.rejects(asTool(loaded, actions, "book_room", bookArgs(holdId), review), { message: site.t("assistant.noChatWrite") });
  assert.equal(openDialogs().length, 0);
  assert.equal(holdsAndBookings(), before);
});

test("the review details of a booking name every fee and the real call, with no guest details", async () => {
  const site = await resetTab();
  const actions = await registry();
  const holdId = await held(actions);
  const label = (name) => site.t(`assistant.label.${name}`);
  const content = dialogContent(site, item("book_room", "irreversible", bookArgs(holdId)));
  assert.deepEqual(content.details, [
    [label("room"), "Garden room"],
    [label("checkIn"), "10 February"],
    [label("nights"), "2"],
    [label("guests"), "2"],
    [label("roomCost"), "₹8,400"],
    [label("cleaningFee"), "₹600"],
    [label("total"), "₹9,000"],
    [label("cancellation"), site.backend.helpers.termOf(site.rooms.find((r) => r.id === "garden").cancellation)],
  ]);
  // The exact call, with no guest details in it.
  assert.equal(content.exact, `book_room on ${BASE} (irreversible)\n${JSON.stringify(bookArgs(holdId), null, 2)}`);
});

test("a booking SHAPESHIFT's dialog approved books once and leaves no guest details behind", async () => {
  const site = await resetTab();
  const loaded = await load();
  const actions = await registry();
  const holdId = await held(actions);
  // SHAPESHIFT's dialog approves it (gate.askWrite is approve). The trace, the receipt and the stored state hold no guest details.
  const offered = withWritesOffered(loaded);
  const ctx = context(offered, actions, new ScriptedModel([]), approve, GUEST);
  const running = dispatchToolCall(ctx, await tool(offered, ctx, "book_room"), bookArgs(holdId), null, []);
  const receipt = await running;
  assert.equal(receipt.status, "succeeded");
  assert.deepEqual(receipt.result, { bookingId: "SB-4821", total: 9000, status: "confirmed" });
  for (const text of [JSON.stringify(receipt), JSON.stringify(ctx.trace.export()), holdsAndBookings(), JSON.stringify(site.receipt.get())]) {
    assert.ok(!text.includes(GUEST.guestName) && !text.includes(GUEST.guestEmail), "guest details leaked");
  }
  // js/page-sync.js: the confirmation page shows this booking, and the half-finished form is gone.
  assert.equal(site.receipt.get().bookingId, "SB-4821");
  assert.equal(site.draft.get(), null);
  assert.deepEqual((await call(actions, "find_booking", { holdId })).result, { found: true, bookingId: "SB-4821", total: 9000, status: "confirmed" });
});

test("without the guest's details the confirmed booking is refused with the details-page reason", async () => {
  const site = await resetTab();
  const loaded = await load();
  const actions = await registry();
  const holdId = await held(actions);
  const receipt = await asTool(loaded, actions, "book_room", bookArgs(holdId), { confirm: approve });
  assert.equal(receipt.result.ok, false);
  assert.equal(receipt.result.code, "DETAILS_INVALID");
  assert.equal(receipt.result.reason, site.t("reason.DETAILS_INVALID"));
  assert.equal((await call(actions, "find_booking", { holdId })).result.found, false);
});

test("a booking the site would refuse: the review details give the site's reason, and the chat gives the pointer", async () => {
  const site = await resetTab();
  const loaded = await load();
  const actions = await registry();
  const holdId = await held(actions);
  const refused = [
    ["HOLD_UNKNOWN", bookArgs("H-9999")],
    ["HOLD_MISMATCH", { ...bookArgs(holdId), nights: 3 }],
    ["HOLD_MISMATCH", { ...bookArgs(holdId), room: "seaview" }],
  ];
  for (const [code, args] of refused) {
    const direct = await asTool(loaded, actions, "book_room", args, { confirm: approve, slyData: GUEST });
    assert.equal(direct.result.code, code, `${code}: ${direct.result.reason}`);
    const content = dialogContent(site, item("book_room", "irreversible", args));
    assert.equal(content.refusal, direct.result.reason, "the dialog check copies no rule: it asks the backend");
    await assert.rejects(asTool(loaded, actions, "book_room", args, review), { message: site.t("assistant.noChatWrite") });
    assert.equal(openDialogs().length, 0, `A dialog opened for ${code}`);
  }
  clock.now += (site.hotel.holdMinutes + 1) * 60_000;
  assert.equal(dialogContent(site, item("book_room", "irreversible", bookArgs(holdId))).refusal, site.t("reason.HOLD_ENDED"));
  assert.equal((await call(actions, "find_booking", { holdId })).result.found, false);
});

test("each dialog action has its own words, and shows the details its contract lists", async () => {
  const site = await resetTab();
  const actions = await registry();
  const holdId = await held(actions);
  const before = holdsAndBookings();
  const label = (name) => site.t(`assistant.label.${name}`);
  const minutes = `${site.hotel.holdMinutes} minutes`;
  const cases = [
    ["hold_room", "write", STAY, [[label("room"), "Garden room"], [label("checkIn"), "10 February"], [label("nights"), "2"], [label("guests"), "2"], [label("holdMinutes"), minutes]]],
    ["release_hold", "write", { holdId }, [[label("room"), "Garden room"], [label("holdId"), holdId]]],
    ["extend_hold", "write", { holdId }, [[label("room"), "Garden room"], [label("holdId"), holdId], [label("extraMinutes"), minutes]]],
    ["book_room", "irreversible", bookArgs(holdId), null],
  ];
  for (const [action, effect, args, details] of cases) {
    const content = dialogContent(site, item(action, effect, args));
    assert.equal(content.refusal, undefined, `${action}: ${content.refusal}`);
    assert.ok(content.exact.startsWith(`${action} on ${BASE} (${effect})`));
    const { reviewDetails, slyReads = [] } = site.backend.contracts[action];
    const listed = reviewDetails.filter((name) => !slyReads.includes(name)).map(label); // the guest's lines are the review screen's alone (D-111)
    assert.deepEqual(content.details.map(([name]) => name), listed);
    if (details) assert.deepEqual(content.details, details);
  }
  // Building a dialog changes nothing.
  assert.equal(holdsAndBookings(), before);
});

test("a partner's action gets the runtime's dialog; this site's writes, alone or bundled, are declined with the pointer", async () => {
  const site = await resetTab();
  const actions = await registry();
  const seen = [];
  AssistantMount.defaultReview = async (items) => seen.push(items) && false;
  const partner = { action: "book_room", origin: "https://partner.example", effect: "irreversible", arguments: {} };
  assert.equal(await AssistantMount.review([partner]), false);
  assert.equal(await AssistantMount.review([partner, partner]), false);
  assert.deepEqual(seen, [[partner], [partner, partner]]);
  assert.equal(openDialogs().length, 0);
  // This site's actions, alone or bundled with others: nothing runs, no dialog opens, the agent gets the pointer.
  const holdId = await held(actions);
  const before = holdsAndBookings();
  const refOf = (name) => actions.catalog({ base: BASE, network: "seabreeze_hotel" }).find((entry) => entry.name === name).ref;
  const plan = [
    ...actions.prepare({ kind: "action", action: refOf("hold_room"), arguments: STAY }),
    ...actions.prepare({ kind: "action", action: refOf("book_room"), arguments: bookArgs(holdId) }),
  ];
  const pointer = site.t("assistant.noChatWrite");
  await assert.rejects(actions.execute(plan, AssistantMount.review, "test-bundle"), { message: pointer });
  await assert.rejects(actions.execute(plan.slice(0, 1), AssistantMount.review, "test-alone"), { message: pointer });
  assert.equal(openDialogs().length, 0);
  assert.equal(holdsAndBookings(), before);
});

test("the chat asks for a key only when the site needs one from the visitor", async () => {
  const engine = (fields) => ({ mockLLM: false, publisherFundedLLM: false, byokKey: "", ...fields });
  assert.equal(AssistantMount.needsKey(engine({})), true);
  assert.equal(AssistantMount.needsKey(engine({ byokKey: "demo" })), true);
  assert.equal(AssistantMount.needsKey(engine({ byokKey: "sk-visitor-0000" })), false);
  assert.equal(AssistantMount.needsKey(engine({ publisherFundedLLM: true })), false);
  assert.equal(AssistantMount.needsKey(engine({ mockLLM: true })), false);
});
