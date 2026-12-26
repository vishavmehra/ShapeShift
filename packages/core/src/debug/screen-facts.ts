// What the debug panel says about the screen on show (T-696): which layout class and plan it is, where the plan came from, and how the audit gate let
// it through. Identifiers only: a class id, a plan source, two hashes. It never holds the plan itself, a label, a value or `screen.root` (R6).
// The gate's evidence is `screen.gate` (shell/surface.ts GateEvidence). It is read as unknown and checked, so a shell that does not pass it gives
// `via: null`, and one that does is picked up without a change here (the same way shell/ext/why.ts reads it).

export interface ScreenFacts {
  readonly step: string;
  readonly classId: string;
  readonly planSource: string;
  readonly planHash: string;
  /** How the I5 gate passed the screen: `signature` (a shipped record verified) or `live` (the sandbox audit). Null when the shell did not say. */
  readonly via: 'signature' | 'live' | null;
  readonly catalogHash: string | null;
}

/** The part of a committed screen this file reads (shell/extensions.ts ScreenShown fits). */
export interface ShownScreen {
  readonly step: string;
  readonly plan: { readonly class: string; readonly source: string };
}

const SHA256_HEX = /^[0-9a-f]{64}$/;

export function screenFacts(screen: ShownScreen, planHash: string): ScreenFacts {
  const gate: unknown = Reflect.get(screen, 'gate');
  const via: unknown = typeof gate === 'object' && gate !== null ? Reflect.get(gate, 'via') : undefined;
  const catalog: unknown = typeof gate === 'object' && gate !== null ? Reflect.get(gate, 'catalogHash') : undefined;
  return {
    step: screen.step,
    classId: screen.plan.class,
    planSource: screen.plan.source,
    planHash: SHA256_HEX.test(planHash) ? planHash : '',
    via: via === 'signature' || via === 'live' ? via : null,
    catalogHash: typeof catalog === 'string' && SHA256_HEX.test(catalog) ? catalog : null,
  };
}
