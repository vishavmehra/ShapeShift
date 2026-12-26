// Component choice per field and ScreenPlan node construction. Pure. Every string in a node is a
// copy key or binding path taken from the StepSpec (I4); component names are identifiers and are
// used only if the loaded catalog lists them (I1). Nodes are typed `ScreenNode`, which follows
// catalog.schema.json (0.2.0, D-45): `label` on inputs and buttons, `legend` on a list.
import { CARDS_MAX } from '../config/thresholds';
import type { ComponentName, CopyKey, ScreenNode, StructClass } from '../types';
import type { FieldMetric } from './chunk';
import type { AltSpec, ButtonSpec, CatalogView, FieldKind, FieldSpec, HoldSpec, SolveError, SolverSpec } from './spec';

// VERIFY IN CATALOG: a component is used only if the loaded CatalogView lists it, so a catalog
// without ss-choice-cards, ss-choice-list or ss-more-details degrades (list, no hiding) or errors.
export const COMPONENT = {
  heading: 'ss-heading',
  button: 'ss-button',
  more: 'ss-more-details',
  cards: 'ss-choice-cards',
  list: 'ss-choice-list',
  review: 'ss-review',
  textBlock: 'ss-text-block',
} as const;

/** Component for each non-choice kind (accessibility.md §5: native controls only). */
const INPUT_COMPONENT: Readonly<Record<Exclude<FieldKind, 'choice'>, ComponentName>> = {
  text: 'ss-text',
  number: 'ss-stepper',
  date: 'ss-date',
};

/** A field with its component decided. */
export interface FieldPlan {
  readonly node: ScreenNode;
  /** Present when the cards hide options: the "more" control that follows the node. */
  readonly more?: ScreenNode;
  readonly metric: FieldMetric;
}

export type FieldChoice =
  | { readonly ok: true; readonly plan: FieldPlan }
  | { readonly ok: false; readonly reason: SolveError; readonly detail: string };

const fail = (reason: SolveError, detail: string): FieldChoice => ({ ok: false, reason, detail });

/** Properties may be passed as `undefined`; they are left out so the node has no such key. */
type Props = { [K in keyof Omit<ScreenNode, 'c'>]?: ScreenNode[K] | undefined };

export function node(c: ComponentName, props: Props): ScreenNode {
  // Safe cast: every entry came from `Props`, a ScreenNode minus `c`, with undefined removed.
  return { c, ...Object.fromEntries(Object.entries(props).filter(([, v]) => v !== undefined)) } as ScreenNode;
}

function planInput(f: FieldSpec, c: ComponentName): FieldChoice {
  const n = node(c, {
    label: f.label,
    hint: f.hint,
    bind: { field: f.name },
    required: f.required,
    type: f.kind === 'text' ? f.inputType : undefined,
    autocomplete: f.kind === 'text' ? f.autocomplete : undefined,
    min: f.kind === 'text' ? undefined : f.min,
    max: f.kind === 'text' ? undefined : f.max,
  });
  return { ok: true, plan: { node: n, metric: { rows: 1, options: 0 } } };
}

function planChoice(f: FieldSpec, cls: StructClass, cat: CatalogView): FieldChoice {
  const ch = f.choice;
  if (ch === undefined || f.action === undefined) return fail('bad-spec', f.name);
  const n = Math.max(1, Math.floor(ch.n) || 0);
  const bind = { action: f.action, field: f.name };
  const asList = (): FieldChoice | undefined =>
    cat.components.has(COMPONENT.list)
      ? {
          ok: true,
          plan: {
            node: node(COMPONENT.list, {
              legend: f.label,
              hint: f.hint,
              bind,
              // Without it the catalog ends the legend with "(optional)" on a list that is required.
              required: f.required,
              items_from: ch.itemsFrom,
              item: ch.row,
            }),
            metric: { rows: n, options: n },
          },
        }
      : undefined;
  const asCards = (): FieldChoice | undefined => {
    if (!cat.components.has(COMPONENT.cards)) return undefined;
    const cards = { bind, items_from: ch.itemsFrom, item: ch.card };
    if (n <= CARDS_MAX) {
      return { ok: true, plan: { node: node(COMPONENT.cards, cards), metric: { rows: n, options: n } } };
    }
    // Cards show CARDS_MAX and the rest sit behind "more". Without that control nothing may be hidden.
    if (ch.more === undefined || !cat.components.has(COMPONENT.more)) return undefined;
    const more = moreNode(ch.more);
    const shown = CARDS_MAX + 1;
    return {
      ok: true,
      plan: {
        node: node(COMPONENT.cards, { ...cards, limit: CARDS_MAX }),
        more,
        metric: { rows: shown, options: shown },
      },
    };
  };
  const order = cls.choice === 'cards' ? [asCards, asList] : [asList, asCards];
  for (const attempt of order) {
    const got = attempt();
    if (got !== undefined) return got;
  }
  return fail('no-component', `${COMPONENT.cards}|${COMPONENT.list}`);
}

/** The nearest alternatives of an empty choice: an immediate list, so the tap on a row is the answer (T-742). Never cards: one short row each. */
export function planAlt(a: AltSpec, cat: CatalogView): FieldChoice {
  if (!cat.components.has(COMPONENT.list)) return fail('no-component', COMPONENT.list);
  const n = Math.max(1, Math.floor(a.n) || 0);
  const list = node(COMPONENT.list, { legend: a.legend, mode: 'immediate', bind: { action: a.action, field: a.field }, items_from: a.itemsFrom, item: a.row });
  return { ok: true, plan: { node: list, metric: { rows: n, options: n } } };
}

export function planField(f: FieldSpec, cls: StructClass, cat: CatalogView): FieldChoice {
  if (f.kind === 'choice') return planChoice(f, cls, cat);
  const c = INPUT_COMPONENT[f.kind];
  return cat.components.has(c) ? planInput(f, c) : fail('no-component', c);
}

export function headingNode(step: SolverSpec): ScreenNode {
  return node(COMPONENT.heading, { level: 1, text: step.title, params: step.titleParams });
}

/**
 * The counted disclosure (I6). Its copy carries one count token, `⟦N1⟧`, which the node binds to
 * the number of hidden items; the compiler (I4) requires the binding for exactly that token.
 */
export function moreNode(text: CopyKey): ScreenNode {
  return node(COMPONENT.more, { text, count: '$hidden.count', params: { N1: '$hidden.count' } });
}

/** A screen's one primary action: the step's submit, or "next" while the step is split. */
export function buttonNode(b: ButtonSpec): ScreenNode {
  return node(COMPONENT.button, { label: b.label, bind: { action: b.action }, variant: 'primary' });
}

/** Back, cancel and the like: no `variant`, which the catalog reads as secondary. */
export function secondaryNode(b: ButtonSpec): ScreenNode {
  return node(COMPONENT.button, { label: b.label, bind: { action: b.action } });
}

/** The hold's status line and its "More time" button: secondary, so the screen's one primary stays one. */
export function holdNodes(h: HoldSpec): ScreenNode[] {
  return [node(COMPONENT.textBlock, { text: h.status.text, params: h.status.params }), secondaryNode(h.more)];
}
