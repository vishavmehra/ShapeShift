// T-757 (AC-38): the taxi's Site-mode files: the flow graph and the site spec pass the engine's own schemas, every copy key they
// name exists, the irreversible step is reviewed and reconciled by a read, and the basis I8 judges the review against is the book_ride one.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { flowGraph, siteSpec } from "../../../packages/core/src/compile/generated/validators.generated.js";
import { contracts } from "../backend/contracts.js";
import { contractList, reviewBasisFor } from "../js/shaped-basis.js";

const root = fileURLToPath(new URL("../../../", import.meta.url));
const json = (path) => JSON.parse(readFileSync(root + path, "utf8"));
const flow = json("sites/taxi/shapeshift-flows.json");
const spec = json("sites/taxi/shapeshift-spec.json");
const copy = { ...json("packages/core/src/copy/en.json"), ...json("sites/taxi/copy/en.json") };

test("the flow graph and the site spec pass their schemas", () => {
  assert.equal(flowGraph(flow), true, JSON.stringify(flowGraph.errors));
  assert.equal(siteSpec(spec), true, JSON.stringify(siteSpec.errors));
});

test("every copy key the flow and the spec name is in the copy table", () => {
  const keys = new Set(flow.steps.map((step) => step.title_key).filter(Boolean).concat(flow.title_key));
  const walk = (node) => {
    if (typeof node === "string" && /^[a-z][a-zA-Z0-9]*(\.[a-zA-Z0-9_]+)+$/.test(node)) keys.add(node);
    else if (node && typeof node === "object") Object.values(node).forEach(walk);
  };
  walk({ ...spec, review: undefined, info: undefined });
  for (const groups of Object.values(spec.review)) for (const g of groups) walk([g.label, g.change, ...g.lines.flatMap((l) => [l.term, l.value])]);
  for (const info of Object.values(spec.info)) for (const b of info.blocks) walk(b.text);
  assert.deepEqual([...keys].filter((key) => !(key in copy)), []);
});

test("the irreversible step is reviewed first and reconciled by a read; the vault fields are never action arguments", () => {
  const commit = flow.steps.find((step) => step.kind === "irreversible");
  assert.equal(commit.action, "book_ride");
  assert.equal(contracts[commit.reconcile_with].effect, "read");
  assert.equal(flow.steps.find((step) => step.next === commit.id).kind, "review");
  const vault = flow.steps.flatMap((step) => step.fields ?? []).filter((field) => field.vault).map((field) => field.name);
  assert.deepEqual(vault.sort(), [...contracts.book_ride.slyReads].sort());
  for (const name of vault) assert.ok(!(name in contracts.book_ride.inputSchema.properties));
});

test("the review basis is the one of book_ride: its reviewDetails, aliased to the quote, and the quote's price fields", () => {
  const basis = reviewBasisFor(contractList(contracts), contracts)("book_ride");
  assert.deepEqual(basis.reviewDetails, contracts.book_ride.reviewDetails);
  assert.deepEqual(basis.priceFields.sort(), ["baseFare", "distanceFare", "perKm", "total"]);
  assert.equal(basis.aliases.pickupAt, "pickupDate");
  assert.equal(reviewBasisFor(contractList(contracts), contracts)("cancel_booking"), undefined);
});
