// The patches to the runtime's key panel (D-116): the pure rule for when a page load is a return from Save and
// start or from a sign-in, what the page then says, and that the markup and styles carry the fixes.
import assert from "node:assert/strict";
import test from "node:test";
import { PENDING_KEY, PENDING_MS, announceReturn, returnKind, takeReturn, watchPanel } from "../js/assistant-panel.js";
import { readJson, readText } from "./site_harness.mjs";

const NOW = 1_000_000;
const fresh = (kind) => `${kind}@${NOW - 1000}`;

test("Save and start counts only when this load is a reload shortly after the click", () => {
  assert.equal(returnKind({ flag: fresh("apply"), now: NOW, navigation: "reload", search: "" }), "apply");
  assert.equal(returnKind({ flag: fresh("apply"), now: NOW, navigation: "navigate", search: "" }), null, "a click that never reloaded");
  assert.equal(returnKind({ flag: `apply@${NOW - PENDING_MS - 1}`, now: NOW, navigation: "reload", search: "" }), null, "an old click");
});

test("a Connect return counts only with a sign-in answer in the address, whether it worked or not", () => {
  assert.equal(returnKind({ flag: fresh("connect"), now: NOW, navigation: "navigate", search: "?code=abc&state=xyz" }), "connect");
  assert.equal(returnKind({ flag: fresh("connect"), now: NOW, navigation: "navigate", search: "?error=access_denied" }), "connect");
  assert.equal(returnKind({ flag: fresh("connect"), now: NOW, navigation: "navigate", search: "" }), null, "the visitor came back without finishing");
});

test("a missing, stale or odd flag is nothing, and taking it clears it either way", () => {
  for (const flag of [null, "", "apply", "other@1", "apply@x"]) assert.equal(returnKind({ flag, now: NOW, navigation: "reload", search: "?code=1" }), null, String(flag));
  const store = new Map([[PENDING_KEY, fresh("apply")]]);
  const storage = { getItem: (k) => store.get(k) ?? null, removeItem: (k) => store.delete(k) };
  assert.equal(takeReturn({ storage, now: NOW, navigation: "reload", search: "" }), "apply");
  assert.equal(store.size, 0, "the flag is one-shot");
  assert.equal(takeReturn({ storage, now: NOW, navigation: "reload", search: "" }), null);
});

test("after a return the status line says what happened and the drawer opens; the key is never read", () => {
  const status = { textContent: "The assistant is connected to this page." };
  const drawer = { open: false };
  const doc = { querySelector: (sel) => (sel === "#ns-profile-hint" ? { textContent: " Connected to Otari. " } : sel === "details.ns-settings" ? drawer : null) };
  announceReturn(doc, "connect", { status, appliedText: "applied", neededKey: false });
  assert.deepEqual([status.textContent, drawer.open], ["Connected to Otari.", true]);
  announceReturn(doc, "apply", { status, appliedText: "applied", neededKey: false });
  assert.equal(status.textContent, "applied");
  status.textContent = "needs";
  announceReturn(doc, "apply", { status, appliedText: "applied", neededKey: true });
  assert.equal(status.textContent, "needs", "a setup that still has no key is not announced as applied");
});

test("the settings drawer sits above the chat inside #agent-app, with this site's own summary", () => {
  const home = readText("index.html");
  const at = (s) => home.indexOf(s);
  assert.ok(at('<div id="agent-app">') < at('<details class="assistant-settings">'));
  assert.ok(at('<details class="assistant-settings">') < at('data-ns-slot="settings"'));
  assert.ok(at('data-ns-slot="settings"') < at('<div class="assistant-panels">'), "the drawer comes before the chat");
  assert.match(home, /<summary><span aria-hidden="true">⚙ <\/span>AI model settings<\/summary>/);
  assert.equal(readJson("copy/en.json")["assistant.settings.summary"].text, "AI model settings");
});

test("the panel styles: the warning uses the danger token, text and targets follow the mode tokens (1rem and 44 px with no mode), a dead drawer is hidden", () => {
  const css = readText("css/assistant.css");
  assert.match(css, /#agent-app \.ns-hint\.warn \{ color: var\(--danger\); \}/);
  assert.match(css, /#agent-app \.ns-settings, #agent-app \.ns-settings-body, #agent-app \.ns-hint, #agent-app small,\n#agent-app \.ns-settings-body :is\(input, select, button\) \{ font-size: var\(--ss-text-base, 1rem\); \}/);
  // T-721: with a mode on an ancestor, the whole panel takes its text size, and its colours under the high-contrast theme.
  assert.match(css, /\[data-ss-mode\] #agent-app :where\(\*\) \{ font-size: var\(--ss-text-base, 1rem\); \}/);
  assert.match(css, /\[data-ss-theme="high-contrast"\] #agent-app \{/);
  assert.match(css, /min-block-size: var\(--ss-target, 44px\)/);
  assert.match(css, /\.assistant-settings:not\(\.ns-settings\) \{ display: none; \}/);
});

test("the notices are true of a visitor with their own key (D-104 replaces D-59): where messages go and where the key stays", () => {
  const copy = readJson("copy/en.json");
  assert.match(copy["assistant.note"].text, /If you add your own AI key in AI model settings, your messages go to that provider instead, and the key stays in this browser\./);
  assert.match(copy["assistant.status.needsKey"].text, /AI model settings/);
});

// The hint and the key field (D-116 b, T-735): the hint is a status; the key field points at it only while it is a warning.
test("watchPanel: the profile hint becomes a status, and the key field is described by it only while it warns", () => {
  const classes = new Set();
  const hint = { setAttribute(name, value) { this[name] = value; }, classList: { contains: (c) => classes.has(c) } };
  const key = { attrs: {}, setAttribute(name, value) { this.attrs[name] = value; }, removeAttribute(name) { delete this.attrs[name]; } };
  const handlers = [];
  const doc = { querySelector: (sel) => ({ "#ns-profile-hint": hint, "#ns-key": key, "#agent-app": { addEventListener() {} } })[sel] ?? null };
  const real = globalThis.MutationObserver;
  globalThis.MutationObserver = class { constructor(callback) { handlers.push(callback); } observe() {} };
  try {
    watchPanel(doc, { setItem() {} });
  } finally {
    globalThis.MutationObserver = real;
  }
  assert.equal(hint.role, "status");
  assert.equal(key.attrs["aria-describedby"], undefined, "no warning, no link");
  classes.add("warn");
  handlers[0]();
  assert.equal(key.attrs["aria-describedby"], "ns-profile-hint");
  classes.delete("warn");
  handlers[0]();
  assert.equal(key.attrs["aria-describedby"], undefined);
});
