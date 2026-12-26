#!/usr/bin/env node
// Static checks over every site's Cloudflare Pages `_headers` file (gaps T-567, T-576, T-597). What these cannot show
// is how Cloudflare matches a rule on a live URL; that stays a deployed check (VERIFY IN CLOUDFLARE in each file).
//   H10a  at most 100 rules and no line over 2000 characters (the Pages limits)
//   H10b  the four standard headers are set: Content-Security-Policy, Referrer-Policy, Permissions-Policy,
//         X-Content-Type-Options
//   H10c  no rule names one header twice (Cloudflare joins the values, so two CSPs would both apply)
//   H10d  no cross-origin isolation (COOP or COEP) anywhere a site is served: the _headers files, the proxy that
//         shares the origin and the dev server. Isolation would break the key-provider connections and the head
//         pointer's loader, and it is not needed (security.md section 4)
// A hit prints the file, line and rule only (R13).
//   node tools/check-headers.mjs [--root <repo folder>]       default: the repository this file is in
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { listSites, sitesDirOf } from './lib/sites.mjs';
import { collect } from './lib/static-scan.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const rootArg = process.argv.indexOf('--root');
const root = resolve(rootArg === -1 ? join(here, '..') : (process.argv[rootArg + 1] ?? '.'));
const RULES_MAX = 100;
const LINE_MAX = 2000;
const STANDARD = ['content-security-policy', 'referrer-policy', 'permissions-policy', 'x-content-type-options'];
const ISOLATION = /(?<![\w-])cross-origin-(?:opener|embedder)-policy(?![\w-])/i;
const rel = (file) => relative(root, file).replace(/\\/g, '/');

/** Rules of a _headers file: a rule is an unindented line that is not a comment; its headers are the indented lines below. */
function parse(text) {
  const rules = [];
  text.split(/\r?\n/).forEach((line, i) => {
    if (line.trim() === '' || /^\s*#/.test(line)) return;
    if (/^\s/.test(line)) {
      const name = /^\s+!?\s*([\w-]+)\s*(?::|$)/.exec(line)?.[1]?.toLowerCase();
      if (name !== undefined) rules.at(-1)?.headers.push({ name, line: i + 1 });
    } else {
      rules.push({ line: i + 1, headers: [] });
    }
  });
  return rules;
}

function checkHeadersFile(file) {
  const text = readFileSync(file, 'utf8');
  const problems = [];
  const rules = parse(text);
  if (rules.length > RULES_MAX) problems.push(`${rel(file)}: ${rules.length} rules, over the ${RULES_MAX} Pages allows (H10a)`);
  text.split(/\r?\n/).forEach((line, i) => {
    if (line.length > LINE_MAX) problems.push(`${rel(file)}:${i + 1}: ${line.length} characters, over the ${LINE_MAX} Pages allows (H10a)`);
  });
  const set = new Set(rules.flatMap((r) => r.headers.map((h) => h.name)));
  for (const name of STANDARD) if (!set.has(name)) problems.push(`${rel(file)}: no ${name} header is set (H10b)`);
  for (const r of rules) {
    const seen = new Set();
    for (const h of r.headers) {
      if (seen.has(h.name)) problems.push(`${rel(file)}:${h.line}: the rule at line ${r.line} sets ${h.name} twice (H10c)`);
      seen.add(h.name);
    }
  }
  return problems;
}

function main() {
  const problems = [];
  const sitesDir = sitesDirOf(root);
  const sites = listSites(sitesDir);
  if (sites.length === 0) problems.push('no site found under sites/ (a folder with agent-manifest.json), so nothing was read');
  const headerFiles = [];
  for (const name of sites) {
    const file = join(sitesDir, name, '_headers');
    if (!existsSync(file)) problems.push(`${rel(file)}: this site has no _headers file`);
    else headerFiles.push(file);
  }
  for (const file of headerFiles) problems.push(...checkHeadersFile(file));

  const served = collect(
    [...['src', 'functions'].map((d) => join(root, 'packages/proxy', d)), join(root, 'tools/serve-site.mjs')].filter((p) => existsSync(p)),
    { exts: ['.ts', '.js', '.mjs', '.cjs'], skip: ['node_modules', '.wrangler'] },
  ).files;
  for (const file of [...headerFiles, ...served]) {
    readFileSync(file, 'utf8').split(/\r?\n/).forEach((line, i) => {
      if (!/^\s*(?:#|\/\/|\/\*|\*)/.test(line) && ISOLATION.test(line)) problems.push(`${rel(file)}:${i + 1}: cross-origin isolation header (H10d)`);
    });
  }

  for (const p of problems) console.error(`FAIL ${p}`);
  if (problems.length === 0) console.log(`ok   ${headerFiles.length} _headers file(s): within the Pages limits, standard headers set, no duplicate header in a rule, no cross-origin isolation (H10)`);
  return problems.length === 0 ? 0 : 1;
}

process.exitCode = main();
