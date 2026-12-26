// The searched layouts a site ships (shell/shipped-plans.ts, T-664): loaded fail-soft, content-addressed, and only for
// the catalog they were built against. Anything doubtful gives null or nothing, and the shell solves live.
import { describe, expect, it } from 'vitest';
import { catalogHashOf } from '../../src/audit/record-store';
import { planHash } from '../../src/compile/plan-hash';
import { loadShipped } from '../../src/shell/shipped-plans';
import type { ScreenPlan } from '../../src/types';
import { node, planOf } from '../compile/fixtures';

const CATALOG = { $id: 'urn:test:catalog', catalogVersion: '0.4.0' };
const plan = (text: string, over: Partial<ScreenPlan> = {}): ScreenPlan => planOf([node({ c: 'ss-heading', level: 1, text })], { step: 'dates', source: 'shipped', ...over });
const LABEL = 'C3/b2@390x844';

async function files(over: { build?: object; plans?: object; bodies?: Record<string, ScreenPlan> } = {}) {
  const catalogHash = await catalogHashOf(CATALOG);
  const a = plan('step.dates.title');
  const key = await planHash(a);
  const read: Record<string, unknown> = {
    'build.json': { v: 1, catalogHash, plans: [{ planHash: key, step: 'dates', for: [LABEL] }], ...over.build },
    'plans.json': { v: 1, catalogHash, plans: over.bodies ?? { [key]: a }, ...over.plans },
  };
  return { key, a, readJson: async (name: string): Promise<unknown> => (name in read ? read[name] : Promise.reject(new Error('404'))) };
}

describe('loadShipped', () => {
  it('serves the plan the build wrote for a niche, whole, and nothing for any other', async () => {
    const f = await files();
    const shipped = await loadShipped({ readJson: f.readJson, catalogSchema: CATALOG });
    expect(shipped?.pick('dates', LABEL)).toEqual([f.a]);
    expect(shipped?.pick('dates', 'C3/b1@390x844')).toBeUndefined();
    expect(shipped?.pick('review', LABEL)).toBeUndefined();
  });

  it('is null when a file is missing or unreadable (the 404 is the answer: the shell solves live)', async () => {
    expect(await loadShipped({ readJson: () => Promise.reject(new Error('404')), catalogSchema: CATALOG })).toBeNull();
    expect(await loadShipped({ readJson: async () => 'not json shaped', catalogSchema: CATALOG })).toBeNull();
  });

  it('is null for files built against another catalog (a changed catalog invalidates every shipped layout)', async () => {
    const f = await files({ build: { catalogHash: 'a'.repeat(64) } });
    expect(await loadShipped({ readJson: f.readJson, catalogSchema: CATALOG })).toBeNull();
    const g = await files();
    expect(await loadShipped({ readJson: g.readJson, catalogSchema: { ...CATALOG, catalogVersion: '0.5.0' } })).toBeNull();
  });

  it('never serves a body that does not hash to its key (content addressing)', async () => {
    const f = await files();
    const forged = plan('step.nights.title');
    const bad = await files({ bodies: { [f.key]: forged } });
    expect(await loadShipped({ readJson: bad.readJson, catalogSchema: CATALOG })).toBeNull();
  });

  it('a layout whose body is missing is not served, though the build lists it', async () => {
    const f = await files();
    const other = await files({ bodies: { [f.key]: f.a }, build: { plans: [{ planHash: f.key, step: 'dates', for: [LABEL] }, { planHash: 'f'.repeat(64), step: 'nights', for: [LABEL] }] } });
    const shipped = await loadShipped({ readJson: other.readJson, catalogSchema: CATALOG });
    expect(shipped?.pick('dates', LABEL)).toHaveLength(1);
    expect(shipped?.pick('nights', LABEL)).toBeUndefined();
  });
});

describe('elites (the next-best layout rung, T-236)', () => {
  async function twoBins() {
    const catalogHash = await catalogHashOf(CATALOG);
    const a = plan('step.dates.title');
    const b = plan('step.nights.title');
    const [ka, kb] = [await planHash(a), await planHash(b)];
    const read: Record<string, unknown> = {
      'build.json': { v: 1, catalogHash, plans: [{ planHash: ka, step: 'dates', for: [LABEL] }, { planHash: kb, step: 'dates', for: ['C3/b3@390x844', 'C4/b2@390x844'] }] },
      'plans.json': { v: 1, catalogHash, plans: { [ka]: a, [kb]: b } },
    };
    return { a, b, ka, kb, readJson: async (name: string): Promise<unknown> => (name in read ? read[name] : Promise.reject(new Error('404'))) };
  }

  it('offers the other bin of the same class with its bodies, and not the layout that was refused', async () => {
    const f = await twoBins();
    const shipped = await loadShipped({ readJson: f.readJson, catalogSchema: CATALOG });
    expect(shipped?.elites('dates', LABEL, [f.ka])).toEqual([[f.b]]);
    expect(shipped?.elites('dates', LABEL, [f.ka, f.kb])).toEqual([]);
  });

  it('marks every page it serves as shipped, though the build wrote the body as solved live ("Why this screen" and the ss.screen span read it)', async () => {
    const live = plan('step.dates.title', { source: 'live' });
    const f = await files({ bodies: { [await planHash(live)]: live } });
    const shipped = await loadShipped({ readJson: f.readJson, catalogSchema: CATALOG });
    expect(shipped?.pick('dates', LABEL)?.map((p) => p.source)).toEqual(['shipped']);
    const two = await twoBins();
    const elites = (await loadShipped({ readJson: two.readJson, catalogSchema: CATALOG }))?.elites('dates', LABEL, [two.ka]);
    expect(elites?.flat().map((p) => p.source)).toEqual(['shipped']);
  });

  it('gives nothing for a label that is not a niche or a step with one layout', async () => {
    const f = await twoBins();
    const shipped = await loadShipped({ readJson: f.readJson, catalogSchema: CATALOG });
    expect(shipped?.elites('dates', 'not a label', [])).toEqual([]);
    expect(shipped?.elites('review', LABEL, [])).toEqual([]);
  });
});
