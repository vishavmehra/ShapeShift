/**
 * Test-only bundle entry (never shipped). It exposes the core modules the seam test page needs as
 * the global `ShapeshiftCore`, so the page can attach the real ports to the real runtime without a
 * build step of its own. Built by tests/support/global-setup.ts into tests/seams/dist/core.js.
 * Nothing here imports the runtime: only the page does (tests/seams/page.mjs).
 */
import en from '../../packages/core/src/copy/en.json';

export { attachRuntime } from '../../packages/core/src/boot';
export { registerCatalog } from '../../packages/core/src/catalog/register';
export { createCopyText } from '../../packages/core/src/ports/dialog-presenters';
// The Concierge output path (tests/e2e/concierge.spec.ts mounts it on the real turn port).
export { defineSsLog } from '../../packages/core/src/catalog/ss-log';
export { mountConcierge } from '../../packages/core/src/concierge';
export { buildStepContext } from '../../packages/core/src/ports/turn-context';
export { missingSeams } from '../../packages/core/src/ports/runtime-engine';
export { buildCopyTable } from '../../packages/core/src/text/tables';
export { createVault } from '../../packages/core/src/vault/vault';
export { en };
