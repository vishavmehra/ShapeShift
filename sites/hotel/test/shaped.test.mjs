// The home page's hand-off to SHAPESHIFT's Site mode (js/shaped-basis.js, js/shaped-start.js), on a
// fake engine bundle: what startSite is given, and that anything missing fails closed. The real
// bundle in a real browser is proven in tests/e2e/gate.spec.ts.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { contracts } from "../backend/contracts.js";
import { contractList, currencyOf, priceFieldsOf, reviewBasisFor } from "../js/shaped-basis.js";
import { FILES, localeFromNeeds, startShaped } from "../js/shaped-start.js";
import { readJson } from "./site_harness.mjs";

const hotel = readJson("data/hotel.json");
const site = { backend: { contracts }, copyFile: readJson("copy/en.json"), glossary: readJson("glossary.json"), hotel };
const coreCopy = readJson("../../packages/core/src/copy/en.json");
const base = new URL("http://localhost:9500/");

test("the action list carries each contract's effect, schemas and the PII it reads", () => {
  const list = contractList(contracts);
  assert.deepEqual(list.map((c) => c.name), Object.keys(contracts));
  const book = list.find((c) => c.name === "book_room");
  assert.equal(book.effect, "irreversible");
  assert.deepEqual(book.slyData, { reads: ["guestName", "guestEmail"], writes: [] });
  assert.equal(list.find((c) => c.name === "search_rooms").slyData, undefined);
});

test("price fields are the schema's x-ss-kind price properties, at any depth", () => {
  assert.deepEqual(priceFieldsOf(contracts.quote_stay.outputSchema).sort(), ["cleaningFee", "roomCost", "total"]);
  assert.ok(priceFieldsOf(contracts.search_rooms.outputSchema).includes("pricePerNight"), "inside the rooms array");
  assert.deepEqual(priceFieldsOf(contracts.release_hold.outputSchema), []);
  const inr = currencyOf(contractList(contracts), "INR");
  assert.equal(inr("total"), "INR");
  assert.equal(inr("pricePerNight"), "INR");
  assert.equal(inr("guests"), undefined);
});

test("the review basis is for the booking only: its details, the aliases and the quote's prices", () => {
  const basis = reviewBasisFor(contractList(contracts), contracts);
  assert.equal(basis("hold_room"), undefined);
  assert.equal(basis("release_hold"), undefined);
  const book = basis("book_room");
  assert.deepEqual(book.reviewDetails, contracts.book_room.reviewDetails);
  assert.deepEqual(book.aliases, { room: "name", cancellation: "cancellationTerm" });
  assert.deepEqual([...book.priceFields].sort(), ["cleaningFee", "roomCost", "total"]);
  assert.throws(() => reviewBasisFor(contractList(contracts), { ...contracts, book_room: {} }), /reviewDetails/);
});

/** A bundle whose calls are recorded; every file the glue reads is served from disk. */
function fakeCore(record, over = {}) {
  const check = () => true;
  return {
    buildCopyTables: (file, others, options) => {
      record.table = { file, others, options };
      const table = { meta: file.meta, entries: new Map() };
      return { ok: true, for: () => table, fileFor: () => file, languages: Object.keys(others) };
    },
    createDomSandboxPort: (deps) => ((record.sandbox = deps), { runAxe: async () => ({ violations: [] }), facts: () => ({ controls: [], headings: [1], liveRegions: 0, positiveTabIndex: 0 }) }),
    loadRecordStore: async (deps) => ((record.recordsAsked = deps), record.store ?? null),
    createDomSurface: (deps) => ((record.surface = deps), { root: deps.root, show: async () => {} }),
    // The two input extensions: offered, not started; each registration hands back its own unregister.
    voiceExtension: (options) => ({ name: 'voice', options }),
    headExtension: (options) => ({ name: 'head', options }),
    registerExtension: (extension) => ((record.extensions ??= []).push(extension.name), () => (record.unregistered = [...(record.unregistered ?? []), extension.name])),
    startSite: (booted, options) => {
      record.booted = booted;
      record.start = options;
      return { ok: true, ports: { confirmWrite: async () => true }, site: {}, stop: () => (record.stopped = true) };
    },
    validators: { flowGraph: check, siteSpec: check, plan: check },
    ...over,
  };
}
const served = { [FILES.flows]: readJson("shapeshift-flows.json"), [FILES.spec]: readJson("shapeshift-spec.json"), [FILES.coreCopy]: coreCopy, [FILES.catalogSchema]: { $defs: {} } };
const getJson = async (href) => {
  const name = href.slice(base.href.length);
  if (!(name in served)) throw new Error(`not served: ${name}`);
  return served[name];
};
const doc = { name: "document" };
const root = { name: "root" };
const original = { name: "original" };
const run = (core, over = {}) => startShaped({ core, booted: { name: "booted" }, site, mode: "one-step", root, original, doc, base, getJson, ...over });

test("the tab's session storage goes to startSite as the flow log, under a key Forget me wipes (F-08); no storage or an older bundle gives none", async () => {
  const tabStorage = { name: "sessionStorage" };
  const record = {};
  await run(fakeCore(record, { storageFlowLog: (store, key) => ({ store, key }) }), { tabStorage });
  assert.equal(record.start.flowLog.store, tabStorage);
  assert.match(record.start.flowLog.key, /^ss\./);
  const none = {};
  await run(fakeCore(none, { storageFlowLog: () => ({}) }), { tabStorage: null });
  assert.equal("flowLog" in none.start, false);
  const older = {};
  await run(fakeCore(older), { tabStorage });
  assert.equal("flowLog" in older.start, false);
});

test("voice and head are registered before startSite, never loaded at start, and removed again on stop", async () => {
  const record = {};
  const boot = await run(fakeCore(record));
  assert.deepEqual(record.extensions, ["voice", "head"]);
  assert.equal(record.unregistered, undefined);
  boot.stop();
  assert.deepEqual(record.unregistered, ["voice", "head"]);
});

test("untrackedTurns follows the runtime's run spans (B-078): a function, true only while a turn is open, released on stop", async () => {
  const trace = new EventTarget();
  const span = (phase, id) => trace.dispatchEvent(new CustomEvent("event", { detail: { phase, kind: "run", id } }));
  const record = {};
  const boot = await startShaped({ core: fakeCore(record), booted: { name: "booted", trace }, site, mode: "one-step", root, original, doc, base, getJson });
  const turns = record.start.untrackedTurns;
  assert.equal(typeof turns, "function");
  assert.equal(turns(), false, "no turn is running: a dialog now is stale");
  span("start", "r1");
  assert.equal(turns(), true);
  span("end", "r1");
  assert.equal(turns(), false);
  boot.stop();
  span("start", "r2");
  assert.equal(turns(), false, "after stop the bus is no longer read");
});

test("a refused start leaves no input extension registered", async () => {
  const record = {};
  const refused = await run(fakeCore(record, { startSite: () => ({ ok: false, errors: [{ code: "x", detail: "y" }] }) }));
  assert.equal(refused.ok, false);
  assert.deepEqual(record.unregistered, ["voice", "head"]);
});

test("startSite gets the files, the engine's own validators, the review basis and the one #ss-root", async () => {
  const record = {};
  const core = fakeCore(record);
  const boot = await run(core);
  assert.equal(boot.ok, true);
  const o = record.start;
  assert.equal(o.mode, "one-step");
  assert.equal(o.siteLocale, "en-IN");
  assert.equal(o.root, root, "the keyboard adapter and the intent bus read the same element the surface draws in");
  assert.equal(record.surface.root, root);
  assert.equal(record.surface.original, original);
  assert.equal(o.surface.root, root);
  assert.equal(o.validateGraph, core.validators.flowGraph, "the CSP has no unsafe-eval: the bundle's precompiled validators");
  assert.equal(o.validateSpec, core.validators.siteSpec);
  assert.equal(o.validatePlan, core.validators.plan);
  assert.equal(o.review("book_room").reviewDetails.length, contracts.book_room.reviewDetails.length);
  assert.equal(o.contracts.find((c) => c.name === "hold_room").effect, "write");
  assert.equal(o.untrackedTurns, true);
  assert.equal(typeof o.onConfirmed, "function");
  assert.equal(typeof o.reviewDetails, "function");
  assert.equal(record.booted.name, "booted");
  // The surface and startSite use one copy table: the engine's and the site's together, checked for D-92 against the effects.
  assert.ok("mode.legend" in record.start.copyFile && "action.book_room.label" in record.start.copyFile);
  assert.equal(record.table.options.effects.get("book_room"), "irreversible");
});

test("the surface gets the site's signed records, read from attest/ beside the pages; none shipped is null, and the live audit runs (D-77)", async () => {
  const record = {};
  await run(fakeCore(record));
  assert.equal(record.surface.records, null);
  assert.equal(record.recordsAsked.catalogSchema, record.start.catalogSchema, "the records are checked against the same catalog schema the compiler loads");
  const asked = [];
  await record.recordsAsked.readJson("records.json").catch(() => asked.push("records.json"));
  assert.deepEqual(asked, ["records.json"], "a missing attest/ file rejects, which the store turns into null");
  const withStore = {};
  withStore.store = { keys: {}, catalogHash: "h", recordFor: () => undefined };
  await run(fakeCore(withStore));
  assert.equal(withStore.surface.records, withStore.store);
});

test("the audit frame loads the same-origin bundle and axe, and the page's own stylesheet, so it is laid out as the page is (D-122)", async () => {
  const record = {};
  await run(fakeCore(record));
  const s = record.sandbox;
  assert.equal(s.host, doc);
  assert.equal(s.axeUrl, `${base.href}shapeshift/audit-axe.js`);
  assert.equal(s.catalogUrl, `${base.href}shapeshift/shapeshift.js`);
  assert.deepEqual(s.stylesheets, [`${base.href}css/site.css`, `${base.href}shapeshift/shapeshift.css`]);
});

test("a data file that does not load, or a copy key in both tables, or a refused boot, fails closed with nothing started", async () => {
  const record = {};
  const gone = await run(fakeCore(record), { getJson: async () => { throw new Error("404"); } });
  assert.equal(gone.ok, false);
  assert.equal(record.start, undefined);
  const clash = await run(fakeCore(record), { site: { ...site, copyFile: { ...site.copyFile, "mode.legend": { text: "x" } } } });
  assert.equal(clash.ok, false);
  assert.match(clash.errors[0].detail, /mode\.legend/);
  const refused = await run(fakeCore(record, { startSite: () => ({ ok: false, errors: [{ code: "CONFIG", detail: "x", at: "boot" }] }) }));
  assert.equal(refused.ok, false);
  const noTable = await run(fakeCore(record, { buildCopyTables: () => ({ ok: false, errors: [{ code: "VALIDATION", detail: "k", at: "text" }] }) }));
  assert.equal(noTable.ok, false);
});

test("stop() gives the site's own write dialog back and then stops the shell", async () => {
  const { gate } = await import("../js/write-gate.js");
  const own = gate.askWrite;
  const record = {};
  const boot = await run(fakeCore(record));
  assert.notEqual(gate.askWrite, own, "a model-tool write now asks through SHAPESHIFT's dialog (D-47)");
  boot.stop();
  assert.equal(gate.askWrite, own);
  assert.equal(record.stopped, true);
});

test("the surface says which rules refused a screen, by name and never by content", async () => {
  const record = {};
  const warnings = [];
  const warn = console.warn;
  console.warn = (...args) => warnings.push(args.join(" "));
  try {
    await run(fakeCore(record, { createDomSurface: (deps) => ({ root: deps.root, show: async () => { throw Object.assign(new Error("screen refused"), { errors: [{ code: "INVARIANT", at: "compile.invariants.I5", detail: "I5: x" }] }); } }) }));
    await assert.rejects(() => record.start.surface.show({}, {}), /screen refused/);
  } finally {
    console.warn = warn;
  }
  assert.match(warnings.join("\n"), /INVARIANT compile\.invariants\.I5: I5: x/);
});

test("the chooser's names and hints are the core's mode.* copy, and the hotel has no copy of its own for them", () => {
  const core = JSON.parse(readFileSync(new URL("../../../packages/core/src/copy/en.json", import.meta.url), "utf8"));
  const home = readFileSync(new URL("../index.html", import.meta.url), "utf8");
  const decode = (s) => s.replace(/&amp;/g, "&").replace(/&#39;|&apos;/g, "'").replace(/&quot;/g, '"');
  for (const [mode, stem] of [["lean", "lean"], ["large-simple", "large_simple"], ["one-step", "one_step"]]) {
    const button = home.match(new RegExp(`data-shaped-mode="${mode}"[^>]*>([^<]*)</button>`))?.[1];
    const hint = home.match(new RegExp(`id="shaped-${mode}-hint">([^<]*)</span>`))?.[1];
    assert.equal(decode(button), core[`mode.${stem}.name`].text, `${mode} name`);
    assert.equal(decode(hint), core[`mode.${stem}.hint`].text, `${mode} hint`);
  }
  const own = JSON.parse(readFileSync(new URL("../copy/en.json", import.meta.url), "utf8"));
  assert.deepEqual(Object.keys(own).filter((key) => key.startsWith("shaped.mode")), [], "a site-level mode name");
});

test("another language: its two tables are merged and handed over; with no files the boot goes on in English", async () => {
  const hiCore = JSON.parse(readFileSync(new URL("../../../packages/core/src/copy/hi.json", import.meta.url), "utf8"));
  const hiSite = readJson("copy/hi.json");
  const withHindi = async (href) => {
    const name = href.slice(base.href.length);
    if (name === FILES.languageCore("hi")) return hiCore;
    if (name === FILES.languageSite("hi")) return hiSite;
    return getJson(href);
  };
  const record = {};
  const hindi = await run(fakeCore(record), { getJson: withHindi, locale: "hi-IN" });
  assert.equal(hindi.ok, true);
  assert.deepEqual(Object.keys(record.start.copyFiles), ["hi"]);
  assert.equal(record.start.copyFiles.hi.meta.locale, "hi-IN");
  assert.equal(record.start.siteLocale, "hi-IN");
  assert.equal(typeof record.surface.copyFor, "function");

  const none = {};
  const english = await run(fakeCore(none), { locale: "hi-IN" }); // `getJson` serves no Hindi file: a 404 is "no Hindi", not a failed boot
  assert.equal(english.ok, true);
  assert.deepEqual(none.start.copyFiles, {});
});

test("the control surface's saved choice reaches startSite: the profile's language, its measured needs, and every shipped language loads", async () => {
  const hiCore = JSON.parse(readFileSync(new URL("../../../packages/core/src/copy/hi.json", import.meta.url), "utf8"));
  const hiSite = readJson("copy/hi.json");
  const withHindi = async (href) => {
    const name = href.slice(base.href.length);
    if (name === FILES.languageCore("hi")) return hiCore;
    if (name === FILES.languageSite("hi")) return hiSite;
    return getJson(href);
  };
  const needs = { "language.read": { value: "hi-IN", src: "user" }, "pointer.targetPx": { value: 56, src: "measured" } };
  const record = {};
  const boot = await run(fakeCore(record), { getJson: withHindi, needs });
  assert.equal(boot.ok, true);
  assert.equal(record.start.siteLocale, "hi-IN", "the profile's language, not the site's");
  assert.deepEqual(record.start.needs, needs);
  assert.deepEqual(Object.keys(record.start.copyFiles), ["hi"]);

  // A visitor in English still gets Hindi's tables, so choosing Hindi later redraws the page without a second start.
  const english = {};
  await run(fakeCore(english), { getJson: withHindi });
  assert.equal(english.start.siteLocale, "en-IN");
  assert.deepEqual(Object.keys(english.start.copyFiles), ["hi"]);
  assert.equal("needs" in english.start, false, "the chooser's plain modes carry no needs");
});

test("a language table that does not check never stops an English start", async () => {
  const record = {};
  let calls = 0;
  const core = fakeCore(record, {
    buildCopyTables: (file, others) => {
      calls += 1;
      if (Object.keys(others).length > 0) return { ok: false, errors: [{ code: "COPY_MISSING", at: "hi.x", detail: "not shown" }] };
      const table = { meta: file.meta, entries: new Map() };
      return { ok: true, for: () => table, fileFor: () => file, languages: [] };
    },
  });
  const hiCore = JSON.parse(readFileSync(new URL("../../../packages/core/src/copy/hi.json", import.meta.url), "utf8"));
  const hiSite = readJson("copy/hi.json");
  const served = async (href) => {
    const name = href.slice(base.href.length);
    if (name === FILES.languageCore("hi")) return hiCore;
    if (name === FILES.languageSite("hi")) return hiSite;
    return getJson(href);
  };
  const english = await run(core, { getJson: served });
  assert.equal(english.ok, true, "English starts");
  assert.equal(calls, 2, "tried with Hindi, then without");
  assert.deepEqual(record.start.copyFiles, {});
  const hindi = await run(core, { getJson: served, locale: "hi-IN" });
  assert.equal(hindi.ok, false, "a visitor who asked for Hindi is not silently given English");
});

test("the profile's language is read only when it is a locale", () => {
  assert.equal(localeFromNeeds({ "language.read": { value: "hi-IN", src: "user" } }), "hi-IN");
  assert.equal(localeFromNeeds({ "language.read": { value: "en", src: "user" } }), "en");
  for (const bad of [undefined, {}, { "language.read": { value: "Hindi", src: "user" } }, { "language.read": { value: 5, src: "user" } }, { "language.read": { value: "hi-in", src: "user" } }]) {
    assert.equal(localeFromNeeds(bad), null);
  }
});

test("the glue's vault is the shell's vault, so Forget me can empty it (R6)", async () => {
  const mine = { name: "vault" };
  const record = {};
  await run(fakeCore(record), { vault: mine });
  assert.equal(record.start.vault, mine);
  const plain = {};
  await run(fakeCore(plain));
  assert.equal("vault" in plain.start, false, "no vault given: the shell makes its own");
});

test("the searched layouts the site ships reach startSite (T-664); a bundle without loadShipped, or files that do not match, give null", async () => {
  const shipped = { pick: () => undefined };
  const record = {};
  await run(fakeCore(record, { loadShipped: async (deps) => ((record.shippedAsked = deps), shipped) }));
  assert.equal(record.start.shipped, shipped);
  assert.equal(typeof record.shippedAsked.readJson, "function");
  assert.deepEqual(record.shippedAsked.catalogSchema, { $defs: {} });
  const none = {};
  await run(fakeCore(none, { loadShipped: async () => null }));
  assert.equal(none.start.shipped, null);
  const old = {};
  await run(fakeCore(old));
  assert.equal(old.start.shipped, null, "an older bundle has no loadShipped: every screen is solved live");
});

test("the front agent's prompt label (prompt-versions.json) goes to startSite; any trouble with the file means no label and the start goes on (T-645)", async () => {
  const file = readJson("prompt-versions.json");
  assert.match(file.front, /^[a-z][a-z0-9-]* v\d+$/);
  const labelFor = async (serve) => {
    const record = {};
    const boot = await run(fakeCore(record), { getJson: async (href) => (href.endsWith(`/${FILES.promptVersions}`) ? serve(href) : getJson(href)) });
    assert.equal(boot.ok, true, "the start never depends on the label");
    return "prompt" in record.start ? record.start.prompt : undefined;
  };
  assert.equal(await labelFor(async () => file), file.front);
  assert.equal(await labelFor(async () => { throw new Error("404"); }), undefined, "missing or not OK");
  assert.equal(await labelFor(async () => null), undefined, "JSON that is not an object");
  assert.equal(await labelFor(async () => ({ v: 1 })), undefined, "no front");
  assert.equal(await labelFor(async () => ({ front: 3 })), undefined, "not a string");
  for (const front of ["Concierge v3", "concierge", "concierge v", "concierge v3 now", "concierge v3\n<b>", ""]) {
    assert.equal(await labelFor(async () => ({ front })), undefined, `a label that does not match the pattern: ${JSON.stringify(front)}`);
  }
  assert.equal(await run(fakeCore({})).then((b) => b.ok), true, "the default reader serves no such file");
});
