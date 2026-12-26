#!/usr/bin/env node
// The prompt label registry of every site (gap T-645; tools/lib/prompt-versions.mjs says what the file is).
//   node tools/prompt-versions.mjs            check: exit 1 if a site's prompt-versions.json is missing, stale or hand-edited (npm run prompts:versions)
//   node tools/prompt-versions.mjs --write    regenerate it from the HOCON headers for every site (tools/sites-build.mjs does the same after it builds the networks)
// The sites are the folders under sites/ with an agent-manifest.json (SHAPESHIFT_SITES_DIR points at another folder, as for sites:build). No network, no model.
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { listSites, sitesDirOf } from './lib/sites.mjs';
import { VERSIONS_FILE, staleProblems, writeVersions } from './lib/prompt-versions.mjs';

export function main(argv, root = resolve(dirname(fileURLToPath(import.meta.url)), '..')) {
  const sitesDir = sitesDirOf(root);
  const sites = listSites(sitesDir);
  if (sites.length === 0) {
    console.error(`FAIL no folder with an agent-manifest.json under ${sitesDir}`);
    return 1;
  }
  const write = argv.includes('--write');
  let failed = 0;
  for (const site of sites) {
    const dir = join(sitesDir, site);
    const problems = write ? writeVersions(dir).problems : staleProblems(dir);
    for (const p of problems) console.error(`FAIL ${p}`);
    failed += problems.length;
    if (problems.length === 0) console.log(`${write ? 'wrote' : 'ok   '} sites/${site}/${VERSIONS_FILE}`);
  }
  return failed === 0 ? 0 : 1;
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) process.exitCode = main(process.argv.slice(2));
