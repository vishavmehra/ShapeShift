// The headless export (NEW-14 / B7): the pure head-pointer pipeline, importable in Node with no DOM at import. The build-time
// regression agents (packages/cli) run the very functions the product runs (One Euro filter, target magnet, dwell), and the CLI
// boundary (architecture.md 4.3) forbids reaching into `input/` directly; the public entry (index.ts) loads the DOM catalog and
// cannot be imported in Node. Re-exports only: no code, no side effect, nothing here touches `window`, `document` or a camera.
export { createPipeline, DEFAULT_PIPELINE } from './input/head/pipeline';
export type { PipelineParams } from './input/head/pipeline';
export type { HeadTarget } from './input/head/types';
