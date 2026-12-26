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
export const ONE_EURO_D_CUTOFF_HZ = 1.0; // §2 One Euro derivative cutoff (technical-doc §5.8)
export const HEAD_GAIN_MIN = 1.5; // §2 a calibrated gain is clamped into HEAD_GAIN's range
export const HEAD_GAIN_MAX = 4.0; // §2
export const HEAD_VIDEO_WIDTH = 320; // §2 camera size asked for; enough for landmarks (performance §6.2)
export const HEAD_VIDEO_HEIGHT = 240; // §2
export const MAGNET_HYSTERESIS_PX = 12; // §2 capture holds this far past the radius; a rival must be this much nearer (D-151)
export const HEAD_POSE_HALF_RANGE = 0.25; // §2 face widths that reach the screen edge at gain 1 (D-151; tune with a real camera)
export const HEAD_CALIBRATION_SAMPLES = 30; // §2 frames averaged for the neutral centre, 1 s at 30 fps (D-151)
export const HEAD_CALIBRATION_MAX_SPREAD = 0.05; // §2 more spread means the head moved during calibration (D-151)
export const HEAD_LOST_FACE_MS = 500; // §2 no face this long: say so and freeze the pointer (D-151)
export const HEAD_MIN_FACE_WIDTH = 0.08; // §2 a smaller face is too far away to trust (D-151)
export const HEAD_TARGETS_MAX_AGE_MS = 500; // §2 targets re-read at least this often so a layout shift never leaves a stale rect (D-151)
export const HEAD_FPS_LOW = 15; // §2 the head loop's rate once it went over its CPU budget (performance.md 6.2 "drop to 15 fps above CPU budget"; NEW-30)
export const HEAD_CPU_BUDGET_PERCENT = 30; // §2 the most of one core the loop's own work may take before it drops to HEAD_FPS_LOW (performance.md 9.2 PF-08 "<= 30% one core"; NEW-30)
export const HEAD_CPU_WINDOW_MS = 1_000; // §2 how long a stretch of frames is judged over; lead choice, no doc source (NEW-30)
export const HEAD_RING_STEPS_REDUCED = 4; // §2 reduced motion: the dwell ring fills in fixed steps (D-151)
export const VOICE_MAX_UTTERANCE_MS = 8_000; // §2 caps recording and model input (performance §6.1 "max 8 s")
export const VOICE_MIN_UTTERANCE_MS = 200; // §2 shorter is a click, not speech
export const VOICE_MAX_TOKENS_PER_SEC = 6; // §2 bounds a runaway decode (Moonshine reference cap)
export const VOICE_SILENCE_RMS = 0.005; // §2 about -46 dBFS; below it no model run, so a silent mic never invents words. Low so quiet voices pass; tune on Set C clips
export const PROGRESS_STEP_PERCENT = 25; // §9.3 (performance.md 9.3, mobile): a download's percent text changes only at these steps, so a screen reader hears four short updates, not a stream (T-457)
export const DEVICE_MEMORY_LOW_GB = 2; // §9B (performance.md 9B memory budgets): at or under this many GB of navigator.deviceMemory voice and head warn before the first download (NEW-30)
export const VOICE_CAPTURE_FRAMES = 4_096; // §2 ScriptProcessor buffer, a power of two (about 85 ms at 48 kHz)

// ---- §3 Flow and timing --------------------------------------------------------------------
export const SLOW_NOTICE_MS = 1_000; // §3 silence beyond ~1 s feels broken
export const STILL_WORKING_MS = 5_000; // §3 reassurance for long actions
export const TURN_SLOW_MS = 6_000; // §3 "still thinking" for the Concierge
export const PARTNER_ABANDON_MS = 20_000; // §3 abandon a hung peer well under the 90 s spec limit
export const TURN_HISTORY_KEEP = 8; // §3 messages of history the model reads: four turns of a question and its reply (models.md §3.2); the runtime keeps 24
export const TURN_CIRCUIT_MS = 60_000; // §3 turns that keep failing for this long open the T-no-models tier (flow.md F-10); it closes on the next success or after this long, whichever is first
export const RECONCILE_FIRST_MS = 3_000; // §3 first reconcile read (R3)
export const RECONCILE_SECOND_MS = 15_000; // §3 second reconcile read (R3)
export const HOLD_WARNING_MS = 120_000; // §3 WCAG 2.2.1 warning before a hold expires
export const HOLD_DURATION_MS = 600_000; // §3 hotel default hold (site-defined; real expiry comes from the receipt)
export const UNDO_WINDOW_MS = 10_000; // §3 undo for reversible writes
export const TEACHBACK_MAX_TRIES = 3; // §3 one-step teach-back (flow.md S-12c): wrong answers allowed before the plain explanation and the way on; a third try never blocks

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
export const MERGED_PAGE_ROWS = 3; // §4 rows a merged page (large mode) may hold: check-in and nights share one, guests the next (design-doc §28)
export const DATE_ROWS = 2; // §4 rows one date question takes: day, month and year are three selects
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
export const LABEL_MAX_WORDS = 5; // config §10A, content §2 rule 2: a button reads at large sizes and is said aloud (copy lint)
export const HEADING_MAX_WORDS = 8; // config §10A: a heading is scanned, not read (copy lint)
export const PLAIN_SENTENCE_MAX_WORDS = 15; // config §10A, content §2 rule 3: plain mode, one idea per sentence (copy lint)
export const STANDARD_SENTENCE_MAX_WORDS = 25; // config §10A: the longest sentence in standard mode (copy lint)
export const ERROR_MAX_SENTENCES = 2; // config §10A, content §2 rule 5: what happened, then what to do (copy lint)

// ---- Concierge output (prompts §3.4 and §3.5; b2-concierge) ----------------------------------
export const CONCIERGE_MAX_SENTENCES = 5; // prompts §3.5 "render first 5 sentences + More": the rest sit behind a counted disclosure (I6)
export const CONCIERGE_QUESTION_MAX_CHARS = 500; // prompts §3.2 "Question: Visitor, <= 500 chars (UI limit)"
export const CONCIERGE_EVIDENCE_MAX_NODES = 5_000; // values read from tool and site data to check one sentence; bounds the work a hostile result can cause
export const CONCIERGE_CONTEXT_OPTIONS_MAX = 10; // prompts §9D "{{visibleOptions}}: max 10": the option names the model is told are on screen

// ---- Date window (proposed; the catalog's ss-date reads it when a date field has no min and max) --------
export const DATE_DEFAULT_WINDOW_DAYS = 365; // today through today + N: always crosses the next January, so the year list is never one year

// ---- Speech output (b5-speech-out; proposed, awaiting approval) ------------------------------
export const SPEECH_RATE = 1; // speechSynthesis rate: the voice's own natural pace (design-doc §20 "natural rate"); 1 is the API default

// ---- §6 Performance budgets ----------------------------------------------------------------
export const FIRST_SCREEN_BUDGET_MS = 400; // §6 p95
export const SHIPPED_CHANGE_BUDGET_MS = 100; // §6 p95
export const LIVE_LAYOUT_BUDGET_MS = 6_000; // §6 p95, rare path
export const SKELETON_AFTER_MS = 100; // §6 a screen not there after this long gets a skeleton with its heading; it must be up within 150 ms, and a signed screen (a few ms) never shows one
export const AUDIT_BUDGET_MS = 150; // §6 per screen in the sandbox
export const SPOKEN_FIRST_SENTENCE_MS = 4_000; // §6 p95
export const CORE_GZIP_KB = 120; // §6 core bundle size
export const LONG_TASK_MAX_MS = 200; // §6 input responsiveness
// Page weight (performance.md §9C network budgets per page; assets.md §9D). Transfer size excluding models; the perf suite (tests/perf) measures against these.
export const FIRST_LOAD_KB_NO_PROFILE = 250; // performance.md §9C "Hotel (no profile)"
export const FIRST_LOAD_KB_WITH_PROFILE = 300; // performance.md §9C "Hotel (with profile)"; assets.md §9D "Per page first load"
export const FIRST_LOAD_REQUESTS_NO_PROFILE = 20; // performance.md §9C
export const FIRST_LOAD_REQUESTS_WITH_PROFILE = 22; // performance.md §9C
export const ICONS_MAX_KB = 8; // assets.md §9D "Icons"
export const FONTS_MAX_KB = 0; // assets.md §9D "Fonts": system fonts only

// ---- Compile and audit limits (D-71) ---------------------------------------------------------
export const PLAN_MAX_BYTES = 4_096; // api-contracts §5 "Size <= 4 KB": a ScreenPlan larger than this is refused
export const AUDIT_TIMEOUT_MS = 4_000; // hard stop for the sandboxed audit of ONE screen; AUDIT_BUDGET_MS is the p95 it guards
export const AUDIT_WARM_TIMEOUT_MS = 20_000; // hard stop for building the reusable audit frame (frame, engine, axe); outside AUDIT_TIMEOUT_MS (NEW-12)

// ---- §8 Steward and privacy ----------------------------------------------------------------
export const PRESET_PREFIX_MAX_CHARS = 40; // §8 the preset tag stays short; consent shows the full request text (D-49)
export const PLAN_CACHE_DAYS = 7; // §8 local plans refresh weekly
export const ANALYTICS_K_MIN = 20; // §8 (P1) k-anonymity for owner analytics

// ---- §10B Live announcements ---------------------------------------------------------------
export const ANNOUNCE_MIN_GAP_MS = 250; // §10B screen readers drop rapid updates
export const MAX_LIVE_REGIONS_PER_SCREEN = 2; // §10B log plus status

// ---- Commit dialog arming (NEW-16) ---------------------------------------------------------
// A press on the confirmation dialog's buttons in the first DIALOG_ARM_MS after it opens is ignored (not queued): the common OS
// double-click interval is 500 ms, and a tremor or a double tap on "Book this room" must not act on a dialog the visitor has not seen.
export const DIALOG_ARM_MS = 500;

// ---- §10C CRUSE mapping limits -------------------------------------------------------------
export const PEER_TABLE_MAX_ROWS_FEW = 5; // §10C one/few chunking
export const PEER_TABLE_MAX_ROWS_ALL = 20; // §10C all chunking
export const PEER_CHOICE_CARDS_MAX = CARDS_MAX; // §10C consistency with CARDS_MAX
export const PEER_TEXT_MAX_CHARS = 2_000; // §10C per block; "Read more"
export const PEER_OPTIONS_MAX = 50; // §10C most options of one peer choice on a screen (D-150); the rest is listed as not adapted
export const PEER_TOTAL_MAX_CHARS = 20_000; // §10C all peer text on one screen, ten blocks (D-149); the rest is listed as not adapted

// ---- §10D Storage limits -------------------------------------------------------------------
export const PROFILE_MAX_BYTES = 2_048; // §10D small, inspectable
export const PLAN_CACHE_MAX_ENTRIES = 200; // §10D bounded IndexedDB use
export const FLOW_EVENTS_MAX = 500; // §10D per session; bounds replay size
export const REPLAY_FILE_MAX_BYTES = 262_144; // §10D largest .ssreplay file the ?ss_debug panel reads (NEW-25); a full session of 500 events is about 100 KB
export const VAULT_MAX_FIELDS = 10; // §10D only what bookings need

// ---- §10M Visitor control surface: calibration game and shared-computer mode (flow.md S-02) ----
export const CALIBRATION_WARMUP_TARGETS = 1; // §10M practice targets before the counted ones; they set the hand's start point and are not recorded
export const CALIBRATION_ARENA_HEIGHT_PX = 160; // §10M playing field height: the largest target (96 px) plus room to miss around it
export const CALIBRATION_ARENA_MAX_PX = 560; // §10M widest the field gets, so a wide screen does not turn the game into arm exercise
export const CALIBRATION_MIN_TRIAL_MS = 150; // §10M a tap sooner than this after a target appears is a bounce or a double press, not a movement: ignored
export const CSS_PX_PER_CM = 37.8; // §10M one CSS pixel is 1/96 inch, so 96 / 2.54; only for "about 2 cm wide" in words, screens scale it
export const KIOSK_IDLE_MS = 180_000; // §10M shared-computer mode: this long without a press or key starts the warning
export const KIOSK_WARN_MS = 30_000; // §10M the warning lasts this long before settings are cleared; WCAG 2.2.1 needs at least 20 s to extend
export const PROFILE_POINTER_MS_MAX = 2_000; // §10M the profile schema's upper bound for the fitted Fitts a and b (api-contracts §10A); a slower fit is kept at this

/** Doc-style access (`T.HOLD_WARNING_MS`, config §10K). Same values as the named exports. */
export const T = {
  DWELL_MS, DWELL_COOLDOWN_MS, MAGNET_RADIUS_PX, VOICE_ACCEPT, VOICE_MARGIN,
  VOICE_TOKEN_WEIGHT, VOICE_ASK_MIN, VOICE_MAX_CHARS,
  ONE_EURO_MIN_CUTOFF_HZ, ONE_EURO_BETA, HEAD_GAIN, HEAD_FPS_TARGET,
  SMILE_GESTURE_THRESHOLD, SMILE_GESTURE_HOLD_MS,
  ONE_EURO_D_CUTOFF_HZ, HEAD_GAIN_MIN, HEAD_GAIN_MAX, HEAD_VIDEO_WIDTH, HEAD_VIDEO_HEIGHT,
  MAGNET_HYSTERESIS_PX, HEAD_POSE_HALF_RANGE, HEAD_CALIBRATION_SAMPLES, HEAD_CALIBRATION_MAX_SPREAD,
  HEAD_LOST_FACE_MS, HEAD_MIN_FACE_WIDTH, HEAD_TARGETS_MAX_AGE_MS, HEAD_RING_STEPS_REDUCED,
  HEAD_FPS_LOW, HEAD_CPU_BUDGET_PERCENT, HEAD_CPU_WINDOW_MS,
  VOICE_MAX_UTTERANCE_MS, VOICE_MIN_UTTERANCE_MS, VOICE_MAX_TOKENS_PER_SEC, VOICE_SILENCE_RMS,
  VOICE_CAPTURE_FRAMES, PROGRESS_STEP_PERCENT, DEVICE_MEMORY_LOW_GB,
  SLOW_NOTICE_MS, STILL_WORKING_MS, TURN_SLOW_MS, PARTNER_ABANDON_MS, TURN_HISTORY_KEEP, TURN_CIRCUIT_MS, RECONCILE_FIRST_MS,
  RECONCILE_SECOND_MS, HOLD_WARNING_MS, HOLD_DURATION_MS, UNDO_WINDOW_MS, TEACHBACK_MAX_TRIES,
  TARGET_ERROR_RATE, CALIBRATION_TARGETS, CALIBRATION_MIN_R2, TARGET_SIZES_PX, MIN_TARGET_PX,
  LARGE_MODE_MIN_TARGET_PX, CHUNK_LIMIT_ONE, CHUNK_LIMIT_FEW, CHUNK_LIMIT_ALL, CARDS_MAX, MERGED_PAGE_ROWS, DATE_ROWS,
  HICK_K_MS, SCREEN_COST_MS, OVERFLOW_LAMBDA, FITTS_A_DEFAULT_MS, FITTS_B_DEFAULT_MS,
  TEXT_SCALE_MIN, TEXT_SCALE_MAX,
  FIRST_SCREEN_BUDGET_MS, SHIPPED_CHANGE_BUDGET_MS, LIVE_LAYOUT_BUDGET_MS, SKELETON_AFTER_MS, AUDIT_BUDGET_MS,
  SPOKEN_FIRST_SENTENCE_MS, CORE_GZIP_KB, LONG_TASK_MAX_MS,
  FIRST_LOAD_KB_NO_PROFILE, FIRST_LOAD_KB_WITH_PROFILE, FIRST_LOAD_REQUESTS_NO_PROFILE, FIRST_LOAD_REQUESTS_WITH_PROFILE,
  ICONS_MAX_KB, FONTS_MAX_KB,
  PLAN_MAX_BYTES, AUDIT_TIMEOUT_MS, AUDIT_WARM_TIMEOUT_MS, MODEL_TEXT_MAX_CHARS, PEER_NAME_MAX_CHARS, DATE_DEFAULT_WINDOW_DAYS,
  LABEL_MAX_WORDS, HEADING_MAX_WORDS, PLAIN_SENTENCE_MAX_WORDS, STANDARD_SENTENCE_MAX_WORDS, ERROR_MAX_SENTENCES,
  CONCIERGE_MAX_SENTENCES, CONCIERGE_QUESTION_MAX_CHARS, CONCIERGE_EVIDENCE_MAX_NODES, CONCIERGE_CONTEXT_OPTIONS_MAX,
  SPEECH_RATE,
  PRESET_PREFIX_MAX_CHARS, PLAN_CACHE_DAYS, ANALYTICS_K_MIN,
  ANNOUNCE_MIN_GAP_MS, MAX_LIVE_REGIONS_PER_SCREEN, DIALOG_ARM_MS,
  PEER_TABLE_MAX_ROWS_FEW, PEER_TABLE_MAX_ROWS_ALL, PEER_CHOICE_CARDS_MAX, PEER_TEXT_MAX_CHARS, PEER_OPTIONS_MAX, PEER_TOTAL_MAX_CHARS,
  PROFILE_MAX_BYTES, PLAN_CACHE_MAX_ENTRIES, FLOW_EVENTS_MAX, REPLAY_FILE_MAX_BYTES, VAULT_MAX_FIELDS,
  CALIBRATION_WARMUP_TARGETS, CALIBRATION_ARENA_HEIGHT_PX, CALIBRATION_ARENA_MAX_PX, CALIBRATION_MIN_TRIAL_MS,
  CSS_PX_PER_CM, KIOSK_IDLE_MS, KIOSK_WARN_MS, PROFILE_POINTER_MS_MAX,
} as const;

export type ThresholdValues = Readonly<Record<string, number | readonly number[]>>;

const POS: readonly [number, number] = [Number.MIN_VALUE, Number.POSITIVE_INFINITY];
const INF = Number.POSITIVE_INFINITY;

/**
 * Safe range [min, max] per number, from the "Allowed range" column of config §2–§8.
 * Rows with no doc range use `POS` (finite check only) or a sanity bound noted inline.
 */
// A function, not a constant: a production build never calls validateThresholds (index.ts), and a bundler drops an unused function but keeps an unused object literal.
const ranges = (): Readonly<Record<string, readonly [number, number]>> => ({
  DWELL_MS: [500, 1_200], DWELL_COOLDOWN_MS: [400, 1_000], MAGNET_RADIUS_PX: [32, 72],
  VOICE_ACCEPT: [0.65, 0.85], VOICE_MARGIN: [0.05, 0.2],
  VOICE_TOKEN_WEIGHT: [0.5, 0.8], VOICE_ASK_MIN: [0.3, 0.6], VOICE_MAX_CHARS: [200, 1_000],
  ONE_EURO_MIN_CUTOFF_HZ: [0.5, 2], ONE_EURO_BETA: [0.001, 0.02], HEAD_GAIN: [1.5, 4],
  HEAD_FPS_TARGET: [15, 30], SMILE_GESTURE_THRESHOLD: [0.5, 0.8], SMILE_GESTURE_HOLD_MS: [200, 600],
  ONE_EURO_D_CUTOFF_HZ: [0.5, 2], HEAD_GAIN_MIN: [1.5, 1.5], HEAD_GAIN_MAX: [4, 4], // the gain bounds are HEAD_GAIN's documented range
  HEAD_VIDEO_WIDTH: [160, 640], HEAD_VIDEO_HEIGHT: [120, 480], // below 160x120 landmarks get noisy; above 640x480 only costs CPU
  MAGNET_HYSTERESIS_PX: [4, 24], HEAD_POSE_HALF_RANGE: [0.1, 0.5], HEAD_CALIBRATION_SAMPLES: [15, 60],
  HEAD_CALIBRATION_MAX_SPREAD: [0.02, 0.1], HEAD_LOST_FACE_MS: [250, 1_500], HEAD_MIN_FACE_WIDTH: [0.05, 0.2],
  HEAD_TARGETS_MAX_AGE_MS: [250, 1_000], HEAD_RING_STEPS_REDUCED: [3, 5],
  HEAD_FPS_LOW: [10, 15], HEAD_CPU_BUDGET_PERCENT: [10, 50], HEAD_CPU_WINDOW_MS: [500, 5_000],
  DEVICE_MEMORY_LOW_GB: [1, 4], // navigator.deviceMemory reports 0.25, 0.5, 1, 2, 4, 8; 2 is the doc's value
  VOICE_MAX_UTTERANCE_MS: [3_000, 15_000], VOICE_MIN_UTTERANCE_MS: [100, 500], VOICE_MAX_TOKENS_PER_SEC: [4, 10],
  VOICE_SILENCE_RMS: [0.001, 0.02], VOICE_CAPTURE_FRAMES: [1_024, 8_192],
  PROGRESS_STEP_PERCENT: [10, 50], // no doc range: 25 is the doc's value; below 10 is a stream again, above 50 says almost nothing
  SLOW_NOTICE_MS: [700, 1_500], STILL_WORKING_MS: [3_000, 8_000], TURN_SLOW_MS: [4_000, 10_000],
  PARTNER_ABANDON_MS: [15_000, 40_000], TURN_HISTORY_KEEP: [4, 16], TURN_CIRCUIT_MS: [30_000, 120_000], RECONCILE_FIRST_MS: [2_000, 5_000],
  RECONCILE_SECOND_MS: [10_000, 30_000], HOLD_WARNING_MS: [60_000, 300_000],
  HOLD_DURATION_MS: [60_000, INF], // site-defined; floor keeps the warning <= duration / 3 meaningful
  UNDO_WINDOW_MS: [5_000, 30_000],
  TEACHBACK_MAX_TRIES: [2, 5], // flow.md S-12c says three; below 2 it never re-asks, above 5 a person who is confused is held too long
  TARGET_ERROR_RATE: [0.02, 0.08], CALIBRATION_TARGETS: [9, 20], CALIBRATION_MIN_R2: [0.3, 0.7],
  MIN_TARGET_PX: [44, INF], // WCAG 2.5.8 needs >= 24; the never-tune floor is 44 (§10L)
  LARGE_MODE_MIN_TARGET_PX: [56, INF],
  CHUNK_LIMIT_ONE: [1, 1], CHUNK_LIMIT_FEW: [2, 4], CHUNK_LIMIT_ALL: [INF, INF],
  CARDS_MAX: [2, 4], HICK_K_MS: [100, 250], SCREEN_COST_MS: [600, 2_000],
  MERGED_PAGE_ROWS: [2, 4], DATE_ROWS: [1, 3], // a page of a few rows stays one decision at a time; a date is never lighter than a stepper nor heavier than three rows
  OVERFLOW_LAMBDA: POS, FITTS_A_DEFAULT_MS: POS, FITTS_B_DEFAULT_MS: POS,
  // Fixed: the NeedsProfile schema hard-codes 1 and 4, so moving either one desyncs the contract.
  TEXT_SCALE_MIN: [1, 1], TEXT_SCALE_MAX: [4, 4],
  FIRST_SCREEN_BUDGET_MS: [300, 600], SHIPPED_CHANGE_BUDGET_MS: [50, 150],
  LIVE_LAYOUT_BUDGET_MS: [4_000, 8_000], SKELETON_AFTER_MS: [50, 150], AUDIT_BUDGET_MS: [Number.MIN_VALUE, 250],
  SPOKEN_FIRST_SENTENCE_MS: [3_000, 6_000], CORE_GZIP_KB: [100, 140],
  LONG_TASK_MAX_MS: [Number.MIN_VALUE, 200],
  // Page weight (performance.md §9C, assets.md §9D): no doc range column, so sanity bounds around the documented budget. A budget may tighten; above the upper bound a phone on a slow link pays for it.
  FIRST_LOAD_KB_NO_PROFILE: [150, 250], FIRST_LOAD_KB_WITH_PROFILE: [200, 300],
  FIRST_LOAD_REQUESTS_NO_PROFILE: [10, 20], FIRST_LOAD_REQUESTS_WITH_PROFILE: [12, 22],
  ICONS_MAX_KB: [4, 8], FONTS_MAX_KB: [0, 0], // fonts are fixed at none: system fonts only (assets.md §9D)
  PLAN_MAX_BYTES: [2_048, 16_384], AUDIT_TIMEOUT_MS: [2_000, 10_000], // D-71
  // Warm-up builds the frame, loads the engine and axe in it: WebKit under load measured 4-16 s for a whole cold audit (B5 perf batch), so 10 s is the least that does not fail a slow engine.
  AUDIT_WARM_TIMEOUT_MS: [10_000, 60_000],
  MODEL_TEXT_MAX_CHARS: [150, 600], PEER_NAME_MAX_CHARS: [32, 120], // D-93
  // Copy lint limits (config §10A has no range column: these are sanity bounds around the documented value).
  LABEL_MAX_WORDS: [3, 7], HEADING_MAX_WORDS: [5, 12], PLAIN_SENTENCE_MAX_WORDS: [10, 20],
  STANDARD_SENTENCE_MAX_WORDS: [18, 35], ERROR_MAX_SENTENCES: [1, 3],
  CONCIERGE_MAX_SENTENCES: [3, 8], CONCIERGE_QUESTION_MAX_CHARS: [100, 1_000], // prompts §3.2, §3.5: a short answer, a short question
  CONCIERGE_EVIDENCE_MAX_NODES: [500, 50_000], // a room list is a few hundred values; above 50 000 only a hostile result gets there
  CONCIERGE_CONTEXT_OPTIONS_MAX: [3, 20], // a model told of ten options can still name them; past twenty the prompt is a list, not a step
  DATE_DEFAULT_WINDOW_DAYS: [30, 730], // a month is too short to cross a year end; two years is a booking horizon no site offers by default
  SPEECH_RATE: [0.7, 1.3], // below 0.7 sentences drag and a listener loses the thread; above 1.3 a plain-words reader cannot follow (no doc range: sanity bound)
  PRESET_PREFIX_MAX_CHARS: POS,
  PLAN_CACHE_DAYS: [1, 30], // no doc range: sanity bound
  ANALYTICS_K_MIN: [20, INF], // P1 floor from the doc value
  ANNOUNCE_MIN_GAP_MS: [100, 1_000], // no doc range: sanity bound
  MAX_LIVE_REGIONS_PER_SCREEN: [2, 2], // §10B predictability: log plus status
  DIALOG_ARM_MS: [300, 1_000], // NEW-16: under 300 a quick double tap still lands; over 1 000 the visitor waits on a dialog already read
  PEER_TABLE_MAX_ROWS_FEW: POS, PEER_TABLE_MAX_ROWS_ALL: POS, PEER_CHOICE_CARDS_MAX: [2, 4],
  PEER_TEXT_MAX_CHARS: POS, PEER_OPTIONS_MAX: [10, 200], // D-150: a list a visitor can still scan, and a DOM a phone can still draw
  PEER_TOTAL_MAX_CHARS: [4_000, 100_000], // D-149: two blocks at the least, a book chapter at the most
  PROFILE_MAX_BYTES: POS, PLAN_CACHE_MAX_ENTRIES: POS,
  FLOW_EVENTS_MAX: POS, VAULT_MAX_FIELDS: POS,
  REPLAY_FILE_MAX_BYTES: [65_536, 1_048_576], // NEW-25: under 64 KB a long session no longer fits; over 1 MB a dropped file stalls a phone
  CALIBRATION_WARMUP_TARGETS: [1, 3], // none leaves the first counted trial without a start point; more than three is a chore
  CALIBRATION_ARENA_HEIGHT_PX: [112, 320], // below 112 the largest target (96 px) has no room to miss; above 320 the field needs vertical scrolling on a phone in landscape
  CALIBRATION_ARENA_MAX_PX: [320, 900], // no doc range: sanity bounds around a phone column and a laptop dialog
  CALIBRATION_MIN_TRIAL_MS: [80, 300], // no doc range: a fastest plausible choice reaction is above 150 ms
  CSS_PX_PER_CM: [30, 45], // 37.8 is exact for the CSS reference pixel; real screens differ a little (no doc range)
  KIOSK_IDLE_MS: [60_000, 900_000], KIOSK_WARN_MS: [20_000, 120_000], // WCAG 2.2.1: at least 20 s to extend
  PROFILE_POINTER_MS_MAX: [2_000, 2_000], // fixed: profile.schema.json hard-codes it, so moving it desyncs the contract
});

/** Every violation as a short message naming the threshold. Empty array means the config is sane. */
export function validateThresholds(values: ThresholdValues = T): readonly string[] {
  const bad: string[] = [];
  const num = (k: string): number => {
    const v = values[k];
    return typeof v === 'number' ? v : Number.NaN;
  };
  for (const [k, [lo, hi]] of Object.entries(ranges())) {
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
  lt('PLAIN_SENTENCE_MAX_WORDS', 'STANDARD_SENTENCE_MAX_WORDS');
  lt('VOICE_ASK_MIN', 'VOICE_ACCEPT');
  // Sound alone (the phonetic part) must never reach the floor for "Did you mean", let alone the accept score.
  if (!(1 - num('VOICE_TOKEN_WEIGHT') < num('VOICE_ASK_MIN'))) bad.push('VOICE_ASK_MIN must exceed 1 - VOICE_TOKEN_WEIGHT');
  lt('MIN_TARGET_PX', 'LARGE_MODE_MIN_TARGET_PX');
  lt('HEAD_FPS_LOW', 'HEAD_FPS_TARGET');
  lt('HEAD_GAIN_MIN', 'HEAD_GAIN');
  lt('HEAD_GAIN', 'HEAD_GAIN_MAX');
  lt('MAGNET_HYSTERESIS_PX', 'MAGNET_RADIUS_PX', 2); // keep the hysteresis under half the radius
  lt('VOICE_MIN_UTTERANCE_MS', 'VOICE_MAX_UTTERANCE_MS');
  const frames = num('VOICE_CAPTURE_FRAMES');
  if (!(Number.isInteger(Math.log2(frames)))) bad.push('VOICE_CAPTURE_FRAMES must be a power of two');
  lt('CHUNK_LIMIT_ONE', 'CHUNK_LIMIT_FEW');
  lt('DATE_ROWS', 'MERGED_PAGE_ROWS'); // a date question must fit a merged page by itself
  return bad;
}

/** Development boot check (config §10J). */
export function assertThresholds(values: ThresholdValues = T): void {
  const bad = validateThresholds(values);
  if (bad.length > 0) throw new Error(`Config invalid: ${bad.join('; ')}`);
}
