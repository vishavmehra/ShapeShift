// The `?ss_debug=1` panel as a shell extension (technical-doc §8, security.md §4; T-696, T-701): FlowState, the layout class, the plan source and the
// audit record, plus `.ssreplay` drop-in replay (debug/replay.ts). DEVELOPMENT BUILDS ONLY: it is off unless the build asks for it, the generated flag
// `__SS_DEBUG__` (tools/lib/build-env.mjs: true only for SS_DEBUG=1 in a local or preview build, false in production, and SS_DEBUG in production is a build error;
// faults being allowed does not turn it on, env.template.md 10A). The flag is read the closed way (`typeof ... === 'boolean' && ...`), first thing in the hook, so a build that does not define it (a test, a tool) allows
// nothing and a production bundle folds the whole branch, and the panel code with it, away (proved in test/shell/ext/debug.test.ts).
// What it shows is facts that hold no answer, value, profile field or ability value (debug/flow-facts.ts, screen-facts.ts; R6). It is an extra: a
// store listener that throws would break the booking, so every repaint is guarded. It reads storage nowhere, makes no request, and moves no focus (R7).
import { planHash } from '../../compile/plan-hash';
import { currentAuditRecord } from '../../debug/audit-record';
import { isDebugRequested } from '../../debug/debug-flag';
import { createDebugPanel, type DebugPanel, type ReplayInput } from '../../debug/debug-panel';
import { flowFacts } from '../../debug/flow-facts';
import { panelWords } from '../../debug/panel-words';
import { exportReplay, parseReplay, replayFileFits, runReplay } from '../../debug/replay';
import { downloadReplay } from '../../debug/replay-download';
import { screenFacts, type ScreenFacts } from '../../debug/screen-facts';
import type { BootContext, ShellExtension } from '../extensions';

declare const __SS_DEBUG__: boolean | undefined;

interface Live {
  readonly panel: DebugPanel;
  screen: ScreenFacts | null;
  /** Bumped by every screen: a hash that finishes for an older screen is dropped. */
  turn: number;
  paint(): void;
}
let live: Live | null = null;

function mount(ctx: BootContext): (() => void) | undefined {
  const doc = ctx.root.ownerDocument;
  const words = panelWords((key) => ctx.copyFor(ctx.locale)(key));
  if (words === null) return undefined; // no words, no panel: a string is never made up here
  const store = ctx.store;
  const open = (file: ReplayInput): void =>
    file.size !== undefined && !replayFileFits(file.size)
      ? panel.showRefusal('too_long')
      : void file.text().then(
      (text) => {
        const parsed = parseReplay(text, store.graph);
        if (parsed.ok) panel.showReplay(runReplay(store.graph, parsed.events));
        else panel.showRefusal(parsed.reason);
      },
      () => panel.showRefusal('not_json'),
    );
  const panel = createDebugPanel(doc, words, { open, save: () => downloadReplay(doc, exportReplay(store.graph, store.events())) });
  const state: Live = {
    panel,
    screen: null,
    turn: 0,
    paint() {
      try {
        panel.update({ flow: flowFacts(store.state()), screen: state.screen, audit: currentAuditRecord() });
      } catch {
        // the panel is an extra: a repaint that fails must never reach the flow
      }
    },
  };
  live = state;
  const stopListening = store.subscribe(() => state.paint());
  state.paint();
  return () => {
    stopListening();
    state.turn += 1;
    panel.element.remove();
    if (live === state) live = null;
  };
}

export const debugExtension: ShellExtension = {
  onBoot(ctx) {
    const allowed = typeof __SS_DEBUG__ === 'boolean' && __SS_DEBUG__;
    // `allowed &&` comes first on purpose: with the flag false the whole condition is a constant and the build drops `mount` and the panel with it.
    return allowed && isDebugRequested(ctx.root.ownerDocument.defaultView?.location.search ?? '', allowed) ? mount(ctx) : undefined;
  },
  footerControls() {
    return live === null ? [] : [live.panel.element];
  },
  onScreen(screen) {
    // One conditional expression on the define, with the work in `track`: a production build drops it, and screenFacts with it (test/debug/fault-fold.test.ts).
    return typeof __SS_DEBUG__ === 'boolean' && __SS_DEBUG__ ? track(screen) : undefined;
  },
};

function track(screen: Parameters<NonNullable<ShellExtension['onScreen']>>[0]): void {
  const now = live;
  if (now === null) return;
  now.turn += 1;
  const mine = now.turn;
  now.screen = null; // the old screen is gone; the new one is reported once its hash is known (a few milliseconds)
  now.paint();
  // ponytail: a failed hash leaves "no screen yet" rather than a made-up one; WebCrypto is there on https and localhost.
  void planHash(screen.plan).then(
    (hash) => {
      if (live !== now || now.turn !== mine) return;
      now.screen = screenFacts(screen, hash);
      now.paint();
    },
    () => undefined,
  );
}
