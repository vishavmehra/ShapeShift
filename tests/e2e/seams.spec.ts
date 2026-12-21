/**
 * seams (1 of 3): what SHAPESHIFT relies on in the reference runtime, checked in a real browser
 * against the real runtime at the pinned commit (59efd72, sites/hotel/runtime, unchanged) and the
 * real hotel actions. The test page (tests/seams/page.mjs) boots the runtime the way the hotel's
 * assistant does and attaches the real core ports. The model is stubbed at /llm/v1.
 *
 * This file: (a) boot() and the registry, (e) setActionWindowPrompt, (f) the turn lock, (g) the
 * Trusted Types policy name, (i) sly_data. Confirmation is in seams-confirm.spec.ts, consent in seams-consent.spec.ts.
 * Each test names the `// VERIFY IN RUNTIME` marker in packages/core/src it settles.
 */
import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import { countDialogOpens } from '../support/assistant';
import { HOLD_ARGS, holdAndBook, openSeams, SEAMS_PATH, slowModel } from '../support/seams';

const RESERVED = ['http_headers', 'backend_token'];
const SITE_ACTIONS = {
  search_rooms: 'read',
  get_room_details: 'read',
  get_policies: 'read',
  quote_stay: 'read',
  hold_room: 'write',
  release_hold: 'write',
  extend_hold: 'write',
  book_room: 'irreversible',
  find_booking: 'read',
};
const NO_ARGS = { type: 'object', properties: {}, additionalProperties: false };

test.describe('(a) boot() and the action registry', () => {
  test('boot() resolves {engine, trace, actions}; the ports find every seam they call', async ({ page }) => {
    const errors = await openSeams(page);
    const shape = await page.evaluate(() => {
      const { booted, engine, core } = window.__seams;
      const nsweb = (window as unknown as { __nsweb: { engine: unknown; trace: unknown } }).__nsweb;
      return {
        keys: Object.keys(booted).sort(),
        register: typeof booted.actions.register,
        refresh: typeof booted.actions.refreshHostForms,
        sameAsNsweb: nsweb.engine === booted.engine && nsweb.trace === booted.trace,
        missing: core.missingSeams(engine),
        confirm: typeof engine.onActionConfirm,
        askVisitor: typeof (engine as unknown as { askVisitor: unknown }).askVisitor,
        history: Array.isArray(engine.history),
        top: engine.top !== null && typeof engine.top.base === 'string' && engine.top.network.name.length > 0,
      };
    });
    expect(shape).toEqual({
      keys: ['actions', 'engine', 'trace'],
      register: 'function',
      refresh: 'function',
      sameAsNsweb: true,
      missing: [],
      confirm: 'function',
      askVisitor: 'function',
      history: true,
      top: true,
    });
    expect(errors).toEqual([]);
  });

  test('the registry holds the hotel actions with their refs, effects and declared sly_data', async ({ page }) => {
    await openSeams(page);
    const { base, network, entries } = await page.evaluate(() => {
      const { engine } = window.__seams;
      return {
        base: engine.top?.base ?? '',
        network: engine.top?.network.name ?? '',
        entries: [...engine.actions.entries.values()].map((e) => ({
          name: e.name, ref: e.ref, effect: e.effect, reads: e.slyData.reads, writes: e.slyData.writes, run: typeof e.execute,
        })),
      };
    });
    expect(Object.fromEntries(entries.map((e) => [e.name, e.effect]))).toEqual(SITE_ACTIONS);
    for (const e of entries) {
      expect(e.ref, e.name).toBe(`${base.replace(/\/$/, '')}/${encodeURIComponent(network)}#${e.name}`);
      expect(e.run, e.name).toBe('function');
      // privacy.md PQ-4: no site action may read the two keys the runtime forwards to other origins.
      for (const key of RESERVED) expect([...e.reads, ...e.writes], e.name).not.toContain(key);
    }
    expect(entries.find((e) => e.name === 'book_room')?.reads).toEqual(expect.arrayContaining(['guestName', 'guestEmail']));
  });

  test('prepare() gives [{entry, args}]; execute() gives receipts: succeeded, then unknown and not_started', async ({ page }) => {
    await openSeams(page);
    const seen = await page.evaluate(async (noArgs) => {
      const { booted, engine } = window.__seams;
      const ref = (name: string): string => [...engine.actions.entries.values()].find((e) => e.name === name)?.ref ?? '';
      const plan = (name: string): ReturnType<typeof engine.actions.prepare> =>
        engine.actions.prepare({ kind: 'action', action: ref(name), arguments: {} });
      const probe = booted.actions.register({
        name: 'probe_throws', description: 'Test probe: always fails.', effect: 'read', inputSchema: noArgs,
        execute: () => { throw new Error('boom'); },
      });
      const yes = async (): Promise<boolean> => true;
      const [policies = []] = [plan('get_policies')];
      const ok = await engine.actions.execute(policies, yes, 'seam-a-ok');
      const failing = engine.actions.prepare({ kind: 'action', action: probe, arguments: {} });
      const failed = await engine.actions.execute([...failing, ...policies], yes, 'seam-a-fail');
      return {
        planKeys: Object.keys(policies[0] ?? {}).sort(),
        planName: policies[0]?.entry.name,
        availability: engine.actions.entries.get(probe)?.availability,
        ok: ok?.map((r) => r.status),
        failed: failed?.map((r) => r.status),
      };
    }, NO_ARGS);
    expect(seen.planKeys).toEqual(['args', 'entry']);
    expect(seen.planName).toBe('get_policies');
    expect(seen.availability).toBe('local-only'); // the default when a site does not say
    expect(seen.ok).toEqual(['succeeded']);
    expect(seen.failed).toEqual(['unknown', 'not_started']); // after a failure the rest never starts (R3: no retry)
  });

  test('the trace bus: start() gives an id, end() adds durationMs, note() records', async ({ page }) => {
    await openSeams(page);
    const seen = await page.evaluate(() => {
      const { trace } = window.__seams.booted;
      const before = trace.events.length;
      const id = trace.start('seam.probe', { step: 'a' });
      trace.end(id, {});
      trace.note('seam.note', {});
      return { id: typeof id, added: trace.events.length - before, endMs: typeof trace.events.at(-2)?.durationMs };
    });
    expect(seen).toEqual({ id: 'string', added: 3, endMs: 'number' });
  });
});

test('(e) setActionWindowPrompt is exported by runtime/action-transport.js, not by index.js', async ({ page }) => {
  await openSeams(page);
  const { runtimeExports, transportTypes } = await page.evaluate(() => window.__seams);
  expect(transportTypes['setActionWindowPrompt']).toBe('function');
  expect(runtimeExports).not.toContain('setActionWindowPrompt');
  expect(runtimeExports).toContain('boot');
});

test.describe('(f) the turn lock', () => {
  test('the runtime has none: two streamTurn calls run at once; our turn port runs them one at a time', async ({ page }) => {
    await openSeams(page);
    const model = await slowModel(page, 700);
    const run = (text: string): Promise<{ types: string[]; steer: string; result: boolean }> =>
      page.evaluate(async (t) => {
        const stream = window.__seams.engine.streamTurn(t);
        const types: string[] = [];
        let result = false;
        for await (const event of stream) {
          types.push(event.type);
          result = event.type === 'turn.completed' && event.result !== undefined;
        }
        return { types, steer: typeof stream.steer, result };
      }, text);
    const both = await Promise.all([run('first'), run('second')]);
    for (const turn of both) {
      expect(turn.types.at(-1)).toBe('turn.completed'); // a turn ends with this event, which carries the result
      expect(turn).toMatchObject({ steer: 'function', result: true });
      expect(turn.types).toContain('agent.output.delta');
    }
    expect(model.maxOpen(), 'the runtime let both turns reach the model together').toBe(2);

    model.reset();
    const outcomes = await page.evaluate(() => {
      window.__seams.attach();
      const { turn } = window.__seams.ports;
      return Promise.all([turn.run('first'), turn.run('second')]);
    });
    expect(outcomes.map((o) => o.status)).toEqual(['completed', 'completed']);
    expect(model.calls()).toBe(2);
    expect(model.maxOpen(), 'with our lock the second turn waits for the first').toBe(1);
  });
});

/** The Content-Security-Policy the hotel ships for its pages (sites/hotel/_headers, rule /index*). */
function hotelCsp(): string {
  const file = readFileSync(new URL('../../sites/hotel/_headers', import.meta.url), 'utf8');
  const csp = /^\/index\*\s*\r?\n\s*Content-Security-Policy:\s*(.+)$/m.exec(file)?.[1]?.trim();
  if (!csp) throw new Error('sites/hotel/_headers has no Content-Security-Policy for /index*');
  return csp;
}

test.describe('(g) Trusted Types', () => {
  const watch = async (page: import('@playwright/test').Page, csp: string): Promise<void> => {
    await page.route(`**${SEAMS_PATH}`, async (route) => {
      const response = await route.fetch();
      await route.fulfill({ response, headers: { ...response.headers(), 'content-security-policy': csp } });
    });
    await page.addInitScript(() => {
      const w = window as unknown as { __violations: string[]; __policies: string[]; trustedTypes?: { createPolicy(n: string, r: object): unknown } };
      w.__violations = [];
      w.__policies = [];
      document.addEventListener('securitypolicyviolation', (e) => w.__violations.push(e.violatedDirective));
      const factory = w.trustedTypes;
      if (!factory) return;
      const create = factory.createPolicy.bind(factory);
      factory.createPolicy = (name, rules) => {
        try {
          const made = create(name, rules);
          w.__policies.push(`${name}:ok`);
          return made;
        } catch (error) {
          w.__policies.push(`${name}:blocked`);
          throw error;
        }
      };
    });
  };
  const report = (page: import('@playwright/test').Page) =>
    page.evaluate(() => {
      const w = window as unknown as { __violations: string[]; __policies: string[]; trustedTypes?: unknown };
      return { violations: w.__violations, policies: w.__policies, supported: w.trustedTypes !== undefined };
    });

  test('under the hotel\'s own CSP the only policy is agentify-website, and boot, dialogs and the ports raise no violation', async ({ page }) => {
    const csp = hotelCsp();
    expect(csp).toContain("require-trusted-types-for 'script'");
    expect(csp).toContain('trusted-types agentify-website');
    await watch(page, csp);
    await countDialogOpens(page);
    const errors = await openSeams(page);
    test.skip(!(await report(page)).supported, 'this engine has no window.trustedTypes, so the CSP is not enforced here');
    await page.evaluate(() => window.__seams.attach());
    const run = page.evaluate((args) => window.__seams.ports.runDirect('hold_room', args), HOLD_ARGS);
    await page.getByRole('dialog', { name: 'Hold this room?' }).getByRole('button', { name: 'Not now', exact: true }).click();
    expect((await run).receipt.status).toBe('cancelled');
    expect(await report(page)).toEqual({ violations: [], policies: ['agentify-website:ok'], supported: true });
    expect(errors).toEqual([]);
  });

  test('control: a CSP that names another policy blocks agentify-website and is reported', async ({ page }) => {
    await watch(page, hotelCsp().replace('trusted-types agentify-website', 'trusted-types some-other-name'));
    await page.goto(SEAMS_PATH);
    test.skip(!(await report(page)).supported, 'this engine has no window.trustedTypes, so the CSP is not enforced here');
    await expect.poll(async () => (await report(page)).policies).toContain('agentify-website:blocked');
    expect((await report(page)).violations).toContain('trusted-types');
  });
});

test.describe('(i) sly_data', () => {
  test('an action gets only the keys it declares; the two reserved keys never reach a site action', async ({ page }) => {
    await countDialogOpens(page);
    await openSeams(page);
    const vault = await page.evaluate((reserved) => {
      const { vault, engine, attach } = window.__seams;
      const set = [vault.set('guestName', 'Asha Verma'), vault.set('guestEmail', 'asha@example.com')].map((r) => r.ok);
      const refused = reserved.map((key) => vault.set(key, 'secret').reason);
      // The engine holds the two reserved keys, as a host could have put them there.
      engine.keepSlyData({ http_headers: { 'https://mcp.example/': { Authorization: 'Bearer x' } }, backend_token: 'tok', mood: 'calm' });
      attach();
      return { set, refused };
    }, RESERVED);
    expect(vault).toEqual({ set: [true, true], refused: ['reserved', 'reserved'] });

    const { held, booked } = await holdAndBook(page);
    expect(held.receipt.status).toBe('succeeded');
    expect(booked.receipt.status).toBe('succeeded');
    const log = await page.evaluate(() => window.__seams.log);
    const slyKeys = Object.fromEntries(log.flatMap((e) => (e.type === 'execute' ? [[e.action, e.slyKeys]] : [])));
    expect(slyKeys).toEqual({ hold_room: [], book_room: ['guestEmail', 'guestName'] });
  });

  test('control: an action that declares the reserved keys DOES receive them, so the rule must be checked', async ({ page }) => {
    await openSeams(page);
    const keys = await page.evaluate(async (noArgs) => {
      const { booted, engine, attach } = window.__seams;
      engine.keepSlyData({ http_headers: { 'https://mcp.example/': { Authorization: 'Bearer x' } }, backend_token: 'tok', mood: 'calm' });
      booted.actions.register({
        name: 'probe_reads', description: 'Test probe: reports the sly_data keys it received.', effect: 'read', inputSchema: noArgs,
        slyData: { reads: ['http_headers', 'backend_token', 'mood'], writes: [] },
        execute: (_args: unknown, ctx: { slyData: object }) => ({ keys: Object.keys(ctx.slyData).sort() }),
      });
      attach();
      return (await window.__seams.ports.runDirect('probe_reads', {})).receipt.output?.['keys'];
    }, NO_ARGS);
    expect(keys).toEqual(['backend_token', 'http_headers', 'mood']);
  });
});
