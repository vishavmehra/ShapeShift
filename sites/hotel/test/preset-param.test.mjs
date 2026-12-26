// Flow S-31: a link from Steward carries ?ss_preset=<family>; the hotel starts that mode, and ignores any other value (privacy: a hint, never trusted).
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { hintHonoured, modeFromSearch, PRESET_PARAM } from "../js/preset-param.js";

const MODES = ["lean", "large-simple", "one-step"];

test("the parameter name is the one the engine's window port writes", () => {
  const port = readFileSync(fileURLToPath(new URL("../../../packages/core/src/ports/window-port.ts", import.meta.url)), "utf8");
  assert.equal(port.match(/PRESET_PARAM = '([^']+)'/)?.[1], PRESET_PARAM);
});

test("one offered mode is taken; anything else is ignored", () => {
  for (const mode of MODES) assert.equal(modeFromSearch(`?ss_preset=${mode}`, MODES), mode);
  assert.equal(modeFromSearch("?x=1&ss_preset=large-simple&y=2", MODES), "large-simple");
  for (const search of ["", "?ss_preset=", "?ss_preset=huge", "?ss_preset=LEAN", "?ss_preset=lean&ss_preset=one-step", "?ss_preset[]=lean", "?preset=lean", "?ss_preset=__proto__"]) {
    assert.equal(modeFromSearch(search, MODES), null, search);
  }
  assert.equal(modeFromSearch("?ss_preset=lean", ["one-step"]), null, "a mode the page does not offer");
});

test("the chooser starts the hinted mode once its buttons are wired, and the page has the three buttons", () => {
  const chooser = readFileSync(fileURLToPath(new URL("../js/shaped.js", import.meta.url)), "utf8");
  assert.match(chooser, /modeFromSearch\(location\.search, offered\)/);
  assert.match(chooser, /hintHonoured\(\)\.then\(\(honoured\) => honoured && start\(hinted\)\)/, "the hint starts a mode only after the build said it honours it (T-455)");
  const home = readFileSync(fileURLToPath(new URL("../index.html", import.meta.url)), "utf8");
  assert.deepEqual([...home.matchAll(/data-shaped-mode="([^"]+)"/g)].map((m) => m[1]), MODES);
});

test("T-455: the hint is honoured in a local or preview build and never in a production build", async () => {
  assert.equal(await hintHonoured(async () => ({ v: 1, env: "local" })), true);
  assert.equal(await hintHonoured(async () => ({ v: 1, env: "preview" })), true);
  assert.equal(await hintHonoured(async () => ({ v: 1, env: "production" })), false);
});

test("T-455: an unknown, missing or unreadable build record means the hint is ignored", async () => {
  for (const answer of [{ env: "staging" }, { env: "" }, { env: ["local"] }, {}, null, undefined, "local"]) {
    assert.equal(await hintHonoured(async () => answer), false, JSON.stringify(answer));
  }
  assert.equal(await hintHonoured(async () => { throw new Error("404"); }), false);
  assert.equal(await hintHonoured(() => { throw new Error("sync"); }), false);
});

test("T-455: the page reads the record from its own build folder", () => {
  const source = readFileSync(fileURLToPath(new URL("../js/preset-param.js", import.meta.url)), "utf8");
  assert.match(source, /new URL\("\.\.\/shapeshift\/build-info\.json", import\.meta\.url\)/);
});
