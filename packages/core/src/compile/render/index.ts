// compile/render (architecture §8): ScreenPlan + resolved text into catalog elements. The screen
// shell lives here: exactly one h1, exactly one ss-status region, "Part n of m" from `plan.page`
// (D-64), and the counted "More details" (I6). It returns a Tree; `mountScreen` makes DOM from it.
// Any problem fails the whole render (the caller then shows nothing new): a half-drawn screen could
// hide a fee, and a missing value is better reported than guessed (R6: faults name keys, not values).
import { pathOf } from '../../types';
import type { CopyKey, ScreenNode, ScreenPlan, SsError } from '../../types';
import { helpTree, progressTree, undoTree, unsureTrees } from './chrome';
import { buildNode, keyOf } from './nodes';
import type { BuildCtx, Overflow } from './nodes';
import { makeTexts } from './texts';
import type { RenderEnv } from './texts';
import { el } from './tree';
import type { Tree } from './tree';
import { RenderFault, fault, faultError } from './values';
import type { DataSource } from './values';
import { lastSegment } from '../plan-walk';

export type { RenderEnv } from './texts';
export type { DataSource } from './values';
export { mount } from './tree';
export type { Tree } from './tree';
export { mountScreen } from './mount';
export { spokenLines, spokenSourceFor } from './spoken';
export type { SpokenRequest } from './spoken';
export type { MountedScreen } from './mount';

export type RenderResult =
  | { readonly ok: true; readonly value: Tree }
  | { readonly ok: false; readonly errors: readonly SsError[] };

const isH1 = (n: ScreenNode): boolean => n.c === 'ss-heading' && n.level === 1;

/** The id of the one `ss-review` group that holds the named details (D-98). */
const MORE_GROUP = 'more';

/** What a `plan.moreDetails` path holds: its own value, else the newest field of that name. */
const detailOf = (path: string, data: DataSource) => {
  const v = data.at(path);
  return v === undefined ? data.find(lastSegment(path)) : v;
};
/** A value with nothing to disclose (absent, null, an empty list) adds no line and no count (D-99). */
const hasDetail = (path: string, data: DataSource): boolean => {
  const v = detailOf(path, data);
  return v !== undefined && v !== null && !(Array.isArray(v) && v.length === 0);
};

/** The `ss-more-details` node: carries what a limit hid, then the plan's `moreDetails` fields. */
function moreDetails(node: ScreenNode, plan: ScreenPlan, overflow: Overflow | undefined, claimed: { fields: boolean }, c: BuildCtx): Tree | null {
  const children: Tree[] = overflow === undefined ? [] : [overflow.tree];
  let count = overflow?.count ?? 0;
  if (overflow === undefined && !claimed.fields) {
    claimed.fields = true;
    // D-98: an entry with a term is a term/value line; all of them share one ss-review group, in plan order.
    const named: { term: string; value: string }[] = [];
    for (const d of plan.moreDetails) {
      const path = pathOf(d);
      if (!hasDetail(path, c.env.data)) continue; // nothing to disclose for a value the data does not have
      // A list of strings is one line per item, and each line counts (D-99).
      for (const text of c.texts.boundLines(`$data.${path}`, {})) {
        if (typeof d === 'string') children.push(el('ss-text-block', { text }));
        else named.push({ term: c.texts.key(d.term), value: text });
        count += 1;
      }
    }
    if (named.length > 0) children.push(el('ss-review', {}, { props: { groups: [{ id: MORE_GROUP, lines: named }] } }));
  }
  if (count === 0) return null; // nothing is hidden, so there is nothing to count
  return el('ss-more-details', { text: c.texts.key(keyOf(node.text), { params: node.params, scope: { hidden: count } }), count: String(count) }, { children });
}

function shell(plan: ScreenPlan, env: RenderEnv): Tree {
  const c: BuildCtx = { env, texts: makeTexts(env) };
  const statuses = plan.nodes.filter((n) => n.c === 'ss-status').length;
  if (statuses > 1) fault('a screen has one ss-status region');
  const hasH1 = plan.nodes.some(isH1);
  const children: Tree[] = [];
  let heading = -1;
  let overflow: Overflow | undefined;
  const claimed = { fields: false };
  const unclaimed = (): never => fault('options hidden by a limit have no ss-more-details');

  for (const node of plan.nodes) {
    if (node.c === 'ss-more-details') {
      const tree = moreDetails(node, plan, overflow, claimed, c);
      overflow = undefined;
      if (tree !== null) children.push(tree);
      continue;
    }
    if (overflow !== undefined) unclaimed();
    const reviewHeading = node.c === 'ss-review' && node.text !== undefined && !hasH1;
    if (node.c === 'ss-review' && node.text !== undefined && hasH1) fault('review text and a level-1 heading are both present');
    const built = buildNode(node, c, reviewHeading);
    if (isH1(node) || reviewHeading) {
      if (heading >= 0) fault('a screen has one h1');
      heading = children.length;
    }
    children.push(built.tree, ...(built.after ?? []));
    overflow = built.overflow;
  }
  if (overflow !== undefined) unclaimed();
  if (plan.moreDetails.length > 0 && !claimed.fields && plan.moreDetails.some((d) => hasDetail(pathOf(d), env.data))) {
    fault('plan lists more details but has no ss-more-details');
  }
  if (heading < 0) fault('a screen has one h1');
  if (plan.page !== undefined) {
    const part = c.texts.key('screen.part' as CopyKey, { extra: { page: plan.page.index + 1, count: plan.page.count } });
    children.splice(heading + 1, 0, el('ss-text-block', { text: part, 'data-ss-part': true }));
  }
  // After the part line is in, so the order is h1, progress, part (A-042).
  const progress = env.chrome === undefined ? null : progressTree(env.chrome, c);
  if (progress !== null) children.splice(heading + 1, 0, progress);
  if (statuses === 0) children.push(el('ss-status'));
  // A paused action's way forward, then Undo, then Help: last on every screen, so the help is in the same place each time (WCAG 3.2.6).
  if (env.chrome !== undefined) children.push(...unsureTrees(env.chrome, c));
  for (const extra of env.chrome === undefined ? [] : [undoTree(env.chrome, c), helpTree(env.chrome, plan, c)]) if (extra !== null) children.push(extra);
  return el(
    'div',
    {
      lang: env.locale,
      'data-ss-screen': true,
      'data-ss-step': plan.step,
      'data-ss-page': plan.page === undefined ? undefined : `${plan.page.index + 1}/${plan.page.count}`,
    },
    { children },
  );
}

export function renderPlan(plan: ScreenPlan, env: RenderEnv): RenderResult {
  try {
    return { ok: true, value: shell(plan, env) };
  } catch (e) {
    if (e instanceof RenderFault) return { ok: false, errors: [faultError(e.detail)] };
    throw e;
  }
}
