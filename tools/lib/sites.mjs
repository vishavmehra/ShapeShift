// Which folders under sites/ are sites: those with an agent-manifest.json. sites-build and the
// Stage 1 rehearsal take their list from here, so a new site is picked up by creating its folder.
// SHAPESHIFT_SITES_DIR points the scripts at another folder (the tests use a fixture).
import { existsSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';

/** The sites folder to use: SHAPESHIFT_SITES_DIR, else <root>/sites. */
export const sitesDirOf = (root) => resolve(process.env.SHAPESHIFT_SITES_DIR ?? join(root, 'sites'));

/** Names of the site folders in `sitesDir`, sorted. A folder without agent-manifest.json is not a site. */
export function listSites(sitesDir) {
  if (!existsSync(sitesDir)) return [];
  return readdirSync(sitesDir, { withFileTypes: true })
    .filter((e) => e.isDirectory() && existsSync(join(sitesDir, e.name, 'agent-manifest.json')))
    .map((e) => e.name)
    .sort();
}
