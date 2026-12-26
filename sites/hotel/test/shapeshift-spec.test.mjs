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
/** The write or irreversible action an info step leads straight into (D-125: that screen binds the action, not Continue). */
const actionAfter = (step) => {
  const next = steps.get(step.next);
  return step.kind === "info" && (next?.kind === "write" || next?.kind === "irreversible") ? next.action : undefined;
};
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
      ...(choice.row ? [[`choices.${name}.row`, choice.row]] : []),
      ...(choice.empty ? [[`choices.${name}.empty.title`, choice.empty.title], [`choices.${name}.empty.alt.title`, choice.empty.alt.title], [`choices.${name}.empty.alt.link`, choice.empty.alt.link]] : []),
      ...(choice.details ? [[`choices.${name}.details.text`, choice.details.text]] : []),
      ...(choice.details?.lines ?? []).flatMap((key, at) => (key.startsWith("$") ? [] : [[`choices.${name}.details.lines.${at}`, key]])),
    ]),
    ...Object.entries(file.review ?? {}).flatMap(([id, groups]) =>
      groups.flatMap((g) => [
        ...(g.label ? [[`review.${id}.${g.id}.label`, g.label]] : []),
        ...(g.change ? [[`review.${id}.${g.id}.change`, g.change]] : []),
        ...g.lines.flatMap((line, at) => [
          [`review.${id}.${g.id}.${at}.term`, line.term],
          ...(line.value.startsWith("$") ? [] : [[`review.${id}.${g.id}.${at}.value`, line.value]]),
        ]),
      ])),
    ...Object.entries(file.info ?? {}).flatMap(([id, info]) => [
      ...info.blocks.flatMap((b, at) => (b.text.startsWith("$") ? [] : [[`info.${id}.${at}`, b.text]])),
      ...(info.details ? [[`info.${id}.details`, info.details.text]] : []),
    ]),
  ];
}

test("the file is in the loader's shape: a version and only the parts the loader knows", () => {
  assert.equal(spec.version, 1);
  const known = new Set(["version", "labels", "hints", "submit", "titleParams", "choices", "cancel", "review", "teachBack", "info"]);
  assert.deepEqual(Object.keys(spec).filter((key) => !known.has(key)), []);
  for (const [where, key] of keysOf(spec)) assert.match(key, /^[a-z][a-zA-Z0-9_.]+$/, where);
  for (const [id, params] of Object.entries(spec.titleParams ?? {})) {
    for (const [token, path] of Object.entries(params)) {
      assert.match(token, /^[NDPT][0-9]+$/, `${id} ${token}`);
      assert.match(path, /^\$data(\.[A-Za-z0-9_]+)+$/, `${id} ${token}`);
    }
  }
  for (const [name, choice] of Object.entries(spec.choices)) {
    assert.deepEqual(Object.keys(choice).filter((key) => !["lines", "button", "more", "row", "details", "empty", "n"].includes(key)), [], name);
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
  for (const id of Object.keys(spec.submit)) assert.ok(formSteps.includes(steps.get(id)) || steps.get(id)?.kind === "review" || actionAfter(steps.get(id)), `submit for ${id}`);
  for (const id of Object.keys(spec.titleParams)) assert.ok(formSteps.includes(steps.get(id)) || steps.get(id)?.kind === "info", `titleParams for ${id}`);
  for (const name of Object.keys(spec.choices)) assert.ok(chooseFields.has(name), `choices for ${name}`);
});

test("a step with more than one field has a label for each (the title cannot name them all)", () => {
  for (const step of formSteps.filter((s) => s.kind === "collect" && s.fields.length > 1)) {
    for (const field of step.fields) assert.ok(spec.labels[field.name], `${step.id}.${field.name} has no label`);
  }
});

test("a submit button is honest: its key is bound to the flow's continue (the review's, to the booking it commits; the screen before a write, to the write, D-125), and so is the default's", () => {
  for (const [id, key] of Object.entries(spec.submit)) {
    const step = steps.get(id);
    assert.equal(copy[key].boundTo, step.kind === "review" ? step.for : (actionAfter(step) ?? "continue"), `${id}: ${key}`);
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
  for (const key of [...room.lines, room.button, room.row]) {
    for (const name of copy[key].params ?? []) assert.ok(name in output, `${key} reads ${name}, which a room does not have`);
  }
  // "more" counts the hidden rooms; the engine fills it, not the room.
  assert.deepEqual(copy[room.more].params, ["count"]);
});

test("the empty screen offers the nearest free days: the list is in the output, its records hold the day, the words take it (T-742)", () => {
  const { empty } = spec.choices.room;
  const out = contracts.search_rooms.outputSchema.properties;
  const [, action, list] = empty.alt.from.split(".");
  assert.equal(action, "search_rooms");
  assert.equal(out[list].type, "array");
  assert.ok(Number.isInteger(out[list].maxItems) && out[list].maxItems >= 1, "the engine needs maxItems (the number of alternatives)");
  const leaf = out[list].items.properties[empty.alt.field];
  assert.deepEqual(leaf, { type: "string", format: "date" }, "the field is a date leaf of each record");
  assert.ok(out[list].items.additionalProperties === false);
  // The link's words read the same leaf, and the day is an argument of the read, so a tap answers it (the dates step asks it).
  assert.deepEqual(copy[empty.alt.link].params, [empty.alt.field]);
  assert.ok(empty.alt.field in contracts.search_rooms.inputSchema.properties);
  assert.equal(copy[empty.title].boundTo, undefined);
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

/** The output schema a `$data.<action>.<path>` binding resolves in (invariant I2), or undefined. */
const outputAt = (path) => {
  const [, action, ...rest] = path.split(".");
  return rest.reduce((schema, part) => (schema?.type === "array" ? schema.items : schema)?.properties?.[part], contracts[action]?.outputSchema);
};
const leafOf = (path) => path.split(".").at(-1);

test("the quote is a read step after the hold and before the details, so the review has its sums (D-89, D-91)", () => {
  const ids = flow.steps.map((step) => step.id);
  assert.deepEqual(ids.slice(ids.indexOf("hold"), ids.indexOf("review") + 1), ["hold", "quote", "guest_details", "review"]);
  assert.deepEqual(steps.get("quote"), { id: "quote", kind: "read", action: "quote_stay", next: "guest_details" });
  assert.equal(contracts.quote_stay.effect, "read");
  assert.equal(steps.get("hold").undo, "release_hold", "a second hold needs the first one released");
});

test("the room card says who the room sleeps as well as the price (I6)", () => {
  const output = contracts.search_rooms.outputSchema.properties.rooms.items.properties;
  const onCard = new Set(spec.choices.room.lines.flatMap((key) => copy[key].params ?? []));
  for (const leaf of Object.keys(output).filter((name) => name !== "id" && name !== "name")) assert.ok(onCard.has(leaf), `${leaf} is not on the card`);
});

/** The vault fields the flow collects, by step: the only place a `$vault.<field>` review line may point (D-111). */
const vaultFieldsOf = (stepId) => (steps.get(stepId)?.fields ?? []).filter((f) => f.vault).map((f) => f.name);

test("review: every line binds a value an action returns or a vault field, and the groups show what the booking is reviewed by (I2, I8, D-111)", () => {
  const groups = spec.review.review;
  assert.deepEqual(groups.map((g) => g.id), ["stay", "price", "guest"]); // three groups: a review of one page under the large-simple limit of three (design-doc §28); the cancellation term is a line of the price group
  const lines = groups.flatMap((g) => g.lines);
  for (const group of groups) {
    for (const line of group.lines.filter((l) => l.value.startsWith("$vault."))) {
      // A vault line shows what the guest typed on the step the group's Change goes back to, and never a price.
      assert.ok(vaultFieldsOf(group.step).includes(leafOf(line.value)), `${line.value} is no vault field of ${group.step}`);
      assert.equal(line.kind, undefined, `${line.value}: a price line never reads the vault`);
    }
  }
  for (const line of lines) {
    if (line.value.startsWith("$vault.")) continue;
    assert.ok(outputAt(line.value), `${line.value} is in no action output`);
    assert.deepEqual(tokens(copy[line.term].text), [], `${line.term}: a term has no placeholder`);
    assert.equal(copy[line.term].boundTo, undefined, line.term);
  }
  const leaves = lines.map((line) => leafOf(line.value));
  const alias = { room: "name", cancellation: "cancellationTerm" }; // the review's key to the data field it is shown from
  for (const key of contracts.book_room.reviewDetails) assert.ok(leaves.includes(alias[key] ?? key), `the review leaves out ${key}`);
  // The two guest lines are the vault's, and the term keys are plain labels, not the "Name: ⟦P1⟧" sentences (I4).
  const guest = groups.find((g) => g.id === "guest");
  assert.deepEqual(guest.lines.map((l) => l.value), ["$vault.guestName", "$vault.guestEmail"]);
  for (const line of guest.lines) assert.ok(!["review.name", "review.email"].includes(line.term), line.term);
  const kinds = Object.fromEntries(lines.filter((line) => line.kind).map((line) => [leafOf(line.value), line.kind]));
  assert.deepEqual(kinds, { roomCost: "price", cleaningFee: "price", total: "total" });
  for (const [name, schema] of Object.entries(contracts.quote_stay.outputSchema.properties)) {
    if (schema["x-ss-kind"] === "price") assert.ok(name in kinds, `${name} is a price the review leaves out`);
  }
  for (const line of lines.filter((l) => l.kind)) assert.equal(copy[line.term].noModel, true, `${line.term} names a price`);
});

test("review: a Change control names the step it goes back to and the group, and the Book button has no placeholder (I4, I7)", () => {
  for (const g of spec.review.review) {
    assert.equal(Boolean(g.change), Boolean(g.step), `${g.id}: change and step go together`);
    if (!g.change) continue;
    assert.ok(formSteps.includes(steps.get(g.step)), `${g.id} goes back to ${g.step}`);
    assert.equal(coreCopy[g.change].boundTo, "change");
    assert.deepEqual(tokens(copy[g.label].text), [], `${g.id}: the group's name`);
  }
  const names = spec.review.review.filter((g) => g.label).map((g) => copy[g.label].text);
  assert.equal(new Set(names).size, names.length, "two Change buttons would be named the same");
  const book = copy[spec.submit.review];
  assert.deepEqual(tokens(book.text), [], "a button has no params");
  assert.equal(book.boundTo, steps.get("review").for);
  assert.equal(book.noModel, true);
});

test("info and result: every field of the original is shown or under details (I6), each from the right action", () => {
  assert.deepEqual(Object.keys(spec.info).sort(), ["result", "room_details"]);
  for (const [id, params] of Object.entries(spec.titleParams)) {
    assert.deepEqual(Object.keys(params).sort(), tokens(copy[steps.get(id).title_key].text).sort(), `${id} title`);
  }
  for (const [id, action] of [["room_details", "get_room_details"], ["result", "book_room"]]) {
    const { blocks, details } = spec.info[id];
    const paths = [
      ...Object.values(spec.titleParams[id] ?? {}),
      ...blocks.flatMap((b) => [...Object.values(b.params ?? {}), ...(b.text.startsWith("$") ? [b.text] : [])]),
      // A field under details is a path, or { path, term } with the copy key that names it (the schema allows both).
      ...(details?.fields ?? []).map((f) => `$data.${typeof f === "string" ? f : f.path}`),
    ];
    for (const path of paths) assert.ok(outputAt(path), `${id}: ${path}`);
    const shown = new Set(paths.map(leafOf));
    for (const leaf of Object.keys(contracts[action].outputSchema.properties).filter((name) => name !== "id")) {
      assert.ok(shown.has(leaf), `${id}: ${leaf} is neither shown nor under details`);
    }
    for (const block of blocks.filter((b) => !b.text.startsWith("$"))) {
      assert.deepEqual(Object.keys(block.params ?? {}).sort(), tokens(copy[block.text].text).sort(), `${id}: ${block.text}`);
    }
  }
});

test("money and commitment copy is flagged noModel (D-92): the policy prefixes, labels of writes, and any key that carries a price", () => {
  const prefixes = ["confirm.", "consent.", "review.", "hold."]; // NO_MODEL_PREFIXES in packages/core/src/text/tables.ts
  const prices = new Set(["pricePerNight", "cleaningFee", "roomCost", "total", "perPersonPerDay"]);
  const effect = (entry) => contracts[entry.boundTo]?.effect;
  for (const [key, entry] of Object.entries(hotelCopy)) {
    if (key === "meta") continue;
    const owed = prefixes.some((p) => key.startsWith(p)) || ["write", "irreversible"].includes(effect(entry)) || (entry.params ?? []).some((p) => prices.has(p));
    if (owed) assert.equal(entry.noModel, true, `${key} is money or commitment copy`);
  }
  for (const key of ["assistant.label.roomCost", "assistant.label.cleaningFee", "assistant.label.total"]) assert.equal(hotelCopy[key].noModel, true, key);
});
