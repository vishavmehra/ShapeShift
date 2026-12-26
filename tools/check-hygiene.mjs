#!/usr/bin/env node
// Release-hygiene guards (docs/checklist.md sections 15 and 16; gaps ENV-03, ENV-04, SEC-83 partner checks):
//   H1  no tracked secret file: .dev.vars, .env*, *.pem, *.key, signing.key* (an `.example` file is fine)
//   H2  no tracked Markdown but the root README.md, and nothing tracked under docs/, scratchpad/ or
//       .claude/, no CLAUDE.md (CLAUDE.md section 5.7, R10)
//   H3  no assistive-technology detection in packages/core/src or site code (constraints P-02, privacy.md
//       section 9): user-agent and plugin sniffing, AT product names in code, detection helpers
//   H4  no "compliant", "certified" or "fully accessible" claim in README.md or site HTML (D-14). A word
//       in quotes is a mention ("does not make a site "compliant""), not a claim, and passes.
//       The same files and the copy tables also may not use the glossary's deprecated terms (glossary 12, T-533): "accessibility
//       mode", "disabled user profile", "AI-generated UI", "reservation" (the product says "booking").
// A hit prints the file, line and rule only, never a value (R13). H1 and H2 read `git ls-files`, so
// they judge what would be pushed; H3 and H4 read the working tree, so they also catch work in progress.
//   node tools/check-hygiene.mjs [--root <repo folder>] [--only h1,h3]
//   --root  default: the repository this file is in.   --only  run just those rules (H1 and H2 read git; H3 and H4 do not)
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { listSites } from './lib/sites.mjs';
import { collect, scanFiles } from './lib/static-scan.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const rootArg = process.argv.indexOf('--root');
const root = resolve(rootArg === -1 ? join(here, '..') : (process.argv[rootArg + 1] ?? '.'));
const onlyArg = process.argv.indexOf('--only');
const only = onlyArg === -1 ? null : new Set((process.argv[onlyArg + 1] ?? '').toLowerCase().split(',').filter(Boolean));
const want = (rule) => only === null || only.has(rule);

// ---- H1 and H2: what git tracks ------------------------------------------------------------------

/** A file name (last path part) that holds secrets. `.env.example` and `.dev.vars.example` hold none. */
const SECRET_NAMES = [
  { label: '.dev.vars', re: /^\.dev\.vars(\.(?!example$).+)?$/i },
  { label: '.env', re: /^\.env(\.(?!example$).+)?$/i },
  { label: '*.pem', re: /\.pem$/i },
  { label: '*.key', re: /\.key$/i },
  { label: 'signing.key*', re: /^signing\.key/i },
];

const MARKDOWN = /\.(md|markdown)$/i;
// Paths the repository never publishes (CLAUDE.md section 5.7, R10), at any depth for scratchpad.
const INTERNAL = [/^docs\//, /^CLAUDE\.md$/i, /^\.claude\//, /(^|\/)scratchpad\//];

function tracked() {
  try {
    return execFileSync('git', ['-C', root, 'ls-files', '-z'], { encoding: 'utf8', maxBuffer: 1 << 28 }).split('\0').filter(Boolean);
  } catch {
    console.error(`FAIL ${root}: cannot list tracked files (is it a git repository, is git installed?)`);
    return null;
  }
}

function trackedProblems(files) {
  const out = [];
  for (const f of files) {
    const rule = SECRET_NAMES.find(({ re }) => re.test(basename(f)));
    if (rule) out.push(`${f}: tracked secret file (${rule.label}); remove it from the index with git rm --cached and rotate what it held`);
    if (MARKDOWN.test(f) && f !== 'README.md') out.push(`${f}: tracked Markdown file; only the root README.md is published (R10)`);
    if (INTERNAL.some((re) => re.test(f))) out.push(`${f}: tracked internal path (docs/, CLAUDE.md, .claude/, scratchpad/ never reach GitHub, R10)`);
  }
  return out;
}

// ---- H3: assistive-technology detection ----------------------------------------------------------

// The docs say "grep for known detection patterns" (constraints P-02, privacy.md section 9) and keep no
// list, so this is the list. Each is something a page does to learn that a person uses AT, or to guess
// it. Honouring a user setting in CSS (prefers-reduced-motion, forced-colors) is not detection and is not
// here. A person chooses a preset; we never infer one.
const B = '(?<![\\w$])';
const E = '(?![\\w$])';
const AT_RULES = [
  { label: 'user-agent or plugin sniffing', re: new RegExp(`${B}navigator\\s*\\.\\s*(userAgentData|userAgent|plugins|mimeTypes)${E}`, 'g') },
  { label: 'legacy high-contrast probe', re: /-ms-high-contrast/gi },
  { label: 'AT product name in code', re: /(?<![\w$])(NVDA|JAWS|VoiceOver|ZoomText|TalkBack|SuperNova|Window-?Eyes|ChromeVox|Dragon\s?NaturallySpeaking)(?![\w$])/gi },
  { label: 'AT detection helper', re: new RegExp(`${B}detect(ScreenReader|AssistiveTech\\w*|AT)${E}`, 'g') },
  { label: 'AT detection helper', re: new RegExp(`${B}(screenReader|assistiveTech\\w*|AT)(Detect\\w*|Active|Enabled)${E}`, 'g') },
  { label: 'AT detection helper', re: new RegExp(`${B}is(ScreenReader|AssistiveTech\\w*)(Active|Enabled|On|Running|Present|Detected)${E}`, 'g') },
];
const CODE = ['.ts', '.js', '.mjs', '.cjs'];
const SKIP = ['runtime', 'shapeshift', 'test', 'node_modules', '.wrangler'];

// ---- H4: claim wording ---------------------------------------------------------------------------

const CLAIM_RULES = [
  { label: 'compliant / certified', re: /(?<![\w"“‘'])(compliant|certified)(?![\w"”’'])/gi },
  { label: 'fully accessible', re: /fully\s+accessible/gi },
];

// Glossary 12: the four deprecated terms that mean one thing everywhere. "Overlay", "plan" and "planner" are also ordinary words in code and
// are left to review. A quoted word is a mention, as above.
const NOT_QUOTED = String.raw`(?<![\w"“‘'])`;
const NOT_QUOTED_AFTER = String.raw`(?![\w"”’'])`;
const DEPRECATED_RULES = [
  ['accessibility mode', 'accessibility\\s+mode'],
  ['disabled user profile', 'disabled\\s+user\\s+profile'],
  ['AI-generated UI', 'ai[- ]generated\\s+ui'],
  ['reservation', 'reservations?'],
].map(([label, source]) => ({ label, re: new RegExp(NOT_QUOTED + source + NOT_QUOTED_AFTER, 'gi') }));

// In a JSON copy table the quote after the last word of a value is the value's own delimiter, not the closing quote of a mention: without this a term that ends
// a string ("Manage reservation", "...the disabled user profile") read as quoted and passed (T-533, fix round 1). Each unescaped quote becomes a space,
// so every position stays the same; a mention written inside a value keeps its escaped quotes (\"reservation\") and is still exempt.
const unquoteJson = (text, file) => (file.endsWith('.json') ? text.replace(/(?<!\\)"/g, ' ') : text);

// ---- run -----------------------------------------------------------------------------------------

function main() {
  let failed = 0;
  const unknown = [...(only ?? [])].filter((r) => !['h1', 'h2', 'h3', 'h4'].includes(r));
  if (unknown.length > 0 || (only !== null && only.size === 0)) {
    console.error('FAIL --only takes a comma list of h1, h2, h3, h4');
    return 1;
  }
  if (want('h1') || want('h2')) {
    const files = tracked();
    if (files === null) return 1;
    const problems = trackedProblems(files);
    for (const p of problems) console.error(`FAIL ${p}`);
    if (problems.length === 0) console.log(`ok   ${files.length} tracked file(s): no secret file, no Markdown but README.md, no internal path (H1, H2)`);
    failed += problems.length;
  }

  const sites = join(root, 'sites');
  // A site folder with no code, or no page, is not an error (the core folder must exist and hold code), so only the
  // files of `sites` are taken from it, not its "no source files" problem.
  const siteFiles = (exts) => (existsSync(sites) ? collect([sites], { exts, skip: SKIP }).files : []);
  if (want('h3')) {
    const core = collect([join(root, 'packages/core/src')], { exts: CODE, skip: SKIP });
    for (const p of core.problems) console.error(`FAIL ${p}`);
    failed += core.problems.length;
    failed += scanFiles([...core.files, ...siteFiles(CODE)], AT_RULES, {
      okNote: 'no assistive-technology detection (H3)',
      failNote: 'detect or sniff assistive technology (P-02: people choose, we never detect)',
      detail: () => '',
    });
  }

  if (want('h4')) {
    const readme = join(root, 'README.md');
    if (!existsSync(readme)) {
      console.error(`FAIL ${readme}: does not exist, so its wording cannot be checked`);
      failed += 1;
    }
    failed += scanFiles([...(existsSync(readme) ? [readme] : []), ...siteFiles(['.html'])], CLAIM_RULES, {
      prepare: (text) => text,
      okNote: 'no compliance or certification claim (H4)',
      failNote: 'claim compliance, certification or full accessibility (D-14: publish measured results only)',
    });
    // Our sites only (a folder with an agent-manifest.json): sites/examples holds upstream pages that are not ours to reword.
    const ours = existsSync(sites) ? listSites(sites).map((name) => join(sites, name)) : [];
    const pages = collect(ours, { exts: ['.html', '.json'], skip: SKIP }).files.filter((file) => file.endsWith('.html') || /[\\/]copy[\\/]/.test(file));
    const coreCopy = existsSync(join(root, 'packages/core/src/copy')) ? collect([join(root, 'packages/core/src/copy')], { exts: ['.json'], skip: SKIP }).files : [];
    failed += scanFiles([...(existsSync(readme) ? [readme] : []), ...pages, ...coreCopy], DEPRECATED_RULES, {
      prepare: unquoteJson,
      okNote: 'no deprecated glossary term in README.md, site pages or copy tables (H4)',
      failNote: 'use a deprecated term (glossary 12: say mode, profile, solver-chosen verified layout, booking)',
    });
  }
  return failed === 0 ? 0 : 1;
}

process.exitCode = main();
