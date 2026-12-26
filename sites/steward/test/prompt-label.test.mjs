// T-645 page glue on the Steward: the front agent's prompt label comes from the generated prompt-versions.json, read
// same-origin; any trouble with the file means no label and the page goes on. peer-start.js hands it to createTurnPort.
import assert from "node:assert/strict";
import test from "node:test";
import { frontPrompt } from "../js/prompt-label.js";
import { readJson, readText } from "./harness.mjs";

const file = readJson("prompt-versions.json");

test("the label is the file's front agent when it matches the pattern", async () => {
  assert.match(file.front, /^[a-z][a-z0-9-]* v\d+$/);
  assert.equal(await frontPrompt(async () => file, "x"), file.front);
});

test("a missing file, bad JSON, no front or a label that does not match the pattern means no label", async () => {
  const bad = async () => { throw new Error("404"); };
  assert.equal(await frontPrompt(bad, "x"), undefined);
  assert.equal(await frontPrompt(async () => null, "x"), undefined);
  assert.equal(await frontPrompt(async () => ({ v: 1 }), "x"), undefined);
  assert.equal(await frontPrompt(async () => ({ front: 4 }), "x"), undefined);
  for (const front of ["Steward v4", "steward", "steward v", "steward v4 now", "steward v4\n<b>", ""]) {
    assert.equal(await frontPrompt(async () => ({ front }), "x"), undefined, JSON.stringify(front));
  }
});

test("peer-start.js reads the file beside the pages and gives the turn port the label only when there is one", () => {
  const source = readText("js/peer-start.js");
  assert.match(source, /frontPrompt\(getJson, new URL\("\.\.\/prompt-versions\.json", import\.meta\.url\)\.href\)/);
  assert.match(source, /createTurnPort\(\{[^}]*\.\.\.\(prompt === undefined \? \{\} : \{ prompt \}\)/);
});
