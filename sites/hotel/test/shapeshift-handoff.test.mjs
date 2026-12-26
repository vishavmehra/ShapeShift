// One dialog per write (decisions D-47), the site's half. SHAPESHIFT is simulated the way
// packages/core/src/boot.ts behaves: onActionConfirm shows ITS dialog and, on yes, calls
// `onConfirmed` (here gate.approved); `confirmWrite` shows its dialog for a write the runtime did
// not confirm. The real core side is tested in packages/core/test/ports/handoff.test.ts.
import assert from "node:assert/strict";
import test from "node:test";
// The harness comes first: it sets the page's globals, and write-gate.js reads the page origin when it loads.
import {
  BASE, STAY, approve, asTool, call, decline, gate, holdsAndBookings, ledger, load,
  openDialogs, registry, resetTab,
} from "./site_harness.mjs";
import { handOffTo } from "../js/write-gate.js";

/** What SHAPESHIFT's boot gives the site, with a counter for ITS dialogs. */
function shapeshift({ answer = true, confirmWrite = true } = {}) {
  const shown = [];
  const ports = confirmWrite
    ? { confirmWrite: async (item) => (shown.push(item.action), answer) }
    : {};
  const onActionConfirm = async (items) => {
    shown.push(...items.map((i) => i.action));
    if (answer) gate.approved(items); // boot's `onConfirmed`
    return answer;
  };
  return { shown, ports, onActionConfirm };
}

// The site's own gate (D-158): closed. The chat installs no dialog, so only SHAPESHIFT's can open it.
const closed = async () => false;
const siteGate = () => closed;

test("without SHAPESHIFT the gate is closed: a write is declined and no dialog opens", async () => {
  await resetTab();
  const loaded = await load();
  const actions = await registry();
  const before = holdsAndBookings();
  gate.askWrite = siteGate();
  const receipt = await asTool(loaded, actions, "hold_room", STAY);
  assert.equal(receipt.result.code, "DECLINED");
  assert.equal(openDialogs().length, 0);
  assert.equal(holdsAndBookings(), before);
});

test("with SHAPESHIFT, a write the model asks for shows ITS dialog and the site shows none", async () => {
  await resetTab();
  const loaded = await load();
  const actions = await registry();
  const ss = shapeshift();
  const undo = handOffTo(ss.ports);
  assert.notEqual(gate.askWrite, siteGate());
  const receipt = await asTool(loaded, actions, "hold_room", STAY);
  assert.equal(receipt.status, "succeeded");
  assert.deepEqual(ss.shown, ["hold_room"]);
  assert.equal(openDialogs().length, 0, "the site asked a second time");
  undo();
});

test("with SHAPESHIFT, a write from a tap or form shows ITS dialog once and the site none", async () => {
  await resetTab();
  const actions = await registry();
  const ss = shapeshift();
  handOffTo(ss.ports);
  const receipt = await call(actions, "hold_room", STAY, ss.onActionConfirm);
  assert.equal(receipt.status, "succeeded");
  assert.deepEqual(ss.shown, ["hold_room"]);
  assert.equal(openDialogs().length, 0, "the site asked a second time");
});

test("the approval is single use: the next write is asked about again", async () => {
  await resetTab();
  const actions = await registry();
  const ss = shapeshift();
  handOffTo(ss.ports);
  await call(actions, "hold_room", STAY, ss.onActionConfirm);
  assert.equal(ledger.take("hold_room", STAY), false, "the call left its approval behind");
  gate.approved([{ action: "hold_room", origin: BASE, effect: "write", arguments: STAY }]);
  assert.equal(ledger.take("hold_room", STAY), true);
  assert.equal(ledger.take("hold_room", STAY), false);
});

test("No in SHAPESHIFT's dialog holds nothing, shows no site dialog and leaves no approval", async () => {
  await resetTab();
  const loaded = await load();
  const actions = await registry();
  const before = holdsAndBookings();
  const ss = shapeshift({ answer: false });
  handOffTo(ss.ports);
  const tool = await asTool(loaded, actions, "hold_room", STAY);
  assert.equal(tool.result.code, "DECLINED");
  assert.equal(await call(actions, "hold_room", STAY, ss.onActionConfirm), undefined, "a declined confirm runs nothing (execute gives null)");
  assert.equal(holdsAndBookings(), before);
  assert.equal(openDialogs().length, 0);
  assert.equal(ledger.take("hold_room", STAY), false);
});

test("handing back closes the gate again: the next write is declined", async () => {
  await resetTab();
  const loaded = await load();
  const actions = await registry();
  gate.askWrite = siteGate();
  const undo = handOffTo(shapeshift().ports);
  undo();
  assert.equal(gate.askWrite, siteGate());
  const receipt = await asTool(loaded, actions, "hold_room", STAY);
  assert.equal(receipt.result.code, "DECLINED");
  assert.equal(openDialogs().length, 0);
});

test("SHAPESHIFT with no dialog of its own changes nothing: the gate stays closed", async () => {
  await resetTab();
  gate.askWrite = siteGate();
  for (const ports of [{}, undefined, null, { confirmWrite: "no" }]) {
    const undo = handOffTo(ports);
    assert.equal(gate.askWrite, siteGate());
    assert.equal(typeof undo, "function");
    undo();
    assert.equal(gate.askWrite, siteGate());
  }
});

test("a site with no dialog installed still denies a write (fail closed)", async () => {
  await resetTab();
  const loaded = await load();
  const actions = await registry();
  gate.askWrite = decline;
  const receipt = await asTool(loaded, actions, "hold_room", STAY, { confirm: approve });
  assert.equal(receipt.result.code, "DECLINED");
});
