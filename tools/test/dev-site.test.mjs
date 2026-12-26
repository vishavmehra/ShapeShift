// packages/proxy/scripts/lib/dev-site.mjs (T-563): `npm run dev` and `npm run dev:mock` run in MOCK mode, whatever the developer's real
// packages/proxy/.dev.vars says. wrangler reads that file from the working directory for every variable the run does not pass as a
// binding, so a variable that mock mode wants unset must be passed EMPTY (the proxy reads "" as unset), not left out. Found 2026-12-26:
// a local .dev.vars whose SS_ALIAS_MAP still named the removed provider made /llm/health answer 503 on all three dev servers.
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { exampleVars, mockVars } from '../../packages/proxy/scripts/lib/dev-site.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const ORIGINS = 'http://localhost:8781,http://127.0.0.1:8781';

describe('mock-mode bindings', () => {
  const vars = mockVars(ORIGINS);
  it('are mock, local, and name this run\'s origins', () => {
    expect(vars).toMatchObject({ SS_ENV: 'local', SS_MOCK_PROVIDER: 'true', SS_SITE_ORIGINS: ORIGINS });
  });
  it('pass the alias map and the daily cap as empty values, so a real .dev.vars cannot supply them', () => {
    expect(vars['SS_ALIAS_MAP']).toBe('');
    expect(vars['SS_GLOBAL_DAILY_CAP']).toBe('');
  });
  it('replace every variable the example file sets, so none of those is read from a real .dev.vars either', () => {
    for (const key of Object.keys(exampleVars())) expect(vars, key).toHaveProperty(key);
  });
  it('the proxy reads an empty alias map and an empty cap as unset (the mock alias and the per-environment default apply)', () => {
    const src = readFileSync(join(root, 'packages/proxy/src/config-parse.ts'), 'utf8');
    expect(src).toMatch(/if \(env\.SS_ALIAS_MAP\) \{/);
    expect(src).toMatch(/if \(raw === undefined \|\| raw === ''\) return def;/);
  });
});
