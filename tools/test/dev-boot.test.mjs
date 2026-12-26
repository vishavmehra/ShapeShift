// T-607 (config-and-thresholds section 10J): the engine entry calls assertThresholds at boot in development builds only. The call sits in
// packages/core/src/index.ts behind the build flag __SS_ALLOW_FAULTS__ (true in local and preview builds, false in production; tools/lib/build-env.mjs).
// Two real bundles of that entry, as tools/build-core.mjs makes them: with the flag on the check is in, with the flag off the branch folds away and the
// range check (its message, and with it the table of ranges) is not in the production bundle at all. build-core always defines the flag, so a bundle with none is not
// built here; a test or tool that loads the source has `typeof __SS_ALLOW_FAULTS__ === 'undefined'`, so the check does not run there.
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { describe, expect, it } from 'vitest';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const entry = join(root, 'packages/core/src/index.ts');
const CHECK_MESSAGE = 'Config invalid: ';

/** The entry bundled the way build-core does it, kept in memory. `define` is the esbuild define for the flag. */
async function bundle(define) {
  const result = await build({
    bundle: true, minify: true, legalComments: 'none', logLevel: 'silent', write: false, platform: 'browser', format: 'esm', target: 'es2022',
    entryPoints: [entry], outfile: join(root, 'packages/core/dist/dev-boot-probe.js'), define: { __SS_ALLOW_FAULTS__: define },
  });
  return result.outputFiles[0].text;
}

describe('assertThresholds at development boot (T-607)', () => {
  it('is in a local or preview bundle and not in a production one', async () => {
    const dev = await bundle('true');
    const production = await bundle('false');
    expect(dev).toContain(CHECK_MESSAGE);
    expect(production).not.toContain(CHECK_MESSAGE);
    expect(production.length).toBeLessThan(dev.length); // the range table went with it
  }, 120_000);

  it('the entry names the check once, behind the closed flag test', () => {
    const source = readFileSync(entry, 'utf8');
    expect(source.match(/assertThresholds\(\)/g)).toHaveLength(1);
    expect(source).toContain("if (typeof __SS_ALLOW_FAULTS__ === 'boolean' && __SS_ALLOW_FAULTS__) assertThresholds();");
  });
});
