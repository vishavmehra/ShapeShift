#!/usr/bin/env node
// Fails if a built browser file can compile code from a string: `new Function`, a bare `Function(`
// call, `eval(` or indirect `(0,eval)(`. The pages' CSP has no 'unsafe-eval', so such code would
// only break at runtime, and only for the visitor. Ajv compiles schemas with `new Function`; only
// precompiled standalone validators may ship. A missing file fails too, so a wrong path cannot pass.
//   node tools/check-no-eval.mjs packages/core/dist/shapeshift.js [more files]
import { readFileSync } from 'node:fs';

const PATTERNS = [/\bnew\s+Function\b/g, /(?<![.\w$])(?<!\bnew\s+)Function\s*\(/g, /\beval\s*\(/g, /(?<![.\w$])eval\s*\)/g];
const files = process.argv.slice(2);
if (files.length === 0) {
  console.error('usage: check-no-eval.mjs <file> [file ...]');
  process.exit(2);
}

let bad = 0;
for (const file of files) {
  let text;
  try {
    text = readFileSync(file, 'utf8');
  } catch (error) {
    console.error(`FAIL ${file}: cannot read (${error.code ?? error.message})`);
    bad += 1;
    continue;
  }
  const hits = PATTERNS.flatMap((re) => [...text.matchAll(re)]).sort((a, b) => a.index - b.index);
  if (hits.length === 0) {
    console.log(`ok   ${file}: no new Function, Function( or eval(`);
    continue;
  }
  bad += 1;
  console.error(`FAIL ${file}: ${hits.length} place(s) compile code from a string (CSP has no unsafe-eval)`);
  for (const m of hits.slice(0, 5)) {
    const around = text.slice(Math.max(0, m.index - 40), m.index + 60).replace(/\s+/g, ' ');
    console.error(`       at ${m.index}: ...${around}...`);
  }
}
process.exitCode = bad === 0 ? 0 : 1;
