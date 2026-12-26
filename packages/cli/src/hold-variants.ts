// Plans differ while a hold can be extended: the shell adds a status line and a More time button to
// every page between the hold step and the booking (shell/hold.ts, D-113). This lists, for each
// such screen, the hold specs the shell can pass (before and after an extension, which only changes
// the binding the expiry is read from), so build covers those plans too.
import type { HoldSpec } from '../../core/src/layout/spec';
import { EXTEND_INTENT, HOLD_KEYS } from '../../core/src/shell/hold';
import type { BindingPath, CopyKey, FlowGraph, FlowStep } from '../../core/src/types';

export interface HoldVariant {
  readonly label: string;
  readonly spec: HoldSpec;
}

const holdFrom = (root: string): HoldSpec => ({
  status: { text: HOLD_KEYS.status as CopyKey, params: { D1: `$data.${root}.expiresAt` as BindingPath } },
  more: { label: HOLD_KEYS.more as CopyKey, action: EXTEND_INTENT },
});

const hasScreen = (s: FlowStep): boolean => s.kind !== 'read' && s.kind !== 'write' && s.kind !== 'irreversible';

/** Step id to the hold variants of its screen. A step outside any hold window is not in the map. */
export function holdVariants(graph: FlowGraph): ReadonlyMap<string, readonly HoldVariant[]> {
  const out = new Map<string, readonly HoldVariant[]>();
  const byId = new Map(graph.steps.map((s) => [s.id as string, s]));
  for (const w of graph.steps) {
    if (w.kind !== 'write' || w.extend === undefined) continue;
    const variants = [w.action, w.extend].map((root) => ({ label: `hold(${root})`, spec: holdFrom(root) }));
    const seen = new Set<string>();
    let at = byId.get(w.next);
    // The window ends at the booking or a result: an extension is refused there (D-113).
    while (at !== undefined && !seen.has(at.id) && at.kind !== 'irreversible' && at.kind !== 'result') {
      seen.add(at.id);
      if (hasScreen(at)) out.set(at.id, variants);
      at = 'next' in at ? byId.get(at.next) : undefined;
    }
  }
  return out;
}
