/**
 * Page-weight budgets. The numbers live in packages/core/src/config/thresholds.ts (R9, with ranges and the performance.md / assets.md
 * citations); this file only turns kilobytes into bytes (KB is 1024, as tools/build-core.mjs and PF-10 count) and names the paths a
 * model or the proxy would be fetched from.
 */
import {
  FIRST_LOAD_KB_NO_PROFILE, FIRST_LOAD_KB_WITH_PROFILE, FIRST_LOAD_REQUESTS_NO_PROFILE, FIRST_LOAD_REQUESTS_WITH_PROFILE,
  FONTS_MAX_KB, ICONS_MAX_KB,
} from '../../../packages/core/src/config/thresholds';

const KB = 1024;
/** performance.md §9C, "Hotel (no profile)" and "Hotel (with profile)": first load transfer excluding models, and request counts. */
export const FIRST_LOAD = {
  noProfile: { bytes: FIRST_LOAD_KB_NO_PROFILE * KB, requests: FIRST_LOAD_REQUESTS_NO_PROFILE },
  withProfile: { bytes: FIRST_LOAD_KB_WITH_PROFILE * KB, requests: FIRST_LOAD_REQUESTS_WITH_PROFILE },
} as const;
/** assets.md §9D "Asset size budget summary": icons, fonts (0 KB: system fonts). */
export const ICONS_MAX_BYTES = ICONS_MAX_KB * KB;
export const FONTS_MAX_BYTES = FONTS_MAX_KB * KB;
/** assets.md §9D: models only after opt-in. Zero is the rule itself, not a tunable. */
export const MODEL_BYTES_BEFORE_OPT_IN = 0;
/** Files of the voice and head models and their runtimes (the hotel's shapeshift/models folder, the head and voice modules and the voice worker) and the model proxy. */
export const MODEL_PATH = /\/shapeshift\/models\/|\/shapeshift-(head|voice|voice-worker)\.js$|\.(onnx|task|tflite|gguf)$/;
export const PROXY_PATH = /^\/llm\//;

/**
 * performance.md §9B memory budgets and the §3.2 screen-size rule. PENDING `thresholds.ts` (R9): the numbers are the document's, here
 * only until the coordinator approves the constants (request: scratchpad/integration/b9b/thresholds-request.txt). Same standing as
 * PF-05's 2 s and PF-07's 10 ms (performance.md §9.2). Move them, do not copy them.
 */
export const HEAP_MAX_BYTES = 15 * 1024 * 1024; // §9B "Core engine + catalog": at most 15 MB of JS heap
export const SCREEN_NODES_MAX = 300; // §3.2: at most 300 DOM nodes in one screen

/**
 * performance.md §9A Core Web Vitals (lab values) and §9C page weights for the pages PF-12 does not read. PENDING `thresholds.ts` (R9):
 * request items 4 to 7 in scratchpad/integration/b9b/thresholds-request.txt. Move them, do not copy them.
 */
export const LCP_MAX_MS = 2_000; // §9A: largest contentful paint, mid mobile
export const INP_SHAPED_MAX_MS = 100; // §9A: interaction to next paint on a shaped screen (matches the shipped-change budget)
export const INP_ORIGINAL_MAX_MS = 200; // §9A: the same on the original page
export const CLS_MAX = 0.05; // §9A: cumulative layout shift
export const TBT_MAX_MS = 150; // §9A: total blocking time in the lab
/** §9C "Steward landing" and "Taxi": first load transfer excluding models (200 KB), and requests (15). */
export const OTHER_PAGES = { taxi: { bytes: 200 * KB, requests: 15 }, steward: { bytes: 200 * KB, requests: 15 } } as const;

/** performance.md §9D: shipped plans "bundled in one JSON (about 30 KB)" and served `Cache-Control: max-age=300`. PENDING `thresholds.ts` (request item 8). */
export const PLAN_BUNDLE_MAX_BYTES = 30 * KB;
export const ATTEST_MAX_AGE_S = 300;

/**
 * performance.md §9.2 PF-08 and PF-09, moved here from tests/head/head-cpu.pw.ts and tests/voice/voice-latency.pw.ts (b4b, D-208, NEW-26). Test constants, not product
 * numbers: the head loop's own governor limits are HEAD_CPU_BUDGET_PERCENT and HEAD_FPS_LOW in thresholds.ts; these are what the spec holds the PAGE to. PENDING
 * `thresholds.ts` (R9) like the rows above. Move them, do not copy them.
 */
export const CPU_MAX_SHARE = 0.3; // PF-08: "head loop <= 30% of one core" over 60 s (the page's main thread, wider than the loop's own work)
export const TRANSCRIPT_MAX_MS = 1_000; // PF-09: "voice 3 s utterance, transcript <= 1 s" (the worst of the rounds)
