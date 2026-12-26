// BUILD-TIME ONLY: never imported by the browser entry. Turns the JSON schemas into validators,
// either compiled now (tests, CLI: uses `new Function`) or as standalone source for the bundle
// (CSP forbids eval in shipped code). Both paths use the same Ajv setup, so tests prove the
// generated code accepts and rejects exactly what the runtime-compiled validators do.
import Ajv2020 from 'ajv/dist/2020';
import standaloneCode from 'ajv/dist/standalone';
import type { ValidateFn, Validators } from './validate';

export interface SchemaSet {
  /** catalog.schema.json (owned by catalog-ui). */
  readonly catalog: object;
  readonly plan: object;
  readonly copyTable: object;
  readonly glossary: object;
  readonly auditRecord: object;
  /** flow-graph.schema.json: what `flow/load.ts` checks a FlowGraph against (no runtime Ajv in the page). */
  readonly flowGraph: object;
  /** site-spec.schema.json (D-69): what `flow/site-spec.ts` checks a site spec against. */
  readonly siteSpec: object;
  /** profile.schema.json (B1): the stored NeedsProfile, for a tool or a page that checks one without Ajv at run time. */
  readonly profile: object;
}

/** The plan schema refs this alias, so a catalog version bump never edits the plan schema. */
export const CATALOG_ALIAS = 'urn:shapeshift:schema:catalog';
export const SCHEMA_IDS = {
  plan: 'urn:shapeshift:schema:screen-plan:2',
  copyTable: 'urn:shapeshift:schema:copy-table:1',
  glossary: 'urn:shapeshift:schema:glossary:1',
  auditRecord: 'urn:shapeshift:schema:audit-record:1',
  flowGraph: 'urn:shapeshift:schema:flow-graph:1',
  siteSpec: 'urn:shapeshift:schema:site-spec:1',
  profile: 'https://shapeshift.dev/schemas/profile.v1.json',
} as const;

/** The four validators the PAGE runs (a plan from a peer, the flow graph, the site spec, the audit record). copyTable, glossary and profile are for tests, the CLI and tools. */
export const BROWSER_IDS = {
  plan: SCHEMA_IDS.plan,
  auditRecord: SCHEMA_IDS.auditRecord,
  flowGraph: SCHEMA_IDS.flowGraph,
  siteSpec: SCHEMA_IDS.siteSpec,
} as const;

function makeAjv(s: SchemaSet, source?: { esm: boolean; lean?: boolean }): Ajv2020 {
  const ajv = new Ajv2020({
    strict: true,
    allErrors: true,
    discriminator: true, // flow-graph.schema.json picks a step by its `kind`
    ...(source ? { code: { source: true, esm: source.esm } } : {}),
    // The shipped file only: the page never reads an Ajv message (compile/validate.ts: they can echo values, R6), and a called function is smaller than a copy of the body at every $ref.
    ...(source?.lean === true ? { messages: false, inlineRefs: false } : {}),
  });
  ajv.addSchema(s.catalog, CATALOG_ALIAS);
  for (const schema of [s.plan, s.copyTable, s.glossary, s.auditRecord, s.flowGraph, s.profile]) ajv.addSchema(schema);
  ajv.addSchema(s.siteSpec, SCHEMA_IDS.siteSpec); // the file carries no $id of its own
  return ajv;
}

export function buildValidators(s: SchemaSet): Validators {
  const ajv = makeAjv(s);
  const get = (id: string): ValidateFn => {
    const fn = ajv.getSchema(id);
    if (fn === undefined) throw new Error(`schema not registered: ${id}`);
    return fn;
  };
  return {
    plan: get(SCHEMA_IDS.plan),
    copyTable: get(SCHEMA_IDS.copyTable),
    glossary: get(SCHEMA_IDS.glossary),
    auditRecord: get(SCHEMA_IDS.auditRecord),
    flowGraph: get(SCHEMA_IDS.flowGraph),
    siteSpec: get(SCHEMA_IDS.siteSpec),
    profile: get(SCHEMA_IDS.profile),
  };
}

/**
 * Ajv's own `equal` (fast-deep-equal), as a function expression. Standalone output asks for it with
 * a `require(...)` even in ES module form, which a page cannot run; for JSON data (all a validator
 * ever sees) this is the same test. Used by `uniqueItems`, `const` and `enum`.
 */
export const EQUAL_SOURCE = `function equal(a, b) {
  if (a === b) return true;
  if (a === null || b === null || typeof a !== 'object' || typeof b !== 'object') return a !== a && b !== b;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  if (Array.isArray(a)) {
    if (a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) if (!equal(a[i], b[i])) return false;
    return true;
  }
  const keys = Object.keys(a);
  if (keys.length !== Object.keys(b).length) return false;
  for (const k of keys) if (!Object.hasOwn(b, k) || !equal(a[k], b[k])) return false;
  return true;
}`;
const EQUAL_REQUIRE = 'require("ajv/dist/runtime/equal").default';

/**
 * Source of a module exporting the `SCHEMA_IDS` validators (`plan`, `copyTable`, `glossary`,
 * `auditRecord`, `flowGraph`, `siteSpec`, `profile`). Any other `require(` left in it is a helper this file
 * does not know; tools/build-validators.mjs refuses it.
 */
export function generateValidatorSource(s: SchemaSet, esm: boolean): string {
  // Proven in test/compile/standalone.test.ts: no `require`, `eval` or `Function`, and the same
  // verdicts as the runtime-compiled validators. The page CSP has no 'unsafe-eval'.
  return standaloneCode(makeAjv(s, { esm }), SCHEMA_IDS).replaceAll(EQUAL_REQUIRE, `(${EQUAL_SOURCE})`);
}

const NOTES = new Set(['description', 'title', '$comment', 'examples']);
const SCHEMA_MAPS = new Set(['properties', 'patternProperties', '$defs', 'definitions', 'dependentSchemas']);
const SCHEMA_ONE = new Set(['items', 'additionalProperties', 'additionalItems', 'not', 'if', 'then', 'else', 'contains', 'propertyNames', 'unevaluatedProperties', 'unevaluatedItems']);
const SCHEMA_MANY = new Set(['allOf', 'anyOf', 'oneOf', 'prefixItems']);

/**
 * `schema` without its notes (description, title, $comment, examples): they take no part in a verdict, and Ajv copies them into the generated source.
 * Walks only where a schema can be (not into enum, const or default values, and not into the NAMES of a `properties` map, so a property called "description" stays).
 */
export function withoutNotes(schema: unknown): unknown {
  if (schema === null || typeof schema !== 'object' || Array.isArray(schema)) return schema;
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(schema)) {
    if (NOTES.has(key)) continue;
    if (SCHEMA_MAPS.has(key) && value !== null && typeof value === 'object') out[key] = Object.fromEntries(Object.entries(value).map(([name, sub]) => [name, withoutNotes(sub)]));
    else if (SCHEMA_ONE.has(key)) out[key] = withoutNotes(value);
    else if (SCHEMA_MANY.has(key) && Array.isArray(value)) out[key] = value.map(withoutNotes);
    else out[key] = value;
  }
  return out;
}

/**
 * The same, for the shipped bundle only (ES module): just the BROWSER_IDS validators, no Ajv messages, no schema notes, no inlined $refs. Ajv's output keeps every validator's
 * code even when the module that imports it uses one (the bundler cannot drop a function that is assigned to), so the page imports this file and
 * the tests and the CLI import the full one. Same Ajv options otherwise, so the verdicts are the full file's (test/compile/standalone.test.ts).
 */
export function generateBrowserValidatorSource(s: SchemaSet): string {
  const lean = Object.fromEntries(Object.entries(s).map(([name, schema]) => [name, withoutNotes(schema)])) as unknown as SchemaSet;
  return standaloneCode(makeAjv(lean, { esm: true, lean: true }), BROWSER_IDS).replaceAll(EQUAL_REQUIRE, `(${EQUAL_SOURCE})`);
}
