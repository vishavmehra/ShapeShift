// PF-07: the header strip's first paint is a plain native button made with no engine. It reads three core copy keys as
// data, loads nothing else, and hands over to the real strip on its first press. The kill switch shows and loads nothing.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { LAUNCHER_KEYS, chooserTarget, isKilled, mountLauncher } from "../js/shaped-launcher.js";

const core = JSON.parse(readFileSync(new URL("../../../packages/core/src/copy/en.json", import.meta.url), "utf8"));

/** Just enough DOM for the button: elements with attributes, text, listeners and remove(). */
function fakeDoc() {
  const make = (tag) => {
    const el = { tag, attrs: new Map(), listeners: {}, textContent: "", parent: null };
    el.setAttribute = (k, v) => el.attrs.set(k, v);
    el.removeAttribute = (k) => el.attrs.delete(k);
    el.addEventListener = (type, fn) => (el.listeners[type] = fn);
    el.remove = () => el.parent && (el.parent.children = el.parent.children.filter((c) => c !== el), (el.parent = null));
    el.children = [];
    el.append = (child) => (child.parent = el, el.children.push(child));
    return el;
  };
  return { createElement: make, slot: make("span") };
}

test("the words are three core copy keys the core file really has", () => {
  assert.deepEqual(LAUNCHER_KEYS, ["personalise.open", "personalise.loading", "personalise.unavailable"]);
  for (const key of LAUNCHER_KEYS) assert.equal(typeof core[key]?.text, "string", key);
});

test("the kill switch is the core's rule: any shapeshift parameter that reads off", () => {
  assert.equal(isKilled("?shapeshift=off"), true);
  assert.equal(isKilled("?x=1&shapeshift= OFF "), true);
  assert.equal(isKilled("?shapeshift=on&shapeshift=off"), true);
  for (const search of ["", "?shapeshift=on", "?shapeshift=", "?ss_preset=lean", "?shapeshift_off=1"]) assert.equal(isKilled(search), false, search);
});

test("a plain native button with the open label; the slot is a polite live region; nothing but the copy file is read", async () => {
  const doc = fakeDoc();
  let reads = 0;
  const launcher = await mountLauncher({ slot: doc.slot, doc, later: (run) => run(), read: async () => (reads += 1, core), onPress: async () => true });
  assert.equal(reads, 1);
  assert.equal(launcher.button.tag, "button");
  assert.equal(launcher.button.type, "button");
  assert.equal(launcher.button.textContent, core["personalise.open"].text);
  assert.equal(doc.slot.attrs.get("aria-live"), "polite");
  assert.deepEqual(doc.slot.children, [launcher.button]);
});

test("the slot becomes a live region only after the button is in it, so the button is not announced at load (CLAUDE.md section 12)", async () => {
  const doc = fakeDoc();
  const queue = [];
  const launcher = await mountLauncher({ slot: doc.slot, doc, later: (run) => queue.push(run), read: async () => core, onPress: async () => true });
  assert.deepEqual(doc.slot.children, [launcher.button]); // the button is in the slot
  assert.equal(doc.slot.attrs.has("aria-live"), false); // and the slot is not live yet
  assert.equal(queue.length, 1);
  queue[0]();
  assert.equal(doc.slot.attrs.get("aria-live"), "polite");
  const early = fakeDoc();
  const pending = [];
  const second = await mountLauncher({ slot: early.slot, doc: early, later: (run) => pending.push(run), read: async () => core, onPress: async () => true });
  second.remove(); // taken away before the frame arrives
  pending[0]();
  assert.equal(early.slot.attrs.has("aria-live"), false, "a removed launcher leaves no live region behind");
});

test("without animation frames the default still waits for a later task", async () => {
  const doc = fakeDoc();
  await mountLauncher({ slot: doc.slot, doc, read: async () => core, onPress: async () => true });
  assert.equal(doc.slot.attrs.has("aria-live"), false); // not in the same task as the append
  await new Promise((resolve) => setTimeout(resolve, 5));
  assert.equal(doc.slot.attrs.get("aria-live"), "polite");
});

test("the first press says it is loading, and a press while loading does nothing", async () => {
  const doc = fakeDoc();
  let release;
  let presses = 0;
  const onPress = () => (presses += 1, new Promise((resolve) => (release = resolve)));
  const launcher = await mountLauncher({ slot: doc.slot, doc, read: async () => core, onPress });
  const click = launcher.button.listeners.click;
  const first = click();
  assert.equal(launcher.button.textContent, core["personalise.loading"].text);
  assert.equal(launcher.button.attrs.get("aria-busy"), "true");
  await click(); // pressed again while it loads
  assert.equal(presses, 1);
  release(true);
  await first;
  assert.equal(launcher.button.attrs.get("aria-busy"), "true", "the glue removes the button; the button itself is left as it was");
});

test("when the strip cannot be installed the label comes back, one line says so, and a later press tries again", async () => {
  const doc = fakeDoc();
  let tries = 0;
  const launcher = await mountLauncher({ slot: doc.slot, doc, read: async () => core, onPress: async () => ((tries += 1), tries > 1) });
  await launcher.button.listeners.click();
  assert.equal(launcher.button.textContent, core["personalise.open"].text);
  assert.equal(launcher.button.attrs.has("aria-busy"), false);
  const note = doc.slot.children.find((c) => c !== launcher.button);
  assert.equal(note.textContent, core["personalise.unavailable"].text);
  await launcher.button.listeners.click();
  assert.equal(tries, 2);
  assert.equal(doc.slot.children.includes(note), false, "the line clears on the next press");
});

test("remove() takes the button and the live region away; unreadable or incomplete words mount nothing", async () => {
  const doc = fakeDoc();
  const launcher = await mountLauncher({ slot: doc.slot, doc, read: async () => core, onPress: async () => true });
  launcher.remove();
  assert.deepEqual(doc.slot.children, []);
  assert.equal(doc.slot.attrs.has("aria-live"), false);
  for (const read of [async () => { throw new Error("offline"); }, async () => ({}), async () => ({ ...core, "personalise.loading": { text: "" } })]) {
    const empty = fakeDoc();
    assert.equal(await mountLauncher({ slot: empty.slot, doc: empty, read, onPress: async () => true }), null);
    assert.deepEqual(empty.slot.children, []);
  }
});

test("the glue loads no engine before a press: shaped.js and the launcher name no engine file at page load", () => {
  const glue = readFileSync(new URL("../js/shaped.js", import.meta.url), "utf8");
  const launcher = readFileSync(new URL("../js/shaped-launcher.js", import.meta.url), "utf8");
  assert.doesNotMatch(launcher, /\bimport\b|\bfetch\(|createElement\("(script|link)"\)/, "the launcher imports and fetches nothing: its words are handed in");
  // The engine is reached only through loadEngine() and addStyles(), and those only from the first press, a mode choice, or the strip's install.
  assert.match(glue, /if \(section && !isKilled\(location\.search\)\) wire\(section\)/);
  assert.doesNotMatch(glue, /\n  void installControls\(\);|\nvoid loadEngine\(|\nvoid shapedSite\(/, "no engine load at page load");
  assert.match(glue, /vault \?\?= core\.createVault\(\)/);
  assert.match(glue, /core\.createWiper\(\{ vault,/);
});

test("other pages: the slot's chooser link is followed only when it is on this origin; the entry names no engine file", () => {
  const here = "http://localhost:9500/rooms.html";
  assert.equal(chooserTarget("index.html#shaped", here), "http://localhost:9500/index.html#shaped");
  for (const value of [undefined, "", "https://evil.example/index.html#shaped", "//evil.example/", "javascript:alert(1)", "http://[bad"]) assert.equal(chooserTarget(value, here), null, String(value));
  const entry = readFileSync(new URL("../js/shaped-slot.js", import.meta.url), "utf8");
  assert.doesNotMatch(entry, /shapeshift\/shapeshift\.(js|css)|import\(|from "\.\/shaped(-start)?\.js"/, "no engine and no booking glue on the other pages");
  assert.match(entry, /if \(!isKilled\(location\.search\)\) await start\(\)/);
  assert.match(entry, /document\.querySelector\("#shaped"\)/, "the home page has its own entry");
});
