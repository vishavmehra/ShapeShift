// Shared fakes for the input extensions' tests: a boot context with the least the extensions read, and a flow with every kind of step.
import type { BootContext } from '../../../src/shell/extensions';
import type { FlowGraph } from '../../../src/types';

export const GRAPH = {
  version: 1,
  flow: 'stay',
  title_key: 'flow.title',
  steps: [
    { id: 'dates', kind: 'collect', fields: [], next: 'rooms' },
    { id: 'rooms', kind: 'choose', options_from: 'search.rooms', field: 'room', next: 'hold' },
    { id: 'hold', kind: 'write', action: 'hold_room', next: 'review' },
    { id: 'review', kind: 'review', for: 'book_room', next: 'book' },
    { id: 'book', kind: 'irreversible', action: 'book_room', reconcile_with: 'find_booking', next: 'done' },
    { id: 'done', kind: 'result' },
  ],
} as unknown as FlowGraph;

export interface Spy {
  readonly asked: string[];
  readonly emitted: string[];
}

/** A context whose copy lookup answers `<locale>:<key>`, so a test can see which language the words came from. */
export function ctxFor(o: { locale?: () => string; graph?: FlowGraph } = {}): { ctx: BootContext; root: HTMLElement; bus: BootContext['bus'] } {
  const root = { ownerDocument: {} } as unknown as HTMLElement;
  const bus = { emit: () => undefined, note: () => undefined } as unknown as BootContext['bus'];
  const ctx = {
    surface: {} as never,
    store: { graph: o.graph ?? GRAPH } as never,
    bus,
    mode: 'large-simple',
    locale: 'en-IN',
    root,
    site: { locale: o.locale ?? (() => 'en-IN') } as never,
    turn: {} as never,
    copyFor: (locale: string) => (key: string) => `${locale}:${key}`,
  } as unknown as BootContext;
  return { ctx, root, bus };
}
