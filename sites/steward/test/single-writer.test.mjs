// T-076, CLAUDE.md 11: the Steward keeps one thing about the visitor, the presentation choice, and one module writes
// it. The Steward has no FlowStore or data tee (it books nothing), so the single-writer rule is named here, by reading
// the sources: every other module can only ask `prefs`.
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { siteDir } from "./harness.mjs";

const sources = ["js", "src"].flatMap((dir) =>
  readdirSync(join(siteDir, dir)).filter((file) => file.endsWith(".js")).map((file) => [`${dir}/${file}`, readFileSync(join(siteDir, dir, file), "utf8")]),
);
sources.push(["site-actions.js", readFileSync(join(siteDir, "site-actions.js"), "utf8")]);
const using = (pattern) => sources.filter(([, text]) => pattern.test(text)).map(([name]) => name);

test("only js/prefs.js names the storage key of the choice", () => {
  assert.deepEqual(using(/prefsKey/), ["js/prefs.js"]);
});

test("only js/prefs.js writes the choice; the one other writer is the key panel's own return marker", () => {
  assert.deepEqual(using(/\.setItem\(/), ["js/assistant-panel.js", "js/prefs.js"]);
  assert.deepEqual(using(/\.removeItem\(/), ["js/assistant-panel.js"]);
});

test("nothing is kept past this tab: no localStorage, IndexedDB, cookie or cache", () => {
  assert.deepEqual(using(/localStorage|indexedDB|document\.cookie|\bcaches\b/), []);
});
