// Every string the CLI prints (R12: strings live in a table, not inline). Messages name files,
// steps and rule ids. They never contain a key, a profile value or copy text.
import {
  ATTEST_DIR,
  BUILD_FILE,
  DEFAULT_SITE,
  FLOOR_FILE,
  REGRESSION_FILE,
  FLOWS_FILE,
  ENV_SIGNING_KEY,
  ENV_SIGNING_KEY_ID,
  ENV_SOURCE_DATE,
  PUBLIC_KEY_FILE,
  RECORDS_FILE,
} from './config';

export const HELP = `shapeshift: draft and prove flows, build and sign layout attestations, write the owner report

Usage
  shapeshift build [siteDir]    Compile every screen of the site's FlowGraph for each mode
                                (lean, large-simple, one-step) at each reference viewport, run
                                invariants I1-I4, I6-I8, then run the seeded MAP-Elites layout search (every
                                class, four motor-slope bins, seeded with the solver's layout, every page
                                checked the same way). Writes ${ATTEST_DIR}/${BUILD_FILE} (unsigned).
  shapeshift audit [siteDir]    Run the real sandbox audit (headless Chromium: the audit frame, axe-core,
                                the analytic checks) on every plan in ${ATTEST_DIR}/${BUILD_FILE} and write
                                the checks back into it. Needs Chromium: npx playwright install chromium.
  shapeshift sign  [siteDir]    Sign ${ATTEST_DIR}/${BUILD_FILE}; write ${ATTEST_DIR}/${RECORDS_FILE} and
                                ${ATTEST_DIR}/${PUBLIC_KEY_FILE}.
  shapeshift verify [siteDir]   Check ${ATTEST_DIR}/${RECORDS_FILE} against ${ATTEST_DIR}/${BUILD_FILE} and ${ATTEST_DIR}/${PUBLIC_KEY_FILE} with the
                                browser's own verify. Needs no key. Exit 3 if a record would not be trusted.
  shapeshift infer [siteDir]    Draft a FlowGraph from the actions agent-manifest.json publishes (schemas from
                                backend/contracts.js) and print a diff against ${FLOWS_FILE}.
                                Nothing is written without --write.
  shapeshift lint  [siteDir]    Prove the flow: core's flow rules, the actions' effects and inputs, and that the
                                review lists every price. Exit 2 on violations. --json prints JSON.
  shapeshift regress [siteDir]  Run the regression agents (pointer, head pointer, memory, reader) over the layouts the search serves and
                                write ${ATTEST_DIR}/${REGRESSION_FILE}: modelled limits, not human outcomes. Takes --seed and --evals like build.
  shapeshift hindi [siteDir]    Read every plan in Hindi as a person who reads no Latin letters would: each control and heading must keep
                                a Devanagari letter, a digit or the rupee sign. Writes ${ATTEST_DIR}/hindi.json. Exit 2 on a failure; a glossary
                                name or a value from the site's data that stays Latin is a finding, not a failure. No key, no model.
  shapeshift floor [siteDir]    Run axe-core on the site's own .html pages in Chromium; write ${ATTEST_DIR}/${FLOOR_FILE}.
  shapeshift report [siteDir]   Write the static owner report ${ATTEST_DIR}/report/index.html (and report.css)
                                from ${ATTEST_DIR}/${BUILD_FILE}, the signed records and ${ATTEST_DIR}/${FLOOR_FILE} when they exist.
  shapeshift pipeline [siteDir]
                                O-3 to O-5 in one command: lint, build (with the layout search), audit, the regression agents and the Hindi reader, floor,
                                sign and verify (only when SS_SIGNING_KEY is set), then the owner report. Stops at the first failing
                                step and returns its exit code. Takes --seed, --evals, --no-search, --ts and --key-id like the others.
  shapeshift copy [siteDir] --locale plain|hi [--dry-run]
                                Draft the site's plain-English or Hindi copy with ss-writer (a build-time model call; the key comes
                                from NEBIUS_API_KEY, else ANTHROPIC_API_KEY, in the environment). Writes copy/<locale>.draft.json beside the
                                real tables, never into them: a person reads every string and merges it. Strings whose tokens do not
                                round-trip, or whose reply is not valid, are listed as needing a person.
  shapeshift keygen --out <path>
                                Write a new Ed25519 signing key: the base64 seed to <path>, the public key to
                                <path>.pub. Nothing is printed but the key id and the public key. Never overwrites.
  shapeshift --help

siteDir defaults to ${DEFAULT_SITE}.

Options (build)
  --seed <n>       Search seed, 0 to 4294967295. Default: the seed of the build.json already there, else a fixed one.
                   The same seed always gives the same file. The seed is recorded in the file.
  --evals <n>      Mutation attempts per step, 500 to 5000 (default 2000), spread over the step's archives.
  --no-search      Only the three modes' plans, as before the search existed.
  "audit" reuses the seed and the plans the browser audit rejected from build.json: a layout the audit rejects is
  replaced by the next best, and the base plans of the three modes always ship.

Options (sign)
  --ts <ISO>       Timestamp in every record, YYYY-MM-DDTHH:MM:SSZ. Or set ${ENV_SOURCE_DATE} (seconds).
                   The CLI never reads the clock: the same inputs give byte-identical files.
  --key-id <id>    Key id (lower-case letters, digits, dashes). Or set ${ENV_SIGNING_KEY_ID}.
                   Default: ss- plus the first 8 hex digits of SHA-256 of the public key.

Signing key
  ${ENV_SIGNING_KEY} must be the base64 of the 32-byte Ed25519 private seed (the file "keygen" writes).
  Keep that file outside the repository; load it into the environment, for example
  ${ENV_SIGNING_KEY}="$(cat /path/to/signing.key)" shapeshift sign sites/hotel --ts ...

Audit kind
  build-static: build ran no browser. Every plan carries axe "not-run" and sign writes result "fail",
  so the browser's gate falls back to its live audit.
  browser-sandbox: audit ran every plan in a browser. sign writes "pass" only where axe found
  nothing, axe finished, and the analytic checks passed; anything else is "fail", with the reason
  in build.json. Audited with sample answers made from the action schemas, at the reference
  viewports, with the clock, timezone and locale pinned.

Exit codes: 0 ok, 1 usage or setup error, 2 lint found violations, 3 refused (a screen failed an invariant,
a draft failed the flow checks, or a record would not be trusted).`;

export const MSG = {
  unknownCommand: (c: string): string => `unknown command: ${c} (try --help)`,
  unknownOption: (m: string): string => `${m} (try --help)`,
  noSiteDir: (dir: string): string => `site folder not found: ${dir}`,
  noFile: (rel: string): string => `site file missing or unreadable: ${rel}`,
  badJson: (rel: string): string => `site file is not valid JSON: ${rel}`,
  badModule: (rel: string, want: string): string => `${rel} must export ${want}`,
  copyClash: (keys: string): string => `copy key defined by the site and the engine: ${keys}`,
  loadFailed: (what: string, details: readonly string[]): string => `${what} did not load:\n${details.map((d) => `  ${d}`).join('\n')}`,
  refused: (n: number): string => `build refused: ${n} screen(s) failed; nothing was written`,
  refusal: (who: string, errs: readonly string[]): string => `  ${who}\n${errs.map((e) => `    ${e}`).join('\n')}`,
  built: (plans: number, file: string, kind: string): string => `built ${plans} plan(s) for ${file} (audit: ${kind}, unsigned)`,
  noBuild: (file: string): string => `${file} not found: run "shapeshift build" first`,
  badBuild: (file: string): string => `${file} is not a build set this CLI wrote`,
  noKey: `${ENV_SIGNING_KEY} is not set: nothing signed. Provide the base64 Ed25519 seed through the environment.`,
  badKey: `${ENV_SIGNING_KEY} is not the base64 of a 32-byte Ed25519 seed (value not shown)`,
  badKeyId: (id: string): string => `key id "${id}" must be lower-case letters, digits and dashes`,
  noTs: `no timestamp: pass --ts <YYYY-MM-DDTHH:MM:SSZ> or set ${ENV_SOURCE_DATE} (the CLI never reads the clock)`,
  badTs: (ts: string): string => `timestamp "${ts}" is not YYYY-MM-DDTHH:MM:SSZ`,
  selfCheck: 'a record did not verify against its own public key; nothing was written',
  recordSchema: 'a record does not match audit-record.schema.json; nothing was written',
  signed: (n: number, keyId: string): string => `signed ${n} record(s) with key ${keyId}`,
} as const;

export const AUDIT_MSG = {
  noBuild: (file: string): string => `${file} not found: run "shapeshift build" first`,
  stale: (file: string): string => `${file} does not match this site's plans (it is stale): run "shapeshift build" and commit the result`,
  noHeaders: (file: string): string => `${file} not found or has no page Content-Security-Policy (a rule for / or a page rule with trusted-types): the audit page is served under the site's real CSP`,
  noBrowser: 'could not start Chromium for the audit. Install it with: npx playwright install chromium',
  setup: (reason: string): string => `audit page did not start: ${reason}`,
  fail: (step: string, build: string, why: string): string => `  fail  step ${step}  ${build}  ${why}`,
  summary: (pass: number, fail: number, runs: number, file: string): string =>
    `audited ${pass + fail} plan(s) in ${runs} run(s): ${pass} pass, ${fail} fail; checks written to ${file}`,
} as const;
