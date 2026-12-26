// Source guards for the Concierge (security TB-1, privacy §3): what the module may never contain. The
// network, storage, cookie and provider-host rules are the repo-wide static guards (`npm run check:static`);
// these are the ones that belong to this module: nothing written as markup, nothing evaluated, nothing logged,
// nothing imported from the runtime, and nothing from the needs profile or the vault.
import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const CONCIERGE = new URL('../../src/concierge/', import.meta.url);
/** Paths relative to src/, for messages and for matching. */
const files: readonly string[] = [
  ...readdirSync(CONCIERGE).filter((f) => f.endsWith('.ts')).map((f) => `concierge/${f}`),
  'catalog/ss-log.ts',
];
const read = (file: string): string => readFileSync(new URL(`../../src/${file}`, import.meta.url), 'utf8');
/** Source with comments removed: a rule is about code, and the comments name what the code must not do. */
const code = (file: string): string => read(file).replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`])\/\/.*$/gm, '$1');

const RULES: readonly (readonly [string, RegExp])[] = [
  ['markup from a string', /\b(?:innerHTML|outerHTML|insertAdjacentHTML|document\.write|srcdoc|createContextualFragment)\b/],
  ['code from a string', /(?<![\w$.])(?:eval|Function)\s*\(|new\s+Function\b|setTimeout\s*\(\s*['"`]/],
  ['console', /\bconsole\s*\./],
  ['an import from the runtime', /from\s+['"][^'"]*(?:^|\/)runtime\/[^'"]*['"]/],
  ['the vault or the needs profile', /from\s+['"][^'"]*(?:vault|profile|steward|abilities)[^'"]*['"]/],
  ['assistive-technology detection', /\b(?:screenReader|assistiveTech|isScreenReader|matchMedia\(\s*['"]\(prefers-contrast)/i],
  ['a literal number of milliseconds', /\b(?:setTimeout|setInterval)\s*\([^,)]+,\s*\d/],
  // The slow notice is the turn port's onSlow (TURN_SLOW_MS); these two belong to commit progress only (config §3).
  ['a commit-progress threshold', /\b(?:SLOW_NOTICE_MS|STILL_WORKING_MS)\b/],
  ['the turn port\'s generation (the flow generation goes with a proposal)', /\bturn\s*\.generation\b/],
];

describe('concierge source guards', () => {
  it('finds the module', () => {
    expect(files.length).toBeGreaterThanOrEqual(9);
  });
  for (const [label, re] of RULES) {
    it(`has no ${label}`, () => {
      const hits = files.filter((f) => re.test(code(f)));
      expect(hits).toEqual([]);
    });
  }
  it('imports only types from the ports (the turn port is passed in, never reached for)', () => {
    for (const f of files) {
      for (const m of read(f).matchAll(/^import\s+(type\s+)?[^;]*from\s+'([^']*ports[^']*)';/gm)) {
        expect(m[1], `${f} imports a value from ${m[2] ?? ''}`).toBe('type ');
      }
    }
  });
  it('shows "still thinking" only from the turn port\'s onSlow, and starts no timer for a threshold', () => {
    expect(code('concierge/index.ts')).toMatch(/onSlow\s*:/);
    for (const f of files) expect(code(f), f).not.toMatch(/\b(?:setInterval|TURN_SLOW_MS)\b/);
  });
  it('sends the question nowhere but the turn: only index.ts calls `turn.run`, and nothing else takes the field text', () => {
    const calls = files.filter((f) => /\bturn\s*\.run\s*\(/.test(code(f)));
    expect(calls).toEqual(['concierge/index.ts']);
  });
});
