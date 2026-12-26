// The build environment and its assertions (docs/env.template.md section 5 and 10A; security.md AC-06 and rule 10;
// gaps T-441, T-445, T-466, T-471). Called first by tools/build-core.mjs, so a bad environment stops the build before
// anything is written.
//   SS_ENV             local (default) | preview | production
//   SS_ALLOW_FAULTS    true | false. Default: true in local and preview, false in production. `true` in production is an error.
//   SS_DEBUG           must be unset in production. `1` in local or preview turns the ?ss_debug=1 panel into the build (define __SS_DEBUG__); any other value
//                      leaves the panel out (env.template.md 10A: the panel is not tied to faults, so a preview build has none unless it asks)
//   SS_MOCK_PROVIDER   `true` only in local (the proxy refuses it elsewhere; refusing it here is the early warning)
// The result carries the esbuild `define` for the page code. Code that honours `?ss_fault=` must read it the closed way,
//   const FAULTS = typeof __SS_ALLOW_FAULTS__ === 'boolean' && __SS_ALLOW_FAULTS__;
// so a build that does not define it (a test, a tool) allows nothing, and a production build folds the branch away. The debug panel reads
//   const DEBUG = typeof __SS_DEBUG__ === 'boolean' && __SS_DEBUG__;
// the same closed way: `__SS_DEBUG__` is true only when SS_DEBUG=1 and the build is not production, never because faults are allowed.

export const ENVIRONMENTS = ['local', 'preview', 'production'];

/** An error with a message that is safe to print: it names variables and never prints a value. */
export class BuildEnvError extends Error {}

const set = (v) => v !== undefined && v !== '';

/**
 * @param {Record<string, string | undefined>} [env]
 * @returns {{ name: 'local' | 'preview' | 'production', allowFaults: boolean, debug: boolean, define: { __SS_ALLOW_FAULTS__: 'true' | 'false', __SS_DEBUG__: 'true' | 'false' } }}
 */
export function buildEnv(env = process.env) {
  const name = set(env.SS_ENV) ? env.SS_ENV : 'local';
  if (!ENVIRONMENTS.includes(name)) throw new BuildEnvError(`SS_ENV must be one of ${ENVIRONMENTS.join(', ')}`);
  const production = name === 'production';

  let allowFaults = !production;
  if (set(env.SS_ALLOW_FAULTS)) {
    if (env.SS_ALLOW_FAULTS !== 'true' && env.SS_ALLOW_FAULTS !== 'false') throw new BuildEnvError('SS_ALLOW_FAULTS must be true or false');
    allowFaults = env.SS_ALLOW_FAULTS === 'true';
  }
  if (production && allowFaults) throw new BuildEnvError('SS_ALLOW_FAULTS=true is not allowed when SS_ENV=production (fault injection could fake outcomes)');
  if (production && set(env.SS_DEBUG)) throw new BuildEnvError('SS_DEBUG must be unset when SS_ENV=production');
  if (name !== 'local' && env.SS_MOCK_PROVIDER === 'true') throw new BuildEnvError('SS_MOCK_PROVIDER=true is allowed only when SS_ENV=local');

  // Production refused any SS_DEBUG above, so `!production` is a second lock on the same door: the define can never be true there.
  const debug = !production && env.SS_DEBUG === '1';

  return { name, allowFaults, debug, define: { __SS_ALLOW_FAULTS__: allowFaults ? 'true' : 'false', __SS_DEBUG__: debug ? 'true' : 'false' } };
}

// ---- the build marker (NEW-22; gaps T-466, T-471, T-445) -------------------------------------------------------------------------------
// tools/build-core.mjs writes this next to the bundle and tools/sites-build.mjs copies it into every site's shapeshift/ folder. The
// bundle files are minified and gitignored (D-80), so what a build allowed is read from this record and never guessed from the code.
// deploy/stage.mjs and tools/check-production-build.mjs refuse a site whose record is missing or says anything but production with faults and the debug panel off.

export const BUILD_INFO_FILE = 'build-info.json';

/** The record of one build, from `buildEnv()`: its environment, whether ?ss_fault and the ?ss_debug panel are in it. No time, path or host: the same inputs give the same bytes. */
export function buildInfoOf(built) {
  return { v: 1, env: built.name, allowFaults: built.allowFaults, debug: built.debug };
}

/**
 * Why an engine build must not go to the live sites, as short sentences; empty when it is a production build with faults and the debug panel off.
 * `text` is the file's text, or undefined when the file is not there. A value read from the file is never echoed unless it is a known name.
 */
export function liveBundleProblems(text) {
  if (text === undefined) return [`${BUILD_INFO_FILE} is missing, so the build environment of the bundle is unknown`];
  let info;
  try {
    info = JSON.parse(text);
  } catch {
    return [`${BUILD_INFO_FILE} is not valid JSON`];
  }
  if (info === null || typeof info !== 'object' || info.v !== 1) return [`${BUILD_INFO_FILE} is not a version 1 record`];
  const problems = [];
  if (info.env !== 'production') problems.push(`the bundle was built with SS_ENV=${ENVIRONMENTS.includes(info.env) ? info.env : 'unknown'}, not production`);
  if (info.allowFaults !== false) problems.push('the bundle honours ?ss_fault and ?ss_session (faults were allowed in the build)');
  if (info.debug !== false) problems.push('the bundle carries the ?ss_debug panel (SS_DEBUG was set in the build)');
  return problems;
}
