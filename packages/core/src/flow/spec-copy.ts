// What the adapter reads and returns (flow/step-spec.ts and its builders). PURE types and helpers.
// A FlowStep names its fields but not their types, which live in the action schemas; the copy keys
// and counts the schemas cannot give come from the site spec (`SpecCopy`, D-69). Nothing here
// writes text: a key that is not found is an error, not a guess (I4).
import type { ButtonSpec, InfoDetails, ScreenSpec, TextBlockSpec } from '../layout/spec';
import type { ActionContract, BindingPath, CopyKey, FlowGraph, FlowStep, PlanParams, ReviewLine, SsError, StepId } from '../types';

/** The generic copy key of each flow intent (D-75). Each is in the core copy table, bound to its intent. */
export const SPEC_KEYS = {
  continue: 'action.continue.label' as CopyKey,
  next: 'action.next.label' as CopyKey,
  choose: 'action.choose.label' as CopyKey,
  back: 'action.back.label' as CopyKey,
  change: 'action.change.label' as CopyKey,
} as const;

/**
 * The names a `$flow.<name>` binding may carry besides registered actions (invariant I2). `cancel` has no
 * generic key: a site that offers it gives the label in its spec (`SpecCopy.cancel`). `alternative` is one of the nearest
 * alternatives an empty choice offers (T-742): a row of its list, whose words are the site's (`ChoiceCopy.empty`). `extend` is the
 * More-time button of a live hold (D-113): the shell runs the write's own extend action (`HoldView.extend`),
 * so the button is valid on every page of a split step (I3), and its label is the site's `hold.more`.
 */
export const FLOW_INTENTS: ReadonlySet<string> = new Set([...Object.keys(SPEC_KEYS), 'cancel', 'alternative', 'extend']);

/** Property that identifies an option or a record. The value a choice stores, never a fact a person reads. */
export const ID_FIELD = 'id';

export const flow = (name: string): BindingPath => `$flow.${name}`;

/**
 * What a choice says when it has no options (design-doc §18 "Empty", T-742): its own heading, and the nearest alternatives
 * as one-tap choices. A tap answers `field` (a question of an earlier step that feeds the same read) with the row's value and
 * the read runs again; the other answers stay. The list is a list of records read from the action's output; each record
 * holds the leaf named `field`, and the words of a row (`alt.link`) take their tokens from the record's leaves.
 */
export interface EmptyCopy {
  /** The screen's heading, for example "No rooms are free". */
  readonly title: CopyKey;
  readonly alt: {
    /** Legend of the alternatives, for example "Nearest free dates". */
    readonly title: CopyKey;
    /** One alternative's words, for example "Show rooms from ⟦D1⟧"; its tokens are leaves of a record. */
    readonly link: CopyKey;
    /** Where the alternatives are: a list in an action's output, for example `$data.search_rooms.nearestDates`. */
    readonly from: BindingPath;
    /** The flow field a tap answers, and the leaf of a record that holds its value, for example `checkIn`. */
    readonly field: string;
  };
}

/** Card and list copy a schema cannot give: the lines under a title, the button, "more", the option count. */
export interface ChoiceCopy {
  readonly lines?: readonly CopyKey[];
  /**
   * The one sentence a list row reads (lean and standard show a list): the option's name and facts in the
   * site's own word order, for example "Garden room, 2,700 a night, sleeps up to 2". Its params name the item
   * fields it shows (I6). Default: the option's name alone, which is enough only when the option has no other fact.
   */
  readonly row?: CopyKey;
  readonly button?: CopyKey;
  readonly more?: CopyKey;
  /**
   * A disclosure under each list row (lean, design-doc §28): the summary and the lines that open, each a copy key or a
   * `$item.<leaf>` path into the details read the shell joins to the row (the read of the step after the choice).
   * Absent: the row has none and nothing is fetched.
   */
  readonly details?: { readonly text: CopyKey; readonly lines: readonly CopyKey[] | readonly string[] };
  /** The most options. Default: the array's `maxItems` in the output schema. */
  readonly n?: number;
  /** What the screen is when the list is empty. Absent: the page says only that there is nothing to choose from. */
  readonly empty?: EmptyCopy;
}

/** One group of a review: what it shows, which step owns it, and the label of its Change control. */
export interface ReviewGroupCopy {
  readonly id: string;
  /** The collect or choose step Change returns to. Required with `change`. */
  readonly step?: StepId;
  /** The group's name ("Guest details"): the Change button then reads "Change Guest details" (D-84, D-95). */
  readonly label?: CopyKey;
  readonly change?: CopyKey;
  readonly lines: readonly ReviewLine[];
}

/** An info or result screen: its text in order, and the long text kept under More details. */
export interface InfoCopy {
  readonly blocks: readonly TextBlockSpec[];
  readonly details?: InfoDetails;
}

/** Copy keys the conventions cannot derive. Every key is checked against `hasCopy`. */
export interface SpecCopy {
  /** Field name to label (legend for a choice). Default: the step's `title_key` when the step has one field. */
  readonly labels?: Readonly<Record<string, CopyKey>>;
  readonly hints?: Readonly<Record<string, CopyKey>>;
  /** Step id to the label of its primary button. Default `SPEC_KEYS.continue`; a review needs one (it commits). */
  readonly submit?: Readonly<Record<StepId, CopyKey>>;
  /** Step id to the label of its Cancel button. A step without an entry has none. */
  readonly cancel?: Readonly<Record<StepId, CopyKey>>;
  readonly titleParams?: Readonly<Record<StepId, PlanParams>>;
  /** Choice field name to its card and list copy. */
  readonly choices?: Readonly<Record<string, ChoiceCopy>>;
  /** Review step id to its groups, in order. */
  readonly review?: Readonly<Record<StepId, readonly ReviewGroupCopy[]>>;
  /** Info or result step id to its text. */
  readonly info?: Readonly<Record<StepId, InfoCopy>>;
}

export interface StepSpecContext {
  readonly graph: FlowGraph;
  readonly actions: readonly ActionContract[];
  readonly copy?: SpecCopy;
  /** Is this key in the copy tables? Omitted: every key is trusted. */
  readonly hasCopy?: (key: CopyKey) => boolean;
  /**
   * A write step that has a title shows a screen of its own (one-step: "Hold this room?" is asked alone, design-doc §28).
   * The screen before it then says Continue, and the write's own button is on the write's screen. Off: the write runs
   * from the button of the screen before it.
   */
  readonly writeScreens?: boolean;
}

export type StepSpecResult =
  | { readonly ok: true; readonly spec: ScreenSpec }
  | { readonly ok: false; readonly errors: readonly SsError[] };

/** Properties are left out when undefined (exactOptionalPropertyTypes). */
export const opt = <K extends string, V>(k: K, v: V | undefined): { [P in K]?: V } => (v === undefined ? {} : ({ [k]: v } as { [P in K]?: V }));

/** Collects problems and every copy key a spec will emit, so the table check runs once at the end. */
export class Collector {
  readonly errors: SsError[] = [];
  readonly keys: CopyKey[] = [];
  bad(detail: string): void {
    this.errors.push({ code: 'VALIDATION', detail, at: 'flow.step-spec' });
  }
  /** Record a key the spec will emit. */
  key<T extends CopyKey | undefined>(k: T): T {
    if (k !== undefined) this.keys.push(k);
    return k;
  }
}

/**
 * The primary button of a collect, choose or info screen (D-125). Usually `$flow.continue`. When the next step is a
 * write or irreversible one, the button IS that action: bound to it, labelled by the site (`submit[step]`, whose
 * `boundTo` is that action, I7), and followed by the runtime's confirmation (I3). A "Continue" that commits is
 * dishonest, so a missing label is a build error and not a fallback.
 */
export function primaryOf(step: FlowStep, ctx: StepSpecContext, c: Collector): ButtonSpec | undefined {
  const next = 'next' in step ? ctx.graph.steps.find((s) => s.id === step.next) : undefined;
  const label = ctx.copy?.submit?.[step.id];
  const ownScreen = next?.kind === 'write' && ctx.writeScreens === true && next.title_key !== undefined;
  // The site's label is bound to the write (I7), so it belongs on the write's own screen; the step before says Continue.
  if (ownScreen) return { label: c.key(SPEC_KEYS.continue), action: flow('continue') };
  if (next?.kind !== 'write' && next?.kind !== 'irreversible') return { label: c.key(label ?? SPEC_KEYS.continue), action: flow('continue') };
  if (label === undefined) return void c.bad(`${step.id} leads into ${next.action}: it needs a submit label, bound to ${next.action}`);
  return { label: c.key(label), action: flow(next.action) };
}
