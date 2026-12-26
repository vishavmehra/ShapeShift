// What the Concierge's model is told about the screen the visitor is on (prompts §3.3, §9F; models §10C).
// PURE: no runtime import, no DOM, no storage, no clock. It builds the three non-personal values the prompt template
// fills and nothing else:
//   allowedSteps    step ids the model may name in a SUGGEST line (ids only)
//   stepTitle       the current step's title, resolved from copy: plain English, one line
//   visibleOptions  the names of the options the screen offers (at most CONCIERGE_CONTEXT_OPTIONS_MAX)
// It never receives, and so can never include, the needs profile, the preset, the vault, ability values or the answers
// a visitor typed (privacy §3, security TB-1). The only way a data string gets in is `dataOptions`, and only when the
// screen has a choice component: a review, a form or a result screen, where personal values are shown, yields none.
// The shell calls it when it starts a turn and passes the result as the turn's sly_data (`slyData`), see
// scratchpad/integration/b2/shell-hook.txt item 11.
import {
  CONCIERGE_CONTEXT_OPTIONS_MAX,
  MODEL_TEXT_MAX_CHARS,
} from '../config/thresholds';
import { sanitiseName } from '../text/sanitise';
import type { CopyKey } from '../types/copy';
import type { FlowStep } from '../types/flow-graph';
import type { StepId } from '../types/primitives';
import type { ScreenPlan } from '../types/screen-plan';
import type { CopyText } from './dialog-presenters';

/** The prompt variables, under the same names: {{allowedSteps}}, {{stepTitle}}, {{visibleOptions}}. */
export type StepContext = {
  readonly allowedSteps: readonly string[];
  readonly stepTitle: string;
  readonly visibleOptions: readonly string[];
};

export interface StepContextExtra {
  /** `FlowGraph.suggestable`: the step ids a Concierge answer may propose. */
  readonly suggestable: readonly StepId[];
  /**
   * Names of the options the screen shows when they come from data (room names, from the glossary or the site's own
   * read result). Used only when the plan has a choice component; never anything the visitor typed.
   */
  readonly dataOptions?: readonly string[];
}

/** Components whose options are names the visitor picks between. A screen without one lists no options. */
const CHOICE_COMPONENTS: ReadonlySet<string> = new Set(['ss-choice-list', 'ss-choice-cards']);
/** A step id is a short slug: nothing that could carry a comma, a newline or a sentence into the prompt. */
const STEP_ID = /^[A-Za-z0-9][A-Za-z0-9_-]*$/u;

/** One line of plain text: control and format characters gone, runs of space made one, capped by code points. */
function oneLine(text: string, max: number): string {
  const flat = text.replace(/[\p{Cc}\p{Cf}]+/gu, ' ').replace(/\s+/gu, ' ').trim();
  return [...flat].slice(0, max).join('');
}

function title(key: CopyKey | undefined, fallback: string, copy: CopyText): string {
  const text = key === undefined ? undefined : copy(key);
  return oneLine(text ?? fallback, MODEL_TEXT_MAX_CHARS);
}

function names(plan: ScreenPlan, copy: CopyText, dataOptions: readonly string[]): readonly string[] {
  const choices = plan.nodes.filter((node) => CHOICE_COMPONENTS.has(node.c));
  if (choices.length === 0) return [];
  const fixed = choices.flatMap((node) => node.options ?? []).map((option) => copy(option.label) ?? '');
  const seen = new Set<string>();
  for (const raw of [...fixed, ...dataOptions]) {
    const name = sanitiseName(oneLine(raw, MODEL_TEXT_MAX_CHARS));
    if (name !== '') seen.add(name);
  }
  return [...seen].slice(0, CONCIERGE_CONTEXT_OPTIONS_MAX);
}

/**
 * The context for one turn on `step`, whose screen is `plan`. `copy` resolves in English (the prompts are English); a
 * title whose copy needs a value it was not given resolves to nothing, and the step id stands in, so no value gets in.
 */
export function buildStepContext(
  step: Pick<FlowStep, 'id' | 'title_key'>,
  plan: ScreenPlan,
  copy: CopyText,
  extra: StepContextExtra,
): StepContext {
  return {
    allowedSteps: extra.suggestable.filter((id) => STEP_ID.test(id)),
    stepTitle: title(step.title_key, step.id, copy),
    visibleOptions: names(plan, copy, extra.dataOptions ?? []),
  };
}
