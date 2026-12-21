// Shared by the static guards (check-core-surface, check-site-sources, check-key-literals).
// Walks files, blanks comments in JS/TS so a note about "localStorage" is not a use of it, and
// finds regex hits with line and column. Output never has to carry matched text: callers print the
// rule label only, so a secret that is found is not copied into a CI log.
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { extname, join, relative, resolve } from 'node:path';
import { createRequire } from 'node:module';

// Loaded on first use: the key scan reads no code and should not pay for parsing it.
let tsApi;
const tsOnce = () => (tsApi ??= createRequire(import.meta.url)('typescript'));

export const PROVIDER_HOSTS = [
  'api.otari.ai',
  'eu.api.otari.ai',
  'openrouter.ai',
  'generativelanguage.googleapis.com',
  'api.openai.com',
  'api.groq.com',
  'api.anthropic.com',
];

const CODE = new Set(['.ts', '.tsx', '.js', '.mjs', '.cjs']);

export const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// A name that is a whole identifier: `fetch(` yes, `prefetch(` and `fetchPlan(` no.
export const ident = (name) => new RegExp(`(?<![\\w$])${esc(name)}(?![\\w$])`, 'g');

// Files under each path. An explicit file is taken as is; a folder is walked (symlinks are not
// followed) for the listed extensions, below the root skipping the named folders. A path that does
// not exist, or a folder with nothing to scan, is a problem, so a wrong path cannot pass.
export function collect(paths, { exts, skip = [] }) {
  const files = [];
  const problems = [];
  const skipSet = new Set(skip);
  const walk = (dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) {
        if (!skipSet.has(entry.name)) walk(full);
      } else if (entry.isFile() && exts.includes(extname(entry.name).toLowerCase())) {
        files.push(full);
      }
    }
  };
  for (const p of paths) {
    if (!existsSync(p)) {
      problems.push(`${p}: does not exist`);
      continue;
    }
    if (statSync(p).isDirectory()) {
      const before = files.length;
      walk(p);
      if (files.length === before) problems.push(`${p}: no source files (${exts.join(' ')}) found, wrong path?`);
    } else {
      files.push(p);
    }
  }
  return { files, problems };
}

// Comments become spaces (newlines kept, so line and column numbers stay true). Only text the
// parser does not hold in a node is searched for comments, so a `//` inside a string, template or
// regex literal survives. Iterative: a minified bundle nests far deeper than the call stack.
export function stripComments(text, file) {
  if (!CODE.has(extname(file).toLowerCase())) return text;
  const ts = tsOnce();
  const kind = /\.tsx?$/i.test(file) ? ts.ScriptKind.TS : ts.ScriptKind.JS;
  const sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, kind);
  const spans = [];
  const stack = [sf];
  while (stack.length > 0) {
    const node = stack.pop();
    const kids = [];
    ts.forEachChild(node, (child) => void kids.push(child));
    if (kids.length === 0 && node !== sf) spans.push([node.getStart(sf), node.end]);
    for (let i = kids.length - 1; i >= 0; i -= 1) stack.push(kids[i]);
  }
  spans.sort((a, b) => a[0] - b[0]);
  const blank = (s) => s.replace(/[^\n]/g, ' ');
  const gap = (s) => s.replace(/\/\/[^\n]*|\/\*[\s\S]*?\*\//g, blank);
  let out = '';
  let at = 0;
  for (const [start, end] of spans) {
    if (start < at) continue;
    out += gap(text.slice(at, start)) + text.slice(start, end);
    at = end;
  }
  return out + gap(text.slice(at));
}

// Hits of every rule ({ label, re }, `re` global), in file order. A hit that sits inside a longer
// hit (`api.otari.ai` inside `eu.api.otari.ai`) or repeats the start of an earlier rule's hit is
// dropped, so one use is reported once, under the most specific rule listed first.
export function findAll(text, rules) {
  const hits = [];
  for (const { label, re } of rules) {
    for (const m of text.matchAll(re)) hits.push({ label, index: m.index, end: m.index + m[0].length, length: m[0].length });
  }
  hits.sort((a, b) => a.index - b.index || b.end - a.end);
  const kept = [];
  for (const h of hits) {
    const last = kept[kept.length - 1];
    if (last && h.index < last.end) continue;
    kept.push(h);
  }
  return kept;
}

export function place(text, index) {
  let line = 1;
  let from = 0;
  for (let i = text.indexOf('\n'); i !== -1 && i < index; i = text.indexOf('\n', i + 1)) {
    line += 1;
    from = i + 1;
  }
  return { line, col: index - from + 1 };
}

export const show = (file) => {
  const rel = relative(process.cwd(), resolve(file));
  return rel.startsWith('..') ? resolve(file) : rel;
};

// Scans each file with `rules`, prints one line per file and the first hits of a failing file
// (`detail` decides what is printed after the rule label; default is a short code snippet).
// Returns the number of files with hits. A file that cannot be read counts as a failure.
export function scanFiles(files, rules, { prepare = stripComments, okNote, failNote, detail }) {
  let bad = 0;
  for (const file of files) {
    let text;
    try {
      text = prepare(readFileSync(file, 'utf8'), file);
    } catch (error) {
      console.error(`FAIL ${show(file)}: cannot read (${error.code ?? error.message})`);
      bad += 1;
      continue;
    }
    const hits = findAll(text, rules);
    if (hits.length === 0) continue;
    bad += 1;
    console.error(`FAIL ${show(file)}: ${hits.length} place(s) ${failNote}`);
    for (const h of hits.slice(0, 8)) {
      const { line, col } = place(text, h.index);
      const tail = detail ? detail(h, text) : text.slice(Math.max(0, h.index - 25), h.end + 25).replace(/\s+/g, ' ');
      console.error(`       ${show(file)}:${line}:${col} ${h.label}${tail ? `: ...${tail}...` : ''}`);
    }
  }
  if (bad === 0) console.log(`ok   ${files.length} file(s): ${okNote}`);
  return bad;
}
