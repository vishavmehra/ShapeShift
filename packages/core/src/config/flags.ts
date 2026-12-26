// Feature flags (roadmap §10H). A flag decides whether a feature is OFFERED; it never turns anything on for the visitor.
// The microphone and the camera open only after the visitor's own taps, whatever a flag says: `ss.voice` and `ss.head`
// being true means the opt-in control is shown (head: the pointer itself stays off until the visitor starts it,
// D-151 and `HEAD_POINTER_DEFAULT_ON`). A flag never bypasses an invariant. Booleans, not tunable numbers, so not R9.
// Pure: no imports. Read today: ss.voice and ss.head (input/controls). The other five name features not built yet
// (P1); nothing reads them until their feature lands.

export const FLAG_NAMES = ['ss.voice', 'ss.head', 'ss.scan', 'ss.livePlanner', 'ss.hiVoice', 'ss.analytics', 'ss.visitorSites'] as const;
export type FlagName = (typeof FLAG_NAMES)[number];
export type Flags = Readonly<Record<FlagName, boolean>>;

export const FLAG_DEFAULTS: Flags = {
  'ss.voice': true, // opt-in by the visitor
  'ss.head': true, // opt-in by the visitor
  'ss.scan': false, // single-switch scanning (P1)
  'ss.livePlanner': false, // live planner (P1)
  'ss.hiVoice': false, // Hindi voice input (P1)
  'ss.analytics': false, // owner analytics (P1)
  'ss.visitorSites': false, // visitor-added sites (P2)
};

/**
 * The defaults with a site's own settings laid over them. `overrides` comes from config (JSON, so untrusted): only the
 * seven known names with a real `true` or `false` count; anything else (a typo, "true" as text, 1) is ignored and the
 * default stays.
 */
export function resolveFlags(overrides?: unknown): Flags {
  const out: Record<FlagName, boolean> = { ...FLAG_DEFAULTS };
  if (typeof overrides !== 'object' || overrides === null) return out;
  for (const name of FLAG_NAMES) {
    const value = Object.hasOwn(overrides, name) ? (overrides as Record<string, unknown>)[name] : undefined; // own keys only
    if (typeof value === 'boolean') out[name] = value;
  }
  return out;
}
