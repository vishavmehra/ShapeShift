/**
 * Test-only bundle entry (never shipped). The catalog fixture entry registers the catalog and sets up window.ssFixture
 * (mount, runAxe); this adds the elements that registerCatalog does not define, and the test-session banner. Add a define*
 * call here with each new component, and a row in ../components.ts.
 */
import '../../../packages/core/test/catalog/fixture/entry';
import { copyText } from '../../../packages/core/src/catalog/catalog-copy';
import { defineSsCalibrate } from '../../../packages/core/src/catalog/ss-calibrate';
import { installSessionBanner } from '../../../packages/core/src/debug/session-banner';

defineSsCalibrate();

/** What the shell does with the link, the build flag and the copy table; `true` when a banner is on the page. */
function showBanner(search: string, allowed: boolean): boolean {
  return installSessionBanner(document, search, allowed, copyText('debug.session.banner')) !== null;
}
declare global {
  interface Window {
    ssBanner: typeof showBanner;
  }
}
window.ssBanner = showBanner;
