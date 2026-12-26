/**
 * Test-only bundle entry (never shipped). The catalog fixture entry registers the catalog and sets up
 * window.ssFixture (mount, runAxe, events); this adds the four elements that registerCatalog does not define yet
 * (main wires them in with the shell hook, scratchpad/integration/b6/shell-hook.txt).
 */
import '../../../packages/core/test/catalog/fixture/entry';
import { defineSsHelp } from '../../../packages/core/src/catalog/ss-help';
import { defineSsProgress } from '../../../packages/core/src/catalog/ss-progress';
import { defineSsTrust } from '../../../packages/core/src/catalog/ss-trust';
import { defineSsUndo } from '../../../packages/core/src/catalog/ss-undo';

// The real renderer over a review with $vault lines, for review-guest.pw.ts.
import './review-entry';

defineSsProgress();
defineSsUndo();
defineSsHelp();
defineSsTrust();

// The page-language and title helpers, for page-meta.pw.ts (it drives them in a real document).
import { captureMeta, headingOf, langOf, restoreMeta, setPageMeta, titleOf } from '../../../packages/core/src/dom/lang-title';

const ssMeta = { captureMeta, headingOf, langOf, restoreMeta, setPageMeta, titleOf };

// A stepper press said through one status line (B-054), for stepper-status.pw.ts: the real binder, the real
// catalog copy, and the real ss-status element standing in for the engine's committer.
import { copyText } from '../../../packages/core/src/catalog/catalog-copy';
import { bindStepperStatus } from '../../../packages/core/src/dom/stepper-status';

const ssStepperStatus = {
  /** Binds the fixture root; every line said is set as the message of the first ss-status in it. Returns the number of lines said so far. */
  bind(): () => number {
    const root = document.getElementById('ss-fixture-root') as HTMLElement;
    let said = 0;
    bindStepperStatus(
      root,
      (text) => {
        said += 1;
        const status = root.querySelector('ss-status');
        status?.setAttribute('message', text); // the engine's committer does the same: the text is a copy line, never markup
      },
      (label, value) => copyText('field.stepper.value', [label, value]),
    );
    return () => said;
  },
};
// English runs inside a Hindi screen (T-620, T-625), for language-runs.pw.ts: the real pass and the real observer.
import { markLanguageRuns, observeLanguageRuns } from '../../../packages/core/src/compile/render/language-runs';

const ssRuns = {
  mark: (): void => markLanguageRuns(document.getElementById('ss-fixture-root') as HTMLElement, document),
  observe: (): void => void observeLanguageRuns(document.getElementById('ss-fixture-root') as HTMLElement),
};
let saidSoFar: () => number = () => 0;
declare global {
  interface Window {
    ssMeta: typeof ssMeta;
    ssStepperStatus: { bind(): void; said(): number };
    ssRuns: typeof ssRuns;
  }
}
window.ssMeta = ssMeta;
window.ssRuns = ssRuns;
window.ssStepperStatus = {
  bind: () => {
    saidSoFar = ssStepperStatus.bind();
  },
  said: () => saidSoFar(),
};
