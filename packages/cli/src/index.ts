#!/usr/bin/env node
// shapeshift CLI entry (api-contracts section 10): infer, lint, build (with the seeded layout search),
// audit, floor, sign, verify, report and keygen are built; `copy` is not yet. Node only, never imported by core.
import { run } from './cli';

process.exitCode = await run(
  process.argv.slice(2),
  process.env,
  { out: (t) => process.stdout.write(`${t}\n`), err: (t) => process.stderr.write(`${t}\n`) },
  process.cwd(),
);
