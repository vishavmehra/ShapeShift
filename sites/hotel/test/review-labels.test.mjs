// B-074: a review group's Change button is named "Change <group label>", so the label must say what the button changes.
// The price group leads back to the room choice: it was "Price" ("Change Price" while it changes the room). Pinned here.
import assert from "node:assert/strict";
import test from "node:test";
import { readJson } from "./site_harness.mjs";

const copy = readJson("copy/en.json");
const core = readJson("../../packages/core/src/copy/en.json");
const spec = readJson("shapeshift-spec.json");
const flow = readJson("shapeshift-flows.json");
const groups = Object.values(spec.review).flat();
const name = (group) => core["action.change.group.label"].text.replace("⟦P1⟧", copy[group.label].text);

test("every review group that can be changed has a label, and the labels are all different", () => {
  const changeable = groups.filter((group) => group.step);
  for (const group of changeable) assert.ok(copy[group.label]?.text, `group ${group.id} has a label key that exists`);
  const labels = changeable.map((group) => copy[group.label].text);
  assert.equal(new Set(labels).size, labels.length, "two Change buttons never share a name");
});

test("the group that leads back to the room choice says room in its button name", () => {
  const toRoom = groups.find((group) => group.step === "choose_room");
  assert.ok(toRoom, "a group leads to choose_room");
  assert.ok(flow.steps.some((step) => step.id === "choose_room"));
  assert.match(name(toRoom), /^Change .*\broom\b/i);
  assert.notEqual(copy[toRoom.label].text, "Price");
  assert.equal(name(toRoom), "Change Room and price");
});
