// The Concierge on the shell's extension hooks (ext-handout 2026-12-22; flow.md S-20; technical-doc §5.7).
// The visitor types or says a question, the turn port runs the agent (consent first, one turn at a time), and each
// answer sentence is checked against what the site said before it reaches the log (I4). This file only connects the
// pieces; the module is concierge/, the step context is ports/turn-context.ts.
//
//   boot            makes the (hidden) host in the footer strip, listens to the data store for evidence
//   first screen    the host shows and the panel is mounted (after the first screen, so a page that falls back to the
//                   original never shows a stray question box)
//   every screen    `screenChanged()`: the log holds its announcements while the new h1 is read (focus is the shell's)
//   `say` intent    a typed or spoken question reaches `concierge.say`
//   turn            `ctx.turn` only: an extension has no action queue, so it can never book (R2, D-115)
//   gen             `FlowState.gen` is read when the question is sent and handed back with `ConciergeProposed` (D-171)
//   suggestion      a tap on a SUGGEST button enters that step through the store, exactly as a tap on the step's own
//                   control does; the flow rules decide (taps.ts), the model never acts
//   speech          each vetted sentence goes to the speech controller if there is one (D-163); no controller, no work
// Fails closed: with no glossary the answer cannot be checked, so the panel is never mounted. A throw is the shell's
// to skip (extensions.ts); a failed mount switches the panel off for the page and leaves the booking alone.
// stop           Esc in the panel, or the visitor moving to another step, lets the running turn go (`turn.abandon('user')`, ports);
//                 every abandoned turn of the panel is recorded as `TurnAbandoned{gen, reason}`, so a suggestion that comes
//                 late is dropped by the reducer (flow.md S-20, D-171)
// site facts      `conciergeSite.currency` (a price the data gives without one) and `dataHref` (the same-site link shown once
//                 after a sentence that could not be shown) come from the site's glue; without them the check is looser, not off
// R6: no question, answer, typed value or vault key is logged, stored or put in a span. The evidence stays in this
// page (the same data the screens draw from) and is only compared with, never sent.
import { mountConcierge, type Concierge, type ConciergeDeps } from '../../concierge';
import type { DataStore } from '../../data/store';
import { planUtterances } from '../../output/plan-text';
import type { CopyText } from '../../ports/dialog-presenters';
import type { TurnPort } from '../../ports/turn-port';
import { buildStepContext } from '../../ports/turn-context';
import type { FlowGraph, Glossary, ScreenPlan } from '../../types';
import type { BootContext, ScreenShown, ShellExtension } from '../extensions';
import { speechOf } from '../speech-extension';

const CHOICES: ReadonlySet<string> = new Set(['ss-choice-list', 'ss-choice-cards']);
/** A row's own field, such as `$item.name`. Anything deeper is not a name the screen draws as a label. */
const ROW_FIELD = /^\$item\.([A-Za-z0-9_]+)$/u;
/** The copy table the prompts are written in: the base table is English. */
const PROMPT_LOCALE = 'en';

/**
 * Two things ports adds to the turn port (scratchpad/integration/b2/register.txt): `abandon()` lets the running turn go, and
 * `onUnavailable(listener)` tells when the proxy has been failing long enough to switch the tier to T-no-models (flow.md F-10).
 * Until ports has added them neither exists, and the panel simply has nothing to stop and no tier signal.
 */
type TierTurn = TurnPort & {
  readonly abandon?: () => boolean;
  readonly onUnavailable?: (listener: (on: boolean) => void) => () => void;
};

export interface ConciergeExtensionOptions {
  /** Tests pass a fake; the page uses the module. */
  readonly mount?: (deps: ConciergeDeps) => Concierge;
}

/** Names the screen draws as choice labels when they come from a read: `$data.x.rows` rows by their `$item.field`. */
export function dataOptionNames(plan: ScreenPlan, data: DataStore): readonly string[] {
  const names: string[] = [];
  for (const node of plan.nodes) {
    const { items_from: from, item } = node;
    if (!CHOICES.has(node.c) || from === undefined || item === undefined || !from.startsWith('$data.')) continue;
    const field = ROW_FIELD.exec('lines' in item ? item.title : item.label)?.[1];
    const rows = data.at(from.slice('$data.'.length));
    if (field === undefined || !Array.isArray(rows)) continue;
    for (const row of rows.slice(0, node.limit ?? rows.length)) {
      const name: unknown = typeof row === 'object' && row !== null && Object.hasOwn(row, field) ? (row as Record<string, unknown>)[field] : undefined;
      if (typeof name === 'string') names.push(name);
    }
  }
  return names;
}

/** Every string of a step that may name an action (`action`, `data_from`, `for`, `reconcile_with`...). Probed against the data store. */
function actionCandidates(graph: FlowGraph): readonly string[] {
  return graph.steps.flatMap((step) => Object.values(step).filter((v): v is string => typeof v === 'string'));
}

interface Live {
  readonly ctx: BootContext & { readonly glossary: Glossary };
  readonly host: HTMLElement;
  readonly actions: Set<string>;
  readonly unsubscribe: () => void;
  concierge: Concierge | null;
  mountedLocale: string;
  screen: ScreenShown | null;
  /** The step of the last screen, to tell a move to another step from a redraw of the same one. */
  step: string | null;
  /** The turn port says the models are unavailable (tier T-no-models): kept, so a panel made again after a language change says so too. */
  unavailable: boolean;
  failed: boolean;
}

export function makeConciergeExtension(options: ConciergeExtensionOptions = {}): ShellExtension {
  const mount = options.mount ?? mountConcierge;
  let live: Live | null = null;

  const english = (l: Live): CopyText => l.ctx.copyFor(PROMPT_LOCALE);
  /** Site data and the words on the screen: what a sentence may state. Vault lines are never in `planUtterances`. */
  function evidence(l: Live): readonly unknown[] {
    const { data } = l.ctx.site;
    const shown = l.screen;
    const copy = l.ctx.copyFor(l.ctx.site.locale());
    const options =
      shown === null
        ? []
        : [
            ...shown.plan.nodes.filter((n) => CHOICES.has(n.c)).flatMap((n) => n.options ?? []).map((o) => copy(o.label) ?? ''),
            ...dataOptionNames(shown.plan, data),
          ];
    return [
      [...l.actions].map((name) => data.get(name)),
      shown === null ? [] : planUtterances(shown.plan, shown.source),
      options,
      l.host.ownerDocument.title, // the site's own name, as the page calls itself
    ];
  }

  function context(l: Live): ReturnType<typeof buildStepContext> | Record<string, never> {
    const shown = l.screen;
    if (shown === null) return {};
    const step = l.ctx.store.graph.steps.find((s) => s.id === shown.step);
    if (step === undefined) return {};
    return buildStepContext(step, shown.plan, english(l), {
      suggestable: l.ctx.store.graph.suggestable ?? [],
      dataOptions: dataOptionNames(shown.plan, l.ctx.site.data),
    });
  }

  function deps(l: Live, locale: string): ConciergeDeps {
    const { store, surface, turn } = l.ctx;
    const graph = store.graph;
    const site = l.ctx.conciergeSite;
    const copy = l.ctx.copyFor(locale);
    const linkText = copy('conv.dataLink');
    return {
      host: l.host,
      turn,
      // Looked up on each use, in the language the screens are in now.
      copy: (key, values) => l.ctx.copyFor(l.ctx.site.locale())(key, values),
      glossary: l.ctx.glossary,
      locale,
      ...(site?.currency === undefined ? {} : { currency: site.currency }),
      ...(site?.dataHref === undefined || linkText === undefined ? {} : { dataLink: { href: site.dataHref, label: linkText } }),
      stop: () => (turn as TierTurn).abandon?.() === true,
      onAbandoned: (reason) => void store.dispatch({ type: 'TurnAbandoned', gen: store.state().gen, reason }),
      context: () => context(l),
      evidence: () => evidence(l),
      suggest: {
        allowed: () => graph.suggestable ?? [],
        gen: () => store.state().gen,
        propose: (stepId, gen) => void store.dispatch({ type: 'ConciergeProposed', stepId, gen }),
        accept: (stepId) => {
          // The same door as a tap on that step's own control (taps.ts). The flow decides whether it is open yet.
          if (!store.dispatch({ type: 'StepEntered', stepId }).ok) {
            const words = l.ctx.copyFor(l.ctx.site.locale())('conv.suggestNotYet');
            if (words !== undefined) surface.status(words);
          }
        },
      },
      status: (text) => surface.status(text),
      onAnswerStart: () => speechOf()?.beginAnswer(),
      onSentence: (text) => speechOf()?.speakSentence(text, true),
    };
  }

  /** Mounts the panel, or again when the screens' language changed (its words are fixed when it is made). */
  function ensureMounted(l: Live, locale: string): void {
    if (l.failed || (l.concierge !== null && l.mountedLocale === locale)) return;
    l.concierge?.destroy();
    l.concierge = null;
    try {
      l.concierge = mount(deps(l, locale));
      if (l.unavailable) l.concierge.setUnavailable(true);
      l.mountedLocale = locale;
      l.host.hidden = false;
    } catch {
      l.failed = true; // a missing key or element: no panel on this page, the booking goes on
      l.host.hidden = true;
    }
  }

  return {
    onBoot(ctx) {
      if (ctx.glossary === undefined) return undefined; // no way to check an answer: stay off
      const host = ctx.root.ownerDocument.createElement('div');
      host.setAttribute('data-ss-concierge-host', '');
      host.hidden = true;
      const data = ctx.site.data;
      const actions = new Set<string>(actionCandidates(ctx.store.graph).filter((name) => data.get(name) !== undefined));
      const unsubscribe = data.subscribe((name) => void actions.add(name));
      const made: Live = {
        ctx: { ...ctx, glossary: ctx.glossary },
        host,
        actions,
        unsubscribe,
        concierge: null,
        mountedLocale: '',
        screen: null,
        step: null,
        unavailable: false,
        failed: false,
      };
      live = made;
      // After `made` exists: a port may call the listener at once with the state it already has.
      const stopTier = (ctx.turn as TierTurn).onUnavailable?.((on) => {
        made.unavailable = on;
        if (live === made) made.concierge?.setUnavailable(on);
      });
      return () => {
        stopTier?.();
        made.unsubscribe();
        made.concierge?.destroy();
        made.host.remove();
        if (live === made) live = null;
      };
    },
    footerControls: () => (live === null ? [] : [live.host]),
    onScreen(screen) {
      const l = live;
      if (l === null) return;
      const moved = l.step !== null && l.step !== screen.step;
      l.screen = screen;
      l.step = screen.step;
      if (moved) l.concierge?.stop(); // the answer is about the step the visitor has left (flow.md S-20)
      ensureMounted(l, screen.locale);
      l.concierge?.screenChanged(); // right after the shell moved focus to the h1, in the same task
    },
    onIntent(intent) {
      if (intent.kind === 'say') live?.concierge?.say(intent.text);
    },
  };
}

export const conciergeExtension: ShellExtension = makeConciergeExtension();
