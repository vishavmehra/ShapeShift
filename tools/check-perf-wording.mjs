#!/usr/bin/env node
// npm run check:perf-wording: public text says nothing about speed that it has not measured (performance.md 9M, gap T-360).
// Exit 1 if a README, page or copy sentence calls the product fast, instant or real-time without a figure beside it.
import { fileURLToPath } from 'node:url';
import { perfWording } from './lib/perf-wording.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const found = perfWording(root);
for (const f of found) console.log(`FAIL ${f.file}: "${f.start} ..." names speed with no measured figure`);
console.log(found.length ? `${found.length} sentence(s) claim speed without a measurement` : 'ok: no public sentence claims speed without a measured figure');
process.exit(found.length ? 1 : 0);
