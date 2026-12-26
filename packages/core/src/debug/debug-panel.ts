// The `?ss_debug=1` panel (technical-doc §8; T-696): one native <details> that shows the FlowState (where the flow is), the screen on show (layout class,
// plan source, plan hash), the audit record (how the gate passed it, the hashes and the signature) and a `.ssreplay` drop-in replay. Development builds
// only: the shell extension that mounts it is off unless the build allows it (shell/ext/debug.ts), so a production bundle never contains this file.
// R4: createElement and textContent only; every value is text. R6: it is handed facts (debug/flow-facts.ts, screen-facts.ts) that already hold no
// answer, value, profile field or ability value. R7: native elements (details, dl, table, label, input, button), no focus moves, no timers.
// The labels of the facts are the field names of FlowState and AuditRecord (data names); the sentences are copy keys (panel-words.ts).
// VERIFY IN BROWSER: a file dropped on a <details> fires `drop` with `dataTransfer.files` in all three engines, and `preventDefault` on `dragover`
// is what lets it; the layout of the table and the long hashes has not been looked at in a browser.
import type { AuditRecord } from '../types';
import type { FlowFacts } from './flow-facts';
import type { PanelWords } from './panel-words';
import { REPLAY_EXTENSION, REPLAY_MIME, type ReplayRefusal, type ReplayResult } from './replay';
import type { ScreenFacts } from './screen-facts';

/** The attribute that marks the panel, so a second mount finds it. */
export const PANEL_ATTR = 'data-ss-debug-panel';
const FILE_INPUT_ID = 'ss-debug-replay-file';
/** The columns of the replay table: the fields of `ReplayRow`, in order (`#` is the event's number). */
const COLUMNS = ['#', 'type', 'step', 'phase', 'result'] as const;

export interface DebugView {
  readonly flow: FlowFacts;
  readonly screen: ScreenFacts | null;
  readonly audit: AuditRecord | null;
}

/** What a chosen or dropped file offers: its text. */
export interface ReplayInput {
  /** The file's size in bytes (a `File` has it): a file too big is refused before it is read. */
  readonly size?: number;
  text(): Promise<string>;
}

export interface PanelHandlers {
  /** A file was chosen or dropped. */
  open(file: ReplayInput): void;
  /** The visitor asked to save this session's log. */
  save(): void;
}

export interface DebugPanel {
  readonly element: HTMLElement;
  update(view: DebugView): void;
  showReplay(result: ReplayResult): void;
  showRefusal(reason: ReplayRefusal): void;
}

type FactValue = string | number | readonly string[] | null;
type Fact = readonly [name: string, value: FactValue];

function say(value: FactValue, none: string): string {
  if (value === null) return none;
  if (typeof value === 'object') return value.length === 0 ? none : value.join(', ');
  return value === '' ? none : String(value);
}

function flowRows(f: FlowFacts): Fact[] {
  return [
    ['step', f.step], ['phase', f.phase], ['goto', f.goto], ['trail', f.trail],
    ['inflight', f.inflight === null ? null : `${f.inflight.action} (${f.inflight.step})`],
    ['unresolved', f.unresolved], ['resume', f.resume], ['returnTo', f.returnTo], ['notice', f.notice], ['proposed', f.proposed],
    ['gen', f.gen], ['applied', f.applied], ['answered', f.answered], ['receipts', f.receipts.map((r) => `${r.action}: ${r.status}`)],
  ];
}

function screenRows(s: ScreenFacts | null): Fact[] {
  return [['step', s?.step ?? null], ['classId', s?.classId ?? null], ['planSource', s?.planSource ?? null], ['planHash', s?.planHash ?? null]];
}

function auditRows(s: ScreenFacts | null, r: AuditRecord | null): Fact[] {
  return [
    ['via', s?.via ?? null], ['planHash', r?.planHash ?? null], ['catalogHash', r?.catalogHash ?? s?.catalogHash ?? null],
    ['result', r?.result ?? null], ['checks.axe.violations', r?.checks.axe.violations ?? null], ['checks.axe.incomplete', r?.checks.axe.incomplete ?? null],
    ['checks.axe.rulesVersion', r?.checks.axe.rulesVersion ?? null], ['checks.analytic', r?.checks.analytic ?? null],
    ['ts', r?.ts ?? null], ['keyId', r?.keyId ?? null], ['sig', r?.sig ?? null],
  ];
}

function style(el: HTMLElement, rules: Readonly<Record<string, string>>): void {
  for (const [name, value] of Object.entries(rules)) el.style.setProperty(name, value);
}

function facts(doc: Document, rows: readonly Fact[], none: string): HTMLElement {
  const dl = doc.createElement('dl');
  for (const [name, value] of rows) {
    const dt = doc.createElement('dt');
    dt.textContent = name;
    const dd = doc.createElement('dd');
    dd.textContent = say(value, none);
    style(dd, { margin: '0 0 0.5em', 'overflow-wrap': 'anywhere' });
    dl.append(dt, dd);
  }
  return dl;
}

/** A heading and the box its content goes in. */
function section(doc: Document, heading: string): { readonly el: HTMLElement; readonly body: HTMLElement } {
  const el = doc.createElement('section');
  const h = doc.createElement('h3');
  h.textContent = heading;
  const body = doc.createElement('div');
  el.append(h, body);
  return { el, body };
}

const CELL = { border: '1px solid CanvasText', padding: '0.25em', 'overflow-wrap': 'anywhere' } as const;

function replayTable(doc: Document, caption: string, result: ReplayResult): HTMLElement {
  const table = doc.createElement('table');
  style(table, { 'border-collapse': 'collapse', 'table-layout': 'fixed', width: '100%' });
  const cap = doc.createElement('caption');
  cap.textContent = caption;
  const head = doc.createElement('tr');
  for (const name of COLUMNS) {
    const th = doc.createElement('th');
    th.setAttribute('scope', 'col');
    th.textContent = name;
    style(th, CELL);
    head.append(th);
  }
  const thead = doc.createElement('thead');
  thead.append(head);
  const tbody = doc.createElement('tbody');
  table.append(cap, thead, tbody);
  for (const row of result.rows) {
    const tr = doc.createElement('tr');
    const cells: readonly (string | number)[] = [row.index, row.type, row.step, row.phase, row.result];
    cells.forEach((value, i) => {
      const cell = doc.createElement(i === 0 ? 'th' : 'td');
      if (i === 0) cell.setAttribute('scope', 'row');
      cell.textContent = String(value);
      style(cell, CELL);
      tr.append(cell);
    });
    tbody.append(tr);
  }
  return table;
}

export function createDebugPanel(doc: Document, words: PanelWords, handlers: PanelHandlers): DebugPanel {
  const root = doc.createElement('details');
  root.setAttribute(PANEL_ATTR, '');
  // System colours follow every theme and forced colours; the panel is outside the shaped screen, so it carries its own frame.
  style(root, { border: '2px solid CanvasText', padding: '0.5em 1em', background: 'Canvas', color: 'CanvasText', 'max-inline-size': '100%', 'box-sizing': 'border-box' });
  const summary = doc.createElement('summary');
  summary.textContent = words.title;

  const flow = section(doc, words.flow);
  const screen = section(doc, words.screen);
  const audit = section(doc, words.audit);
  const replay = section(doc, words.replay);

  const note = doc.createElement('p');
  note.textContent = words.note;
  const label = doc.createElement('label');
  label.setAttribute('for', FILE_INPUT_ID);
  label.textContent = words.open;
  const input = doc.createElement('input');
  input.setAttribute('type', 'file');
  input.setAttribute('id', FILE_INPUT_ID);
  input.setAttribute('accept', `${REPLAY_EXTENSION},${REPLAY_MIME}`);
  const save = doc.createElement('button');
  save.setAttribute('type', 'button');
  save.textContent = words.save;
  // The one place the outcome of a replay is said; a status region because the visitor's action (a file chosen) changes it.
  const result = doc.createElement('div');
  result.setAttribute('role', 'status');
  style(input, { 'margin-inline-start': '0.5em' });
  const pLabel = doc.createElement('p');
  pLabel.append(label, input);
  const pSave = doc.createElement('p');
  pSave.append(save);
  replay.body.append(note, pLabel, pSave, result);

  input.addEventListener('change', () => {
    const file = input.files?.item(0);
    if (file) handlers.open(file);
    input.value = ''; // the same file can be chosen again
  });
  save.addEventListener('click', () => handlers.save());
  root.addEventListener('dragover', (event) => event.preventDefault());
  root.addEventListener('drop', (event) => {
    event.preventDefault();
    const file = (event as DragEvent).dataTransfer?.files.item(0);
    if (!file) return;
    root.open = true; // opened without moving focus, so the outcome is in view
    handlers.open(file);
  });

  root.append(summary, flow.el, screen.el, audit.el, replay.el);
  return {
    element: root,
    update(view) {
      flow.body.replaceChildren(facts(doc, flowRows(view.flow), words.none));
      screen.body.replaceChildren(facts(doc, screenRows(view.screen), words.none));
      audit.body.replaceChildren(facts(doc, auditRows(view.screen, view.audit), words.none));
    },
    showReplay(done) {
      const rows: Fact[] = [['accepted', done.accepted], ['stoppedAt', done.stoppedAt], ['step', done.final.step], ['phase', done.final.phase]];
      result.replaceChildren(facts(doc, rows, words.none), replayTable(doc, words.replay, done));
    },
    showRefusal(reason) {
      const p = doc.createElement('p');
      p.textContent = words.refused[reason];
      result.replaceChildren(p);
    },
  };
}
