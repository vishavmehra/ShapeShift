/**
 * Where the first shaped screen's time goes (PF-20). The hotel's start file is served with `performance.mark` calls added
 * at the seams of `startShaped`; the file on disk does not change (the same technique as `timeAudits` in page.ts). Marks
 * hold a name and a time, nothing else (R6). Call before the first goto; `problems` is empty when every seam was found.
 */
import type { Page } from '@playwright/test';

/** [text in sites/hotel/js/shaped-start.js, text it is served as]. One of each must be found, or a seam moved and the result says so. */
const SEAMS: readonly (readonly [string, string])[] = [
  ['const url = (name) => new URL(name, base).href;', 'performance.mark("pf:startShaped"); const url = (name) => new URL(name, base).href;'],
  [
    'let live = true;',
    'const __w = sandbox.warm?.bind(sandbox); if (__w) sandbox.warm = (s) => { performance.mark("pf:warmStart"); return __w(s).then(() => performance.mark("pf:warmEnd")); };'
    + ' const __ww = sandbox.whenWarm?.bind(sandbox); if (__ww) sandbox.whenWarm = () => __ww().then(() => performance.mark("pf:auditHasFrame")); let live = true;',
  ],
  ['files = { flows, spec, coreCopy, catalogSchema };', 'files = { flows, spec, coreCopy, catalogSchema }; performance.mark("pf:dataFiles");'],
  ['if (!built.ok) return refuse({ ok: false, errors: built.errors });', 'performance.mark("pf:copyTables"); if (!built.ok) return refuse({ ok: false, errors: built.errors });'],
  ['const surface = core.createDomSurface({', 'performance.mark("pf:records"); const surface = core.createDomSurface({'],
  ['const boot = core.startSite(booted, {', 'performance.mark("pf:startSite"); const boot = core.startSite(booted, {'],
  ['if (!boot.ok) return turns?.stop(), dropInputs(), refuse(boot);', 'performance.mark("pf:started"); if (!boot.ok) return turns?.stop(), dropInputs(), refuse(boot);'],
  ['await show(plan, io);', 'performance.mark("pf:showStart"); await show(plan, io); performance.mark("pf:showEnd");'],
  ['const results = await runAxe(frame);', 'performance.mark("pf:axeStart"); const results = await runAxe(frame); performance.mark("pf:axeEnd");'],
];

export async function markPhases(page: Page): Promise<{ problems: string[] }> {
  const problems: string[] = [];
  await page.route('**/js/shaped-start.js', async (route) => {
    const response = await route.fetch();
    let source = await response.text();
    for (const [needle, served] of SEAMS) {
      if (source.split(needle).length !== 2) problems.push(`shaped-start.js: "${needle.slice(0, 48)}" is not there exactly once`);
      else source = source.replace(needle, served);
    }
    return route.fulfill({ response, body: source });
  });
  return { problems };
}

/** The first time each `pf:` mark was made, ms after the page's time origin. */
export const readPhases = (page: Page): Promise<Record<string, number>> =>
  page.evaluate(() => {
    const out: Record<string, number> = {};
    for (const m of performance.getEntriesByType('mark')) if (m.name.startsWith('pf:') && !(m.name in out)) out[m.name] = m.startTime;
    return out;
  });
