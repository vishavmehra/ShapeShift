// Reads a site folder into what the compile pipeline needs: the FlowGraph, the site spec, the copy
// (engine table merged with the site's), the catalog schema, the action contracts and the basis
// invariant I8 judges the review against. The two site modules are the ones the browser glue uses
// (backend/contracts.js, js/shaped-basis.js), so the CLI and the page agree on contracts and review.
import { existsSync, readFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import type { ScreensDeps } from '../../core/src/shell/screens';
import type { ActionContract, CopyTableFile, Effect, Glossary } from '../../core/src/types';
import { FLOWS_FILE } from './config';
import { CliError } from './errors';
import { MSG } from './messages';

export interface SiteInputs {
  readonly name: string;
  readonly flows: unknown;
  /** `shapeshift-spec.json`; absent for a site whose steps need no spec. */
  readonly spec: unknown;
  readonly copyFile: CopyTableFile;
  /** `glossary.json`: the browser audit draws locked terms and names from it. */
  readonly glossary: Glossary;
  readonly catalogSchema: unknown;
  readonly contracts: readonly ActionContract[];
  readonly review: ScreensDeps['review'];
}

const isRecord = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x);
const EFFECTS: readonly unknown[] = ['read', 'write', 'irreversible'] satisfies Effect[];

/** The engine's own files, found from this file: packages/cli/{src,dist} sits beside packages/core. */
export const coreFile = (rel: string): string => fileURLToPath(new URL(`../../core/${rel}`, import.meta.url));

/** The CLI's own files (prompts), found the same way: this file is in packages/cli/{src,dist}. */
export const cliFile = (rel: string): string => fileURLToPath(new URL(`../${rel}`, import.meta.url));

export function readJson(path: string, label: string): unknown {
  let text: string;
  try {
    text = readFileSync(path, 'utf8');
  } catch {
    throw new CliError(MSG.noFile(label));
  }
  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw new CliError(MSG.badJson(label));
  }
}

async function importModule(path: string, label: string): Promise<Record<string, unknown>> {
  if (!existsSync(path)) throw new CliError(MSG.noFile(label));
  try {
    // VERIFY IN NODE: dynamic import of a site's plain ES module by file URL (Node 22, root package type module).
    const mod: unknown = await import(/* @vite-ignore */ pathToFileURL(path).href);
    if (isRecord(mod)) return mod;
  } catch {
    // falls through to the one message: the file's own error text could name anything
  }
  throw new CliError(MSG.noFile(label));
}

function mergeCopy(engine: unknown, site: unknown): CopyTableFile {
  if (!isRecord(engine) || !isRecord(site)) throw new CliError(MSG.badJson('copy/en.json'));
  const { meta, ...own } = site;
  const base = Object.fromEntries(Object.entries(engine).filter(([k]) => k !== 'meta'));
  const clash = Object.keys(own).filter((k) => k in base);
  if (clash.length > 0) throw new CliError(MSG.copyClash(clash.join(', ')));
  return { meta, ...base, ...own } as unknown as CopyTableFile;
}

function asContracts(list: unknown): readonly ActionContract[] {
  const ok =
    Array.isArray(list) &&
    list.every((c) => isRecord(c) && typeof c['name'] === 'string' && EFFECTS.includes(c['effect']) && isRecord(c['inputSchema']));
  if (!ok) throw new CliError(MSG.badModule('js/shaped-basis.js', 'contractList(contracts) returning the action contracts'));
  return list as ActionContract[];
}

/** What the action contracts and the I8 review basis of one site are. */
export interface ContractSource {
  readonly contracts: readonly ActionContract[];
  /** The review basis from js/shaped-basis.js; undefined when the site has none and `basis` was optional. */
  readonly review: ScreensDeps['review'] | undefined;
}

/** Contracts as the engine reads them, from backend/contracts.js alone: the shape the hotel's contractList gives. */
function contractsOf(raw: Record<string, unknown>): unknown {
  return Object.entries(raw).map(([name, c]) => {
    const contract = isRecord(c) ? c : {};
    const reads = contract['slyReads'];
    return {
      name,
      description: name,
      effect: contract['effect'],
      inputSchema: contract['inputSchema'],
      ...(isRecord(contract['outputSchema']) ? { outputSchema: contract['outputSchema'] } : {}),
      ...(Array.isArray(reads) ? { slyData: { reads: [...reads], writes: [] } } : {}),
    };
  });
}

/**
 * The site's action contracts (backend/contracts.js) and review basis. The site's own js/shaped-basis.js
 * decides both when it exists, so the CLI and the page agree. `basis: 'optional'` lets `infer` and `lint`
 * work on a site that has no such file yet (the review basis is then undefined).
 */
export async function loadContracts(siteDir: string, basis: 'required' | 'optional' = 'required'): Promise<ContractSource> {
  if (!existsSync(siteDir)) throw new CliError(MSG.noSiteDir(siteDir));
  const at = (rel: string): string => join(siteDir, rel);
  const backend = await importModule(at('backend/contracts.js'), 'backend/contracts.js');
  const raw = backend['contracts'];
  if (!isRecord(raw)) throw new CliError(MSG.badModule('backend/contracts.js', 'contracts'));
  if (basis === 'optional' && !existsSync(at('js/shaped-basis.js'))) return { contracts: asContracts(contractsOf(raw)), review: undefined };
  const mod = await importModule(at('js/shaped-basis.js'), 'js/shaped-basis.js');
  const contractList = mod['contractList'];
  const reviewBasisFor = mod['reviewBasisFor'];
  if (typeof contractList !== 'function' || typeof reviewBasisFor !== 'function') {
    throw new CliError(MSG.badModule('js/shaped-basis.js', 'contractList and reviewBasisFor'));
  }
  const contracts = asContracts((contractList as (c: unknown) => unknown)(raw));
  try {
    return { contracts, review: (reviewBasisFor as (c: readonly ActionContract[], b: unknown) => ScreensDeps['review'])(contracts, raw) };
  } catch {
    throw new CliError(MSG.badModule('js/shaped-basis.js', 'reviewBasisFor(contracts, backendContracts) that accepts this site'));
  }
}

export async function loadSite(siteDir: string): Promise<SiteInputs> {
  const { contracts, review } = await loadContracts(siteDir);
  const at = (rel: string): string => join(siteDir, rel);
  return {
    name: basename(siteDir),
    flows: readJson(at(FLOWS_FILE), FLOWS_FILE),
    spec: existsSync(at('shapeshift-spec.json')) ? readJson(at('shapeshift-spec.json'), 'shapeshift-spec.json') : undefined,
    copyFile: mergeCopy(readJson(coreFile('src/copy/en.json'), 'core copy/en.json'), readJson(at('copy/en.json'), 'copy/en.json')),
    glossary: readJson(at('glossary.json'), 'glossary.json') as Glossary,
    catalogSchema: readJson(coreFile('schemas/catalog.schema.json'), 'core catalog.schema.json'),
    contracts,
    review,
  };
}

/** The site's Hindi copy table, core's `copy/hi.json` merged with the site's `copy/hi.json`; undefined when the site has none. */
export function loadHindiCopy(siteDir: string): CopyTableFile | undefined {
  const own = join(siteDir, 'copy', 'hi.json');
  return existsSync(own) ? mergeCopy(readJson(coreFile('src/copy/hi.json'), 'core copy/hi.json'), readJson(own, 'copy/hi.json')) : undefined;
}
