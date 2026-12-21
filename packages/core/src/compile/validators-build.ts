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
}

/** The plan schema refs this alias, so a catalog version bump never edits the plan schema. */
export const CATALOG_ALIAS = 'urn:shapeshift:schema:catalog';
export const SCHEMA_IDS = {
  plan: 'urn:shapeshift:schema:screen-plan:1',
  copyTable: 'urn:shapeshift:schema:copy-table:1',
  glossary: 'urn:shapeshift:schema:glossary:1',
  auditRecord: 'urn:shapeshift:schema:audit-record:1',
} as const;

function makeAjv(s: SchemaSet, source?: { esm: boolean }): Ajv2020 {
  const ajv = new Ajv2020({
    strict: true,
    allErrors: true,
    ...(source ? { code: { source: true, esm: source.esm } } : {}),
  });
  ajv.addSchema(s.catalog, CATALOG_ALIAS);
  for (const schema of [s.plan, s.copyTable, s.glossary, s.auditRecord]) ajv.addSchema(schema);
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
  };
}

/** Source of a module exporting `plan`, `copyTable`, `glossary`, `auditRecord` validators. */
export function generateValidatorSource(s: SchemaSet, esm: boolean): string {
  // VERIFY IN BUILD: esbuild bundles the `require("ajv/dist/runtime/...")` calls that ajv
  // emits even in ESM output, and the bundle then passes the page CSP (no eval).
  return standaloneCode(makeAjv(s, { esm }), SCHEMA_IDS);
}
