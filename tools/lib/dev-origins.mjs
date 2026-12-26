// Local runs of the sites (D-134). No committed or deployed site file names a local origin: the files carry the
// production origins, listed in sites/steward/data/peers.json (`self` is the Steward's own, each peer has
// `origin`). A local server swaps them for this machine's ports at the moment it serves a file, so a file
// is never edited and nothing local can be committed.
//   const pairs = localPairs({ hotel: 8881, taxi: 8882, steward: 8883 });
//   serve(localize(text, pairs))                       one file's text
//   localizeTree(directory, pairs)                     a copied site folder, in place (dev:mock)
// Used by tools/serve-site.mjs, tests/support/serve.mjs and packages/proxy/scripts/dev-mock.mjs.
import { readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { dirname, extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
/** The files that can name an origin. _headers has no extension. Binary files are never read as text. */
const TEXT = new Set(['.html', '.js', '.mjs', '.json', '.css', '.txt', '.hocon', '.xml', '.svg']);
export const isTextFile = (file) => TEXT.has(extname(file).toLowerCase()) || /(^|[\\/])_headers$/.test(file);

/** { hotel, taxi, steward } -> production origin, from the one list. */
export function prodOrigins(root = ROOT) {
  const list = JSON.parse(readFileSync(join(root, 'sites/steward/data/peers.json'), 'utf8'));
  return { ...Object.fromEntries(list.peers.map((peer) => [peer.id, peer.origin])), steward: list.self };
}

/** [[production origin, local origin]] for the sites served on these ports ({ hotel: 8881, ... }). */
export function localPairs(ports, { host = 'localhost', root = ROOT } = {}) {
  const prod = prodOrigins(root);
  return Object.entries(ports).map(([site, port]) => {
    if (!prod[site]) throw new Error(`no production origin for site "${site}" in sites/steward/data/peers.json`);
    return [prod[site], `http://${host}:${port}`];
  });
}

export const localize = (text, pairs) => pairs.reduce((out, [from, to]) => out.split(from).join(to), text);

/** Rewrites every text file under `dir` in place. Only for a copy made for a local run, never the repository's own folder. */
export function localizeTree(dir, pairs) {
  for (const name of readdirSync(dir)) {
    const file = join(dir, name);
    if (statSync(file).isDirectory()) localizeTree(file, pairs);
    else if (isTextFile(file)) {
      const before = readFileSync(file, 'utf8');
      const after = localize(before, pairs);
      if (after !== before) writeFileSync(file, after);
    }
  }
}
