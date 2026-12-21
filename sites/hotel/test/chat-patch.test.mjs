// What the site adds on top of the runtime's chat UI, from site code only (runtime/ stays untouched):
// focus back in the chat after a dialog (e2e finding F1), the chat log's live region and the judges'
// check marks (D-74, WCAG 4.1.3), and the Export JSON button's colours (F2).
import assert from "node:assert/strict";
import test from "node:test";
import { AssistantMount, BASE, STAY, chatInput, openDialogs, press, readText, resetTab } from "./site_harness.mjs";
import { StubElement } from "./stub_element.mjs";

/** An element the way the browser reports where focus is: inside the chat or not. */
const focusedOn = (insideChat) => ({ closest: (selector) => (selector === "#agent-app" && insideChat ? {} : null) });

test("after a dialog closes with focus outside the chat, focus goes to the chat input (F1)", async () => {
  await resetTab();
  // WebKit does not focus a clicked button, so focus lands on <main>, which is not the body.
  for (const active of [focusedOn(false), document.body, null]) {
    chatInput.focused = false;
    document.activeElement = active;
    AssistantMount.keepFocusInChat();
    assert.equal(chatInput.focused, true, "focus was left outside the chat");
  }
});

test("focus already inside the chat is left where it is (F1)", async () => {
  await resetTab();
  chatInput.focused = false;
  document.activeElement = focusedOn(true);
  AssistantMount.keepFocusInChat();
  assert.equal(chatInput.focused, false);
});

test("the chat log is a polite live region and the chat controls carry the judges' marks (D-74)", async () => {
  await resetTab();
  const [log, send] = [new StubElement("div"), new StubElement("button")];
  document.provide("#ns-msgs", [log]);
  document.provide("#ns-send", [send]);
  AssistantMount.markChat();
  assert.equal(log.getAttribute("role"), "log");
  assert.equal(log.getAttribute("aria-live"), "polite");
  assert.equal(chatInput.getAttribute("data-agent-check"), "input");
  assert.equal(send.getAttribute("data-agent-check"), "send");
});

test("marking the chat when the runtime built no chat does nothing and does not throw (D-74)", async () => {
  await resetTab();
  document.provide("#ns-msgs", []);
  document.provide("#ns-send", []);
  document.provide("#ns-input", []);
  assert.doesNotThrow(() => AssistantMount.markChat());
});

test("start() marks the chat right after boot, before anything is said in it (D-74)", () => {
  assert.match(readText("js/assistant.js"), /await boot\([\s\S]*?AssistantMount\.markChat\(\);[\s\S]*?AssistantMount\.greet\(\)/);
});

test("the Export JSON button gets the site's own colours, so no engine's default face decides them (F2)", () => {
  const css = readText("css/assistant.css");
  assert.match(css, /#agent-app #ns-export\s*\{[^}]*color:\s*var\(--ink\);[^}]*background:\s*var\(--surface\);[^}]*border:\s*1px solid var\(--line\);/);
});

// a11y review 2 (S3s) ------------------------------------------------------------------------------------------

test("the chat input has an accessible name from the site, in the words of the runtime's placeholder", async () => {
  const site = await resetTab();
  const placeholder = readText("runtime/ui.js").match(/id="ns-input" class="ns-input" placeholder="([^"]+)"/)?.[1];
  assert.ok(placeholder, "the runtime no longer says what the placeholder is");
  assert.equal(site.t("assistant.input.label"), placeholder);
  document.provide("#ns-msgs", []);
  document.provide("#ns-send", []);
  document.provide("#ns-input", [chatInput]);
  AssistantMount.markChat();
  assert.equal(chatInput.getAttribute("aria-label"), placeholder);
});

test("the runtime's toggle text is not smaller than the page's, and the dialog shows where focus is (S3)", () => {
  const css = readText("css/assistant.css");
  assert.match(css, /#agent-app \.ns-w-toggle\s*\{\s*font-size:\s*inherit;\s*\}/);
  assert.doesNotMatch(css, /\.assistant-review h2:focus\s*\{[^}]*outline:\s*none/);
  assert.match(css, /\.assistant-review h2:focus\s*\{[^}]*outline:\s*3px solid var\(--focus\)/);
  // Twice the usual gap between the dialog's buttons (a11y review 2, the catalog dialog's own rule).
  assert.match(css, /\.assistant-review button\s*\{[^}]*margin:\s*0 1rem 0\.5rem 0;/);
});

test("the dialog puts No before Yes, like review.html's own", async () => {
  const site = await resetTab();
  const { dialogContent, openDialog } = await import("../js/assistant-review.js");
  const content = dialogContent(site, { action: "hold_room", origin: BASE, effect: "write", arguments: STAY });
  const open = new Promise((resolve) => openDialog(site, content, resolve));
  const labels = openDialogs().at(-1).querySelectorAll("button").map((button) => button.textContent);
  assert.deepEqual(labels, [content.decline, content.confirm]);
  press(openDialogs().at(-1), content.decline);
  assert.equal(await open, false);
});
