// A refused Continue names the fields that need an answer (D-129, WCAG 3.3.1). The shell looks up
// `error.<field>.<reason>` in the site's copy (packages/core/src/shell/errors.ts), and falls back to the engine's
// generic sentence with the field's label when the site wrote none. These are the site's own words, so every key
// the shell can raise for this flow must exist. The raise rules are in packages/core/src/shell/taps.ts:
//   required: an empty field, or Continue with a collect or choose field unanswered;
//   invalid:  a value that cannot be used: a non-number in a numeric field, an email that fails its pattern.
// A date comes from three selects and is a real day or empty, so it can only be required; a name has only a length.
import assert from "node:assert/strict";
import test from "node:test";
import { contracts } from "../backend/contracts.js";
import { readJson } from "./site_harness.mjs";

const flow = readJson("shapeshift-flows.json");
const copy = readJson("copy/en.json");

/** Every field a collect or choose step asks for, with the schema that says what it may hold (if any). */
const fields = flow.steps.flatMap((step) => {
  if (step.kind === "choose") return [{ name: step.field }];
  if (step.kind !== "collect") return [];
  return step.fields.map((f) => ({
    name: f.name,
    schema: f.action ? contracts[f.action].inputSchema.properties[f.arg] : Object.values(contracts).find((c) => c.slySchema?.properties[f.name])?.slySchema.properties[f.name],
  }));
});
const canBeInvalid = (schema) => schema !== undefined && (schema.type === "integer" || schema.type === "number" || schema.pattern !== undefined);

/** The keys the shell can raise for this flow. */
const raisable = fields.flatMap((f) => [`error.${f.name}.required`, ...(canBeInvalid(f.schema) ? [`error.${f.name}.invalid`] : [])]);

test("the fields the flow asks for, and the problems each can raise, are the ones the copy was written for", () => {
  assert.deepEqual(
    raisable.sort(),
    [
      "error.checkIn.required", "error.guestEmail.invalid", "error.guestEmail.required", "error.guestName.required",
      "error.guests.invalid", "error.guests.required", "error.nights.invalid", "error.nights.required", "error.room.required",
    ].sort(),
  );
});

test("every error.<field>.<reason> key the shell can raise for the hotel flow exists, in plain words", () => {
  assert.ok(copy["error.summary.title"]?.text, "the summary heading is the site's own");
  for (const key of raisable) {
    const entry = copy[key];
    assert.ok(entry?.text, `${key} is missing: a refused Continue would fall back to the engine's generic sentence`);
    assert.doesNotMatch(entry.text, /⟦/, `${key} takes no value: the shell resolves it with none, and never shows what was typed`);
    assert.match(entry.text, /^[A-Z].*\.$/, `${key} does not start with a capital and end with a full stop`);
    assert.ok(entry.text.length <= 70, `${key} is longer than a visitor can take in at a glance`);
  }
});

test("the three sentences D-129 gave are exactly those", () => {
  assert.equal(copy["error.guestName.required"].text, "Enter your full name.");
  assert.equal(copy["error.guestEmail.required"].text, "Enter your email.");
  assert.equal(copy["error.guestEmail.invalid"].text, "Enter an email like name@example.com.");
});

test("no error key is written for a field or reason the flow cannot raise", () => {
  const known = new Set(fields.map((f) => f.name));
  // The original pages' own keys (error.date.*, error.name.*, error.email.*, error.ref.*, error.hold.*, error.book.*) are not field keys of this flow.
  for (const key of Object.keys(copy).filter((k) => /^error\.[A-Za-z]+\.(required|invalid)$/.test(k))) {
    const [, field] = key.split(".");
    if (["date", "name", "email", "ref"].includes(field)) continue;
    assert.ok(known.has(field) && raisable.includes(key), `${key} is not raised by the hotel flow`);
  }
});
