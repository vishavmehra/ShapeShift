// CLI constants. Not engine thresholds: those live in packages/core/src/config/thresholds.ts (R9).
import type { Mode } from '../../core/src/shell/modes';
import type { CopyKey } from '../../core/src/types';

/** The three modes of Site mode (the presets lean, large-simple and one-step). */
export const MODES: readonly Mode[] = ['lean', 'large-simple', 'one-step'];

/**
 * The reference viewports plans are built for (D-50: 390 x 844 phone; 1440 x 900 desktop, CLAUDE.md
 * section 6.5). The solver reads only the height; the width names the viewport in the output.
 * ponytail: R9 wants every number in thresholds.ts. These two are not there yet and core is not
 * ours; move them to thresholds.ts (and config-and-thresholds.md) when core's owner adds them.
 */
export const REFERENCE_VIEWPORTS: readonly { readonly width: number; readonly height: number }[] = [
  { width: 390, height: 844 },
  { width: 1440, height: 900 },
];

/** Where a site's attestation output goes, relative to the site folder. */
export const ATTEST_DIR = 'attest';
export const BUILD_FILE = 'build.json';
export const RECORDS_FILE = 'records.json';
export const PUBLIC_KEY_FILE = 'public-key.json';
/** `floor`: what axe finds on the site's original pages. `report`: the owner report folder. */
export const FLOOR_FILE = 'floor.json';
export const REGRESSION_FILE = 'regression.json';
/** The plan bodies behind build.json's hashes (plans-file.ts). */
export const PLANS_FILE = 'plans.json';
/** Model-proposed layouts, recorded so a rebuild replays them with no model call (search/propose.ts). */
export const PROPOSALS_FILE = 'proposals.json';
export const PLANS_FILE_VERSION = 1;
export const REPORT_DIR = 'report';
export const REPORT_PAGE = 'index.html';
export const REPORT_STYLES = 'report.css';
export const FLOWS_FILE = 'shapeshift-flows.json';
export const MANIFEST_FILE = 'agent-manifest.json';

/** Environment variables (docs/env.template.md). */
export const ENV_SIGNING_KEY = 'SS_SIGNING_KEY';
export const ENV_SIGNING_KEY_ID = 'SS_SIGNING_KEY_ID';
export const ENV_SOURCE_DATE = 'SOURCE_DATE_EPOCH';

/** Process exit codes (api-contracts section 10): 2 is "lint found violations", 3 is "refused" (a screen failed, a draft is invalid). */
export const EXIT = { ok: 0, usage: 1, violations: 2, refused: 3 } as const;

export const DEFAULT_SITE = 'sites/hotel';

/** The `audit` marker in every output file: what kind of audit stands behind the checks. */
export const AUDIT_KIND = 'build-static';

/** Checks `build` runs in Node (I4 is its reference check only) and what only a browser can run. */
export const CHECKED_IN_NODE = ['I1', 'I2', 'I3', 'I4 references', 'I6', 'I7', 'I8'] as const;
export const BROWSER_ONLY = ['I4 resolved text', 'I5 audit', 'axe', 'analytic'] as const;
export const CHECKED_IN_BROWSER = BROWSER_ONLY;

/** Browser audit (docs: audit.md). Sample-data and browser constants: CLI inputs, not engine thresholds (R9). */
export const AUDIT_KIND_BROWSER = 'browser-sandbox';
/** How many items a sample list holds (the hotel's room choice shows up to 4). */
export const SAMPLE_LIST_LENGTH = 4;
/** A sample price, in the smallest unit the contract uses; four digits is a typical room cost. */
export const SAMPLE_PRICE = 4500;
export const SAMPLE_CURRENCY = 'INR';
export const SAMPLE_DATE = '2027-02-01';
export const SAMPLE_DATE_TIME = '2027-02-01T10:00:00Z';
/** The browser's clock, timezone and locale are pinned so the same plan gives the same audit. */
export const PINNED_TIME = '2027-01-04T10:12:00Z';
export const PINNED_TIMEZONE = 'UTC';
export const PINNED_LOCALE = 'en-IN';
/** The host page's own size; the audit frame has its own (the viewport of the build). */
export const HOST_VIEWPORT = { width: 1280, height: 800 } as const;
/** Files the audit page is served as: the sandbox loads exactly these names (core audit/axe-url.ts). */
/** The Trusted Types policy the audit frame loads axe through (core audit/dom-sandbox.ts); added to the site's page policy when it lacks it. */
export const AUDIT_TRUSTED_POLICY = 'ss-audit-axe';
export const AUDIT_ASSETS = { page: 'audit-page.js', axe: 'audit-axe.js', engine: 'shapeshift.js', styles: 'shapeshift.css', siteStyles: 'site.css' } as const;
export const SITE_STYLES_FILE = 'css/site.css';

/** `infer`: the step ids, the field and copy-key conventions of a drafted FlowGraph. Ids are not visible text. */
export const INFER = {
  askPrefix: 'ask_',
  choosePrefix: 'choose_',
  reviewId: 'review',
  commitId: 'commit',
  resultId: 'result',
  /** The step id the engine reserves for the reconcile step (schema `stepId`). */
  reservedId: 'reconcile',
  resultTitle: 'result.title' as CopyKey,
  flowTitle: (flow: string): CopyKey => `flow.${flow}.title` as CopyKey,
  stepTitle: (id: string): CopyKey => `step.${id}.title` as CopyKey,
  /** The vault collect step. */
  detailsId: 'ask_details',
  /** HTML autocomplete tokens, by what the vault key's name says (no other signal exists in a contract). */
  autocomplete: [
    [/e-?mail/i, 'email'],
    [/phone|tel/i, 'tel'],
    [/name/i, 'name'],
  ],
} as const;

/** `infer`: unchanged lines shown around each change in the diff (the usual unified-diff default). */
export const DIFF_CONTEXT_LINES = 3;

/** `keygen`: the private key file is the base64 seed (what SS_SIGNING_KEY holds); the public key sits beside it. */
export const KEY_FILE_MODE = 0o600;
export const PUBLIC_KEY_SUFFIX = '.pub';

/** `floor`: page extension scanned, and what the static server sends. */
export const FLOOR_PAGE = /\.html$/;
export const MIME: Readonly<Record<string, string>> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
};
