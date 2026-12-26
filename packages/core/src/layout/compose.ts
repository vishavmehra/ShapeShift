// One screen from a form plan and an info plan (D-156, design-doc §28: the lean room page keeps the held room's
// details above the guest's fields, under one heading). Pure and deterministic; it only moves nodes the solver made.
//
// `form` is the plan of the page that asks (heading, the hold's status line and More time when a hold is live, the
// fields, the buttons). `info` is the plan of the page that tells (its own heading, text blocks, a disclosure).
// The result is the form's plan with the info's heading as a level-2 heading and its body inserted before the first
// field, so a screen reader meets the room before the questions; the info's buttons are dropped (the form's stay).
// Nothing is added, renamed or hidden: every node comes from one of the two plans and the details the info plan
// counts are counted in the result (I6).
import type { ScreenNode, ScreenPlan } from '../types';
import { COMPONENT } from './nodes';

const SUB_HEADING_LEVEL = 2 as const;

/** The index of the first node that asks for an answer, else of the first button, else the end. */
function slot(nodes: readonly ScreenNode[]): number {
  const field = nodes.findIndex((n) => n.bind?.field !== undefined);
  if (field >= 0) return field;
  const button = nodes.findIndex((n) => n.c === COMPONENT.button);
  return button >= 0 ? button : nodes.length;
}

/** The info plan's content: its heading one level down, then its body, without any button. */
function bodyOf(info: ScreenPlan): ScreenNode[] {
  return info.nodes
    .filter((n) => n.c !== COMPONENT.button)
    .map((n) => (n.c === COMPONENT.heading ? { ...n, level: SUB_HEADING_LEVEL } : n));
}

export function composeHeld(form: ScreenPlan, info: ScreenPlan): ScreenPlan {
  const at = slot(form.nodes);
  return {
    ...form,
    nodes: [...form.nodes.slice(0, at), ...bodyOf(info), ...form.nodes.slice(at)],
    moreDetails: [...form.moreDetails, ...info.moreDetails],
  };
}
