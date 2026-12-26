// What tools/fetch-models.mjs and deploy/stage.mjs both ask of a model file in tools/models.lock.json: is it there, with the locked
// size and SHA-256? One place, so `fetch-models --check` and the deploy staging cannot disagree (NEW-36 follow-up).
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

export const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');

/** The file's bytes if it is there and matches the lock, else { why } (and the caller reports it). */
export function verified(path, file) {
  if (!existsSync(path)) return { why: 'missing' };
  const bytes = readFileSync(path);
  if (bytes.length !== file.bytes) return { why: `is ${bytes.length} bytes, the lock says ${file.bytes}` };
  if (sha256(bytes) !== file.sha256) return { why: 'has the wrong SHA-256' };
  return { bytes };
}

/** One line (the site path and why, never a URL or a value) when a site's copy of a locked file is absent or wrong; else undefined. */
export function siteCopyProblem(sitesDir, site, feature, file) {
  const r = verified(join(sitesDir, site, feature.into, file.path), file);
  return r.bytes === undefined ? `sites/${site}/${feature.into}/${file.path} ${r.why}` : undefined;
}

/** Every locked file that `site` is listed for (feature.sites) and does not hold intact under sites/<site>/<feature.into>/. */
export function siteModelProblems(lock, sitesDir, site) {
  return Object.values(lock.features)
    .filter((feature) => feature.sites.includes(site))
    .flatMap((feature) => feature.files.map((file) => siteCopyProblem(sitesDir, site, feature, file)))
    .filter((p) => p !== undefined);
}
