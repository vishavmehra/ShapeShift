// The head agent's one door into core: the headless export (core src/headless.ts), a pure re-export of the head pipeline
// (the One Euro filter, the target magnet and the dwell: the very functions the product runs, coordinator decision 2).
// The CLI boundary (architecture.md 4.3) forbids `input/` imports, and core's public entry cannot load in Node (it builds the
// DOM catalog), so this is the module both sides agreed on. The numbers are thresholds.ts's and are imported from there directly.
export { createPipeline, DEFAULT_PIPELINE } from '../../../core/src/headless';
export type { PipelineParams, HeadTarget } from '../../../core/src/headless';
