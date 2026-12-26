#!/usr/bin/env node
// npm run check:numbers [file ...]: every number the README (or another public text) states about the code is read back from the code.
// Exit 1 if one disagrees. Files default to README.md. Dates and outside figures are not checked here (see the numbers register).
import { fileURLToPath } from 'node:url';
import { claimNumbers } from './lib/claim-numbers.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const files = process.argv.slice(2);
const rows = await claimNumbers(root, files.length ? files : ['README.md']);
for (const r of rows) console.log(`${r.ok ? 'ok  ' : 'FAIL'} ${r.file}  ${r.id}: states ${JSON.stringify(r.stated)}, ${r.source} says ${JSON.stringify(r.truth)}`);
const bad = rows.filter((r) => !r.ok);
console.log(bad.length ? `${bad.length} of ${rows.length} statements disagree with the code` : `ok: ${rows.length} statements agree with the code`);
process.exit(bad.length ? 1 : 0);
