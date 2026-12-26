// T-715 / T-716 / B-062 (decisions D-102, D-104, D-104a, D-105; security.md TB-4): the BYOK panel talks straight from the browser to the
// key's own provider, so each runtime page's `connect-src` names EXACTLY the provider origins the runtime's panel calls, and the
// manifests advertise hosted Otari as `byok_router`. This reads the site files and the runtime's source as text (nothing is imported
// from the runtime, R1) and fails if either side drifts. It does not prove the browser behaviour: tests/redteam/byok-*.spec.ts does.
// VERIFY IN CLOUDFLARE: Pages serves these _headers rules as written (smoke.mjs "every file carries the headers its _headers rule sets").
import { describe, expect, it } from 'vitest';
import hotelHeaders from '../../../sites/hotel/_headers?raw';
import steward from '../../../sites/steward/_headers?raw';
import taxiHeaders from '../../../sites/taxi/_headers?raw';
import hotelManifest from '../../../sites/hotel/agent-manifest.json?raw';
import stewardManifest from '../../../sites/steward/agent-manifest.json?raw';
import taxiManifest from '../../../sites/taxi/agent-manifest.json?raw';
import peersRaw from '../../../sites/steward/data/peers.json?raw';

// The runtime's source is read as TEXT, by path. Nothing from it is imported (R1: only core/ports may import runtime symbols), so
// the lint rule on `import ... from '.../runtime/...'` is not bypassed for code, only for reading three strings.
const runtimeText = import.meta.glob(
  ['../../../sites/hotel/runtime/otari-connect.js', '../../../sites/hotel/runtime/openrouter-connect.js', '../../../sites/hotel/runtime/ui.js'],
  { query: '?raw', import: 'default', eager: true },
);
const runtimeFile = (name: string): string => {
  const hit = Object.entries(runtimeText).find(([path]) => path.endsWith(`/runtime/${name}`))?.[1];
  if (typeof hit !== 'string') throw new Error(`runtime/${name} not found: the pinned runtime moved?`);
  return hit;
};
const otariConnect = runtimeFile('otari-connect.js');
const openRouterConnect = runtimeFile('openrouter-connect.js');
const runtimeUi = runtimeFile('ui.js');

// The seven origins of D-104 and D-104a (api.otari.ai, its EU twin, OpenRouter, Google AI Studio, OpenAI, Groq, Anthropic).
const SEVEN = [
  'https://api.otari.ai', 'https://eu.api.otari.ai', 'https://openrouter.ai', 'https://generativelanguage.googleapis.com',
  'https://api.openai.com', 'https://api.groq.com', 'https://api.anthropic.com',
];
const OTARI_ROUTER = 'https://api.otari.ai/api/v1'; // D-105

const peers = JSON.parse(peersRaw) as { self: string; peers: { origin: string }[] };
const PEER_ORIGINS = peers.peers.map((p) => p.origin);
const SITES = [
  { name: 'hotel', headers: hotelHeaders, manifest: hotelManifest, extra: [] as string[] },
  { name: 'taxi', headers: taxiHeaders, manifest: taxiManifest, extra: [] as string[] },
  { name: 'steward', headers: steward, manifest: stewardManifest, extra: PEER_ORIGINS }, // the Steward also fetches its two peers
];

const csps = (headers: string): string[] => headers.split(/\r?\n/).filter((l) => /^\s+Content-Security-Policy:/i.test(l)).map((l) => l.replace(/^\s+Content-Security-Policy:\s*/i, ''));
const directive = (csp: string, name: string): string[] | null => {
  const d = csp.split(';').map((s) => s.trim()).find((s) => s === name || s.startsWith(`${name} `));
  return d === undefined ? null : d.split(/\s+/).slice(1);
};
const originsIn = (tokens: string[]) => tokens.filter((t) => t.startsWith('https://'));

describe('the runtime panel calls exactly the seven origins (so the list is neither short nor long)', () => {
  it('routers and sign-in hosts found in the runtime source are the seven', () => {
    const found = new Set<string>();
    for (const m of runtimeUi.matchAll(/router:\s*"(https:\/\/[^"/]+)/g)) found.add(m[1] ?? '');
    for (const m of otariConnect.matchAll(/static\s+(?:ROUTER|EU_ROUTER|ISSUER|EU_ISSUER)\s*=\s*"(https:\/\/[^"/]+)/g)) found.add(m[1] ?? '');
    for (const m of openRouterConnect.matchAll(/static\s+ROUTER\s*=\s*"(https:\/\/[^"/]+)/g)) found.add(m[1] ?? '');
    expect([...found].sort()).toEqual([...SEVEN].sort());
  });

  it('the hosted Otari router the manifests advertise is the one the runtime connects to', () => {
    expect(otariConnect).toContain(`static ROUTER = "${OTARI_ROUTER}"`);
  });
});

describe.each(SITES)('$name: connect-src and byok_router', ({ name, headers, manifest, extra }) => {
  const all = csps(headers);
  const withByok = all.filter((c) => originsIn(directive(c, 'connect-src') ?? []).some((o) => SEVEN.includes(o)));

  it('has at least one runtime-page rule that names the providers', () => {
    expect(withByok.length, name).toBeGreaterThanOrEqual(1);
  });

  it('every rule that names any provider names all seven, and nothing else but self and the known peers', () => {
    for (const csp of withByok) {
      const tokens = directive(csp, 'connect-src') ?? [];
      expect(tokens.filter((t) => SEVEN.includes(t)).sort()).toEqual([...SEVEN].sort());
      expect(tokens.filter((t) => !SEVEN.includes(t) && t !== "'self'").sort()).toEqual([...extra].sort());
    }
  });

  it('negative: no rule anywhere has a wildcard, a bare scheme, http, a websocket, localhost or a provider outside the seven', () => {
    for (const csp of all) {
      for (const t of directive(csp, 'connect-src') ?? []) {
        expect(t, `${name}: ${t}`).not.toMatch(/\*|^(https?|wss?|data|blob):?$|^http:|^wss?:|localhost|127\.0\.0\.1/);
        if (t.startsWith('https://')) expect([...SEVEN, ...extra], `${name}: ${t}`).toContain(t);
      }
    }
  });

  it('script-src never gains a provider, inline or eval permission (a key on this origin stays out of third-party scripts)', () => {
    for (const csp of all) {
      const script = directive(csp, 'script-src');
      if (script === null) continue;
      expect(script.filter((t) => t.startsWith('https://') || t.startsWith('http://') || t === '*'), name).toEqual([]);
      expect(script, name).not.toContain("'unsafe-inline'");
      expect(script, name).not.toContain("'unsafe-eval'");
      expect(script, name).not.toContain("'strict-dynamic'");
    }
    for (const csp of withByok) {
      expect(directive(csp, 'require-trusted-types-for'), name).toEqual(["'script'"]); // Trusted Types stays on next to the wider connect-src
      expect(directive(csp, 'frame-ancestors'), name).toEqual(["'none'"]);
    }
  });

  it('the manifest names our own proxy as the publisher-funded router and hosted Otari as byok_router (D-105)', () => {
    const router = (JSON.parse(manifest) as { llm_router: Record<string, unknown> }).llm_router;
    expect(router).toMatchObject({ base_url: '/llm/v1', publisher_funded: true, mock: false, byok_router: OTARI_ROUTER });
  });

  it('negative: a mutated list is caught (one origin short, one extra)', () => {
    const short = withByok[0]?.replace(`${SEVEN[0]} `, '') ?? '';
    expect(originsIn(directive(short, 'connect-src') ?? []).filter((o) => SEVEN.includes(o))).toHaveLength(SEVEN.length - 1);
    const long = (withByok[0] ?? '').replace("connect-src 'self'", "connect-src 'self' https://evil.example");
    expect(originsIn(directive(long, 'connect-src') ?? [])).toContain('https://evil.example');
  });
});

describe('the pages that do not call a provider keep a closed connect-src', () => {
  it('bridge and audit rules are self or none, never a provider', () => {
    for (const { headers } of SITES) {
      for (const csp of csps(headers).filter((c) => !c.includes("default-src 'self'; script-src 'self'") && directive(c, 'connect-src') !== null && !originsIn(directive(c, 'connect-src') ?? []).length)) {
        const tokens = directive(csp, 'connect-src') ?? [];
        expect(tokens.every((t) => t === "'self'" || t === "'none'")).toBe(true);
      }
    }
  });
});
