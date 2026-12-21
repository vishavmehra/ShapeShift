#!/usr/bin/env node
// S3 (security-2026-12-21b): nothing we ship may hold a full-length API key. Looks for the key
// formats of the providers the page can reach (Otari otk_, OpenRouter sk-or-, Anthropic sk-ant-,
// OpenAI sk-, Google AIza, Groq gsk_, Hugging Face hf_). A prefix alone ("sk-...", a placeholder) is
// fine; the length is what makes it a key. Comments are searched too, a key in a comment is still
// published. A hit prints the file, line and format only, never the key (R13).
//   node tools/check-key-literals.mjs                  every site, packages/core/src, the bundle if built
//   node tools/check-key-literals.mjs <path> [more]    only these
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { sitesDirOf } from './lib/sites.mjs';
import { collect, scanFiles } from './lib/static-scan.mjs';

// Not preceded by a name character, so `risk-...` and `--sk-...` are not keys. Lengths are the
// shortest real key of each format; the most specific format is listed first.
// VERIFY: the Otari otk_ length is not documented in the spec; 20 is a floor, not the real size.
const B = '(?<![A-Za-z0-9_-])';
export const KEY_RULES = [
  { label: 'sk-or-', re: new RegExp(`${B}sk-or-[A-Za-z0-9_-]{20,}`, 'g') },
  { label: 'sk-ant-', re: new RegExp(`${B}sk-ant-[A-Za-z0-9_-]{20,}`, 'g') },
  { label: 'sk-', re: new RegExp(`${B}sk-[A-Za-z0-9_-]{20,}`, 'g') },
  { label: 'otk_', re: new RegExp(`${B}otk_[A-Za-z0-9_-]{20,}`, 'g') },
  { label: 'AIza', re: new RegExp(`${B}AIza[A-Za-z0-9_-]{35}`, 'g') },
  { label: 'gsk_', re: new RegExp(`${B}gsk_[A-Za-z0-9]{20,}`, 'g') },
  { label: 'hf_', re: new RegExp(`${B}hf_[A-Za-z0-9]{30,}`, 'g') },
];

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const bundle = join(root, 'packages/core/dist/shapeshift.js');
const targets = args.length > 0 ? args : [sitesDirOf(root), join(root, 'packages/core/src'), ...(existsSync(bundle) ? [bundle] : [])];
const { files, problems } = collect(targets, {
  exts: ['.js', '.mjs', '.cjs', '.ts', '.html', '.json', '.hocon', '.css'],
  skip: ['test', 'node_modules', '.wrangler'],
});
for (const p of problems) console.error(`FAIL ${p}`);
const bad = scanFiles(files, KEY_RULES, {
  prepare: (text) => text,
  okNote: 'no full-length API key literal',
  failNote: 'hold a full-length API key literal (S3); key not shown',
  detail: (hit) => `${hit.length}-character key literal`,
});
process.exitCode = problems.length === 0 && bad === 0 ? 0 : 1;
