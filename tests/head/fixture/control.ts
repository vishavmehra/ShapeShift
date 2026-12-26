// The head-control proof page's script: the real catalog, the real <ss-head-control> with its controller, the real dialog
// presenter, and either the real built chunk (/shapeshift/shapeshift-head.js; the default) or, with ?fake=1, a stand-in
// chunk that does nothing but report the statuses the spec tells it to (no camera, no model), so every state can be
// walked and checked with axe. ?fail=1 makes the chunk fail to load. Nothing here is a copy of product logic.
import axe from 'axe-core';
import { registerCatalog } from '../../../packages/core/src/catalog/register';
import type { SsDialogPresenter } from '../../../packages/core/src/catalog/ss-dialog-presenter';
import { resolveFlags } from '../../../packages/core/src/config/flags';
import { ANNOUNCE_MIN_GAP_MS } from '../../../packages/core/src/config/thresholds';
import { createHeadController, type HeadChunk } from '../../../packages/core/src/input/controls/head-controller';
import { defineSsHeadControl, type SsHeadControl } from '../../../packages/core/src/input/controls/ss-head-control';
import type { HeadUi } from '../../../packages/core/src/input/controls/head-view';
import type { HeadStatus } from '../../../packages/core/src/input/head/types';
import { createTargetIndex } from '../../../packages/core/src/input/head/targets';
import { createIntentBus } from '../../../packages/core/src/input/intent-bus';
import { domTargets } from '../../../packages/core/src/input/dom-targets';
import { copy } from '../../../packages/core/test/input/controls/copy-fixture';

export interface Hooks {
  ui(): HeadUi;
  /** Fake chunk only: the pointer reports this status. */
  fakeStatus(status: HeadStatus): void;
  /** Opens the real dialog presenter and says, for each of its buttons, whether the head pointer may dwell on it. */
  dialogTargets(): Promise<Array<{ label: string; enabled: boolean; visible: boolean }>>;
  /** Feature flags (config/flags.ts), as the shell would hand them to the control. */
  setFlags(flags: Record<string, unknown>): void;
  /** Adds a plain button, a link that opens a new window and a button the ports mark `data-ss-real-gesture`; says which the pointer may dwell on. */
  windowTargets(): Array<{ label: string; enabled: boolean; visible: boolean }>;
  /** Clicks the dialog's decline button (the page behind a modal dialog is inert, so a spec cannot). */
  closeDialog(): void;
  runAxe(): Promise<{ violations: string[]; incomplete: string[] }>;
}
declare global {
  interface Window {
    ssCtl: Hooks;
  }
}

registerCatalog({ announceMinGapMs: ANNOUNCE_MIN_GAP_MS });
defineSsHeadControl();

const q = new URLSearchParams(location.search);
const head = document.getElementById('head') as SsHeadControl;
const presenter = document.getElementById('presenter') as SsDialogPresenter;
const bus = createIntentBus({ targets: domTargets(document.body), sink: () => Promise.resolve(true) });

let report: (status: HeadStatus) => void = () => undefined;
const fakeChunk: HeadChunk = {
  HEAD_DOWNLOAD_MB: 4,
  createHead: (o) => {
    report = o.onStatus;
    return {
      start: () => (o.onStatus('loading'), o.onStatus('calibrating'), Promise.resolve({ ok: true })),
      stop: () => o.onStatus('off'),
      pause: () => o.onStatus('paused'),
      resume: () => (o.onStatus('tracking'), Promise.resolve(true)),
      recalibrate: () => o.onStatus('calibrating'),
      status: () => 'off',
    } as never;
  },
};
const load = async (): Promise<HeadChunk> => {
  if (q.has('fail')) throw new Error('the chunk did not load');
  if (q.has('fake')) return fakeChunk;
  const url = '/shapeshift/shapeshift-head.js'; // a variable, so the bundler leaves it alone
  return (await import(url)) as HeadChunk;
};

head.copy = copy;
head.controller = createHeadController({ load, bus, onChange: head.update });

const AXE_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice'];
const summarise = (results: readonly axe.Result[]): string[] => results.map((r) => `${r.id}: ${r.nodes.map((n) => String(n.target)).join(' | ')}`);
const index = createTargetIndex({ root: document, doc: document, viewport: () => ({ w: window.innerWidth, h: window.innerHeight }) });
const dialogButtons = (): HTMLButtonElement[] => [...presenter.querySelectorAll<HTMLButtonElement>('dialog button')];

window.ssCtl = {
  ui: () => head.controller?.ui() as HeadUi,
  fakeStatus: (s) => report(s),
  setFlags: (flags) => void (head.flags = resolveFlags(flags)),
  windowTargets() {
    const make = (tag: string, label: string, attrs: Record<string, string>): HTMLElement => {
      const el = document.createElement(tag);
      el.textContent = label;
      for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
      el.style.cssText = 'display:block;width:160px;height:48px';
      document.querySelector('main')?.append(el);
      return el;
    };
    const els = [
      make('button', 'Plain button', {}),
      make('a', 'Partner link', { href: 'https://partner.invalid/', target: '_blank', rel: 'noopener' }),
      make('button', 'Partner prompt', { 'data-ss-real-gesture': '' }),
    ];
    const targets = index.collect();
    const out = els.map((el) => {
      const r = el.getBoundingClientRect();
      const t = targets.find((x) => x.rect.x === r.left && x.rect.y === r.top && x.rect.w === r.width && x.rect.h === r.height);
      return { label: el.textContent ?? '', enabled: t?.enabled ?? false, visible: t?.visible ?? false };
    });
    els.forEach((el) => el.remove());
    return out;
  },
  async dialogTargets() {
    void presenter.present({ heading: 'Book this room?', paragraphs: ['Garden room, two nights.'], declineLabel: 'No, go back', acceptLabel: 'Yes, book it' }).catch(() => undefined);
    await new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done())));
    const targets = index.collect();
    return dialogButtons().map((b) => {
      const r = b.getBoundingClientRect();
      const t = targets.find((x) => x.rect.x === r.left && x.rect.y === r.top && x.rect.w === r.width && x.rect.h === r.height);
      return { label: b.textContent ?? '', enabled: t?.enabled ?? false, visible: t?.visible ?? false };
    });
  },
  closeDialog: () => dialogButtons().find((b) => b.getAttribute('data-ss-no-dwell') === null)?.click(),
  async runAxe() {
    const results = await axe.run(document, { runOnly: { type: 'tag', values: AXE_TAGS } });
    return { violations: summarise(results.violations), incomplete: summarise(results.incomplete) };
  },
};
