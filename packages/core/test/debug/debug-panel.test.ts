// The debug panel's tree (debug/debug-panel.ts; T-696): the facts it is handed become text and nothing else (R4), the replay table says each event, the
// file input and the drop hand a file to the shell, and nothing in it is a profile or an answer (R6). The layout and the drag-and-drop in a real
// browser are `VERIFY IN BROWSER`; here the tree is read back from a stand-in document.
import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import en from '../../src/copy/en.json';
import { createDebugPanel, PANEL_ATTR, type DebugView } from '../../src/debug/debug-panel';
import { flowFacts } from '../../src/debug/flow-facts';
import { panelWords } from '../../src/debug/panel-words';
import { recordFrom } from '../../src/debug/audit-record';
import { exportReplay, runReplay } from '../../src/debug/replay';
import { screenFacts } from '../../src/debug/screen-facts';
import { newStore, toReview } from '../flow/driver';
import { byTag, FakeEl, fakeDoc, texts, walk } from './fake-dom';

const words = (() => {
  const w = panelWords((key) => (en as Record<string, { text?: string }>)[key]?.text);
  if (w === null) throw new Error('the core table lacks a panel key');
  return w;
})();
const RECORD = recordFrom({
  planHash: 'a'.repeat(64), catalogHash: 'b'.repeat(64), result: 'pass', checks: { axe: { violations: 0, incomplete: 0, rulesVersion: '4.10.2' }, analytic: 'pass' },
  ts: '2027-01-02T03:04:05Z', keyId: 'ss-2026-12', sig: `${'A'.repeat(86)}==`,
});
const view = (over: Partial<DebugView> = {}): DebugView => {
  const store = newStore();
  toReview(store);
  return {
    flow: flowFacts(store.state()),
    screen: screenFacts({ step: 'review', plan: { class: 'C3', source: 'shipped' }, ...({ gate: { via: 'signature', catalogHash: 'b'.repeat(64) } } as object) }, 'a'.repeat(64)),
    audit: RECORD,
    ...over,
  };
};
const make = () => {
  const { doc } = fakeDoc();
  const handlers = { open: vi.fn(), save: vi.fn() };
  const panel = createDebugPanel(doc, words, handlers);
  return { panel, handlers, root: panel.element as unknown as FakeEl };
};
/** The text of the `<dd>` that follows the `<dt>` named `name` inside `scope`. */
const fact = (scope: FakeEl, name: string): string | undefined => {
  const kids = byTag(scope, 'dl').flatMap((dl) => dl.kids);
  const at = kids.findIndex((k) => k.tag === 'dt' && k.textContent === name);
  return at < 0 ? undefined : kids[at + 1]?.textContent;
};

describe('the panel', () => {
  it('is one native details with a summary, and carries the marker attribute', () => {
    const { root } = make();
    expect(root.tag).toBe('details');
    expect(root.attrs.has(PANEL_ATTR)).toBe(true);
    expect(root.kids[0]?.tag).toBe('summary');
    expect(root.kids[0]?.textContent).toBe(words.title);
  });

  it('has the four sections the doc names, each with a heading from the copy table', () => {
    const { root } = make();
    expect(byTag(root, 'h3').map((h) => h.textContent)).toEqual([words.flow, words.screen, words.audit, words.replay]);
  });

  it('shows the flow state, the screen and the audit record as text', () => {
    const { panel, root } = make();
    panel.update(view());
    expect(fact(root, 'step')).toBe('review');
    expect(fact(root, 'phase')).toBe('collecting');
    expect(fact(root, 'classId')).toBe('C3');
    expect(fact(root, 'planSource')).toBe('shipped');
    expect(fact(root, 'planHash')).toBe('a'.repeat(64));
    expect(fact(root, 'via')).toBe('signature');
    expect(fact(root, 'catalogHash')).toBe('b'.repeat(64));
    expect(fact(root, 'result')).toBe('pass');
    expect(fact(root, 'keyId')).toBe('ss-2026-12');
    expect(fact(root, 'sig')).toBe(`${'A'.repeat(86)}==`);
    expect(fact(root, 'checks.axe.violations')).toBe('0');
  });

  it('a fact with no value says "none" from the copy table; a screen that passed by the live audit has no signed record', () => {
    const { panel, root } = make();
    panel.update(view({ audit: null, screen: screenFacts({ step: 's', plan: { class: 'C1', source: 'live' }, ...({ gate: { via: 'live', catalogHash: 'b'.repeat(64) } } as object) }, 'a'.repeat(64)) }));
    expect(fact(root, 'via')).toBe('live');
    expect(fact(root, 'sig')).toBe(words.none);
    expect(fact(root, 'keyId')).toBe(words.none);
    expect(fact(root, 'goto')).toBe(words.none);
    panel.update(view({ screen: null, audit: null }));
    expect(fact(root, 'classId')).toBe(words.none);
  });

  it('shows the names of the answered fields and never their values, nor a vault pointer (R6)', () => {
    const { panel, root } = make();
    panel.update(view());
    const all = texts(root).join('\n');
    expect(fact(root, 'answered')).toContain('guestName');
    for (const secret of ['2027-03-14', 'garden', '$vault', 'asha']) expect(all).not.toContain(secret);
  });

  it('puts every value in as text: markup in a fact is never parsed (R4)', () => {
    const { panel, root } = make();
    const hostile = '<img src=x onerror=alert(1)>';
    panel.update(view({ flow: { ...view().flow, step: hostile, answered: [hostile] } }));
    expect(fact(root, 'step')).toBe(hostile);
    expect(walk(root).some((e) => e.tag === 'img' || e.tag === 'script')).toBe(false);
  });

  it('repainting replaces the old facts, it does not pile up', () => {
    const { panel, root } = make();
    panel.update(view());
    const before = byTag(root, 'dt').length;
    panel.update(view());
    expect(byTag(root, 'dt').length).toBe(before);
  });
});

describe('the replay section', () => {
  it('has a native labelled file input that takes .ssreplay, a save button and the note', () => {
    const { root } = make();
    const input = byTag(root, 'input')[0];
    const label = byTag(root, 'label')[0];
    expect(input?.attrs.get('type')).toBe('file');
    expect(input?.attrs.get('accept')).toBe('.ssreplay,application/json');
    expect(label?.attrs.get('for')).toBe(input?.attrs.get('id'));
    expect(label?.textContent).toBe(words.open);
    expect(byTag(root, 'button').map((b) => b.textContent)).toEqual([words.save]);
    expect(byTag(root, 'button')[0]?.attrs.get('type')).toBe('button');
    expect(texts(root)).toContain(words.note);
  });

  it('a chosen file goes to the shell, and the input is cleared so the same file can be chosen again', () => {
    const { root, handlers } = make();
    const input = byTag(root, 'input')[0] as FakeEl;
    const file = { text: () => Promise.resolve('') };
    input.files = { item: (i) => (i === 0 ? file : null) };
    input.value = 'C:\\fakepath\\a.ssreplay';
    input.fire('change');
    expect(handlers.open).toHaveBeenCalledWith(file);
    expect(input.value).toBe('');
  });

  it('a change with no file does nothing', () => {
    const { root, handlers } = make();
    const input = byTag(root, 'input')[0] as FakeEl;
    input.files = { item: () => null };
    input.fire('change');
    expect(handlers.open).not.toHaveBeenCalled();
  });

  it('a drop hands the file over, opens the panel without a focus move, and the dragover is allowed', () => {
    const { root, handlers } = make();
    const file = { text: () => Promise.resolve('') };
    const prevented: string[] = [];
    root.fire('dragover', { preventDefault: () => prevented.push('dragover') });
    root.fire('drop', { preventDefault: () => prevented.push('drop'), dataTransfer: { files: { item: (i: number) => (i === 0 ? file : null) } } });
    expect(prevented).toEqual(['dragover', 'drop']);
    expect(handlers.open).toHaveBeenCalledWith(file);
    expect(root.open).toBe(true);
  });

  it('a drop with no file changes nothing', () => {
    const { root, handlers } = make();
    root.fire('drop', { preventDefault: () => undefined, dataTransfer: { files: { item: () => null } } });
    root.fire('drop', { preventDefault: () => undefined });
    expect(handlers.open).not.toHaveBeenCalled();
    expect(root.open).toBe(false);
  });

  it('the save button asks the shell to save', () => {
    const { root, handlers } = make();
    byTag(root, 'button')[0]?.click();
    expect(handlers.save).toHaveBeenCalledTimes(1);
  });

  it('a replay is shown as a table with headers: one row per event, the reducer\'s word for each, and the count taken', () => {
    const { panel, root } = make();
    const store = newStore();
    toReview(store);
    const done = runReplay(store.graph, JSON.parse(exportReplay(store.graph, store.events())).events as unknown[]);
    panel.showReplay(done);
    const table = byTag(root, 'table')[0] as FakeEl;
    expect(byTag(table, 'caption')[0]?.textContent).toBe(words.replay);
    expect(byTag(table, 'th').filter((th) => th.attrs.get('scope') === 'col').map((th) => th.textContent)).toEqual(['#', 'type', 'step', 'phase', 'result']);
    expect(byTag(table, 'tr')).toHaveLength(done.rows.length + 1);
    expect(fact(root, 'accepted')).toBe(String(done.accepted));
    expect(fact(root, 'stoppedAt')).toBe(words.none);
    expect(fact(root, 'phase')).toBeDefined();
  });

  it('a replay that stopped says where and why, and does not look like a success', () => {
    const { panel, root } = make();
    const store = newStore();
    toReview(store);
    const events = JSON.parse(exportReplay(store.graph, store.events())).events as unknown[];
    events[2] = { nonsense: true };
    const done = runReplay(store.graph, events);
    panel.showReplay(done);
    expect(fact(root, 'stoppedAt')).toBe('2');
    expect(texts(byTag(root, 'table')[0] as FakeEl)).toContain('malformed');
  });

  it('a refused file shows its reason from the copy table, and no table', () => {
    const { panel, root } = make();
    for (const reason of ['not_json', 'not_replay', 'other_flow', 'too_long'] as const) {
      panel.showRefusal(reason);
      expect(texts(root)).toContain(words.refused[reason]);
      expect(byTag(root, 'table')).toHaveLength(0);
    }
  });

  it('the outcome is in one status region', () => {
    const { root } = make();
    expect(walk(root).filter((e) => e.attrs.get('role') === 'status')).toHaveLength(1);
  });
});

describe('source rules (R4, R6, R7)', () => {
  const source = readFileSync(new URL('../../src/debug/debug-panel.ts', import.meta.url), 'utf8');
  const code = source.split('\n').filter((line) => !line.trimStart().startsWith('//')).join('\n');

  it('builds text with textContent only: no innerHTML, outerHTML, insertAdjacentHTML or document.write', () => {
    expect(code).not.toMatch(/innerHTML|outerHTML|insertAdjacentHTML|document\.write|createContextualFragment/);
  });

  it('reads no storage, makes no request, keeps no timer and moves no focus', () => {
    expect(code).not.toMatch(/localStorage|sessionStorage|indexedDB|cookie|fetch\(|XMLHttpRequest|sendBeacon|setTimeout|setInterval|\.focus\(|aria-live/);
  });
});
