/**
 * Test-only (never shipped): page-side scenarios for the reused audit frame (NEW-12, test/audit/reuse.pw.ts).
 * Nodes are made with createElement only (R4). Results are plain JSON: counts, booleans, rule names and the frame's own markup.
 */
import { createDomSandboxPort } from '../../../src/audit/dom-sandbox';
import { auditInSandbox } from '../../../src/audit/sandbox';
import type { AuditFrame, FrameSpec, SandboxPort } from '../../../src/audit/sandbox';
import { MARKS } from './marks';

const SPEC: FrameSpec = { lang: 'en-IN', dir: 'ltr', viewport: { width: 390, height: 844 } };
type Draw = (doc: Document, root: HTMLElement) => void;

const abs = (name: string): string => new URL(name, location.href).href;
const port = (stylesheets: readonly string[] = [abs('./frame.css')]): SandboxPort =>
  createDomSandboxPort({ host: document, axeUrl: abs('./dist/audit-axe.js'), catalogUrl: abs('./dist/shapeshift.js'), stylesheets });
const frames = (): HTMLIFrameElement[] => Array.from(document.querySelectorAll('iframe'));
const node = (doc: Document, tag: string, text?: string, attrs: Record<string, string> = {}): HTMLElement => {
  const el = doc.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
  if (text !== undefined) el.textContent = text;
  return el;
};
const button = (doc: Document, text: string): HTMLElement => node(doc, 'button', text, { type: 'button' });

function audit(p: SandboxPort, draw: Draw, timeoutMs = 20_000, populate?: (f: AuditFrame) => void | Promise<void>) {
  return auditInSandbox(p, {
    ...SPEC,
    timeoutMs,
    minTargetPx: 44,
    tokens: () => undefined,
    populate: populate ?? ((f) => draw(f.document, f.root)),
  });
}

/** A plain valid screen. */
const clean: Draw = (doc, root) => root.append(node(doc, 'h1', 'Choose a room'), node(doc, 'p', 'Three rooms are free.'), button(doc, 'Choose Garden room'));

/** Every kind of thing a screen could leave behind: text, a value, a label, a body sibling, a style, the title, attributes. */
const messy: Draw = (doc, root) => {
  const input = node(doc, 'input', undefined, { id: 'v', type: 'text', value: MARKS[1], 'aria-label': MARKS[2] });
  root.append(node(doc, 'h1', MARKS[0]), input, button(doc, 'Go'));
  doc.body.append(node(doc, 'div', MARKS[3]));
  doc.head.append(node(doc, 'style', `/* ${MARKS[4]} */`));
  doc.title = MARKS[5];
  doc.documentElement.setAttribute('data-leak', MARKS[6]);
  doc.body.setAttribute('data-leak', MARKS[7]);
};

/** Screens whose verdicts differ: the same verdict must come from a fresh frame and from a reused one. */
const SCREENS: readonly (readonly [string, Draw])[] = [
  ['clean', clean],
  ['image-alt', (d, r) => r.append(node(d, 'h1', 'Choose a room'), node(d, 'img', undefined, { src: 'data:image/gif;base64,R0lGODlhAQABAAAAACw=' }), button(d, 'Go'))],
  ['button-name', (d, r) => r.append(node(d, 'h1', 'Choose a room'), button(d, ''))],
  ['gradient', (d, r) => r.append(node(d, 'h1', 'Choose a room'), node(d, 'p', 'Total for your stay', { style: 'background-image: linear-gradient(90deg, #fff, #000); color: #777' }), button(d, 'Go'))],
  ['small-target', (d, r) => r.append(node(d, 'h1', 'Choose a room'), node(d, 'button', 'Go', { type: 'button', style: 'min-width:0;min-height:0;width:30px;height:30px' }))],
  ['second-h1', (d, r) => r.append(node(d, 'h1', 'Choose a room'), node(d, 'h1', 'Another'), button(d, 'Go'))],
  ['label', (d, r) => r.append(node(d, 'h1', 'Choose a room'), node(d, 'label', 'Nights', { for: 'n' }), node(d, 'input', undefined, { id: 'n', type: 'number', style: 'min-height:48px' }), button(d, 'Go'))],
  ['messy', messy],
];
const verdict = async (p: SandboxPort, draw: Draw) => {
  const o = await audit(p, draw);
  return { result: o.result, checks: o.checks, rules: [...o.rules] };
};

declare global {
  interface Window {
    ssReuse: {
      /** One frame, three audits, then what it holds. */
      rhythm(): Promise<{ sameFrame: boolean; framesBetween: number[]; scripts: number[]; results: string[] }>;
      /** A messy screen, then a clean one: what the frame held before, during and after, and what the next audit saw at its start. */
      reset(): Promise<{ fresh: string; during: string; after: string; title: string; start: { bodyChildren: number; rootChildren: number; bodyText: string }; sameFrame: boolean; results: string[] }>;
      /** A failing audit ('error' or 'timeout') in a kept frame: dropped, then rebuilt cold. */
      discard(kind: 'error' | 'timeout'): Promise<{ rules: readonly string[]; oldConnected: boolean; rebuilt: boolean; frames: number; hasAxe: boolean; hasCatalog: boolean; next: string }>;
      dispose(): Promise<{ afterDispose: number; oneShotFrames: number; oneShot: string; droppedMidBuild: number; rewarmed: number }>;
      busy(): Promise<{ results: string[]; framesAfter: number; secondUsedOwnFrame: boolean }>;
      failedWarm(): Promise<{ frames: number; framesAfterSecondWarm: number }>;
      /** One audit, warmed or not, with the stop at `timeoutMs`. */
      once(warmed: boolean, timeoutMs: number): Promise<{ result: string; rules: readonly string[]; frames: number }>;
      /** Two steps, so the spec can switch the browser offline between them: build a kept frame, then audit with it. */
      keep(): Promise<void>;
      auditKept(): Promise<{ result: string; rules: readonly string[]; frames: number; online: boolean }>;
      /** Every screen of SCREENS from a fresh frame and from a kept one (in order, then reversed). */
      equal(): Promise<{ name: string; fresh: unknown; warm: unknown; warmReversed: unknown }[]>;
    };
  }
}

let keptPort: SandboxPort | undefined;

window.ssReuse = {
  async once(warmed, timeoutMs) {
    const p = port();
    if (warmed) await p.warm?.(SPEC);
    const o = await audit(p, clean, timeoutMs);
    return { result: o.result, rules: [...o.rules], frames: frames().length };
  },

  async keep() {
    keptPort = port();
    await keptPort.warm?.(SPEC);
  },

  async auditKept() {
    if (keptPort === undefined) throw new Error('keep() first');
    const o = await audit(keptPort, clean);
    return { result: o.result, rules: [...o.rules], frames: frames().length, online: navigator.onLine };
  },

  async rhythm() {
    const p = port();
    await p.warm?.(SPEC);
    const first = frames()[0];
    const framesBetween: number[] = [];
    const scripts: number[] = [];
    const results: string[] = [];
    for (let i = 0; i < 3; i += 1) {
      results.push((await audit(p, clean)).result);
      framesBetween.push(frames().length);
      scripts.push(first?.contentDocument?.querySelectorAll('script').length ?? -1);
    }
    return { sameFrame: frames()[0] === first, framesBetween, scripts, results };
  },

  async reset() {
    const p = port();
    await p.warm?.(SPEC);
    const iframe = frames()[0];
    const doc = iframe?.contentDocument;
    if (iframe === undefined || doc === null || doc === undefined) throw new Error('no warm frame');
    const fresh = doc.documentElement.outerHTML;
    let during = '';
    const results: string[] = [];
    results.push((await audit(p, messy, 20_000, (f) => { messy(f.document, f.root); during = doc.documentElement.outerHTML; })).result);
    const after = doc.documentElement.outerHTML;
    let start = { bodyChildren: -1, rootChildren: -1, bodyText: 'unset' };
    results.push((await audit(p, clean, 20_000, (f) => {
      start = { bodyChildren: doc.body.children.length, rootChildren: f.root.childNodes.length, bodyText: doc.body.textContent ?? '' };
      clean(f.document, f.root);
    })).result);
    return { fresh, during, after, title: doc.title, start, sameFrame: frames()[0] === iframe, results };
  },

  async discard(kind) {
    const p = port();
    await p.warm?.(SPEC);
    const old = frames()[0];
    const hang = (): Promise<void> => new Promise(() => undefined);
    const failing = await audit(p, clean, 400, kind === 'timeout' ? hang : () => { throw new Error('boom'); });
    const oldConnected = old?.isConnected ?? true;
    await p.whenWarm?.();
    const now = frames();
    const win = now[0]?.contentWindow as (Window & { axe?: unknown }) | null | undefined;
    return {
      rules: failing.rules, oldConnected, rebuilt: now[0] !== old, frames: now.length,
      hasAxe: win?.axe !== undefined, hasCatalog: win?.customElements.get('ss-button') !== undefined,
      next: (await audit(p, clean)).result,
    };
  },

  async dispose() {
    const p = port();
    await p.warm?.(SPEC);
    p.dispose?.();
    const afterDispose = frames().length;
    await p.whenWarm?.();
    const one = await audit(p, clean);
    const oneShotFrames = frames().length;
    const building = p.warm?.(SPEC);
    p.dispose?.();
    await building;
    const droppedMidBuild = frames().length;
    await p.warm?.(SPEC);
    return { afterDispose, oneShotFrames, oneShot: one.result, droppedMidBuild, rewarmed: frames().length };
  },

  async busy() {
    const p = port();
    await p.warm?.(SPEC);
    const kept = frames()[0]?.contentDocument;
    let secondDoc: Document | undefined;
    const slow = audit(p, clean, 20_000, async (f) => { clean(f.document, f.root); await new Promise((r) => setTimeout(r, 400)); });
    await new Promise((r) => setTimeout(r, 100));
    const second = audit(p, clean, 20_000, (f) => { secondDoc = f.document; clean(f.document, f.root); });
    const results = [(await slow).result, (await second).result];
    return { results, framesAfter: frames().length, secondUsedOwnFrame: secondDoc !== undefined && secondDoc !== kept };
  },

  async failedWarm() {
    const p = port([abs('./does-not-exist.css')]);
    await p.warm?.(SPEC);
    const frame = frames().length;
    await p.warm?.(SPEC);
    return { frames: frame, framesAfterSecondWarm: frames().length };
  },

  async equal() {
    const fresh = port();
    const warm = port();
    await warm.warm?.(SPEC);
    const out: { name: string; fresh: unknown; warm: unknown; warmReversed: unknown }[] = [];
    for (const [name, draw] of SCREENS) out.push({ name, fresh: await verdict(fresh, draw), warm: await verdict(warm, draw), warmReversed: null });
    for (const [name, draw] of [...SCREENS].reverse()) {
      const row = out.find((r) => r.name === name);
      if (row !== undefined) row.warmReversed = await verdict(warm, draw);
    }
    return out;
  },
};
