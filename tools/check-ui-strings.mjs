#!/usr/bin/env node
// `npm run check:ui-strings` (gap T-602, the "no-literal-ui-strings" rule; CLAUDE.md 4.2: never inline a visible string). A written-out string handed straight to
// something the visitor reads or hears fails: it must be a copy key resolved through the copy tables (R4, I4: models and code never write words on a screen).
// A copy lookup (`copyText('field.error.prefix')`, `t("prefs.saved")`) is a call, not a literal, so it passes.
// Sinks it knows: .textContent .innerText .title .alt .placeholder .label .ariaLabel .ariaDescription .ariaValueText = "words";  setAttribute('aria-label' | 'aria-description' |
// 'aria-roledescription' | 'aria-valuetext' | 'title' | 'placeholder' | 'alt', "words");  createTextNode("words");  .append/.prepend/.before/.after("words");  the browser's alert/confirm/prompt("words").
// "words" means at least two letters in a row outside `${...}`, so '', ' ', '·', '/' and '%' are fine. A line may say why it is the exception with `ui-string-ok: <reason>`.
// Scope: packages/core/src/**/*.ts and sites/*/js/**/*.js (not tests, runtime/, generated files or the engine copy in shapeshift/). This is a text scan, not a parse: a string built
// somewhere else and passed in is not seen (the copy tests catch that); the sinks above are where a hard-coded word actually ends up on a page.
//   node tools/check-ui-strings.mjs [--root <dir>]
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

/** A quoted string whose opening quote is group `n` and whose text is group `n + 1`: `\n` is the back-reference to the quote. */
const lit = (n) => `(['"\`])((?:\\\\.|(?!\\${n})[^\\\\\\n])*)\\${n}`;
const ATTRS = 'aria-label|aria-description|aria-roledescription|aria-valuetext|title|placeholder|alt';
const SINKS = [
  { name: 'property', re: new RegExp(String.raw`\.(?:textContent|innerText|title|alt|placeholder|label|ariaLabel|ariaDescription|ariaValueText)\s*=\s*${lit(1)}`, 'g'), group: 2 },
  { name: 'setAttribute', re: new RegExp(String.raw`setAttribute\(\s*(['"])(?:${ATTRS})\1\s*,\s*${lit(2)}`, 'g'), group: 3 },
  { name: 'createTextNode', re: new RegExp(String.raw`createTextNode\(\s*${lit(1)}`, 'g'), group: 2 },
  { name: 'insert', re: new RegExp(String.raw`\.(?:append|prepend|before|after)\(\s*${lit(1)}`, 'g'), group: 2 },
  // the browser's own dialogs only: `d.prompt(key, [])` of the voice session is a method of ours that takes a copy key
  { name: 'dialog', re: new RegExp(String.raw`(?<![.\w])(?:window\.|globalThis\.)?(?:alert|confirm|prompt)\(\s*${lit(1)}`, 'g'), group: 2 },
];
const hasWords = (text) => /[A-Za-z]{2}/.test(text.replace(/\$\{[^}]*\}/g, ''));
/** Comments replaced by spaces, newlines kept, so a hit keeps its line number. A `//` after a colon is a URL, not a comment. */
const blank = (text) => text.replace(/\/\*[\s\S]*?\*\//g, (c) => c.replace(/[^\n]/g, ' ')).replace(/(^|[^:])\/\/.*$/gm, (m, lead) => lead + ' '.repeat(m.length - lead.length));

/** The hard-coded words in one file's text: [{ line, sink, text }] (the text is cut to 40 characters). */
export function scan(text) {
  const clean = blank(text);
  const lines = text.split('\n');
  const found = [];
  for (const { name, re, group } of SINKS) {
    for (const m of clean.matchAll(re)) {
      const words = m[group] ?? '';
      const line = clean.slice(0, m.index).split('\n').length;
      if (hasWords(words) && !/ui-string-ok:\s*\S/.test(lines[line - 1] ?? '')) found.push({ line, sink: name, text: words.slice(0, 40) });
    }
  }
  return found.sort((a, b) => a.line - b.line);
}

const walk = (dir, keep) =>
  existsSync(dir)
    ? readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
        const path = join(dir, e.name);
        if (e.isDirectory()) return ['node_modules', 'generated', 'dist'].includes(e.name) ? [] : walk(path, keep);
        return keep(path) ? [path] : [];
      })
    : [];

/** Every file in scope under `root`. */
export function filesIn(root) {
  const sites = join(root, 'sites');
  return [
    ...walk(join(root, 'packages/core/src'), (p) => p.endsWith('.ts') && !p.endsWith('.d.ts')),
    ...(existsSync(sites) ? readdirSync(sites).flatMap((s) => walk(join(sites, s, 'js'), (p) => p.endsWith('.js'))) : []),
  ];
}

function main(argv) {
  const at = argv.indexOf('--root');
  const root = at >= 0 ? resolve(argv[at + 1] ?? '.') : resolve(dirname(fileURLToPath(import.meta.url)), '..');
  const files = filesIn(root);
  if (files.length === 0) {
    console.error('FAIL no engine or site source found, so nothing was checked');
    return 1;
  }
  let bad = 0;
  for (const file of files) {
    for (const hit of scan(readFileSync(file, 'utf8'))) {
      bad += 1;
      console.error(`FAIL ${relative(root, file).replaceAll('\\', '/')}:${hit.line} ${hit.sink} "${hit.text}": use a copy key (CLAUDE.md 4.2)`);
    }
  }
  console.log(bad === 0 ? `ui-strings: ${files.length} files, no hard-coded word reaches a page` : `ui-strings: ${bad} hard-coded string(s) in ${files.length} files`);
  return bad === 0 ? 0 : 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) process.exitCode = main(process.argv.slice(2));
