// js/shapeshift-glue.js: the hotel's half of the SHAPESHIFT hand-off (decisions D-47, D-76), prepared before the
// core bundle exists. SHAPESHIFT is a fake here that records what the site gives it; the real calls are marked
// VERIFY IN SHAPESHIFT-BUNDLE in the glue and are proved once the bundle and boot composition land (G6, G7).
// The harness comes first: it sets the page's globals, and write-gate.js reads the page origin when it loads.
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import test from "node:test";
import { fileURLToPath } from "node:url";
import {
  BASE, STAY, approve, call, gate, ledger, readJson, registry, resetTab,
} from "./site_harness.mjs";
import { makeCopy } from "../js/copy.js";
import { connectShapeshift, mergedCopyTable } from "../js/shapeshift-glue.js";
import { reviewDetails } from "../js/assistant-review.js";

const coreCopy = readJson("../../packages/core/src/copy/en.json");

/** What the bundle exports that the glue uses, recording each call. */
function fakeCore({ confirmWrite = true } = {}) {
  const seen = { attach: [], copyText: [], detached: 0 };
  return {
    seen,
    createCopyText(table, glossary, locale) {
      seen.copyText.push({ table, glossary, locale });
      const t = makeCopy(Object.fromEntries(table.entries)).t;
      // Like the engine's: a key with no text, or a placeholder with no value, resolves to nothing.
      return (key, values) => {
        try {
          return t(key, values);
        } catch {
          return undefined;
        }
      };
    },
    attachRuntime(booted, options) {
      seen.attach.push({ booted, options });
      return {
        ...(confirmWrite ? { confirmWrite: async () => true } : {}),
        detach() {
          seen.detached += 1;
        },
      };
    },
  };
}

async function connect(extra = {}) {
  const site = await resetTab();
  const core = fakeCore(extra);
  const booted = { engine: {} };
  const link = connectShapeshift({ booted, core, site, coreCopy });
  return { site, core, booted, link, options: core.seen.attach[0].options };
}

test("the engine's copy and the site's make one table, and a key that is in both is an error", async () => {
  const site = await resetTab();
  const table = mergedCopyTable(coreCopy, site.copyFile);
  assert.ok(table.entries instanceof Map);
  assert.deepEqual(table.meta, site.copyFile.meta);
  assert.ok(table.entries.has("confirm.accept"), "an engine key");
  assert.ok(table.entries.has("assistant.label.total"), "a site key");
  assert.equal(table.entries.has("meta"), false);
  assert.equal(table.entries.size, Object.keys(coreCopy).length + Object.keys(site.copyFile).length - 2);
  const clash = { ...site.copyFile, "confirm.accept": { text: "Sure" } };
  assert.throws(() => mergedCopyTable(coreCopy, clash), (error) => /confirm\.accept/.test(error.message) && !/Sure/.test(error.message));
});

test("it gives SHAPESHIFT the booted runtime, the merged copy, the page's origin and the ledger's hand-off", async () => {
  const { site, core, booted, options } = await connect();
  assert.equal(core.seen.attach.length, 1);
  assert.equal(core.seen.attach[0].booted, booted);
  const [made] = core.seen.copyText;
  assert.equal(made.glossary, site.glossary);
  assert.equal(made.locale, site.hotel.locale);
  assert.ok(made.table.entries.has("confirm.accept") && made.table.entries.has("confirm.hold_room.heading"));
  assert.equal(options.onConfirmed, gate.approved, "hand-off 1 is the site's gate");
  assert.equal(typeof options.copy, "function");
  assert.equal(typeof options.reviewDetails, "function");
  assert.equal(options.pageOrigin, BASE, "an item for any other origin is declined by the engine (D-76)");
  assert.equal(options.untrackedTurns, true, "with no trace bus to read, any confirm is asked (D-79)");
});

// B-078: the stale-turn guard stays on. "A turn is in flight" is read from the runtime's trace bus, so a write dialog that
// arrives with no turn running is declined, and the runtime's own chat (which the engine cannot see) still gets its dialogs.
const run = (trace, phase, id, kind = "run") => trace.dispatchEvent(new CustomEvent("event", { detail: { phase, kind, id } }));

test("B-078: untrackedTurns is true only while a runtime turn is in flight, so the stale-turn guard works", async () => {
  const site = await resetTab();
  const core = fakeCore();
  const trace = new EventTarget();
  const link = connectShapeshift({ booted: { engine: {}, trace }, core, site, coreCopy });
  const { options } = core.seen.attach[0];
  assert.equal(options.untrackedTurns, false, "no turn is running: a dialog now is stale");
  run(trace, "start", "s1");
  assert.equal(options.untrackedTurns, true, "the runtime's chat is mid-turn");
  run(trace, "start", "s2", "model_call");
  run(trace, "end", "s2", "model_call");
  assert.equal(options.untrackedTurns, true, "another span ending does not end the turn");
  run(trace, "end", "s1"); // trace.fail also ends with phase "end"
  assert.equal(options.untrackedTurns, false, "the turn is over");
  link.disconnect();
  run(trace, "start", "s3");
  assert.equal(options.untrackedTurns, false, "after disconnect the bus is no longer read");
});

test("options the caller adds cannot replace the site's own parts", async () => {
  const site = await resetTab();
  const core = fakeCore();
  connectShapeshift({
    booted: {}, core, site, coreCopy,
    extra: { onConfirmed: () => {}, copy: () => "x", reviewDetails: () => ({}), pageOrigin: "https://evil.example", vault: "the vault" },
  });
  const { options } = core.seen.attach[0];
  assert.equal(options.onConfirmed, gate.approved);
  assert.equal(options.pageOrigin, BASE);
  assert.notEqual(options.copy("x"), "x");
  assert.equal(options.vault, "the vault", "an option the site has no opinion on passes through");
});

test("the site's dialog gives way to SHAPESHIFT's, and comes back with the approvals cleared", async () => {
  const site = await resetTab();
  const own = async () => true;
  gate.askWrite = own;
  const core = fakeCore();
  const link = connectShapeshift({ booted: {}, core, site, coreCopy });
  assert.notEqual(gate.askWrite, own);
  gate.approved([{ action: "hold_room", origin: BASE, effect: "write", arguments: STAY }]);
  link.disconnect();
  assert.equal(core.seen.detached, 1, "the runtime's own handlers are back");
  assert.equal(gate.askWrite, own, "the site's own dialog is back");
  assert.equal(ledger.take("hold_room", STAY), false, "an approval outlived the hand-off");
});

test("SHAPESHIFT with no dialog of its own leaves the site's dialog in place", async () => {
  const site = await resetTab();
  const own = async () => false;
  gate.askWrite = own;
  const core = fakeCore({ confirmWrite: false });
  const link = connectShapeshift({ booted: {}, core, site, coreCopy });
  assert.equal(gate.askWrite, own);
  link.disconnect();
  assert.equal(core.seen.detached, 1);
  assert.equal(gate.askWrite, own);
});

// What the dialog shows -------------------------------------------------------------------------------------

const ACTIONS = [
  ["hold_room", "write"],
  ["release_hold", "write"],
  ["extend_hold", "write"],
  ["book_room", "irreversible"],
];

async function heldRoom() {
  const actions = await registry();
  gate.askWrite = approve;
  const holdId = (await call(actions, "hold_room", STAY)).result.holdId;
  gate.askWrite = async () => false;
  return holdId;
}

const argsFor = (action, holdId) => (action === "hold_room" ? STAY : action === "book_room" ? { holdId, ...STAY } : { holdId });
const itemFor = (action, effect, holdId) => ({ action, origin: BASE, effect, arguments: argsFor(action, holdId) });

test("reviewDetails lists the contract's lines by copy key, every key resolves and every value is text", async () => {
  const { site, options, core } = await connect();
  const holdId = await heldRoom();
  const [{ table }] = core.seen.copyText;
  for (const [action, effect] of ACTIONS) {
    const lines = options.reviewDetails(itemFor(action, effect, holdId));
    // The dialog lists the contract's lines except the slyReads: the guest's name and email never reach it (R6, D-111).
    const contract = site.backend.contracts[action];
    const listed = contract.reviewDetails.filter((name) => !contract.slyReads?.includes(name));
    assert.deepEqual(Object.keys(lines), listed.map((name) => `assistant.label.${name}`), action);
    for (const name of contract.slyReads ?? []) assert.ok(!(`assistant.label.${name}` in lines), `${action}: ${name} is private`);
    for (const [key, value] of Object.entries(lines)) {
      assert.ok(table.entries.has(key), `${action}: ${key}`);
      assert.equal(typeof value, "string", `${action}: ${key}`);
      assert.notEqual(value, "false", `${action}: ${key} is a missing value`);
    }
  }
  const book = options.reviewDetails(itemFor("book_room", "irreversible", holdId));
  assert.equal(book["assistant.label.total"], "₹9,000", "the total, as the dialog the site makes shows it");
  assert.ok(book["assistant.label.cleaningFee"].includes("₹"));
});

test("reviewDetails shows what the site's own dialog shows", async () => {
  const { site, options } = await connect();
  const holdId = await heldRoom();
  const { dialogContent } = await import("../js/assistant-review.js");
  for (const [action, effect] of ACTIONS) {
    const item = itemFor(action, effect, holdId);
    const lines = Object.entries(options.reviewDetails(item)).map(([key, value]) => [site.t(key), value]);
    assert.deepEqual(lines, dialogContent(site, item).details, action);
  }
});

test("reviewDetails throws the site's reason for a call the site would refuse, so no dialog opens", async () => {
  const { site, options } = await connect();
  const holdId = await heldRoom();
  const refused = [
    ["hold_room", "write", { ...STAY, room: "no-such-room" }],
    ["hold_room", "write", { ...STAY, checkIn: "2020-01-01" }],
    ["release_hold", "write", { holdId: "H-9999" }],
    ["extend_hold", "write", { holdId: "H-9999" }],
    ["book_room", "irreversible", { holdId: "H-9999", ...STAY }],
    ["book_room", "irreversible", { holdId, ...STAY, nights: STAY.nights + 1 }],
  ];
  for (const [action, effect, args] of refused) {
    assert.throws(
      () => options.reviewDetails({ action, origin: BASE, effect, arguments: args }),
      (error) => error instanceof Error && error.message.length > 0 && !/undefined|\[object/.test(error.message),
      `${action} ${JSON.stringify(args)}`,
    );
  }
  assert.throws(() => reviewDetails(site, { action: "search_rooms", origin: BASE, effect: "read", arguments: {} }), Error);
  assert.throws(() => reviewDetails(site, { action: "nothing", origin: BASE, effect: "write", arguments: {} }), Error);
});

test("every word the engine's dialog looks up for these four actions is in the table, and needs no value", async () => {
  const { core } = await connect();
  const [{ table }] = core.seen.copyText;
  const text = (key) => table.entries.get(key)?.text;
  for (const [action, effect] of ACTIONS) {
    // The lookup order of createDialogConfirm: the action's own key, then the generic one for its effect.
    const own = (part) => text(`confirm.${action}.${part}`);
    const heading = own("heading") ?? text(`confirm.heading.${effect}`);
    assert.ok(heading, `${action} has no heading`);
    assert.ok(own("heading"), `${action} has no wording of its own: the generic heading would hide which room`);
    assert.ok(own("accept") && own("decline"), `${action} buttons`);
    for (const part of ["heading", "body", "accept", "decline"]) {
      const key = `confirm.${action}.${part}`;
      if (table.entries.has(key)) {
        assert.doesNotMatch(table.entries.get(key).text, /⟦/, `${key}: the engine looks it up with no values`);
        assert.equal(table.entries.get(key).noModel, true, `${key} is commitment copy: no model wording (D-78)`);
      }
    }
    if (!own("body")) assert.ok(text(`confirm.body.${effect}`) || effect === "write", `${action} body`);
  }
});

test("the hold dialog still says an earlier hold is released, and the booking dialog names no price in its words", async () => {
  const { core } = await connect();
  const [{ table }] = core.seen.copyText;
  assert.match(table.entries.get("confirm.hold_room.body").text, /If you already hold a room, we release that hold\. Nothing is charged\./);
  for (const [action] of ACTIONS) {
    for (const part of ["heading", "body", "accept", "decline"]) {
      const entry = table.entries.get(`confirm.${action}.${part}`);
      if (entry) assert.doesNotMatch(entry.text, /[₹$€£]|\d/, `${action}.${part}: figures belong in the lines, which the site formats`);
    }
  }
});

// Where it is wired ---------------------------------------------------------------------------------------

test("only js/shaped-start.js loads the glue (the home page's chooser starts Site mode through it), and no page does", () => {
  const root = fileURLToPath(new URL("..", import.meta.url));
  const files = (dir) => readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = `${dir}/${entry.name}`;
    if (entry.isDirectory()) return ["test", "runtime", "shapeshift"].includes(entry.name) ? [] : files(path);
    return /\.(html|js|mjs|json)$/.test(entry.name) ? [path] : [];
  });
  const users = files(root.replaceAll("\\", "/")).filter((file) => !file.endsWith("js/shapeshift-glue.js") && /shapeshift-glue/.test(readFileSync(file, "utf8")));
  assert.deepEqual(users.map((file) => file.slice(root.length)), ["/js/shaped-start.js"]);
});

test("the glue marks the bundle calls it cannot prove yet", () => {
  const source = readFileSync(new URL("../js/shapeshift-glue.js", import.meta.url), "utf8");
  assert.match(source, /VERIFY IN SHAPESHIFT-BUNDLE: .*attachRuntime/);
  assert.match(source, /VERIFY IN SHAPESHIFT-BUNDLE: .*createCopyText/);
});
