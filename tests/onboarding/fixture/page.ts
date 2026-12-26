/**
 * The fixture page's glue (never shipped): the real control surface over a stand-in for the shaped page. The
 * "shaped page" is one catalog screen drawn with the real tokens (applyLook), so Show original, Forget me and
 * focus can be checked end to end. Query parameters pick a variant:
 *   ?shapeshift=off      the kill switch
 *   ?store=memory        a kiosk page: memory-only from the start
 *   ?store=unavailable   a browser with no IndexedDB / WebCrypto
 *   ?kiosk=1             shared-computer mode, with a clock the test turns by hand (ssTest.kioskAdvance)
 *   ?why=off             a site with no screen to describe (the Steward): no "Why this screen" button
 * window.ssTest is the test's handle (state, axe, what is left in storage).
 */
import axe from 'axe-core';
import { registerCatalog } from '../../../packages/core/src/catalog/register';
import { DATE_DEFAULT_WINDOW_DAYS } from '../../../packages/core/src/config/thresholds';
import { useCalibrateClock } from '../../../packages/core/src/catalog/ss-calibrate';
import { localeOf } from '../../../packages/core/src/controller/language';
import { createWiper } from '../../../packages/core/src/controller/wipe';
import type { KioskTimers } from '../../../packages/core/src/controller/kiosk';
import type { ShapedSite } from '../../../packages/core/src/controller/types';
import { installControlSurface } from '../../../packages/core/src/onboarding/install';
import { browserStoreDeps, createProfileStore } from '../../../packages/core/src/profile/store';
import { applyLook, deriveFor, type Mode } from '../../../packages/core/src/shell/modes';
import type { PlanHash, WhyReport } from '../../../packages/core/src/types';
import { createVault } from '../../../packages/core/src/vault/vault';

registerCatalog({ announceMinGapMs: 250, dateDefaultWindowDays: DATE_DEFAULT_WINDOW_DAYS });

const must = <T extends HTMLElement>(id: string): T => {
  const el = document.getElementById(id);
  if (el === null) throw new Error(`#${id} is missing`);
  return el as T;
};
const original = must('original');
const originalH1 = must('original-h1');
const root = must('ss-root');
const params = new URLSearchParams(location.search);
const violations: string[] = [];
document.addEventListener('securitypolicyviolation', (e) => violations.push(`${e.violatedDirective} ${e.blockedURI}`));

let started = false;
let shownMode: Mode | null = null;
/** The shaped page's stand-in for a step with an answer typed into it: a re-draw in a new look must keep it (flow.md S-50). */
let heading: HTMLElement | null = null;
const site: ShapedSite = {
  async show(mode, needs) {
    started = true;
    shownMode = mode;
    applyLook(root, mode, deriveFor(mode, needs));
    root.setAttribute('data-ss-needs', String(Object.keys(needs ?? {}).length));
    root.setAttribute('data-ss-locale', localeOf(needs ?? {}) ?? '');
    if (heading === null) {
      heading = document.createElement('ss-heading');
      heading.setAttribute('level', '1');
      const p = document.createElement('p');
      p.textContent = 'This is the page drawn for you.';
      const label = document.createElement('label');
      label.htmlFor = 'shaped-answer';
      label.textContent = 'Your answer';
      const input = document.createElement('input');
      input.id = 'shaped-answer';
      input.type = 'text';
      const next = document.createElement('ss-button');
      next.setAttribute('label', 'Check availability');
      root.replaceChildren(heading, p, label, input, next);
      original.hidden = true;
      root.hidden = false;
      heading.setAttribute('text', `Shaped page (${mode})`);
      heading.focus();
      return;
    }
    // Already running: the same step in the new look, nothing re-created, nothing moved (the panel is open).
    const wasHidden = root.hidden;
    heading.setAttribute('text', `Shaped page (${mode})`);
    original.hidden = true;
    root.hidden = false;
    if (wasHidden) heading.focus(); // coming back from "Show original": a new screen, so its h1 takes focus
  },
  hide() {
    root.hidden = true;
    original.hidden = false;
    originalH1.focus();
  },
  focusHeading() {
    heading?.focus();
  },
};

const vault = createVault();
vault.set('guestName', 'Asha Rao');
const storeParam = params.get('store');
const store = createProfileStore(
  storeParam === 'unavailable' ? {} : storeParam === 'memory' ? { ...browserStoreDeps(), memoryOnly: true } : browserStoreDeps(),
);

/** A clock the test turns by hand, for the shared-computer countdown. */
function handClock(): KioskTimers & { advance(ms: number): void } {
  let now = 0;
  let next = 1;
  const pending = new Map<number, { at: number; run: () => void }>();
  return {
    set(run, ms) {
      pending.set(next, { at: now + ms, run });
      return next++;
    },
    clear(handle) {
      pending.delete(handle as number);
    },
    advance(ms) {
      const to = now + ms;
      for (;;) {
        const due = [...pending.entries()].filter(([, t]) => t.at <= to).sort((a, b) => a[1].at - b[1].at)[0];
        if (due === undefined) break;
        now = due[1].at;
        pending.delete(due[0]);
        due[1].run();
      }
      now = to;
    },
  };
}
const clock = handClock();
const kiosk = params.get('kiosk') === '1';

/** The pointing check's clock: the test sets the time of each tap, so a run has exact movement times. */
let tapNow: number | null = null;
useCalibrateClock(() => tapNow ?? performance.now());

const surface = installControlSurface({
  doc: document,
  mount: must('site-header'),
  site,
  ...(kiosk ? { kiosk: true, timers: clock } : { store }),
  ...(params.get('why') === 'off' ? { why: false } : {}),
  look: root,
  // "Why this screen": the fixture's stand-in page has one fixed plan; the real report is built by shell/ext/why.ts.
  explain: (): WhyReport =>
    shownMode === null
      ? { shown: false }
      : { shown: true, preset: 'keyboard-fast', classId: 'C3', planSource: 'shipped', planHash: 'b'.repeat(64) as PlanHash, audit: null, bindings: [], hiddenDetails: 2 },
  wipe: createWiper({ vault, session: window.sessionStorage, local: window.localStorage, prefixes: ['seabreeze.'] }),
});

/** True while the profile database exists. Opening a database that is not there starts an upgrade, which is aborted. */
const dbExists = (): Promise<boolean> =>
  new Promise((resolve) => {
    const request = indexedDB.open('shapeshift-profile');
    let created = false;
    request.onupgradeneeded = () => {
      created = true;
      request.transaction?.abort();
    };
    request.onsuccess = () => {
      request.result.close();
      resolve(!created);
    };
    request.onerror = () => resolve(!created);
  });

const AXE_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice'];
const why = (n: axe.NodeResult): string => String(n.any[0]?.message ?? n.none[0]?.message ?? n.all[0]?.message ?? '');
const summarise = (list: readonly axe.Result[]): string[] => list.map((r) => `${r.id} (${r.nodes[0] === undefined ? '' : why(r.nodes[0])}): ${r.nodes.map((n) => String(n.target)).join(' | ')}`);

const ssTest = {
  ready: surface.ready,
  state: (): string => surface.controller.state,
  started: (): boolean => started,
  shownMode: (): string | null => shownMode,
  dbExists,
  vaultSize: (): number => vault.size,
  violations: (): string[] => violations,
  /** Sets the time the next tap is stamped with; null goes back to the real clock. */
  setNow: (ms: number | null): void => {
    tapNow = ms;
  },
  /** The target on show in the pointing check: its centre on the page and in the field, and its width, all in px. */
  nextTarget(): { x: number; y: number; fx: number; fy: number; width: number } | null {
    const target = document.querySelector<HTMLElement>('.ss-calibrate-target');
    const field = document.querySelector<HTMLElement>('.ss-calibrate-field');
    if (target === null || field === null) return null;
    const width = parseFloat(target.style.getPropertyValue('inline-size'));
    const fx = parseFloat(target.style.getPropertyValue('left')) + width / 2;
    const fy = parseFloat(target.style.getPropertyValue('top')) + width / 2;
    const box = field.getBoundingClientRect();
    return { x: box.left + fx, y: box.top + fy, fx, fy, width };
  },
  kioskAdvance: (ms: number): void => clock.advance(ms),
  /** What the shaped page was last told about the visitor's measured needs (how many keys, never their values). */
  needsKeys: (): string | null => root.getAttribute('data-ss-needs'),
  /** The language (a locale such as hi-IN) the shaped page was last told the visitor chose; empty when none. */
  locale: (): string | null => root.getAttribute('data-ss-locale'),
  /** The width the shaped page's buttons get, as the shell sets it. */
  targetPx: (): string => root.style.getPropertyValue('--ss-target'),
  keys: (): { session: string[]; local: string[] } => ({
    session: Object.keys(window.sessionStorage),
    local: Object.keys(window.localStorage),
  }),
  async runAxe(): Promise<{ violations: string[]; incomplete: string[] }> {
    const results = await axe.run(document, { runOnly: { type: 'tag', values: AXE_TAGS } });
    return { violations: summarise(results.violations), incomplete: summarise(results.incomplete) };
  },
};
declare global {
  interface Window {
    ssTest: typeof ssTest;
  }
}
window.ssTest = ssTest;
