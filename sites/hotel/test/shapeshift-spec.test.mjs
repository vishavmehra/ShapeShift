// sites/hotel/shapeshift-spec.json (decisions D-69): the copy keys and counts the flow file and the action
// schemas cannot give SHAPESHIFT. These checks stand in for the loader (packages/core/src/flow/site-spec.ts,
// schemas/site-spec.schema.json), which the site test cannot import. Keys only, never text.
import assert from "node:assert/strict";
import test from "node:test";
import { contracts } from "../backend/contracts.js";
import { readJson } from "./site_harness.mjs";

const spec = readJson("shapeshift-spec.json");
const flow = readJson("shapeshift-flows.json");
const hotelCopy = readJson("copy/en.json");
const coreCopy = readJson("../../packages/core/src/copy/en.json");
const rooms = readJson("data/rooms.json").rooms;
const copy = { ...coreCopy, ...hotelCopy };

const steps = new Map(flow.steps.map((step) => [step.id, step]));
const formSteps = flow.steps.filter((step) => step.kind === "collect" || step.kind === "choose");
const fieldNames = new Set(formSteps.flatMap((step) => (step.kind === "collect" ? step.fields.map((f) => f.name) : [step.field])));
const chooseFields = new Set(formSteps.filter((step) => step.kind === "choose").map((step) => step.field));
const tokens = (text) => [...new Set([...text.matchAll(/⟦([A-Z][0-9]+)⟧/g)].map((m) => m[1]))];

/** Every copy key the file names, with where it came from. */
function keysOf(file) {
  return [
    ...Object.entries(file.labels ?? {}).map(([name, key]) => [`labels.${name}`, key]),
    ...Object.entries(file.hints ?? {}).map(([name, key]) => [`hints.${name}`, key]),
    ...Object.entries(file.submit ?? {}).map(([id, key]) => [`submit.${id}`, key]),
    ...Object.entries(file.choices ?? {}).flatMap(([name, choice]) => [
      ...(choice.lines ?? []).map((key, at) => [`choices.${name}.lines.${at}`, key]),
      ...(choice.button ? [[`choices.${name}.button`, choice.button]] : []),
      ...(choice.more ? [[`choices.${name}.more`, choice.more]] : []),
    ]),
  ];
}

test("the file is in the loader's shape: a version and only the five parts", () => {
  assert.equal(spec.version, 1);
  const known = new Set(["version", "labels", "hints", "submit", "titleParams", "choices"]);
  assert.deepEqual(Object.keys(spec).filter((key) => !known.has(key)), []);
  for (const [where, key] of keysOf(spec)) assert.match(key, /^[a-z][a-zA-Z0-9_.]+$/, where);
  for (const [id, params] of Object.entries(spec.titleParams ?? {})) {
    for (const [token, path] of Object.entries(params)) {
      assert.match(token, /^[NDPT][0-9]+$/, `${id} ${token}`);
      assert.match(path, /^\$data(\.[A-Za-z0-9_]+)+$/, `${id} ${token}`);
    }
  }
  for (const [name, choice] of Object.entries(spec.choices)) {
    assert.deepEqual(Object.keys(choice).filter((key) => !["lines", "button", "more", "n"].includes(key)), [], name);
    assert.ok(Number.isInteger(choice.n) && choice.n >= 1 && choice.n <= 64, `${name}.n`);
  }
});

test("every key it names is in the hotel's copy or the engine's, and holds no text of its own", () => {
  for (const [where, key] of keysOf(spec)) assert.ok(key in copy, `${where}: ${key} is in no copy table`);
  for (const [name, entry] of Object.entries(copy)) {
    if (name === "meta") continue;
    assert.equal(tokens(entry.text).length, (entry.params ?? []).length, `${name}: token count and params differ`);
  }
});

test("the hotel adds no key the engine already has (the tables are merged)", () => {
  const clash = Object.keys(hotelCopy).filter((key) => key !== "meta" && key in coreCopy);
  assert.deepEqual(clash, []);
});

test("labels, hints, submits and choices name steps and fields the flow has", () => {
  for (const name of Object.keys(spec.labels)) assert.ok(fieldNames.has(name), `label for ${name}`);
  for (const name of Object.keys(spec.hints)) assert.ok(fieldNames.has(name), `hint for ${name}`);
  for (const id of Object.keys(spec.submit)) assert.ok(steps.get(id) && formSteps.includes(steps.get(id)), `submit for ${id}`);
  for (const id of Object.keys(spec.titleParams)) assert.ok(formSteps.includes(steps.get(id)), `titleParams for ${id}`);
  for (const name of Object.keys(spec.choices)) assert.ok(chooseFields.has(name), `choices for ${name}`);
});

test("a step with more than one field has a label for each (the title cannot name them all)", () => {
  for (const step of formSteps.filter((s) => s.kind === "collect" && s.fields.length > 1)) {
    for (const field of step.fields) assert.ok(spec.labels[field.name], `${step.id}.${field.name} has no label`);
  }
});

test("a submit button is honest: its key is bound to the flow's continue, and so is the default's", () => {
  for (const [id, key] of Object.entries(spec.submit)) {
    assert.equal(copy[key].boundTo, "continue", `${id}: ${key}`);
    assert.ok(key.startsWith("action."), key);
  }
  assert.equal(coreCopy["action.continue.label"].boundTo, "continue");
});

test("the choice cards: the button names the room and is bound to choose; lines are plain facts", () => {
  const { room } = spec.choices;
  assert.equal(copy[room.button].boundTo, "choose");
  assert.deepEqual(copy[room.button].params, ["name"], "a button that only says Choose is the same four times over");
  for (const key of room.lines) assert.equal(copy[key].boundTo, undefined, `${key} is not a control`);
  assert.equal(copy[room.more].boundTo, undefined);
});

test("card keys are filled from properties each room in the search result has", () => {
  const output = contracts.search_rooms.outputSchema.properties.rooms.items.properties;
  const { room } = spec.choices;
  for (const key of [...room.lines, room.button]) {
    for (const name of copy[key].params ?? []) assert.ok(name in output, `${key} reads ${name}, which a room does not have`);
  }
  // "more" counts the hidden rooms; the engine fills it, not the room.
  assert.deepEqual(copy[room.more].params, ["count"]);
});

test("the title's placeholders are all given a place in the data", () => {
  const out = contracts.search_rooms.outputSchema.properties;
  const title = steps.get("choose_room").title_key;
  const params = spec.titleParams.choose_room;
  assert.deepEqual(Object.keys(params).sort(), tokens(copy[title].text).sort());
  for (const [token, path] of Object.entries(params)) {
    const [, action, ...rest] = path.split(".");
    assert.equal(action, "search_rooms");
    assert.ok(rest.every((part) => part in out), `${token}: ${path}`);
  }
  for (const variant of [`${title}.one`, `${title}.plain`]) {
    assert.deepEqual(tokens(copy[variant].text).sort(), tokens(copy[title].text).sort(), variant);
  }
});

test("the rooms shown at most equal the rooms the hotel has", () => {
  assert.equal(spec.choices.room.n, rooms.length);
});

test("an optional word has its plain variant with the same binding, so the swap stays honest", () => {
  for (const [, key] of keysOf(spec)) {
    const plain = copy[`${key}.plain`];
    if (!plain) continue;
    assert.equal(plain.boundTo, copy[key].boundTo, key);
    assert.deepEqual(plain.params ?? [], copy[key].params ?? [], key);
  }
});
