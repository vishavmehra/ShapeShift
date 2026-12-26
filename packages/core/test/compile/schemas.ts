// Test helper: loads the JSON schemas from disk and builds runtime-compiled validators once.
import { readFileSync } from 'node:fs';
import { buildValidators } from '../../src/compile/validators-build';
import type { SchemaSet } from '../../src/compile/validators-build';

const read = (url: URL): object => JSON.parse(readFileSync(url, 'utf8')) as object;
const load = (name: string): object => read(new URL(`../../schemas/${name}.schema.json`, import.meta.url));

/** The real catalog.schema.json (owned by catalog-ui), for the integration test only. */
export const realCatalog = (): object => load('catalog');

export const schemaSet: SchemaSet = {
  // Frozen so unit tests do not move with catalog-ui's edits; see catalog-integration.test.ts.
  catalog: read(new URL('./fixture-catalog.schema.json', import.meta.url)),
  plan: load('screen-plan'),
  copyTable: load('copy-table'),
  glossary: load('glossary'),
  auditRecord: load('audit-record'),
  flowGraph: load('flow-graph'),
  siteSpec: load('site-spec'),
  profile: load('profile'),
};

export const validators = buildValidators(schemaSet);
