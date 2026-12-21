#!/usr/bin/env node
// Regenerates packages/core/src/catalog/icons.svg from icons.ts (docs/assets.md A-01).
// icons.ts is the source of truth; the SVG is its exact output of buildSprite().
//
//   node tools/build-icons.mjs           write the sprite
//   node tools/build-icons.mjs --check   write nothing; exit 1 when the file is not what
//                                        icons.ts would generate (for CI and pre-push)
// esbuild (already a root devDependency) strips the types of icons.ts; the script has no
// other dependency.
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { transformSync } from 'esbuild';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const source = join(root, 'packages/core/src/catalog/icons.ts');
const target = join(root, 'packages/core/src/catalog/icons.svg');

const { code } = transformSync(readFileSync(source, 'utf8'), { loader: 'ts', format: 'esm' });
const { buildSprite } = await import(`data:text/javascript;base64,${Buffer.from(code).toString('base64')}`);
const sprite = buildSprite();

let current = null;
try {
  current = readFileSync(target, 'utf8');
} catch {
  // A missing file is a mismatch, handled below.
}

if (process.argv.includes('--check')) {
  if (current === sprite) {
    console.log('icons.svg is in step with icons.ts');
  } else {
    console.error('icons.svg differs from icons.ts. Run: node tools/build-icons.mjs');
    process.exit(1);
  }
} else if (current === sprite) {
  console.log('icons.svg already up to date');
} else {
  writeFileSync(target, sprite, 'utf8');
  console.log(`wrote packages/core/src/catalog/icons.svg (${Buffer.byteLength(sprite)} bytes)`);
}
