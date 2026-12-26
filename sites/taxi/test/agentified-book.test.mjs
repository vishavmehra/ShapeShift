// Checks for the actions that need the visitor's answer: the booking (irreversible), the cancellation
// (both irreversible, D-120) and their dialogs (skill templates/tests/agentified.test.mjs, shaped for this site).
import assert from "node:assert/strict";
import test from "node:test";
import { dialogContent } from "../js/assistant-review.js";
import { dispatchToolCall } from "../runtime/runner.js";
import {
  AssistantMount, BASE, DETAILS, RIDE, ScriptedModel, approve, asTool, call, chatInput, context, decline,
  dialogDetails, gate, load, nextDialog, openDialogs, press, registry, resetTab, scope, storedState, tool,
} from "./site_harness.mjs";

const quoteOf = async (actions, ride = RIDE) => (await call(actions, "get_ride_quote", ride)).result.quoteId;
const bookArgs = async (actions, ride = RIDE) => ({ quoteId: await quoteOf(actions, ride), ...ride });
const item = (action, effect, args) => ({ action, origin: BASE, effect, arguments: args });
const review = { confirm: AssistantMount.review, slyData: DETAILS };
/** A booked ride, as a visitor who asked for one has it. */
async function booked(actions) {
  gate.askWrite = approve;
  const receipt = await call(actions, "book_ride", await bookArgs(actions), approve, DETAILS);
  assert.equal(receipt.result.status, "confirmed", JSON.stringify(receipt));
  gate.askWrite = decline;
  return receipt.result.bookingId;
}

test("the booking tool is hidden without a confirmation handler, and a decline changes nothing", async () => {
  await resetTab();
  const loaded = await load();
  const actions = await registry();
  const hidden = context(loaded, actions, new ScriptedModel([]), undefined);
  assert.equal(await tool(loaded, hidden, "book_ride"), undefined);
  const before = storedState();
  const receipt = await asTool(loaded, actions, "book_ride", await bookArgs(actions), { confirm: decline, slyData: DETAILS });
  assert.equal(receipt.status, "cancelled");
  assert.equal(storedState(), before);
});

test("the dialog shows every fare line and the real call; only its confirm button books", async () => {
  const site = await resetTab();
  const loaded = await load();
  const actions = await registry();
  const args = await bookArgs(actions);
  const before = storedState();
  const label = (name) => site.t(`assistant.label.${name}`);
  // Escape and the decline button decline. Focus then returns to the chat input.
  for (const answer of [null, site.t("assistant.dialog.book_ride.decline")]) {
    chatInput.focused = false;
    const running = asTool(loaded, actions, "book_ride", args, review);
    const dialog = await nextDialog();
    assert.equal(dialog.children[0].textContent, site.t("assistant.dialog.book_ride.title"));
    assert.equal(dialog.children[0].autofocus, true);
    assert.equal(dialog.children[0].tabIndex, -1);
    assert.deepEqual(dialogDetails(dialog), [
      [label("pickup"), "Harbour Airport"],
      [label("dropoff"), "Seabreeze Hotel"],
      [label("pickupAt"), "10 February at 14:30"],
      [label("passengers"), "2 passengers"],
      [label("vehicle"), "Standard car"],
      [label("baseFare"), "₹150"],
      [label("perKm"), "₹22"],
      [label("distanceFare"), "₹396 (18 km at ₹22 a km)"],
      [label("total"), "₹546"],
      [label("cancellation"), site.backend.helpers.termOf("T.freeCancel1h")],
    ]);
    assert.match(dialog.children[1].textContent, /₹546/);
    // The exact call, with no passenger details in it.
    assert.equal(dialog.children[3].children[1].textContent, `book_ride on ${BASE} (irreversible)\n${JSON.stringify(args, null, 2)}`);
    press(dialog, answer);
    assert.equal((await running).status, "cancelled");
    assert.equal(chatInput.focused, true, "focus did not return to the chat input");
    assert.equal(storedState(), before);
  }
  // The confirm button books. The trace, the receipt and the stored state hold no passenger details.
  const ctx = context(loaded, actions, new ScriptedModel([]), AssistantMount.review, DETAILS);
  const running = dispatchToolCall(ctx, await tool(loaded, ctx, "book_ride"), args, null, []);
  press(await nextDialog(), site.t("assistant.dialog.book_ride.confirm"));
  const receipt = await running;
  assert.equal(receipt.status, "succeeded");
  assert.deepEqual(receipt.result, { bookingId: "HT-3150", total: 546, status: "confirmed" });
  for (const text of [JSON.stringify(receipt), JSON.stringify(ctx.trace.export()), storedState()]) {
    for (const secret of ["Asha", "Verma", "98765", "43210"]) assert.ok(!text.includes(secret), `${secret} leaked`);
  }
  assert.equal((await call(actions, "get_booking", { quoteId: args.quoteId })).result.bookingId, "HT-3150", "reconcile by quoteId finds it");
  // The same quote does not book twice.
  const again = await asTool(loaded, actions, "book_ride", args, { confirm: approve, slyData: DETAILS });
  assert.equal(again.result.code, "QUOTE_USED");
});

test("without the passenger's details the confirmed booking is refused with the fare-page reason", async () => {
  const site = await resetTab();
  const loaded = await load();
  const actions = await registry();
  const args = await bookArgs(actions);
  const running = asTool(loaded, actions, "book_ride", args, { confirm: AssistantMount.review });
  press(await nextDialog(), site.t("assistant.dialog.book_ride.confirm"));
  const receipt = await running;
  assert.equal(receipt.result.ok, false);
  assert.equal(receipt.result.code, "DETAILS_INVALID");
  assert.equal(receipt.result.reason, site.t("reason.DETAILS_INVALID"));
  assert.equal((await call(actions, "get_booking", { quoteId: args.quoteId })).result.found, false);
});

test("a booking the site would refuse opens no dialog and gives the same reason as the site", async () => {
  const site = await resetTab();
  const loaded = await load();
  const actions = await registry();
  const good = await bookArgs(actions);
  const refused = [
    ["QUOTE_CHANGED", { ...good, passengers: 3 }],
    ["QUOTE_CHANGED", { ...good, quoteId: "Q-00000000" }],
    ["SAME_PLACE", { ...good, dropoff: "airport" }],
    ["DATE_RANGE", { ...good, pickupDate: "2027-06-01" }],
    ["TOO_SOON", { ...good, pickupDate: "2026-12-21", pickupTime: "12:10" }],
  ];
  for (const [code, args] of refused) {
    const direct = await asTool(loaded, actions, "book_ride", args, { confirm: approve, slyData: DETAILS });
    assert.equal(direct.result.code, code, `${code}: ${direct.result.reason}`);
    const content = dialogContent(site, item("book_ride", "irreversible", args));
    assert.equal(content.refusal, direct.result.reason, "the dialog check copies no rule: it asks the backend");
    await assert.rejects(asTool(loaded, actions, "book_ride", args, review), { message: direct.result.reason });
    assert.equal(openDialogs().length, 0, `A dialog opened for ${code}`);
  }
  assert.equal(storedState(), null, "a refusal stored something");
});

test("cancelling is irreversible (D-120): hidden without a confirmation handler, a decline cancels nothing, only the confirm button cancels", async () => {
  const site = await resetTab();
  const loaded = await load();
  const actions = await registry();
  const bookingId = await booked(actions);
  const hidden = context(loaded, actions, new ScriptedModel([]), undefined);
  assert.equal(await tool(loaded, hidden, "cancel_booking"), undefined);
  const args = { bookingId };
  const label = site.t("assistant.dialog.cancel_booking.decline");
  for (const answer of [null, label]) {
    chatInput.focused = false;
    const running = asTool(loaded, actions, "cancel_booking", args, review);
    const dialog = await nextDialog();
    assert.equal(dialog.children[0].textContent, site.t("assistant.dialog.cancel_booking.title"));
    assert.equal(dialog.children[3].children[1].textContent, `cancel_booking on ${BASE} (irreversible)\n${JSON.stringify(args, null, 2)}`);
    press(dialog, answer);
    assert.equal((await running).status, "cancelled");
    assert.equal(chatInput.focused, true, "focus did not return to the chat input");
    assert.equal((await call(actions, "get_booking", { bookingId })).result.status, "confirmed");
  }
  // An approval from the runtime alone is not enough off the top page: with no dialog answered, the site's own gate declines.
  const unasked = await asTool(loaded, actions, "cancel_booking", args, { confirm: approve });
  assert.equal(unasked.result.code, "DECLINED");
  assert.equal((await call(actions, "get_booking", { bookingId })).result.status, "confirmed");
  const running = asTool(loaded, actions, "cancel_booking", args, review);
  press(await nextDialog(), site.t("assistant.dialog.cancel_booking.confirm"));
  const done = await running;
  assert.deepEqual(done.result, { bookingId, status: "cancelled" });
  assert.equal(openDialogs().length, 0, "the site asked a second time after the runtime's dialog");
  // The reconcile read after an unknown outcome: by bookingId it shows the status.
  assert.equal((await call(actions, "get_booking", { bookingId })).result.status, "cancelled");
  // A refusal the visitor can do nothing about opens no dialog and gives the site's reason.
  for (const [code, refused] of [["ALREADY_CANCELLED", args], ["BOOKING_UNKNOWN", { bookingId: "HT-9999" }]]) {
    const direct = await asTool(loaded, actions, "cancel_booking", refused, { confirm: approve });
    assert.equal(direct.result.code, code);
    await assert.rejects(asTool(loaded, actions, "cancel_booking", refused, review), { message: direct.result.reason });
    assert.equal(openDialogs().length, 0, `A dialog opened for ${code}`);
  }
});

test("each dialog action has its own words, and shows the details its contract lists", async () => {
  const site = await resetTab();
  const actions = await registry();
  const bookingId = await booked(actions);
  const before = storedState();
  const label = (name) => site.t(`assistant.label.${name}`);
  const fresh = { ...RIDE, pickupTime: "16:00" };
  const cases = [
    ["book_ride", "irreversible", await bookArgs(actions, fresh)],
    ["cancel_booking", "irreversible", { bookingId }],
  ];
  const words = new Set();
  for (const [action, effect, args] of cases) {
    const content = dialogContent(site, item(action, effect, args));
    assert.equal(content.refusal, undefined, `${action}: ${content.refusal}`);
    for (const key of ["title", "sentence", "confirm", "decline"]) assert.ok(content[key], `${action}.${key} is empty`);
    // "Cancel", "OK" or "Confirm" does not say what the button does.
    for (const key of ["confirm", "decline"]) assert.ok(!["Cancel", "OK", "Confirm"].includes(content[key]), `${action}.${key}`);
    assert.ok(content.exact.startsWith(`${action} on ${BASE} (${effect})`));
    assert.deepEqual(content.details.map(([name]) => name), site.backend.contracts[action].reviewDetails.map(label));
    words.add(content.title);
  }
  assert.equal(words.size, cases.length, "two actions share a title");
  assert.deepEqual(dialogContent(site, item("cancel_booking", "irreversible", { bookingId })).details, [
    [label("bookingId"), bookingId],
    [label("pickup"), "Harbour Airport"],
    [label("dropoff"), "Seabreeze Hotel"],
    [label("pickupAt"), "10 February at 14:30"],
    [label("cancellation"), site.backend.helpers.termOf("T.freeCancel1h")],
  ]);
  assert.equal(storedState(), before, "building a dialog changed the state");
});

test("a partner's action, or a chat form with several actions, gets the runtime's dialog or runs nothing", async () => {
  const site = await resetTab();
  const actions = await registry();
  const seen = [];
  AssistantMount.defaultReview = async (items) => seen.push(items) && false;
  const partner = { action: "book_ride", origin: "https://partner.example", effect: "irreversible", arguments: {} };
  assert.equal(await AssistantMount.review([partner]), false);
  assert.equal(await AssistantMount.review([partner, partner]), false);
  assert.deepEqual(seen, [[partner], [partner, partner]]);
  assert.equal(openDialogs().length, 0);
  // This site's actions bundled with others: nothing runs, no dialog opens, the agent is told why.
  const bookingId = await booked(actions);
  const before = storedState();
  const refOf = (name) => actions.catalog(scope()).find((entry) => entry.name === name).ref;
  const plan = [
    ...actions.prepare({ kind: "action", action: refOf("cancel_booking"), arguments: { bookingId } }),
    ...actions.prepare({ kind: "action", action: refOf("book_ride"), arguments: await bookArgs(actions, { ...RIDE, pickupTime: "16:00" }) }),
  ];
  const bundled = site.t("assistant.bundle", { P1: site.t("assistant.dialog.cancel_booking.confirm") });
  await assert.rejects(actions.execute(plan, AssistantMount.review, "test-bundle"), { message: bundled });
  assert.equal(openDialogs().length, 0);
  assert.equal(storedState(), before);
});

test("the chat asks for a key only when the site needs one from the visitor", async () => {
  const engine = (fields) => ({ mockLLM: false, publisherFundedLLM: false, byokKey: "", ...fields });
  assert.equal(AssistantMount.needsKey(engine({})), true);
  assert.equal(AssistantMount.needsKey(engine({ byokKey: "demo" })), true);
  assert.equal(AssistantMount.needsKey(engine({ byokKey: "sk-visitor-0000" })), false);
  assert.equal(AssistantMount.needsKey(engine({ publisherFundedLLM: true })), false);
  assert.equal(AssistantMount.needsKey(engine({ mockLLM: true })), false);
});
