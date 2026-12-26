import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { run } from '../src/cli';
import { unifiedDiff } from '../src/flow-diff';
import { inferFlow } from '../src/infer';
import { loadInferInputs } from '../src/infer-input';
import { lintFlows } from '../src/lint';
import { loadContracts } from '../src/site-files';
import { HOTEL, TAXI, captureIo, cleanTempSites, tempSite, tempTaxi } from './helpers';

vi.setConfig({ testTimeout: 60_000 });
afterAll(cleanTempSites);

const kinds = (graph: { steps: readonly { id: string; kind: string }[] }): string[] => graph.steps.map((s) => `${s.id}:${s.kind}`);
const draftOf = async (site: string): Promise<Extract<ReturnType<typeof inferFlow>, { ok: true }>> => {
  const r = inferFlow((await loadInferInputs(site)).contracts);
  if (!r.ok) throw new Error(JSON.stringify(r.problem));
  return r;
};

describe('infer: the hotel draft', () => {
  it('has the shape of the hand-written flow: collect, search, choose, hold, quote, vault, review, commit, result', async () => {
    const { graph } = await draftOf(HOTEL);
    expect(graph.flow).toBe('book_room');
    expect(kinds(graph)).toEqual([
      'get_policies:read',
      'ask_checkIn:collect',
      'ask_nights:collect',
      'ask_guests:collect',
      'search_rooms:read',
      'choose_room:choose',
      'get_room_details:info',
      'hold_room:write',
      'quote_stay:read',
      'ask_details:collect',
      'review:review',
      'commit:irreversible',
      'result:result',
    ]);
    const by = (id: string): Record<string, unknown> => graph.steps.find((s) => s.id === id) as unknown as Record<string, unknown>;
    expect(by('choose_room')).toMatchObject({ options_from: 'search_rooms.rooms', field: 'room' });
    expect(by('hold_room')).toMatchObject({ undo: 'release_hold', extend: 'extend_hold' });
    expect(by('commit')).toMatchObject({ action: 'book_room', reconcile_with: 'find_booking' });
    expect(by('review')).toMatchObject({ for: 'book_room' });
    expect(by('ask_details')).toMatchObject({ fields: [{ name: 'guestName', vault: true, autocomplete: 'name' }, { name: 'guestEmail', vault: true, autocomplete: 'email' }] });
    expect(graph.suggestable).toEqual(['review', 'choose_room']);
  });

  it('passes core load and every lint rule against the real contracts and review basis', async () => {
    const { graph } = await draftOf(HOTEL);
    const out = lintFlows(graph, await loadContracts(HOTEL));
    expect(out.findings).toEqual([]);
    expect(out.reviewChecked).toBe(true);
  });

  it('is deterministic', async () => {
    expect(JSON.stringify((await draftOf(HOTEL)).graph)).toBe(JSON.stringify((await draftOf(HOTEL)).graph));
  });
});

describe('infer: the taxi (a second site, no flow and no shaped-basis.js yet)', () => {
  it('drafts two choices from one list, its own quote and a vault step, and says what it left out', async () => {
    const { graph, notes } = await draftOf(TAXI);
    expect(kinds(graph)).toEqual([
      'get_service_info:read',
      'choose_pickup:choose',
      'choose_dropoff:choose',
      'ask_pickupDate:collect',
      'ask_pickupTime:collect',
      'ask_passengers:collect',
      'get_ride_quote:read',
      'ask_details:collect',
      'review:review',
      'commit:irreversible',
      'result:result',
    ]);
    expect(graph.steps.find((s) => s.id === 'commit')).toMatchObject({ action: 'book_ride', reconcile_with: 'get_booking' });
    expect(graph.steps.find((s) => s.id === 'ask_details')).toMatchObject({ fields: [{ autocomplete: 'name' }, { autocomplete: 'tel' }] });
    expect(notes).toEqual([
      { kind: 'other-irreversible', action: 'cancel_booking' },
      { kind: 'optional', action: 'book_ride', arg: 'stepFree' },
    ]);
  });

  it('written with --write, the draft passes `lint` (the review rule says it was not checked)', async () => {
    const dir = tempTaxi();
    const io = captureIo();
    expect(await run(['infer', dir, '--write'], {}, io, process.cwd())).toBe(0);
    const lint = captureIo();
    expect(await run(['lint', dir], {}, lint, process.cwd())).toBe(0);
    expect(lint.outText()).toContain('no violations');
    expect(lint.outText()).toContain('review-prices rule was not checked');
  });
});

describe('infer: refusals', () => {
  const contract = (effect: string, extra: object = {}): object => ({ effect, inputSchema: { type: 'object', properties: {}, required: [] }, outputSchema: { type: 'object', properties: { found: { type: 'boolean' } }, required: ['found'] }, ...extra });
  const asContracts = (raw: Record<string, object>): Parameters<typeof inferFlow>[0] =>
    Object.entries(raw).map(([name, c]) => ({ name, description: name, ...(c as object) })) as unknown as Parameters<typeof inferFlow>[0];

  it('an action without an output or input schema is named, nothing is drafted', () => {
    const r = inferFlow(asContracts({ a: { effect: 'read', inputSchema: { type: 'object' } }, b: contract('irreversible') }));
    expect(r).toEqual({ ok: false, problem: { kind: 'missing-schema', actions: ['a'] } });
  });

  it('no irreversible action means no flow', () => {
    expect(inferFlow(asContracts({ a: contract('read') }))).toEqual({ ok: false, problem: { kind: 'no-irreversible' } });
  });

  it('an irreversible action with no reconcile read is refused (R3: an unknown outcome is read, never retried)', () => {
    const r = inferFlow(asContracts({ pay: contract('irreversible'), look: { effect: 'read', inputSchema: { type: 'object', properties: {} }, outputSchema: { type: 'object', properties: { n: { type: 'number' } } } } }));
    expect(r).toEqual({ ok: false, problem: { kind: 'no-reconcile', action: 'pay' } });
  });

  it('a manifest tool with no contract, and a manifest that points at no module, exit 1', async () => {
    const dir = tempSite();
    const manifest = JSON.parse(readFileSync(join(dir, 'agent-manifest.json'), 'utf8')) as { actions: { agentTools: string[]; module: string } };
    writeFileSync(join(dir, 'agent-manifest.json'), JSON.stringify({ ...manifest, actions: { ...manifest.actions, agentTools: [...manifest.actions.agentTools, 'ghost'] } }));
    const io = captureIo();
    expect(await run(['infer', dir], {}, io, process.cwd())).toBe(1);
    expect(io.errText()).toContain('ghost');
    writeFileSync(join(dir, 'agent-manifest.json'), JSON.stringify({ ...manifest, actions: { ...manifest.actions, module: './nope.js' } }));
    const io2 = captureIo();
    expect(await run(['infer', dir], {}, io2, process.cwd())).toBe(1);
    expect(io2.errText()).toContain('nope.js');
  });
});

describe('infer command: a diff to review, and nothing written without --write', () => {
  it('prints a unified diff against the existing file and leaves it byte-identical', async () => {
    const dir = tempSite();
    const before = readFileSync(join(dir, 'shapeshift-flows.json'), 'utf8');
    const io = captureIo();
    expect(await run(['infer', dir], {}, io, process.cwd())).toBe(0);
    const out = io.outText();
    expect(out).toContain('--- shapeshift-flows.json');
    expect(out).toContain('+++ shapeshift-flows.json (draft)');
    expect(out).toMatch(/^\+.*"get_policies"/m);
    expect(out).toContain('Nothing is written without --write');
    expect(readFileSync(join(dir, 'shapeshift-flows.json'), 'utf8')).toBe(before);
  });

  it('lists the copy keys the draft needs that the site does not define', async () => {
    const io = captureIo();
    await run(['infer', tempSite()], {}, io, process.cwd());
    expect(io.outText()).toMatch(/copy keys to add .*step\.ask_checkIn\.title/);
  });

  it('--write replaces the file with the draft; a second run says it matches', async () => {
    const dir = tempSite();
    expect(await run(['infer', dir, '--write'], {}, captureIo(), process.cwd())).toBe(0);
    const written = JSON.parse(readFileSync(join(dir, 'shapeshift-flows.json'), 'utf8')) as { steps: { id: string }[] };
    expect(written.steps.map((s) => s.id)).toContain('ask_checkIn');
    const again = captureIo();
    expect(await run(['infer', dir], {}, again, process.cwd())).toBe(0);
    expect(again.outText()).toContain('already matches the draft');
  });

  it('a site with no flow file yet: the whole draft is new, still nothing written', async () => {
    const dir = tempTaxi();
    const io = captureIo();
    expect(await run(['infer', dir], {}, io, process.cwd())).toBe(0);
    expect(io.outText()).toContain('does not exist yet');
    expect(existsSync(join(dir, 'shapeshift-flows.json'))).toBe(false);
  });
});

describe('unifiedDiff', () => {
  it('shows only changed lines with context, hunks split by @@, and nothing for equal texts', () => {
    const a = Array.from({ length: 20 }, (_, i) => `line ${i}`).join('\n');
    const b = a.replace('line 2\n', 'line two\n').replace('line 17\n', 'line 17\nextra\n');
    const d = unifiedDiff(a, b);
    expect(d).toContain('-line 2');
    expect(d).toContain('+line two');
    expect(d).toContain('+extra');
    expect(d).toContain('@@');
    expect(d).not.toContain(' line 10');
    expect(unifiedDiff(a, a)).toEqual([]);
    expect(unifiedDiff('', 'x\ny')).toEqual(['+x', '+y']);
  });
});

