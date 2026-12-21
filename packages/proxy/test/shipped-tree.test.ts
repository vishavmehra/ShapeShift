// X2 + S4 (security report 2026-12-21b). Shipped surface and deploy config, checked as files.
import { describe, expect, it } from 'vitest';
import previewLimiter from '../wrangler.limiter-preview.toml?raw';
import limiter from '../wrangler.limiter.toml?raw';
import pages from '../wrangler.toml?raw';

// Vite resolves the glob at transform time and the keys are the paths; nothing is imported.
const tree = (pattern: Record<string, unknown>): string[] => Object.keys(pattern).sort();
const functions = tree(import.meta.glob('../functions/**/*'));

describe('X2: only the chat route, the session bootstrap and health ship from functions/', () => {
  it('functions/llm holds health.ts and v1/ and nothing else (no relay can ship half built)', () => {
    const llm = functions.filter((f) => f.startsWith('../functions/llm/'));
    const top = [...new Set(llm.map((f) => f.slice('../functions/llm/'.length).split('/')[0]))].sort();
    expect(top).toEqual(['health.ts', 'v1']);
    // D-141 added v1/session.ts (cookie bootstrap for relay origins); anything else is still a deliberate edit of this list.
    expect(llm).toEqual(['../functions/llm/health.ts', '../functions/llm/v1/chat/completions.ts', '../functions/llm/v1/session.ts']);
  });

  it('the whole functions tree is the middleware plus those routes', () => {
    expect(functions).toEqual([
      '../functions/_middleware.ts', '../functions/llm/health.ts', '../functions/llm/v1/chat/completions.ts', '../functions/llm/v1/session.ts',
    ]);
  });
});

const block = (toml: string, header: string): string => {
  const at = toml.indexOf(header);
  if (at < 0) return '';
  const rest = toml.slice(at + header.length);
  const next = rest.search(/^\[/m);
  return next < 0 ? rest : rest.slice(0, next);
};
const scriptOf = (toml: string, env: 'preview' | 'production') =>
  /^script_name\s*=\s*"([^"]+)"/m.exec(block(toml, `[[env.${env}.durable_objects.bindings]]`))?.[1] ?? null;
const nameOf = (toml: string) => /^name\s*=\s*"([^"]+)"/m.exec(toml)?.[1] ?? null;

describe('S4: preview has its own limiter, never the production one', () => {
  it('Pages preview and production bind different limiter Workers', () => {
    expect(scriptOf(pages, 'production')).toBe('ss-limiter');
    expect(scriptOf(pages, 'preview')).toBe('ss-limiter-preview');
    expect(scriptOf(pages, 'preview')).not.toBe(scriptOf(pages, 'production'));
  });

  it('each limiter Worker config has its own name and the same class; the preview one is not routed publicly', () => {
    expect(nameOf(limiter)).toBe('ss-limiter');
    expect(nameOf(previewLimiter)).toBe('ss-limiter-preview');
    for (const t of [limiter, previewLimiter]) {
      expect(t).toMatch(/main\s*=\s*"src\/limiter-worker\.ts"/);
      expect(t).toMatch(/new_sqlite_classes\s*=\s*\["Limiter"\]/);
      expect(t).toMatch(/workers_dev\s*=\s*false/);
    }
  });

  it('the top level of wrangler.toml still has no Durable Object binding (local runs use the in-memory limiter)', () => {
    const top = pages.slice(0, pages.search(/^\[/m));
    expect(top).not.toMatch(/durable_objects/);
  });
});
