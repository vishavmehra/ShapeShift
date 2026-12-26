// What `infer` reads from a site folder: every action the site registers, with its schemas. site-actions.js
// (named by agent-manifest.json `actions.module`) cannot run in Node (it loads the site's data with fetch and its
// backend over browser storage), so the schemas come from backend/contracts.js, the file the module builds its
// definitions from. The manifest is checked, not trusted for scope: `actions.agentTools` is only what the
// model may call (a site can keep its writes and its irreversible action out of it, as the hotel does), while a
// flow's taps run every action. The module must exist and every published tool must have a contract: a
// manifest that points at nothing is a broken site, not something to infer from.
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import type { ActionContract } from '../../core/src/types';
import { MANIFEST_FILE } from './config';
import { CliError } from './errors';
import { INFER_MSG } from './messages-owner';
import { loadContracts, readJson } from './site-files';

const isRecord = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x);

export interface InferInputs {
  /** Every action of the site, in the order backend/contracts.js declares them. */
  readonly contracts: readonly ActionContract[];
}

export async function loadInferInputs(siteDir: string): Promise<InferInputs> {
  const manifest = readJson(join(siteDir, MANIFEST_FILE), MANIFEST_FILE);
  const actions = isRecord(manifest) ? manifest['actions'] : undefined;
  const tools = isRecord(actions) ? actions['agentTools'] : undefined;
  if (!Array.isArray(tools) || tools.length === 0 || !tools.every((t) => typeof t === 'string')) throw new CliError(INFER_MSG.badManifest);
  const module = isRecord(actions) && typeof actions['module'] === 'string' ? actions['module'] : './site-actions.js';
  if (!existsSync(join(siteDir, module))) throw new CliError(INFER_MSG.noModule(module));
  const { contracts } = await loadContracts(siteDir, 'optional');
  const defined = new Set(contracts.map((c) => c.name));
  const absent = (tools as string[]).filter((t) => !defined.has(t));
  if (absent.length > 0) throw new CliError(INFER_MSG.notDefined(absent.join(', ')));
  return { contracts };
}
