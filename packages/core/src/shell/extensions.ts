// The one place other modules plug into Site mode without editing the shell: speech, the Concierge, onboarding, the
// voice and head controllers, the Steward page. The shell calls them, never the other way round: an extension gets
// what it needs to listen and press, and nothing that was typed.
//   onBoot          once, after Site mode started: listen to the store, press through the intent bus.
//   onScreenStart   a screen is about to be built and audited (the old one is still shown): stop what belongs to it.
//   onScreen        the new screen is committed and its h1 has focus, in the same task: add or move controls on `root`.
//   headerControls  elements shown once above the screens (a mode switch, a voice button); native or ss-* only (R4).
//   footerControls  the same, once below the screens (speech, voice, head); the elements stay, so a focused one keeps focus.
//   onIntent        an intent that is not a press (repeat, help, say...); the extension acts on the ones it owns.
//   onDialog        a confirmation or consent dialog is opening: stop what talks.
// An extension that throws is skipped: the booking never depends on an extra.
// R6: no hook carries a field value, an answer or a vault key. An extension must not read typed values from `root`
// or put them in a prompt, a log or storage.
import type { FlowStore } from '../flow/store';
import type { IntentBus, OtherIntent } from '../input/intent-bus';
import type { SpokenSource } from '../output/plan-text';
import type { CopyText } from '../ports/dialog-presenters';
import type { TurnPort } from '../ports/turn-port';
import type { Glossary, LayoutWhy, ScreenPlan, StepId } from '../types';
import type { Mode } from './modes';
import type { SiteMode } from './site-mode-types';
import type { GateEvidence, Surface } from './surface';

export interface BootContext {
  readonly surface: Surface;
  readonly store: FlowStore;
  /** The one door for every press (D-115). Emit intents here; never click around it. */
  readonly bus: IntentBus;
  readonly mode: Mode;
  /** BCP 47 of the copy the screens are drawn in, for example `en-IN`. */
  readonly locale: string;
  /** `#ss-root`, where the screens are. */
  readonly root: HTMLElement;
  /** The running shell: `mode()` and `locale()` are live (a mode switch changes them), `data` is what the reads returned (for evidence). */
  readonly site: SiteMode;
  /** The Concierge's one door to the agent (consent first, one turn at a time). The action queue is not here: an extension cannot book. */
  readonly turn: TurnPort;
  /** Copy key to words for a locale: the same table the screens use. */
  readonly copyFor: (locale: string) => CopyText;
  /**
   * The site's glossary (the owner's names and locked terms). The Concierge needs it to check an answer (I4): without it
   * the extension stays off. Optional until the shell passes it (`glossary: rest.glossary` in `startSite`).
   */
  readonly glossary?: Glossary;
  /** What only the site knows about its own facts, for the Concierge's check and its fallback link. Absent: neither is used. */
  readonly conciergeSite?: ConciergeSite;
  /** Leaves an `ss.fallback` note. The only attribute an extension may pass is the tier (R6: no file name or hash). */
  readonly noteFallback?: (attrs: { readonly tier: 'model-integrity' }) => void;
}

export interface ConciergeSite {
  /** The currency a price the data gives without one is read as (`INR`). Left out, such a price matches any currency. */
  readonly currency?: string;
  /** A page on this site that lists the same facts: linked once after a sentence that could not be shown (flow.md S-20). */
  readonly dataHref?: string;
}

export interface ScreenShown {
  readonly step: StepId;
  readonly mode: Mode;
  readonly locale: string;
  readonly root: HTMLElement;
  /** The plan that was drawn. */
  readonly plan: ScreenPlan;
  /**
   * The words of the plan exactly as the screen shows them (the renderer's own copy resolution, so a model rewording
   * is in it only if it passed the fidelity check, I4). The only way to get text for speech: never build a string elsewhere.
   */
  readonly source: SpokenSource;
  /** How the audit gate let this screen through (the 'Why this screen' report reads it). Absent when the surface does not say. */
  readonly gate?: GateEvidence;
  /**
   * What the solver chose for this page and why (technical-doc §6.1, layout/why.ts), for the 'Why this screen' report.
   * Absent for a page no solve made here (a layout the build searched, the teach-back question). No Fitts value, no
   * profile value: only numbers the screen already shows (R6).
   */
  readonly layout?: LayoutWhy;
}

export interface ShellExtension {
  /** Returns how to stop (called when the site stops). */
  onBoot?(ctx: BootContext): void | (() => void);
  onScreenStart?(): void;
  onScreen?(screen: ScreenShown): void;
  headerControls?(): readonly HTMLElement[];
  footerControls?(): readonly HTMLElement[];
  onIntent?(intent: OtherIntent): void;
  onDialog?(): void;
}

const registered = new Set<ShellExtension>();

/** Add an extension. Returns how to remove it. Register before `startSite`; one registered later gets later screens only. */
export function registerExtension(ext: ShellExtension): () => void {
  registered.add(ext);
  return () => void registered.delete(ext);
}

/** A faulty extension is skipped and named by its error type only (never content). */
function guarded<T>(call: () => T): T | undefined {
  try {
    return call();
  } catch (e) {
    console.warn('shell extension failed:', e instanceof Error ? e.name : 'error');
    return undefined;
  }
}

/** A strip of controls, once, before or after the screens. Returns how to remove it. */
function mount(root: HTMLElement, name: string, controls: readonly HTMLElement[], place: 'before' | 'after'): (() => void) | undefined {
  if (controls.length === 0) return undefined;
  const strip = root.ownerDocument.createElement('div');
  strip.setAttribute(name, '');
  strip.append(...controls);
  root[place](strip);
  return () => strip.remove();
}

/** Shell side. Runs every `onBoot`, then mounts the header and footer controls. Returns how to stop them all. */
export function startExtensions(ctx: BootContext): () => void {
  const stops: (() => void)[] = [];
  for (const ext of [...registered]) {
    const stop = guarded(() => ext.onBoot?.(ctx));
    if (typeof stop === 'function') stops.push(stop);
  }
  const all = (pick: (ext: ShellExtension) => readonly HTMLElement[] | undefined): HTMLElement[] =>
    [...registered].flatMap((ext) => guarded(() => pick(ext)) ?? []);
  const header = mount(ctx.root, 'data-ss-header', all((e) => e.headerControls?.()), 'before');
  const footer = mount(ctx.root, 'data-ss-footer', all((e) => e.footerControls?.()), 'after');
  for (const stop of [header, footer]) if (stop !== undefined) stops.push(stop);
  return () => stops.forEach((stop) => guarded(stop));
}

/** Shell side. A screen is about to be built. */
export function screenStarting(): void {
  for (const ext of [...registered]) guarded(() => ext.onScreenStart?.());
}

/** Shell side. A screen was committed. */
export function screenShown(screen: ScreenShown): void {
  for (const ext of [...registered]) guarded(() => ext.onScreen?.(screen));
}

/** Shell side. Whether any extension wants intents that are not presses (the bus refuses them as unsupported otherwise). */
export const wantsIntents = (): boolean => [...registered].some((ext) => ext.onIntent !== undefined);

/** Shell side. An intent that is not a press. */
export function intentSaid(intent: OtherIntent): void {
  for (const ext of [...registered]) guarded(() => ext.onIntent?.(intent));
}

/** Shell side. A dialog is opening. */
export function dialogOpening(): void {
  for (const ext of [...registered]) guarded(() => ext.onDialog?.());
}
