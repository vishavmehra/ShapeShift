// The glue every site writes between the Controller and its shell, once and tested (shell-hook.txt 3, 3a).
//
// The Controller asks a `ShapedSite` to show the shaped page in a look, hide it, and take focus back to its h1. A site
// answers by starting its shell (startSite) the first time, and afterwards by changing the look of the shell that is
// already running, which draws the same step again with every answer kept. This file holds exactly that and nothing else:
// what "start" means for a site (its files, its surface, the runtime it boots on) stays in the site's own glue, and the shell
// is reached only through the two small seams below. Pure: no DOM, no storage, no runtime object.
//
// Rules it keeps (flow.md S-50, S-51, privacy.md §7):
//  - the shell starts LAZILY, on the first show: a visitor who never opts in never loads it;
//  - two shows at once start it once;
//  - a start that fails rejects, and the Controller then fails open (original page, a way back); the next show tries again;
//  - `release()` stops the shell and forgets it, so after Forget me the next visitor's first step is a new one, not the last
//    visitor's step with their answers still in it (pass it to `createWiper({ clear: [shaped.release] })`).
import type { ShapedSite } from '../controller/types';
import type { NeedsMap, PresetFamily } from '../types';

/** The running shell, as much of it as the glue needs (a `SiteBoot` from startSite fits once `setMode` takes the needs). */
export interface RunningShell {
  /** The new look, then the current step again with every answer kept. Rejects when the step cannot be shown. */
  setMode(mode: PresetFamily, needs: NeedsMap): Promise<void>;
  stop(): void;
}

export interface ShapedSiteDeps {
  /** Boots the shell in `mode` with the visitor's measured `needs`. Rejects when it cannot start (a file did not load, a rule refused). */
  readonly start: (mode: PresetFamily, needs: NeedsMap) => Promise<RunningShell>;
  /** Hides the shaped page and puts the visitor on the original, focus on its h1 (`surface.showOriginal()`). */
  readonly hide: () => void;
  /** Puts focus on the shaped page's current h1. */
  readonly focusHeading: () => void;
}

export interface ShapedSiteHandle extends ShapedSite {
  /** Stops the shell and forgets it; the next `show` starts a new one. */
  release(): void;
}

export function createShapedSite(deps: ShapedSiteDeps): ShapedSiteHandle {
  let running: RunningShell | null = null;
  let starting: Promise<RunningShell> | null = null;
  /** Bumped by `release`, so a start that finishes after it is stopped instead of kept. */
  let epoch = 0;

  async function boot(mode: PresetFamily, needs: NeedsMap): Promise<RunningShell> {
    const mine = epoch;
    const shell = await deps.start(mode, needs);
    if (epoch !== mine) {
      shell.stop();
      throw new Error('released while starting');
    }
    running = shell;
    return shell;
  }

  return {
    async show(mode, needs = {}) {
      if (running === null && starting === null) {
        starting = boot(mode, needs);
        try {
          await starting;
        } finally {
          starting = null;
        }
        return; // started in the look it was asked for
      }
      const shell = running ?? (await starting);
      await shell?.setMode(mode, needs);
    },
    hide: deps.hide,
    focusHeading: deps.focusHeading,
    release() {
      epoch += 1;
      const shell = running;
      running = null;
      shell?.stop();
    },
  };
}
