// T-025, T-032, T-033: the visitor control strip on the Steward. The profile lives in the engine's own store on this origin; the only thing
// this page keeps is the closed preset choice js/prefs.js already owned. Node, no browser: a fake page and a fake engine bundle (the real
// controller and store are core's own tests; the real strip in a browser is tests/onboarding).
import assert from "node:assert/strict";
import test from "node:test";
import { TAG_PATTERN } from "../js/prefs.js";
import { familyOf, modeOf } from "../js/peer-screens.js";
import { readdirSync } from "node:fs";
import { readText, loadSite, siteDir } from "./harness.mjs";
import { AssistantMount } from "../js/assistant.js";
import { isKilled } from "../js/kill-switch.js";
import { currentNeeds, setNeeds } from "../js/needs.js";
import { prepareRequest } from "../js/request.js";
import { createStewardSite, mountProfileStrip } from "../js/profile-strip.js";

/** The home page's radios: a press selects one and, as home.js does, saves it through prefs. */
function fakePage(prefs, values) {
  const events = [];
  const radios = values.map((value) => ({
    value,
    checked: false,
    dispatchEvent(event) {
      events.push([value, event.type]);
      if (this.checked) prefs.set(this.value);
      return true;
    },
  }));
  return { events, radios, querySelectorAll: (selector) => (selector === 'input[name="preset"]' ? radios : []), querySelector: () => null };
}

test("the kill switch is any shapeshift parameter that reads off, and nothing else", () => {
  for (const search of ["?shapeshift=off", "shapeshift=OFF", "?a=1&shapeshift=%20off", "?shapeshift=on&shapeshift=off"]) assert.equal(isKilled(search), true, search);
  for (const search of ["", "?", "?shapeshift=on", "?shapeshift", "?other=off"]) assert.equal(isKilled(search), false, search);
});

test("a mode is the radio of that name, pressed for the visitor, so one handler owns each step", async () => {
  const site = await loadSite();
  const page = fakePage(site.prefs, site.settings.presets);
  const steward = createStewardSite({ prefs: site.prefs, doc: page, presets: site.settings.presets });
  await steward.show("large-simple");
  assert.deepEqual(page.events, [["large-simple", "change"]]);
  assert.equal(site.prefs.get(), "large-simple");
  assert.match(`${site.prefs.tag()}`, TAG_PATTERN); // the only thing a listed site is told: the label of a closed preset (R6)
});

test("hide is 'tell sites nothing', and a mode outside the closed list is refused, never stored", async () => {
  const site = await loadSite();
  const page = fakePage(site.prefs, site.settings.presets);
  const steward = createStewardSite({ prefs: site.prefs, doc: page, presets: site.settings.presets });
  await steward.show("one-step");
  steward.hide();
  assert.equal(site.prefs.get(), "none");
  assert.equal(site.prefs.tag(), "");
  for (const bad of ["none", "gigantic", "", undefined, "__proto__"]) await assert.rejects(() => steward.show(bad), bad);
  assert.equal(site.prefs.get(), "none");
});

test("a page without the radios still keeps the choice", async () => {
  const site = await loadSite();
  const steward = createStewardSite({ prefs: site.prefs, doc: { querySelectorAll: () => [], querySelector: () => null }, presets: site.settings.presets });
  await steward.show("lean");
  assert.equal(site.prefs.get(), "lean");
});

test("the strip is mounted in the slot with the Steward's own site, the engine's report and a wiper for this tab only", async () => {
  const site = await loadSite();
  const page = fakePage(site.prefs, site.settings.presets);
  const calls = [];
  const slot = { id: "ss-header-slot" };
  const look = { id: "peer-screen" };
  const core = {
    installControlSurface: (options) => (calls.push(["install", options]), { controller: {}, ready: Promise.resolve("none"), dispose() {} }),
    createWiper: (parts) => (calls.push(["wiper", parts]), () => undefined),
    whyReport: () => ({ shown: false }),
  };
  const session = { name: "session" };
  const control = await mountProfileStrip({ doc: page, win: { sessionStorage: session }, site, core, slot, look });
  assert.ok(control.ready instanceof Promise);
  const [, wiper] = calls.find(([kind]) => kind === "wiper");
  assert.equal(wiper.session, session);
  assert.equal(wiper.local, null); // the Steward keeps nothing past this tab (T-076)
  site.prefs.setShare(false);
  site.prefs.set("lean");
  assert.equal(wiper.clear.length, 2); // the choice with its share setting, and the measured needs held in memory
  for (const clear of wiper.clear) clear(); // what Forget me runs
  assert.equal(site.prefs.get(), "none");
  assert.equal(site.prefs.shared(), true);
  assert.equal("vault" in wiper, false); // the Steward holds no vault: no guest value is ever typed into its pages
  const [, install] = calls.find(([kind]) => kind === "install");
  assert.equal(install.mount, slot);
  assert.equal(install.look, look);
  assert.deepEqual(install.explain(), { shown: false });
  assert.equal(install.why, false); // no dead "Why this screen" button: a peer screen has nothing to describe
  assert.deepEqual(Object.keys(install.site).sort(), ["focusHeading", "hide", "share", "show"]);
});

test("share off keeps the look and tells nobody: no request tag, no preset on a link or a window (privacy.md §5, R6)", async () => {
  const site = await loadSite();
  const page = fakePage(site.prefs, site.settings.presets);
  const steward = createStewardSite({ prefs: site.prefs, doc: page, presets: site.settings.presets });
  steward.share(false); // the controller says so before it shows the look
  await steward.show("one-step");
  assert.equal(site.prefs.get(), "one-step"); // the look on this page
  assert.equal(modeOf(site.prefs), "one-step");
  assert.equal(site.prefs.tag(), ""); // the request a listed site receives
  assert.equal(site.prefs.label(), ""); // and the status line says nothing is sent
  assert.equal(familyOf(site.prefs), undefined); // the link and the window prompt
  steward.share(true); // the visitor turns it on in My settings
  assert.equal(site.prefs.get(), "one-step");
  assert.match(site.prefs.tag(), TAG_PATTERN);
  assert.equal(familyOf(site.prefs), "one-step");
});

test("a later choice keeps the share setting, and reset() (Forget me) puts both back to their defaults", async () => {
  const site = await loadSite();
  site.prefs.setShare(false);
  site.prefs.set("large-simple");
  assert.equal(site.prefs.shared(), false);
  assert.equal(site.prefs.tag(), "");
  site.prefs.reset();
  assert.equal(site.prefs.get(), "none");
  assert.equal(site.prefs.shared(), true);
});

test("a browser that refuses storage still gets a strip (the wiper just has nothing to clear there)", async () => {
  const site = await loadSite();
  let wiper;
  const core = { installControlSurface: () => ({ ready: Promise.resolve("none") }), createWiper: (parts) => ((wiper = parts), () => undefined), whyReport: () => ({ shown: false }) };
  const refusing = { get sessionStorage() { throw new Error("blocked"); }, get localStorage() { throw new Error("blocked"); } };
  await mountProfileStrip({ doc: fakePage(site.prefs, []), win: refusing, site, core, slot: {} });
  assert.equal(wiper.session, null);
  assert.equal(wiper.local, null);
});

test("the home page has the slot (empty) and loads the strip; the privacy page has neither", () => {
  const home = readText("index.html");
  const privacy = readText("privacy.html");
  assert.equal((home.match(/id="ss-header-slot"/g) ?? []).length, 1);
  assert.match(home, /<span class="header-slot" id="ss-header-slot" data-ss-slot="personalise"><\/span>/); // plain markup first: nothing inside before the engine
  assert.match(home, /<script type="module" src="js\/profile-strip\.js"><\/script>/);
  assert.doesNotMatch(privacy, /ss-header-slot|profile-strip/);
});

test("the module keeps nothing itself, makes no markup from strings, calls no model and names no other origin", () => {
  const source = readText("js/profile-strip.js").replace(/^\s*\/\/.*$/gm, ""); // comments say what the code must not do
  assert.doesNotMatch(source, /innerHTML|insertAdjacentHTML|outerHTML|document\.write/);
  assert.doesNotMatch(source, /\.(setItem|getItem)\(|indexedDB|cookie/); // the profile is the engine's store; the choice is prefs.js's
  assert.doesNotMatch(source, /https?:\/\/|\bfetch\(|XMLHttpRequest|sendBeacon|WebSocket/);
  assert.doesNotMatch(source, /sly_data|llm|streamTurn|askVisitor/);
});

// Q2 (R6): the pointing check's needs reach the Steward's own screens, on this device only.
const CANARY = { "pointing.fitts": { a: 7654321.125, b: 8765432.5 }, "language.read": "canary-qx9" };

/** Everything written to either storage while `work` runs, as text. */
async function written(work) {
  const seen = [];
  const originals = new Map();
  for (const name of ["sessionStorage", "localStorage"]) {
    originals.set(name, globalThis[name].setItem);
    globalThis[name].setItem = (key, value) => (seen.push(`${key}=${value}`), originals.get(name).call(globalThis[name], key, value));
  }
  try {
    await work();
  } finally {
    for (const [name, original] of originals) globalThis[name].setItem = original;
  }
  return seen.join("\n");
}

test("the measured needs size the Steward's screens: set with the look, gone with hide and with Forget me", async () => {
  const site = await loadSite();
  const steward = createStewardSite({ prefs: site.prefs, doc: fakePage(site.prefs, site.settings.presets), presets: site.settings.presets });
  await steward.show("lean", CANARY);
  assert.equal(currentNeeds(), CANARY); // peer-screens.js and peer-start.js read this for deriveFor(mode, needs, locale)
  steward.hide();
  assert.deepEqual(currentNeeds(), {});
  await steward.show("lean", CANARY);
  const wipes = [];
  await mountProfileStrip({ doc: fakePage(site.prefs, []), win: {}, site, slot: {}, core: { installControlSurface: () => ({ ready: Promise.resolve("none") }), createWiper: (parts) => (wipes.push(parts), () => undefined), whyReport: () => ({}) } });
  for (const clear of wipes[0].clear) clear();
  assert.deepEqual(currentNeeds(), {});
  await steward.show("lean", "not an object");
  assert.deepEqual(currentNeeds(), {}); // anything but a plain object is no needs
  setNeeds({});
});

test("no needs value reaches storage, the request tag, a request, or the preset on a link (R6)", async () => {
  const site = await loadSite();
  const steward = createStewardSite({ prefs: site.prefs, doc: fakePage(site.prefs, site.settings.presets), presets: site.settings.presets });
  const stored = await written(async () => {
    steward.share(true);
    await steward.show("one-step", CANARY);
    steward.share(false);
    steward.share(true);
  });
  assert.doesNotMatch(stored, /7654321|8765432|canary-qx9|fitts/i); // memory only: the choice is the one thing kept, and it is a closed id
  const tag = site.prefs.tag();
  assert.match(tag, TAG_PATTERN);
  const request = prepareRequest("Ask the hotel for a room for two on 2027-02-01", { tag, maxChars: site.settings.maxRequestChars });
  assert.equal(request.ok, true);
  assert.doesNotMatch(request.request, /7654321|8765432|canary|fitts/i);
  assert.equal(familyOf(site.prefs), "one-step"); // what a link or the window prompt may carry: the family word and nothing else
  setNeeds({});
});

test("only the strip sets needs and only two draw calls read them, and only for deriveFor; no request module imports them", () => {
  const files = readdirSync(`${siteDir}js`).filter((f) => f.endsWith(".js"));
  const importers = files.filter((f) => /from "\.\/needs\.js"/.test(readText(`js/${f}`)));
  assert.deepEqual(importers, ["peer-screens.js", "peer-start.js", "profile-strip.js"]);
  for (const f of ["peer-screens.js", "peer-start.js"]) {
    const uses = readText(`js/${f}`).split("\n").filter((line) => line.includes("currentNeeds(") && !line.includes("import"));
    assert.ok(uses.length > 0, f);
    for (const line of uses) assert.match(line, /deriveFor\(mode, currentNeeds\(\), site\.settings\.locale\)/, f);
  }
  const holder = readText("js/needs.js").replace(/^\s*\/\/.*$/gm, "");
  assert.doesNotMatch(holder, /Storage|indexedDB|cookie|fetch\(|\bimport\b|console\./); // memory only, no I/O at all
});

test("?shapeshift=off loads no engine file on the Steward: the strip stays empty and the peer screens never start (PF-07)", async () => {
  const before = globalThis.location;
  const errors = [];
  const original = console.error;
  console.error = (...args) => errors.push(args);
  try {
    globalThis.location = new URL("http://localhost:8883/?shapeshift=off");
    AssistantMount.peers = null;
    await AssistantMount.startPeers({ engine: {}, trace: {} });
    assert.equal(AssistantMount.peers, null);
    assert.deepEqual(errors, []); // it returned at the guard; nothing was tried and failed
  } finally {
    console.error = original;
    globalThis.location = before;
  }
  // The guard is the first thing the method does, and the strip checks before it loads anything.
  const assistant = readText("js/assistant.js");
  assert.ok(assistant.indexOf("isKilled(location.search)") < assistant.indexOf("peer-start.js\")"), "the guard comes before the engine's glue is imported");
  const strip = readText("js/profile-strip.js");
  assert.ok(strip.indexOf("isKilled(location.search)") < strip.indexOf("import(new URL(FILES.bundle"), "the guard comes before the bundle is imported");
});
