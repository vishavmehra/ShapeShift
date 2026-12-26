// What `infer`, `lint`, `floor`, `report`, `keygen` and `verify` print (R12: strings live in a table).
// Like messages.ts: files, steps, actions, rule ids and counts only. Never a key, a profile value,
// the text of a page or copy text.
import { FLOOR_FILE, FLOWS_FILE, MANIFEST_FILE, REGRESSION_FILE } from './config';

export const INFER_MSG = {
  badManifest: `${MANIFEST_FILE} has no actions.agentTools list of action names`,
  noModule: (rel: string): string => `${MANIFEST_FILE} names the actions module ${rel}, which is not in the site folder`,
  missingSchema: (names: string): string => `no input or output schema for: ${names} (every action needs both in backend/contracts.js); nothing drafted`,
  notDefined: (names: string): string => `${MANIFEST_FILE} lists tools backend/contracts.js does not define: ${names}`,
  noIrreversible: 'no irreversible action: a flow commits one (set its effect in backend/contracts.js); nothing drafted',
  noReconcile: (action: string): string =>
    `${action} has no reconcile read: add a read action whose answer has a boolean "found" (an unknown outcome is read, never retried); nothing drafted`,
  invalid: (n: number): string => `the draft fails ${n} flow check(s); nothing written:`,
  finding: (rule: string, detail: string): string => `  ${rule}: ${detail}`,
  diffFrom: (file: string): string => `--- ${file}`,
  diffTo: (file: string): string => `+++ ${file} (draft)`,
  same: `${FLOWS_FILE} already matches the draft`,
  noFile: `${FLOWS_FILE} does not exist yet: the whole draft is new`,
  hint: 'This is a draft for you to review. Nothing is written without --write.',
  wrote: (file: string): string => `wrote ${file}`,
  unused: (action: string): string => `note: ${action} is in no step of the draft`,
  otherIrreversible: (action: string): string => `note: ${action} is irreversible too and needs a flow of its own`,
  optional: (action: string, arg: string): string => `note: optional input ${action}.${arg} is not asked`,
  copyKeys: (keys: string): string => `copy keys to add to the site's copy/en.json before build: ${keys}`,
} as const;

export const LINT_MSG = {
  pass: (flow: string, steps: number): string => `lint: ${flow}: ${steps} step(s), no violations`,
  fail: (n: number): string => `lint: ${n} violation(s)`,
  line: (rule: string, detail: string): string => `  ${rule}: ${detail}`,
  stage: 'lint: the checks against the site actions run once the graph itself passes',
  noBasis: 'lint: this site has no js/shaped-basis.js, so the review-prices rule was not checked',
  reviewMissing: (step: string, action: string): string => `${step}: the site has no reviewDetails for ${action}`,
  reviewPrice: (step: string, action: string, field: string): string => `${step}: reviewDetails of ${action} does not list the price field ${field}`,
} as const;

export const FLOOR_MSG = {
  noPages: 'the site folder has no .html page to scan',
  scanned: (pages: number, rules: number, file: string): string => `scanned ${pages} page(s): ${rules} failing rule(s); written to ${file}`,
  badFile: `${FLOOR_FILE} is not a floor file this CLI wrote`,
} as const;

export const REGRESS_MSG = {
  badFile: `${REGRESSION_FILE} is not a regression report this CLI wrote (run "shapeshift regress" again)`,
  wrote: (niches: number, file: string, seed: number): string => `regression agents: ${niches} layout families, seed ${seed}; written to ${file}`,
  note: 'Not human outcomes: the agents are modelled limits, not people.',
  took: (ms: number): string => `regression sweep took ${(ms / 1000).toFixed(1)} s`,
} as const;

export const REPORT_MSG = {
  wrote: (page: string, styles: string): string => `wrote ${page} and ${styles}`,
} as const;

export const KEY_MSG = {
  noOut: 'keygen needs --out <path> for the private key file (the public key is written beside it)',
  exists: (path: string): string => `${path} already exists: nothing written (a key file is never overwritten)`,
  wrote: (publicPath: string): string => `wrote the public key to ${publicPath}`,
  failed: (path: string): string => `could not write ${path}`,
} as const;

export const PIPE_MSG = {
  step: (n: number, of: number, name: string): string => `[${n}/${of}] ${name}`,
  noRegression: 'regression sweep skipped: no search ran, so there are no layouts to score',
  noPages: 'floor skipped: the site folder has no .html page to scan',
  notSigned: (envName: string): string => `not signed: ${envName} is not set (records and public-key.json are left as they are)`,
  done: (seconds: string): string => `pipeline finished in ${seconds} s`,
} as const;

export const PROPOSAL_MSG = {
  wrote: (asked: number, valid: number, discarded: number, rel: string): string => `model proposals: ${asked} asked, ${valid} valid, ${discarded} discarded; recorded in ${rel}`,
  replayed: (asked: number, valid: number, rel: string): string => `model proposals replayed from ${rel}: ${valid} valid of ${asked} asked, no model call`,
} as const;

export const PLANS_MSG = {
  wrote: (n: number, rel: string): string => `wrote ${n} plan bodies to ${rel}`,
  notOurs: 'the plans file is not one this CLI wrote',
  otherCatalog: 'the plans file is for another catalog',
  mismatch: (hash: string): string => `plan body does not hash to its key ${hash}`,
  missing: (hash: string, step: string): string => `no body for plan ${hash} step ${step}`,
  extra: (hash: string): string => `a body for plan ${hash} that the build does not have`,
  bad: (n: number): string => `${n} plans-file problem(s): the browser would not render these plans`,
  ok: (n: number): string => `${n} plan bodies match their hashes`,
} as const;

export const VERIFY_MSG = {
  noRecords: (rel: string): string => `${rel} not found or not a records file this CLI wrote: run "shapeshift sign" first`,
  noKeys: (rel: string): string => `${rel} not found or has no keys`,
  plan: (hash: string, step: string, problem: string): string => `  ${problem}  plan ${hash} step ${step}`,
  ok: (n: number, passing: number, keyId: string): string => `verified ${n} record(s) with key ${keyId}: ${passing} pass, ${n - passing} fail`,
  bad: (n: number): string => `${n} record problem(s): the browser would not trust these records`,
  missing: 'no record',
  stale: 'record is for another catalog',
  invalid: 'signature does not verify',
  unknownKey: 'key id is not in the public key file',
  extra: 'record for a plan the build does not have',
} as const;

export const SEARCH_MSG = {
  badSeed: (v: string): string => `--seed must be a whole number from 0 to 4294967295 (got "${v}")`,
  badEvals: (v: string, low: number, high: number): string => `--evals must be a whole number from ${low} to ${high} (got "${v}")`,
  summary: (seed: number, archives: number, evals: number, improved: number, niches: number, unserved: number): string =>
    `search: seed ${seed}, ${archives} archive(s), ${evals} mutation(s), ${improved} cell(s) better than the solver's layout, ${niches} niche(s) served, ${unserved} without a layout`,
  skipped: (what: string): string => `search: left out (a solver layout failed a check): ${what}`,
  took: (ms: number): string => `search and build took ${(ms / 1000).toFixed(1)} s`,
  replaced: (n: number): string => `search: ${n} layout(s) the browser audit rejected were replaced by the next best`,
} as const;

export const HINDI_MSG = {
  noCopy: (rel: string): string => `${rel} not found: the Hindi reader needs the site's Hindi copy table`,
  badCopy: (what: string): string => `the Hindi copy table did not load: ${what}`,
  wrote: (drawn: number, read: number, rel: string): string => `Hindi reader: ${drawn} screen(s) drawn, ${read} control and heading string(s) read; wrote ${rel}`,
  failure: (step: string, mode: string, kind: string, text: string): string => `  fail  ${step}  ${mode}  ${kind}  ${text}`,
  findings: (n: number, items: string): string => `${n} finding(s), not failures: Latin-only text that a copy table cannot change (a name the glossary keeps, or the site's data): ${items}`,
  summary: (failures: number): string => (failures === 0 ? 'Hindi reader: every control and heading keeps a Devanagari letter, a digit or the rupee sign' : `Hindi reader: ${failures} control(s) or screen(s) lose everything without their Latin letters`),
  finding: (reason: string, step: string, kind: string): string => `${reason}:${step}:${kind}`,
} as const;
