import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { run } from '../src/cli';
import { captureIo, cleanTempSites, tempSite } from './helpers';

vi.setConfig({ testTimeout: 60_000 });
afterAll(cleanTempSites);

type Step = Record<string, unknown> & { id: string; kind: string };
interface Graph {
  steps: Step[];
  [k: string]: unknown;
}

/** The hotel's inputs in a temp folder, its flow edited by `edit`. */
function siteWith(edit: (g: Graph) => void, editContracts?: (text: string) => string): string {
  const dir = tempSite();
  const path = join(dir, 'shapeshift-flows.json');
  const graph = JSON.parse(readFileSync(path, 'utf8')) as Graph;
  edit(graph);
  writeFileSync(path, JSON.stringify(graph));
  if (editContracts) {
    const c = join(dir, 'backend', 'contracts.js');
    writeFileSync(c, editContracts(readFileSync(c, 'utf8')));
  }
  return dir;
}

async function lint(dir: string, ...flags: string[]): Promise<{ code: number; out: string; err: string }> {
  const io = captureIo();
  const code = await run(['lint', dir, ...flags], {}, io, process.cwd());
  return { code, out: io.outText(), err: io.errText() };
}

const step = (g: Graph, id: string): Step => g.steps.find((s) => s.id === id) as Step;

describe('lint: the real hotel flow', () => {
  it('passes, and says what it checked', async () => {
    const r = await lint(tempSite());
    expect(r).toMatchObject({ code: 0 });
    expect(r.out).toContain('book_room: 13 step(s), no violations');
  });

  it('--json is machine-readable', async () => {
    const r = await lint(tempSite(), '--json');
    expect(JSON.parse(r.out)).toEqual({ ok: true, flow: 'book_room', steps: 13, violations: [], againstActions: true, reviewChecked: true });
  });
});

describe('lint catches the five planted faults (testing.md 13C), exit 2, each named by rule', () => {
  it('1. missing review: the irreversible step has no review before it', async () => {
    const dir = siteWith((g) => {
      g.steps = g.steps.filter((s) => s.id !== 'review');
      step(g, 'guest_details')['next'] = 'commit';
    });
    const r = await lint(dir);
    expect(r.code).toBe(2);
    expect(r.out).toContain('review-before-irreversible');
  });

  it('2. missing reconcile: the irreversible step names no read to find its outcome', async () => {
    const dir = siteWith((g) => delete step(g, 'commit')['reconcile_with']);
    const r = await lint(dir);
    expect(r.code).toBe(2);
    expect(r.out).toMatch(/schema: .*reconcile_with/);
  });

  it('2b. a reconcile read that is the action itself is refused', async () => {
    const r = await lint(siteWith((g) => (step(g, 'commit')['reconcile_with'] = 'book_room')));
    expect(r.code).toBe(2);
    expect(r.out).toContain('reconcile:');
  });

  it('3. unreachable irreversible step', async () => {
    const dir = siteWith((g) => (step(g, 'review')['next'] = 'result'));
    const r = await lint(dir);
    expect(r.code).toBe(2);
    expect(r.out).toContain('reachable: step commit is unreachable');
  });

  it('4. type mismatch: a read step on a write action', async () => {
    const dir = siteWith((g) => (step(g, 'policies')['action'] = 'hold_room'));
    const r = await lint(dir);
    expect(r.code).toBe(2);
    expect(r.out).toContain('effect: policies: hold_room is write, expected read');
  });

  it('5. a price missing from reviewDetails: the review would hide a fee', async () => {
    const dir = siteWith(
      () => undefined,
      (text) => text.replace('"cleaningFee", "total"', '"total"'),
    );
    const r = await lint(dir);
    expect(r.code).toBe(2);
    expect(r.out).toContain('review-prices: review: reviewDetails of book_room does not list the price field cleaningFee');
  });

  it('the fifth fault really is in the file: without the edit the same site passes', async () => {
    expect((await lint(siteWith(() => undefined))).code).toBe(0);
  });
});

describe('lint: other proofs core already has, reached from the shell', () => {
  it('a collected field that is no input of its action (I2) and a vault field no action reads', async () => {
    const r = await lint(siteWith((g) => ((step(g, 'dates')['fields'] as { arg: string }[])[0] as { arg: string }).arg = 'notAnInput'));
    expect(r.code).toBe(2);
    expect(r.out).toContain('I2: dates: search_rooms has no input notAnInput');
    const v = await lint(siteWith((g) => ((step(g, 'guest_details')['fields'] as { name: string }[])[0] as { name: string }).name = 'guestNick'));
    expect(v.out).toContain('privacy:');
  });

  it('a loop and a bad schema are reported, and the checks against actions say they did not run', async () => {
    const r = await lint(siteWith((g) => (step(g, 'policies')['next'] = 'search')));
    expect(r.code).toBe(2);
    expect(r.out).toContain('the steps form a loop');
    expect(r.out).toContain('run once the graph itself passes');
    const bad = await lint(siteWith((g) => ((g['version'] as unknown) = 7)));
    expect(bad.code).toBe(2);
  });

  it('a missing flow file or site folder is a setup error (1), not a violation', async () => {
    const dir = tempSite();
    writeFileSync(join(dir, 'shapeshift-flows.json'), '{ not json');
    expect((await lint(dir)).code).toBe(1);
    expect((await lint(join(dir, 'nowhere'))).code).toBe(1);
  });

  it('--json carries the violations', async () => {
    const r = await lint(siteWith((g) => (step(g, 'policies')['action'] = 'hold_room')), '--json');
    expect(r.code).toBe(2);
    const parsed = JSON.parse(r.out) as { ok: boolean; violations: { rule: string; detail: string }[] };
    expect(parsed.ok).toBe(false);
    expect(parsed.violations.map((v) => v.rule)).toContain('effect');
  });
});
