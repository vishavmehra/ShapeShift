// The audit gate emits one `ss.audit` span per call (architecture.md §13: planHash, violations, duration; gap T-442). The names and the allow-list
// are in obs/spans.ts; this proves the gate USES them, and that only a hash and a count reach the bus (R6: no content).
// VERIFY IN CORE: GateDeps has no `spans` option yet, so every test here is red until audit/gate.ts takes a `Spans` (obs/spans.ts createSpans) and
// notes or starts and ends `ss.audit` itself. The spec follows architecture.md §13, not today's gate.
import { describe, expect, it } from 'vitest';
import { auditGate } from '../../src/audit/gate';
import type { GateDeps } from '../../src/audit/gate';
import { createSpans } from '../../src/obs/spans';
import type { Spans } from '../../src/obs/spans';
import type { AuditChecks, CatalogHash, PlanHash } from '../../src/types';
import { makeSigner, PASS } from './attest-helpers';

const P = 'a'.repeat(64) as PlanHash;
const C = 'b'.repeat(64) as CatalogHash;
const THREE_VIOLATIONS: AuditChecks = { ...PASS, axe: { ...PASS.axe, violations: 3 } };

type Fields = Readonly<Record<string, unknown>>;
/** A runtime trace bus that keeps what it is given, as `boot().trace` would. */
function bus(): { trace: unknown; audits: () => Fields[] } {
  const events: { kind: string; id: string; fields: Fields }[] = [];
  let next = 0;
  const trace = {
    start(kind: string, fields: Fields = {}): string {
      const id = `s${(next += 1)}`;
      events.push({ kind, id, fields });
      return id;
    },
    end(id: string, fields: Fields = {}): void {
      const started = events.find((e) => e.id === id);
      if (started) events.push({ kind: started.kind, id, fields });
    },
    note(kind: string, fields: Fields = {}): void {
      events.push({ kind, id: `n${(next += 1)}`, fields });
    },
  };
  // One entry per span: the fields of its start and its end joined, or the note's own.
  const audits = (): Fields[] => {
    const byId = new Map<string, Fields>();
    for (const e of events.filter((x) => x.kind === 'ss.audit')) byId.set(e.id, { ...byId.get(e.id), ...e.fields });
    return [...byId.values()];
  };
  return { trace, audits };
}

const withSpans = (deps: GateDeps, spans: Spans): GateDeps => ({ ...deps, spans }) as GateDeps; // the option the gate has to learn

describe('auditGate emits ss.audit (architecture.md §13, T-442)', () => {
  it('a live audit that passes: one span with the plan hash and no violations', async () => {
    const { keys } = await makeSigner();
    const b = bus();
    await auditGate({ planHash: P, catalogHash: C }, withSpans({ keys, liveAudit: async () => PASS }, createSpans(b.trace)));
    expect(b.audits()).toHaveLength(1);
    expect(b.audits()[0]).toMatchObject({ planHash: P, violations: 0 });
  });

  it('a live audit that fails: the span says how many violations, and the plan is refused', async () => {
    const { keys } = await makeSigner();
    const b = bus();
    const r = await auditGate({ planHash: P, catalogHash: C }, withSpans({ keys, liveAudit: async () => THREE_VIOLATIONS }, createSpans(b.trace)));
    expect(r.ok).toBe(false);
    expect(b.audits()).toHaveLength(1);
    const span = b.audits()[0];
    expect(span?.['planHash']).toBe(P);
    expect(span?.['violations'], 'a failed audit does not report zero').toBeGreaterThan(0);
  });

  it('a verified record: the gate still emits its span (the audit was answered by the signature)', async () => {
    const { keys, sign } = await makeSigner();
    const b = bus();
    let ran = 0;
    const r = await auditGate({ planHash: P, catalogHash: C, record: await sign(P, C) }, withSpans({ keys, liveAudit: async () => (ran += 1, PASS) }, createSpans(b.trace)));
    expect(r.via).toBe('signature');
    expect(ran).toBe(0);
    expect(b.audits()).toHaveLength(1);
    expect(b.audits()[0]).toMatchObject({ planHash: P, violations: 0 });
  });

  it('only a hash and a count reach the bus: nothing else is carried, whatever the checks hold', async () => {
    const { keys } = await makeSigner();
    const b = bus();
    await auditGate({ planHash: P, catalogHash: C }, withSpans({ keys, liveAudit: async () => THREE_VIOLATIONS }, createSpans(b.trace)));
    for (const span of b.audits()) expect(Object.keys(span).filter((k) => k !== 'durationMs').sort()).toEqual(['planHash', 'violations']);
  });

  it('a gate with no spans option still works (the span is optional, never a reason to refuse or to show a plan)', async () => {
    const { keys } = await makeSigner();
    expect((await auditGate({ planHash: P, catalogHash: C }, { keys, liveAudit: async () => PASS })).ok).toBe(true);
    expect((await auditGate({ planHash: P, catalogHash: C }, { keys, liveAudit: async () => THREE_VIOLATIONS })).ok).toBe(false);
  });
});
