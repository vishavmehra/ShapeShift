// Shared fixtures: the real hotel site, an ephemeral key per test run (never a real key, never
// written to disk), and a throwaway copy of the site's input files for CLI runs that write.
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import type { Io } from '../src/cli';

export const REPO = fileURLToPath(new URL('../../../', import.meta.url));
export const HOTEL = join(REPO, 'sites', 'hotel');
export const TAXI = join(REPO, 'sites', 'taxi');
export const TS = '2027-01-04T10:12:00Z';

export const ephemeralSeed = (): string => randomBytes(32).toString('base64');

export function captureIo(): Io & { readonly outText: () => string; readonly errText: () => string } {
  const out: string[] = [];
  const err: string[] = [];
  return { out: (t) => out.push(t), err: (t) => err.push(t), outText: () => out.join('\n'), errText: () => err.join('\n') };
}

const INPUTS = ['backend/contracts.js', 'js/shaped-basis.js', 'shapeshift-flows.json', 'shapeshift-spec.json', 'copy/en.json', 'glossary.json', '_headers', 'css/site.css', 'agent-manifest.json', 'site-actions.js'] as const;
const dirs: string[] = [];

/** The hotel's input files in a temp folder; `spec` replaces shapeshift-spec.json when given. */
export function tempSite(spec?: unknown): string {
  const dir = mkdtempSync(join(tmpdir(), 'ss-cli-'));
  dirs.push(dir);
  for (const rel of INPUTS) {
    mkdirSync(join(dir, rel, '..'), { recursive: true });
    cpSync(join(HOTEL, rel), join(dir, rel));
  }
  if (spec !== undefined) writeFileSync(join(dir, 'shapeshift-spec.json'), JSON.stringify(spec));
  return dir;
}

export const cleanTempSites = (): void => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
};

/** A throwaway folder (removed by `cleanTempSites`). */
export function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'ss-cli-'));
  dirs.push(dir);
  return dir;
}

/** The taxi's action files in a temp folder: a site with contracts and a manifest but no flow and no shaped-basis.js. */
export function tempTaxi(): string {
  const dir = tempDir();
  for (const rel of ['backend/contracts.js', 'agent-manifest.json', 'site-actions.js']) {
    mkdirSync(join(dir, rel, '..'), { recursive: true });
    cpSync(join(TAXI, rel), join(dir, rel));
  }
  return dir;
}
