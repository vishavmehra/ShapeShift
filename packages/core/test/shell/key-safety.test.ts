// U1 and U2 (testing.md §security). The visitor's own model key lives in the runtime's profile and goes
// from there to the provider and nowhere else. U1: with a sentinel key in that profile, a whole booking
// (confirm dialogs, consent, spans, the flow's events, the data and the vault) never holds it, and no code
// of ours even reads the profile. U2: the entry points take no key, so a key cannot be handed to us.
import { readFileSync } from 'node:fs';
import ts from 'typescript';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createVault } from '../../src/vault/vault';
import { FakeEngine } from '../ports/fake-engine';
import { makeSite, toReview } from './fake-site';

// Built at run time so no key-shaped literal sits in the source (tools/check-key-literals.mjs).
const SENTINEL = ['otk', 'U1CANARY0123456789abcdef'].join('_');

const leaks = (parts: readonly unknown[]): boolean => JSON.stringify(parts, (_k, v: unknown) => (typeof v === 'bigint' ? String(v) : v)).includes(SENTINEL);

afterEach(() => vi.restoreAllMocks());

describe('U1: a sentinel key in the runtime profile never reaches anything of ours', () => {
  it('the check can fail: a part that holds the sentinel is caught', () => {
    expect(leaks([{ a: [1, { b: SENTINEL }] }])).toBe(true);
    expect(leaks([{ a: [1, { b: 'x' }] }])).toBe(false);
  });

  it('a booking and a consent leave it out of spans, events, data, vault, history, dialogs, screens and the console', async () => {
    const consoles = (['log', 'info', 'warn', 'error', 'debug'] as const).map((m) => vi.spyOn(console, m).mockImplementation(() => undefined));
    const engine = new FakeEngine();
    let looked = 0;
    // The runtime's profile. Enumerable on purpose: copying or serialising the engine would read it too.
    Object.defineProperty(engine, 'profile', {
      enumerable: true,
      get: () => {
        looked += 1;
        return { provider: 'openrouter', apiKey: SENTINEL };
      },
    });
    const vault = createVault();
    const t = await makeSite({ engine, options: { vault } });
    await toReview(t);
    await t.tap('$flow.book_room');
    await engine.requestConsent({
      kind: 'network', phase: 'call', peerLabel: 'Seabreeze', peerOrigin: 'seabreeze.test',
      requestText: '[preset: lean, en-GB] Show rooms', est: { totalTokens: 1, costText: '$0' },
    });

    expect(t.at()).toBe('result');
    expect(t.host.requests.length).toBeGreaterThanOrEqual(3); // hold, book, consent: dialogs were really shown
    expect(t.trace.events.length).toBeGreaterThan(5);
    const ran = t.engine.actions.ran;
    expect(
      leaks([
        t.trace.events,
        t.site.store.events(),
        t.site.store.state(),
        ran.map((r) => t.site.data.get(r.name)),
        ran,
        vault.forAction(['apiKey', 'key', 'profile', 'token']),
        t.engine.history,
        t.engine.slyData,
        t.host.requests,
        t.surface.shown.map((s) => ({ plan: s.plan, answers: s.io.answers })),
        t.surface.statuses,
        t.surface.alerts,
        consoles.map((c) => c.mock.calls),
      ]),
    ).toBe(false);
    expect(vault.has('apiKey')).toBe(false);
    expect(looked).toBe(0); // nothing of ours opened the profile
  });
});

const FORBIDDEN = /key|secret|token|credential|password|bearer|auth/i;

/** Property names of the named interfaces and parameter names of the named functions in one source text. */
function names(source: string, interfaces: readonly string[], functions: readonly string[]): string[] {
  const out: string[] = [];
  const file = ts.createSourceFile('x.ts', source, ts.ScriptTarget.ES2022, true);
  const visit = (n: ts.Node): void => {
    if (ts.isInterfaceDeclaration(n) && interfaces.includes(n.name.text)) {
      for (const m of n.members) if (ts.isPropertySignature(m) || ts.isMethodSignature(m)) out.push(m.name.getText(file));
    }
    if (ts.isFunctionDeclaration(n) && n.name !== undefined && functions.includes(n.name.text)) {
      for (const p of n.parameters) out.push(p.name.getText(file));
    }
    ts.forEachChild(n, visit);
  };
  visit(file);
  return out;
}

const read = (path: string): string => readFileSync(new URL(`../../src/${path}`, import.meta.url), 'utf8');

describe('U2: no entry point takes a key', () => {
  it('the check can fail: a key option or parameter is caught', () => {
    expect(names('interface PortOptions { readonly apiKey?: string }', ['PortOptions'], []).filter((n) => FORBIDDEN.test(n))).toEqual(['apiKey']);
    expect(names('function attachRuntime(booted: X, token: string) {}', [], ['attachRuntime']).filter((n) => FORBIDDEN.test(n))).toEqual(['token']);
  });

  it('attachRuntime, bootSite and the options they take have no key, token, secret or credential', () => {
    const found = {
      attachRuntime: names(read('boot.ts'), [], ['attachRuntime']),
      bootSite: names(read('shell/boot-site.ts'), [], ['bootSite']),
      PortOptions: names(read('ports/port-options.ts'), ['PortOptions'], []),
      AttachOptions: names(read('types/public-api.ts'), ['AttachOptions'], []),
      SiteFiles: names(read('shell/prepare.ts'), ['SiteFiles'], []),
      SiteModeDeps: names(read('shell/site-mode-types.ts'), ['SiteModeDeps'], []),
    };
    // Each was really found, so a rename cannot make this pass by looking at nothing.
    for (const [what, list] of Object.entries(found)) expect(list.length, what).toBeGreaterThan(1);
    for (const [what, list] of Object.entries(found)) expect(list.filter((n) => FORBIDDEN.test(n)), what).toEqual([]);
  });
});
