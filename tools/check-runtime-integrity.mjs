#!/usr/bin/env node
// Runtime integrity gate (CLAUDE.md §10, docs/constraints.md S-01/P-06).
// Every sites/*/runtime/ directory must hold exactly the files, with exactly the SHA-256 hashes,
// listed in tools/runtime-integrity.json:
//   { "upstream": url, "commit": sha, "sourceDir": path, "files": { "<path relative to runtime/>": "<sha256 hex>" } }
// A site folder (one with an agent-manifest.json) must have a runtime/ directory: a new site cannot
// skip the check by not vendoring one. No runtime directories, no site and no JSON file is a pass
// (nothing vendored yet). Zero dependencies.
//
//   node tools/check-runtime-integrity.mjs              verify, print OK
//   node tools/check-runtime-integrity.mjs --quiet      verify, print failures only
//   node tools/check-runtime-integrity.mjs --generate <dir>   print the `files` map for <dir>
//   node tools/check-runtime-integrity.mjs --against <dir>    prove the pin: <dir> (the upstream
//                                                             runtime folder) holds exactly the pinned files
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const manifestPath = join(root, 'tools', 'runtime-integrity.json');
const args = process.argv.slice(2);

const sha256 = (file) => createHash('sha256').update(readFileSync(file)).digest('hex');

/** Hashes of every file under `dir`, keyed by posix path relative to `dir`. Symlinks are flagged. */
function hashTree(dir) {
  const files = Object.create(null); // no inherited keys such as "constructor"
  const odd = [];
  const walk = (current, prefix) => {
    for (const entry of readdirSync(current, { withFileTypes: true })) {
      const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
      const full = join(current, entry.name);
      if (entry.isDirectory()) walk(full, rel);
      else if (entry.isFile()) files[rel] = sha256(full);
      else odd.push(rel);
    }
  };
  walk(dir, '');
  return { files, odd };
}

const sortedKeys = (obj) => Object.keys(obj).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));

function generate(dir) {
  const abs = resolve(process.cwd(), dir);
  if (!existsSync(abs) || !statSync(abs).isDirectory()) {
    console.error(`--generate: not a directory: ${dir}`);
    return 1;
  }
  const { files, odd } = hashTree(abs);
  if (odd.length > 0) {
    console.error(`--generate: refusing symlinks or special files: ${odd.join(', ')}`);
    return 1;
  }
  const sorted = Object.fromEntries(sortedKeys(files).map((k) => [k, files[k]]));
  console.log(JSON.stringify(sorted, null, 2));
  return 0;
}

function runtimeDirs() {
  const sites = join(root, 'sites');
  if (!existsSync(sites)) return [];
  return readdirSync(sites, { withFileTypes: true })
    .filter((e) => e.isDirectory())
    .map((e) => join(sites, e.name, 'runtime'))
    .filter((d) => existsSync(d) && statSync(d).isDirectory());
}

/** Site folders that have an agent-manifest.json but no runtime/ directory. */
function sitesWithoutRuntime() {
  const sites = join(root, 'sites');
  if (!existsSync(sites)) return [];
  return readdirSync(sites, { withFileTypes: true })
    .filter((e) => e.isDirectory() && existsSync(join(sites, e.name, 'agent-manifest.json')))
    .filter((e) => !(existsSync(join(sites, e.name, 'runtime')) && statSync(join(sites, e.name, 'runtime')).isDirectory()))
    .map((e) => `sites/${e.name}`);
}

/** The parsed, well-formed manifest, or null after printing why not. */
function loadManifest() {
  let manifest;
  try {
    manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
  } catch (err) {
    console.error(`FAIL: tools/runtime-integrity.json is not valid JSON (${err.message})`);
    return null;
  }
  const expected = manifest?.files;
  const wellFormed =
    expected && typeof expected === 'object' && Object.keys(expected).length > 0 &&
    Object.values(expected).every((h) => typeof h === 'string' && /^[0-9a-f]{64}$/.test(h)) &&
    ['upstream', 'commit', 'sourceDir'].every((k) => typeof manifest[k] === 'string');
  if (!wellFormed) {
    console.error('FAIL: tools/runtime-integrity.json must be { upstream, commit, sourceDir, files: { path: sha256-hex } } with at least one file');
    return null;
  }
  return manifest;
}

/** MISSING / CHANGED / EXTRA lines for one directory against the pinned `expected` map. */
function compareDir(dir, label, expected) {
  const { files, odd } = hashTree(dir);
  const problems = odd.map((o) => `NOT A REGULAR FILE ${label}/${o}`);
  let matched = 0;
  for (const path of sortedKeys(expected)) {
    const got = files[path];
    if (got === undefined) problems.push(`MISSING ${label}/${path}`);
    else if (got !== expected[path]) problems.push(`CHANGED ${label}/${path} (expected ${expected[path].slice(0, 12)}…, got ${got.slice(0, 12)}…)`);
    else matched += 1;
  }
  for (const path of sortedKeys(files)) if (!Object.hasOwn(expected, path)) problems.push(`EXTRA ${label}/${path}`);
  return { problems, matched };
}

/** Proves the pin itself: the upstream runtime folder holds exactly the files the JSON lists. */
function against(dir) {
  const manifest = loadManifest();
  if (!manifest) return 1;
  const abs = resolve(process.cwd(), dir);
  if (!existsSync(abs) || !statSync(abs).isDirectory()) {
    console.error(`--against: not a directory: ${dir}`);
    return 1;
  }
  // Upstream's runtime folder carries a README.md. Markdown is never committed here (CLAUDE.md §5.7),
  // so the pin leaves it out on purpose.
  const { problems: all, matched } = compareDir(abs, 'upstream', manifest.files);
  const problems = all.filter((line) => !(line.startsWith('EXTRA ') && line.toLowerCase().endsWith('.md')));
  if (problems.length > 0) {
    console.error(`FAIL: tools/runtime-integrity.json does not describe ${dir} (pinned commit ${manifest.commit}):`);
    for (const p of problems) console.error(`  ${p}`);
    console.error('  If every file shows CHANGED, the clone has CRLF line endings: re-create it with tools/fetch-upstream.sh.');
    return 1;
  }
  console.log(`OK: the pin lists exactly the ${matched} file(s) in ${dir}`);
  return 0;
}

function verify(quiet) {
  const dirs = runtimeDirs();
  const rel = (d) => d.slice(root.length + 1).replaceAll('\\', '/');
  const bare = sitesWithoutRuntime();
  if (bare.length > 0) {
    console.error(`FAIL: ${bare.join(', ')} has an agent-manifest.json but no runtime/ directory (copy it verbatim from the pinned commit)`);
    return 1;
  }
  if (!existsSync(manifestPath)) {
    if (dirs.length === 0) {
      if (!quiet) console.log('OK: no sites/*/runtime/ directories and no tools/runtime-integrity.json');
      return 0;
    }
    console.error(`FAIL: tools/runtime-integrity.json is missing but runtime directories exist: ${dirs.map(rel).join(', ')}`);
    return 1;
  }
  const manifest = loadManifest();
  if (!manifest) return 1;
  if (dirs.length === 0) {
    console.error('FAIL: tools/runtime-integrity.json exists but there is no sites/*/runtime/ directory (was one deleted?)');
    return 1;
  }

  const problems = [];
  let checked = 0;
  for (const dir of dirs) {
    const result = compareDir(dir, rel(dir), manifest.files);
    problems.push(...result.problems);
    checked += result.matched;
  }
  if (problems.length > 0) {
    console.error(`FAIL: runtime differs from pinned commit ${manifest.commit}:`);
    for (const p of problems) console.error(`  ${p}`);
    return 1;
  }
  if (!quiet) console.log(`OK: ${dirs.length} runtime dir(s), ${checked} file(s) match ${manifest.commit.slice(0, 12)}`);
  return 0;
}

const mode = ['--generate', '--against'].find((flag) => args.includes(flag));
if (!mode) {
  process.exitCode = verify(args.includes('--quiet'));
} else if (!args[args.indexOf(mode) + 1]) {
  console.error(`usage: check-runtime-integrity.mjs ${mode} <dir>`);
  process.exitCode = 2;
} else {
  const dir = args[args.indexOf(mode) + 1];
  process.exitCode = mode === '--generate' ? generate(dir) : against(dir);
}
