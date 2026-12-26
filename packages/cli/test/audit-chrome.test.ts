import { appendFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { checksPass } from '../../core/src/audit/checks';
import { UNDO_LABEL_KEY } from '../../core/src/shell/chrome';
import { auditInBrowser } from '../src/audit-browser';
import { chromeSource, stateAt } from '../src/audit-chrome';
import { buildSite } from '../src/build';
import type { AuditJob, BuildOutcome, BuildSet } from '../src/build';
import { loadSite } from '../src/site-files';
import type { SiteInputs } from '../src/site-files';
import { HOTEL, cleanTempSites, tempSite } from './helpers';

// F01: the shell's chrome (progress, Undo, Help) sits outside the plan hash, so the build-time audit must draw and audit it.
vi.setConfig({ testTimeout: 240_000, hookTimeout: 240_000 });

let site: SiteInputs;
let built: Extract<BuildOutcome, { ok: true }>;
beforeAll(async () => {
  site = await loadSite(HOTEL);
  const outcome = await buildSite(site);
  if (!outcome.ok) throw new Error('hotel must build');
  built = outcome;
});
afterAll(cleanTempSites);

const VIEW = { width: 390 };
const only = (set: BuildSet): BuildSet['plans'][number] => {
  const [entry] = set.plans;
  if (entry === undefined) throw new Error('no plan');
  return entry;
};
const jobAt = (step: string, mode: AuditJob['mode']): AuditJob => {
  const found = built.jobs.find((j) => j.plan.step === step && j.mode === mode && j.viewport.width === VIEW.width);
  if (found === undefined) throw new Error(`no ${mode} job for ${step}`);
  return found;
};

describe('the chrome an audit job gets', () => {
  it('is core\'s own: Help always, progress outside lean, Undo wherever the flow can offer it (also before its write, after Change) but never on a result', () => {
    const chromeOf = chromeSource(site);
    const at = (step: string, mode: AuditJob['mode']) => chromeOf(jobAt(step, mode));
    expect(at('dates', 'lean')).toMatchObject({ help: true, undo: { label: UNDO_LABEL_KEY, action: 'release_hold' } });
    expect(at('dates', 'lean').progress).toBeUndefined(); // lean has no count
    expect(at('dates', 'large-simple')).toMatchObject({ help: true, progress: { n: 1 }, undo: { action: 'release_hold' } });
    for (const step of ['guest_details', 'review'] as const) {
      expect(at(step, 'large-simple')).toMatchObject({ help: true, undo: { label: UNDO_LABEL_KEY, action: 'release_hold' } });
    }
    expect(at('result', 'large-simple').undo).toBeUndefined(); // the booking has started: nothing to release
  });

  it('the audit state holds every undoable write as done and every other step behind the visitor, on the chain or off it', () => {
    const graph = [
      { id: 'a', kind: 'info', next: 'w' },
      { id: 'w', kind: 'write', action: 'hold', undo: 'release', next: 'b' },
      { id: 'b', kind: 'info', next: 'z' },
      { id: 'z', kind: 'result' },
      { id: 'side', kind: 'info', next: 'z' },
    ];
    const g = { version: 1, steps: graph } as never;
    for (const step of ['a', 'b', 'side', 'unknown']) {
      expect(Object.keys(stateAt(g, step).receipts)).toEqual(['hold']);
      expect(stateAt(g, step).trail).toEqual(['a', 'w', 'b', 'z', 'side'].filter((id) => id !== step));
    }
    expect(stateAt({ version: 1, steps: [{ id: 'a', kind: 'info', next: 'z' }, { id: 'z', kind: 'result' }] } as never, 'a').receipts).toEqual({});
  });
});

describe('a chrome-only violation fails the audit', () => {
  it('the same plan passes without the chrome and fails with it, naming the rule', async () => {
    // A site stylesheet that makes only the Help footer unreadable: the plan itself is untouched.
    const dir = tempSite();
    appendFileSync(join(dir, 'css', 'site.css'), '\nss-help, ss-help * { color: #dddddd !important; background-color: #ffffff !important; }\n');
    const own = await loadSite(dir);
    const job = jobAt('dates', 'lean');
    const set: BuildSet = { ...built.set, plans: built.set.plans.filter((p) => p.planHash === job.planHash) };
    const bare = await auditInBrowser({ siteDir: dir, site: own, set, jobs: [job], chrome: false });
    expect(checksPass(only(bare.set).checks)).toBe(true);
    expect(only(bare.set).audit).toEqual({ rules: [] });
    const full = await auditInBrowser({ siteDir: dir, site: own, set, jobs: [job] });
    const entry = only(full.set);
    expect(checksPass(entry.checks)).toBe(false);
    expect(entry.checks.axe.violations).toBeGreaterThan(0);
    expect(entry.audit?.rules).toContain('color-contrast');
  });
});
