// The single source of every browser-side tunable number (R9, config-and-thresholds.md §1).
// Mirrored in docs/config-and-thresholds.md: change both together, with evidence (§11).
// Not here by design (config §11D): proxy SS_* (Cloudflare env), build-search (cli/search/config.ts),
// text limits (text/limits.ts), CSS tokens (catalog/tokens.css), presets (steward/presets.ts).
// Pure: no imports.

// ---- §2 Input thresholds -------------------------------------------------------------------
export const DWELL_MS = 800; // §2 dwell selection time
export const DWELL_COOLDOWN_MS = 600; // §2 no repeat activation while resting on a target
export const MAGNET_RADIUS_PX = 48; // §2 snap radius for imprecise pointing
export const VOICE_ACCEPT = 0.72; // §2 min match score; below ~0.7 near-names collide
export const VOICE_MARGIN = 0.1; // §2 top match must beat the second by this much
// PROPOSED (inputs-io, awaiting approval): the three numbers the voice matcher needs beyond the two above.
export const VOICE_TOKEN_WEIGHT = 0.6; // §2 weight of word overlap in the score; the phonetic part is 1 minus this (models §10B)
export const VOICE_ASK_MIN = 0.45; // §2 below this a near-miss is not even offered ("Did you mean"); it must exceed the phonetic part so sound alone never asks
export const VOICE_MAX_CHARS = 400; // §2 longest transcript the matcher reads; an 8 s utterance is about 150 characters (performance §6.1)
export const ONE_EURO_MIN_CUTOFF_HZ = 1.0; // §2 jitter at rest
export const ONE_EURO_BETA = 0.007; // §2 lag at speed
export const HEAD_GAIN = 2.5; // §2 small head motion covers the screen
export const HEAD_FPS_TARGET = 30; // §2 CPU versus smoothness
export const SMILE_GESTURE_THRESHOLD = 0.6; // §2 blendshape select alternative
export const SMILE_GESTURE_HOLD_MS = 300; // §2 avoids accidental smiles

// ---- §3 Flow and timing --------------------------------------------------------------------
export const SLOW_NOTICE_MS = 1_000; // §3 silence beyond ~1 s feels broken
export const STILL_WORKING_MS = 5_000; // §3 reassurance for long actions
export const TURN_SLOW_MS = 6_000; // §3 "still thinking" for the Concierge
export const PARTNER_ABANDON_MS = 20_000; // §3 abandon a hung peer well under the 90 s spec limit
export const RECONCILE_FIRST_MS = 3_000; // §3 first reconcile read (R3)
export const RECONCILE_SECOND_MS = 15_000; // §3 second reconcile read (R3)
export const HOLD_WARNING_MS = 120_000; // §3 WCAG 2.2.1 warning before a hold expires
export const HOLD_DURATION_MS = 600_000; // §3 hotel default hold (site-defined; real expiry comes from the receipt)
export const UNDO_WINDOW_MS = 10_000; // §3 undo for reversible writes

// ---- §4 Layout and ability -----------------------------------------------------------------
export const TARGET_ERROR_RATE = 0.04; // §4 acceptable pointing miss rate
export const CALIBRATION_TARGETS = 12; // §4 targets for a stable Fitts fit
export const CALIBRATION_MIN_R2 = 0.5; // §4 below this the fit is noise; fall back to preset
export const TARGET_SIZES_PX = [48, 56, 64, 72, 80, 96] as const; // §4 discrete sizes
export const MIN_TARGET_PX = 44; // §4 floor above WCAG 2.5.8 (never-tune list §10L)
export const LARGE_MODE_MIN_TARGET_PX = 64; // §4 large mode identity
export const CHUNK_LIMIT_ONE = 1; // §4 one-step mode
export const CHUNK_LIMIT_FEW = 3; // §4 large mode
export const CHUNK_LIMIT_ALL = Number.POSITIVE_INFINITY; // §4 lean mode
export const CARDS_MAX = 3; // §4 above this: list plus "More"
export const HICK_K_MS = 150; // §4 choice cost constant
export const SCREEN_COST_MS = 1_200; // §4 per-screen orientation overhead
export const OVERFLOW_LAMBDA = 10_000; // §4 effectively a hard constraint
export const FITTS_A_DEFAULT_MS = 200; // §4 preset default intercept
export const FITTS_B_DEFAULT_MS = 150; // §4 preset default slope
export const TEXT_SCALE_MIN = 1; // api-contracts §10A presentation.text_scale minimum (D-49); never below 1
export const TEXT_SCALE_MAX = 4; // api-contracts §10A presentation.text_scale maximum (D-49)

// ---- Text limits (D-93) ----------------------------------------------------------------------
export const MODEL_TEXT_MAX_CHARS = 300; // the longest model-written sentence (a reword of copy is never longer)
export const PEER_NAME_MAX_CHARS = 64; // the longest peer name shown or sent: a hotel, site or person; more is padding or attack

// ---- Date window (proposed; the catalog's ss-date reads it when a date field has no min and max) --------
export const DATE_DEFAULT_WINDOW_DAYS = 365; // today through today + N: always crosses the next January, so the year list is never one year

// ---- §6 Performance budgets ----------------------------------------------------------------
export const FIRST_SCREEN_BUDGET_MS = 400; // §6 p95
export const SHIPPED_CHANGE_BUDGET_MS = 100; // §6 p95
export const LIVE_LAYOUT_BUDGET_MS = 6_000; // §6 p95, rare path
export const AUDIT_BUDGET_MS = 150; // §6 per screen in the sandbox
export const SPOKEN_FIRST_SENTENCE_MS = 4_000; // §6 p95
export const CORE_GZIP_KB = 120; // §6 core bundle size
export const LONG_TASK_MAX_MS = 200; // §6 input responsiveness

// ---- Compile and audit limits (D-71) ---------------------------------------------------------
export const PLAN_MAX_BYTES = 4_096; // api-contracts §5 "Size <= 4 KB": a ScreenPlan larger than this is refused
export const AUDIT_TIMEOUT_MS = 4_000; // hard stop for the sandboxed audit; AUDIT_BUDGET_MS is the p95 it guards

// ---- §8 Steward and privacy ----------------------------------------------------------------
export const PRESET_PREFIX_MAX_CHARS = 40; // §8 the preset tag stays short; consent shows the full request text (D-49)
export const PLAN_CACHE_DAYS = 7; // §8 local plans refresh weekly
export const ANALYTICS_K_MIN = 20; // §8 (P1) k-anonymity for owner analytics

// ---- §10B Live announcements ---------------------------------------------------------------
export const ANNOUNCE_MIN_GAP_MS = 250; // §10B screen readers drop rapid updates
export const MAX_LIVE_REGIONS_PER_SCREEN = 2; // §10B log plus status

// ---- §10C CRUSE mapping limits -------------------------------------------------------------
export const PEER_TABLE_MAX_ROWS_FEW = 5; // §10C one/few chunking
export const PEER_TABLE_MAX_ROWS_ALL = 20; // §10C all chunking
export const PEER_CHOICE_CARDS_MAX = CARDS_MAX; // §10C consistency with CARDS_MAX
export const PEER_TEXT_MAX_CHARS = 2_000; // §10C per block; "Read more"
export const PEER_TOTAL_MAX_CHARS = 20_000; // §10C all peer text on one screen, ten blocks (D-149); the rest is listed as not adapted

// ---- §10D Storage limits -------------------------------------------------------------------
export const PROFILE_MAX_BYTES = 2_048; // §10D small, inspectable
export const PLAN_CACHE_MAX_ENTRIES = 200; // §10D bounded IndexedDB use
export const FLOW_EVENTS_MAX = 500; // §10D per session; bounds replay size
export const VAULT_MAX_FIELDS = 10; // §10D only what bookings need

/** Doc-style access (`T.HOLD_WARNING_MS`, config §10K). Same values as the named exports. */
export const T = {
  DWELL_MS, DWELL_COOLDOWN_MS, MAGNET_RADIUS_PX, VOICE_ACCEPT, VOICE_MARGIN,
  VOICE_TOKEN_WEIGHT, VOICE_ASK_MIN, VOICE_MAX_CHARS,
  ONE_EURO_MIN_CUTOFF_HZ, ONE_EURO_BETA, HEAD_GAIN, HEAD_FPS_TARGET,
  SMILE_GESTURE_THRESHOLD, SMILE_GESTURE_HOLD_MS,
  SLOW_NOTICE_MS, STILL_WORKING_MS, TURN_SLOW_MS, PARTNER_ABANDON_MS, RECONCILE_FIRST_MS,
  RECONCILE_SECOND_MS, HOLD_WARNING_MS, HOLD_DURATION_MS, UNDO_WINDOW_MS,
  TARGET_ERROR_RATE, CALIBRATION_TARGETS, CALIBRATION_MIN_R2, TARGET_SIZES_PX, MIN_TARGET_PX,
  LARGE_MODE_MIN_TARGET_PX, CHUNK_LIMIT_ONE, CHUNK_LIMIT_FEW, CHUNK_LIMIT_ALL, CARDS_MAX,
  HICK_K_MS, SCREEN_COST_MS, OVERFLOW_LAMBDA, FITTS_A_DEFAULT_MS, FITTS_B_DEFAULT_MS,
  TEXT_SCALE_MIN, TEXT_SCALE_MAX,
  FIRST_SCREEN_BUDGET_MS, SHIPPED_CHANGE_BUDGET_MS, LIVE_LAYOUT_BUDGET_MS, AUDIT_BUDGET_MS,
  SPOKEN_FIRST_SENTENCE_MS, CORE_GZIP_KB, LONG_TASK_MAX_MS,
  PLAN_MAX_BYTES, AUDIT_TIMEOUT_MS, MODEL_TEXT_MAX_CHARS, PEER_NAME_MAX_CHARS, DATE_DEFAULT_WINDOW_DAYS,
  PRESET_PREFIX_MAX_CHARS, PLAN_CACHE_DAYS, ANALYTICS_K_MIN,
  ANNOUNCE_MIN_GAP_MS, MAX_LIVE_REGIONS_PER_SCREEN,
  PEER_TABLE_MAX_ROWS_FEW, PEER_TABLE_MAX_ROWS_ALL, PEER_CHOICE_CARDS_MAX, PEER_TEXT_MAX_CHARS, PEER_TOTAL_MAX_CHARS,
  PROFILE_MAX_BYTES, PLAN_CACHE_MAX_ENTRIES, FLOW_EVENTS_MAX, VAULT_MAX_FIELDS,
} as const;

export type ThresholdValues = Readonly<Record<string, number | readonly number[]>>;

const POS: readonly [number, number] = [Number.MIN_VALUE, Number.POSITIVE_INFINITY];
const INF = Number.POSITIVE_INFINITY;

/**
 * Safe range [min, max] per number, from the "Allowed range" column of config §2–§8.
 * Rows with no doc range use `POS` (finite check only) or a sanity bound noted inline.
 */
const RANGES: Readonly<Record<string, readonly [number, number]>> = {
  DWELL_MS: [500, 1_200], DWELL_COOLDOWN_MS: [400, 1_000], MAGNET_RADIUS_PX: [32, 72],
  VOICE_ACCEPT: [0.65, 0.85], VOICE_MARGIN: [0.05, 0.2],
  VOICE_TOKEN_WEIGHT: [0.5, 0.8], VOICE_ASK_MIN: [0.3, 0.6], VOICE_MAX_CHARS: [200, 1_000],
  ONE_EURO_MIN_CUTOFF_HZ: [0.5, 2], ONE_EURO_BETA: [0.001, 0.02], HEAD_GAIN: [1.5, 4],
  HEAD_FPS_TARGET: [15, 30], SMILE_GESTURE_THRESHOLD: [0.5, 0.8], SMILE_GESTURE_HOLD_MS: [200, 600],
  SLOW_NOTICE_MS: [700, 1_500], STILL_WORKING_MS: [3_000, 8_000], TURN_SLOW_MS: [4_000, 10_000],
  PARTNER_ABANDON_MS: [15_000, 40_000], RECONCILE_FIRST_MS: [2_000, 5_000],
  RECONCILE_SECOND_MS: [10_000, 30_000], HOLD_WARNING_MS: [60_000, 300_000],
  HOLD_DURATION_MS: [60_000, INF], // site-defined; floor keeps the warning <= duration / 3 meaningful
  UNDO_WINDOW_MS: [5_000, 30_000],
  TARGET_ERROR_RATE: [0.02, 0.08], CALIBRATION_TARGETS: [9, 20], CALIBRATION_MIN_R2: [0.3, 0.7],
  MIN_TARGET_PX: [44, INF], // WCAG 2.5.8 needs >= 24; the never-tune floor is 44 (§10L)
  LARGE_MODE_MIN_TARGET_PX: [56, INF],
  CHUNK_LIMIT_ONE: [1, 1], CHUNK_LIMIT_FEW: [2, 4], CHUNK_LIMIT_ALL: [INF, INF],
  CARDS_MAX: [2, 4], HICK_K_MS: [100, 250], SCREEN_COST_MS: [600, 2_000],
  OVERFLOW_LAMBDA: POS, FITTS_A_DEFAULT_MS: POS, FITTS_B_DEFAULT_MS: POS,
  // Fixed: the NeedsProfile schema hard-codes 1 and 4, so moving either one desyncs the contract.
  TEXT_SCALE_MIN: [1, 1], TEXT_SCALE_MAX: [4, 4],
  FIRST_SCREEN_BUDGET_MS: [300, 600], SHIPPED_CHANGE_BUDGET_MS: [50, 150],
  LIVE_LAYOUT_BUDGET_MS: [4_000, 8_000], AUDIT_BUDGET_MS: [Number.MIN_VALUE, 250],
  SPOKEN_FIRST_SENTENCE_MS: [3_000, 6_000], CORE_GZIP_KB: [100, 140],
  LONG_TASK_MAX_MS: [Number.MIN_VALUE, 200],
  PLAN_MAX_BYTES: [2_048, 16_384], AUDIT_TIMEOUT_MS: [2_000, 10_000], // D-71
  MODEL_TEXT_MAX_CHARS: [150, 600], PEER_NAME_MAX_CHARS: [32, 120], // D-93
  DATE_DEFAULT_WINDOW_DAYS: [30, 730], // a month is too short to cross a year end; two years is a booking horizon no site offers by default
  PRESET_PREFIX_MAX_CHARS: POS,
  PLAN_CACHE_DAYS: [1, 30], // no doc range: sanity bound
  ANALYTICS_K_MIN: [20, INF], // P1 floor from the doc value
  ANNOUNCE_MIN_GAP_MS: [100, 1_000], // no doc range: sanity bound
  MAX_LIVE_REGIONS_PER_SCREEN: [2, 2], // §10B predictability: log plus status
  PEER_TABLE_MAX_ROWS_FEW: POS, PEER_TABLE_MAX_ROWS_ALL: POS, PEER_CHOICE_CARDS_MAX: [2, 4],
  PEER_TEXT_MAX_CHARS: POS, PEER_TOTAL_MAX_CHARS: [4_000, 100_000], // D-149: two blocks at the least, a book chapter at the most
  PROFILE_MAX_BYTES: POS, PLAN_CACHE_MAX_ENTRIES: POS,
  FLOW_EVENTS_MAX: POS, VAULT_MAX_FIELDS: POS,
};

/** Every violation as a short message naming the threshold. Empty array means the config is sane. */
export function validateThresholds(values: ThresholdValues = T): readonly string[] {
  const bad: string[] = [];
  const num = (k: string): number => {
    const v = values[k];
    return typeof v === 'number' ? v : Number.NaN;
  };
  for (const [k, [lo, hi]] of Object.entries(RANGES)) {
    const v = num(k);
    // NaN fails every comparison, so a missing or non-numeric value is reported too.
    if (!(v >= lo && v <= hi)) bad.push(`${k} out of range`);
  }
  const sizes = values['TARGET_SIZES_PX'];
  const asc = Array.isArray(sizes) && sizes.length > 0 && sizes.every((s, i) => s >= num('MIN_TARGET_PX') && (i === 0 || s > (sizes[i - 1] ?? INF)));
  if (!asc) bad.push('TARGET_SIZES_PX must be ascending and >= MIN_TARGET_PX');
  // Interactions, config §10F.
  const lt = (a: string, b: string, k = 1): void => {
    if (!(num(a) * k <= num(b))) bad.push(`${a} must not exceed ${b}`);
  };
  lt('HOLD_WARNING_MS', 'HOLD_DURATION_MS', 3);
  lt('RECONCILE_FIRST_MS', 'RECONCILE_SECOND_MS');
  lt('SLOW_NOTICE_MS', 'STILL_WORKING_MS');
  lt('VOICE_ASK_MIN', 'VOICE_ACCEPT');
  // Sound alone (the phonetic part) must never reach the floor for "Did you mean", let alone the accept score.
  if (!(1 - num('VOICE_TOKEN_WEIGHT') < num('VOICE_ASK_MIN'))) bad.push('VOICE_ASK_MIN must exceed 1 - VOICE_TOKEN_WEIGHT');
  lt('MIN_TARGET_PX', 'LARGE_MODE_MIN_TARGET_PX');
  lt('CHUNK_LIMIT_ONE', 'CHUNK_LIMIT_FEW');
  return bad;
}

/** Development boot check (config §10J). */
export function assertThresholds(values: ThresholdValues = T): void {
  const bad = validateThresholds(values);
  if (bad.length > 0) throw new Error(`Config invalid: ${bad.join('; ')}`);
}
