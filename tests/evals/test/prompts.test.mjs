// The prompt lint and the size budgets (T-639, T-645, T-654, T-656), on the real prompts and on small broken ones.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { budgetRows, FORBIDDEN_IN_PROMPTS, lintAll, lintSite, PROMPT_SITES, readHeaders } from '../lib/prompt-lint.mjs';
import { loadNetwork } from '../lib/network.mjs';
import { loadSet } from '../lib/run-set.mjs';

const budgets = JSON.parse(readFileSync(new URL('../sets/budgets.json', import.meta.url), 'utf8'));
const HEADER = ['# prompt: demo v1 (2026-12-22)', '# owner: someone', '# eval: demo set', '# variables: {site_name}'];
const hocon = (header = HEADER) => ['{', '  "tools": [', ...header.map((h) => `    ${h}`), '    {', '      "name": "demo",', '      "instructions": "x"', '    }', '  ]', '}'].join('\n');
const built = (raw = 'You help at {site_name}.', strings = { site_name: 'Demo' }) => ({ agents: [{ name: 'demo', raw }], strings });
const rules = (o) => lintSite({ site: 'hotel', hocon: 'x.hocon', network: 'x.json' }, o).map((p) => p.rule);

describe('the real prompts', () => {
  it('every agent in every built network has a complete header and the variables match', () => {
    expect(lintAll()).toEqual([]);
  });

  it('the header names, versions and dates read as documented (prompts.md 10C), Concierge is v3 and Steward is v4', () => {
    for (const s of PROMPT_SITES) {
      const headers = readHeaders(readFileSync(new URL(`../../../sites/${s.site}/${s.hocon}`, import.meta.url), 'utf8'));
      expect(headers.size).toBeGreaterThanOrEqual(2);
      for (const h of headers.values()) expect(h.prompt.date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    }
    const front = (site, file, agent) => readHeaders(readFileSync(new URL(`../../../sites/${site}/${file}`, import.meta.url), 'utf8')).get(agent).prompt;
    expect(front('hotel', 'seabreeze_hotel.hocon', 'seabreeze_assistant')).toMatchObject({ name: 'concierge', version: 3 });
    expect(front('steward', 'steward.hocon', 'steward_assistant')).toMatchObject({ name: 'steward', version: 4 });
  });

  it('the HOCON files hold no {{...}} template variable and no prompt names the profile or a derived constraint', () => {
    for (const s of PROMPT_SITES) expect(readFileSync(new URL(`../../../sites/${s.site}/${s.hocon}`, import.meta.url), 'utf8')).not.toMatch(/\{\{/);
    expect(FORBIDDEN_IN_PROMPTS.test('the visitor has a tremor')).toBe(true);
    expect(FORBIDDEN_IN_PROMPTS.test('targetPx 56')).toBe(true);
    expect(FORBIDDEN_IN_PROMPTS.test('Never ask about the passenger\'s health')).toBe(false);
  });
});

describe('the lint catches what prompts.md 9D and 10C say the build must refuse', () => {
  it('a clean prompt passes', () => expect(rules({ hoconText: hocon(), built: built() })).toEqual([]));
  it('a missing header', () => expect(rules({ hoconText: hocon([]), built: built() })).toEqual(['header-missing']));
  it('an incomplete header', () => expect(rules({ hoconText: hocon(HEADER.slice(0, 1)), built: built() })).toEqual(expect.arrayContaining(['header-owner', 'header-eval', 'header-variables'])));
  it('a malformed prompt line', () => expect(rules({ hoconText: hocon(['# prompt: Demo v1', ...HEADER.slice(1)]), built: built() })).toContain('header-prompt'));
  it('declared variables that differ from the placeholders used', () => {
    expect(rules({ hoconText: hocon(), built: built('You help at {site_name}. {extra}', { site_name: 'Demo', extra: 'e' }) })).toContain('variables-mismatch');
    expect(rules({ hoconText: hocon(), built: built('You help.') })).toContain('variables-mismatch');
  });
  it('a placeholder with no replacement string', () => expect(rules({ hoconText: hocon(), built: built('At {site_name} and {nope}.') })).toContain('unknown-placeholder'));
  it('{{...}} in the file or the instructions', () => {
    expect(rules({ hoconText: `${hocon()}\n# {{stepTitle}}`, built: built() })).toContain('double-braces');
    expect(rules({ hoconText: hocon(), built: built('At {site_name}. {{stepTitle}}') })).toContain('double-braces');
  });
  it('profile or derived-constraint words', () => {
    expect(rules({ hoconText: hocon(), built: built('At {site_name}. The visitor has a tremor.') })).toContain('vocabulary');
    expect(rules({ hoconText: hocon(), built: built('At {site_name}.', { site_name: 'Demo targetPx' }) })).toContain('vocabulary');
  });
  it('a header above something that is not an agent', () => {
    const text = hocon().replace('"name": "demo"', '"name": "other"');
    expect(rules({ hoconText: text, built: built() })).toEqual(expect.arrayContaining(['header-orphan', 'header-missing']));
  });
});

describe('prompt budgets', () => {
  const rows = budgetRows(budgets);

  it('has a row and a ceiling for every agent, and none is over its ceiling', () => {
    expect(rows).toHaveLength(6);
    for (const r of rows) {
      expect(r.ceilingExpandedChars, r.key).not.toBeNull();
      expect(r.expandedChars, `${r.key} grew past its ceiling: shrink it or change tests/evals/sets/budgets.json in the same diff`).toBeLessThanOrEqual(r.ceilingExpandedChars);
    }
  });

  it('the ceilings are tight (within 10% of today), so growth is noticed and shrinking can be recorded', () => {
    for (const r of rows) expect(r.ceilingExpandedChars / r.expandedChars, r.key).toBeLessThan(1.1);
  });
});

describe('model-card mitigations (models.md 7: tools first, say you do not know, 600 output tokens)', () => {
  it('the Concierge and the Steward sets require the tools-first and do-not-know lines', () => {
    const wanted = {
      concierge: [/Ask rates_desk before you answer/, /say you do not know/],
      steward: [/Call it before you say which sites/, /did not answer/],
    };
    for (const [name, patterns] of Object.entries(wanted)) {
      const required = loadSet(name).promptRules.flatMap((r) => r.requires ?? []).join('\n');
      for (const p of patterns) expect(required, `${name} set must require ${p}`).toMatch(p);
    }
  });

  it('the proxy caps the Concierge answer at 600 tokens', () => {
    const source = readFileSync(new URL('../../../packages/proxy/src/config.ts', import.meta.url), 'utf8');
    expect(source).toMatch(/conciergeOutputTokens:\s*600/);
    expect(source).toMatch(/\['ss-concierge',[^\]]*maxTokens:\s*BUDGETS\.conciergeOutputTokens/);
  });
});

describe('the Hindi locked terms in the hotel Concierge prompt (prompts.md 9E, T-651)', () => {
  const glossary = JSON.parse(readFileSync(new URL('../../../sites/hotel/glossary.json', import.meta.url), 'utf8'));
  const front = loadNetwork('hotel', 'seabreeze_hotel.network.json').agents.seabreeze_assistant.instructions;

  it('carries every locked term, English and Hindi, exactly as sites/hotel/glossary.json has them (drift guard)', () => {
    const terms = Object.entries(glossary.locked);
    expect(terms.length).toBeGreaterThanOrEqual(5);
    for (const [id, { en, hi }] of terms) {
      expect(front, `${id} en`).toContain(en);
      expect(front, `${id} hi`).toContain(hi);
    }
  });

  it('asks for Devanagari answers, also to a question in Latin letters', () => {
    expect(front).toMatch(/Devanagari/);
    expect(front).toMatch(/Latin letters/);
  });

  it('the Concierge set has Hindi cases that check a locked Hindi term and the script', () => {
    const hindi = loadSet('concierge').cases.filter((c) => c.group === 'language');
    expect(hindi.length).toBeGreaterThanOrEqual(3);
    expect(hindi.some((c) => c.checks.some((k) => k.id === 'containsTerm' && k.lang === 'hi'))).toBe(true);
    expect(hindi.every((c) => c.checks.some((k) => k.id === 'language' && k.is === 'hi'))).toBe(true);
  });
});
