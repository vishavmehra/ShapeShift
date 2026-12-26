// Site spec loader (D-69): sites/<site>/shapeshift-spec.json holds the copy keys and counts a
// FlowStep and the action schemas cannot give. migrate, then validate against site-spec.schema.json
// (Ajv strict), then, when the flow and contracts are given, check the file against them and build
// every form step so an incomplete spec fails here and not on a visitor's screen. Pure, synchronous.
//
// The default validator is the one generated at build time (compile/generated, standalone Ajv code).
// This file never imports Ajv: its runtime compile() needs `new Function`, which the sites' CSP
// forbids (test/flow/site-spec.test.ts proves the generated validator and a fresh one agree).
import { siteSpec as generated } from '../compile/generated/validators.browser.generated';
import { migrate, SITE_SPEC_CONTRACT } from '../migrate';
import { pathOf } from '../types';
import type { ActionContract, CopyKey, FlowGraph, SsError } from '../types';
import { buildEmptySpec, hasEmptyScreen } from './empty-spec';
import { buildStepSpec } from './step-spec';
import type { SpecCopy } from './step-spec';
import type { TeachBackSpec } from './teachback';

/** The file: `SpecCopy` plus the version every contract carries. */
export interface SiteSpec extends SpecCopy {
  readonly version: 1;
  /** The question before the irreversible action (one-step, flow.md S-12c). Optional and additive: version 1 stays. Absent: none is asked. */
  readonly teachBack?: TeachBackSpec;
}

export interface SpecValidator {
  (data: unknown): boolean;
  errors?: readonly { readonly instancePath: string; readonly message?: string }[] | null;
}

/** What the file is checked against. `hasCopy` omitted: copy keys are trusted. */
export interface SiteSpecContext {
  readonly graph: FlowGraph;
  readonly actions: readonly ActionContract[];
  readonly hasCopy?: (key: CopyKey) => boolean;
}

export type SiteSpecResult =
  | { readonly ok: true; readonly spec: SiteSpec }
  | { readonly ok: false; readonly errors: readonly SsError[] };

const err = (detail: string): SsError => ({ code: 'VALIDATION', detail, at: 'flow.site-spec' });

/** `$vault.<field>`: a review line value read from the vault on the device (D-111). */
const VAULT_ROOT = '$vault.';
const SCREEN_KINDS: ReadonlySet<string> = new Set(['collect', 'choose', 'review', 'info', 'result']);

/** The teach-back entry against the flow and the copy table: a review step, a fact read from a real action, keys that exist. */
function lintTeachBack(spec: SiteSpec, ctx: SiteSpecContext, kindOf: (id: string) => string | undefined, isAction: (path: string, skip?: number) => boolean): string[] {
  const t = spec.teachBack;
  if (t === undefined) return [];
  const out: string[] = [];
  if (kindOf(t.step) !== 'review') out.push(`teachBack: step ${t.step} is not a review step`);
  if (!isAction(t.fact, 1)) out.push(`teachBack: fact reads ${t.fact.split('.')[1] ?? ''}, which is not an action`);
  if (t.min > t.max) out.push('teachBack: min is above max');
  if (ctx.hasCopy) {
    const keys = { ask: t.ask, again: t.again, againOne: t.againOne, explain: t.explain, explainOne: t.explainOne };
    for (const [role, key] of Object.entries(keys)) if (!ctx.hasCopy(key)) out.push(`teachBack: ${role} key ${key} is not in the copy table`);
  }
  return out;
}

/** Rules across files. Messages name places (fields, steps, keys), never text. */
function lintSiteSpec(spec: SiteSpec, ctx: SiteSpecContext): string[] {
  const out: string[] = [];
  const form = ctx.graph.steps.flatMap((s) => (s.kind === 'collect' || s.kind === 'choose' ? [s] : []));
  const formIds = new Set(form.map((s) => s.id));
  const screenIds = new Set(ctx.graph.steps.flatMap((s) => (SCREEN_KINDS.has(s.kind) ? [s.id] : [])));
  const fields = new Set(form.flatMap((s) => (s.kind === 'collect' ? s.fields.map((f) => f.name) : [s.field])));
  const vaultFields = new Set(ctx.graph.steps.flatMap((s) => (s.kind === 'collect' ? s.fields.flatMap((f) => ('vault' in f ? [f.name] : [])) : [])));
  const chooseFields = new Set(form.flatMap((s) => (s.kind === 'choose' ? [s.field] : [])));
  for (const name of Object.keys(spec.labels ?? {})) if (!fields.has(name)) out.push(`label for ${name}: no such field`);
  for (const name of Object.keys(spec.hints ?? {})) if (!fields.has(name)) out.push(`hint for ${name}: no such field`);
  for (const id of Object.keys(spec.submit ?? {})) if (!screenIds.has(id)) out.push(`submit for ${id}: step has no screen`);
  for (const [id, params] of Object.entries(spec.titleParams ?? {})) {
    if (!screenIds.has(id)) out.push(`titleParams for ${id}: step has no screen`);
    for (const [token, path] of Object.entries(params)) {
      const root = path.split('.')[1] ?? '';
      if (!ctx.actions.some((a) => a.name === root)) out.push(`titleParams for ${id}: ${token} reads ${root}, which is not an action`);
    }
  }
  for (const name of Object.keys(spec.choices ?? {})) if (!chooseFields.has(name)) out.push(`choices for ${name}: not a choose field`);
  const kindOf = (id: string): string | undefined => ctx.graph.steps.find((x) => x.id === id)?.kind;
  for (const id of Object.keys(spec.cancel ?? {})) if (kindOf(id) === undefined) out.push(`cancel for ${id}: no such step`);
  // A review's values come from the shell's quote, not necessarily an action, so only its owners are checked.
  for (const [id, groups] of Object.entries(spec.review ?? {})) {
    if (kindOf(id) !== 'review') out.push(`review for ${id}: not a review step`);
    for (const g of groups) if (g.step !== undefined && !formIds.has(g.step)) out.push(`review for ${id}: group ${g.id}: step ${g.step} is not a collect or choose step`);
    // D-111: a personal value is drawn from the vault, so it must be one the flow keeps there, and it is text, never a price.
    for (const g of groups) {
      for (const l of g.lines) {
        if (!l.value.startsWith(VAULT_ROOT)) continue;
        const field = l.value.slice(VAULT_ROOT.length);
        if (!vaultFields.has(field)) out.push(`review for ${id}: group ${g.id}: ${l.value} is not a vault field of the flow`);
        if (l.kind === 'price' || l.kind === 'total') out.push(`review for ${id}: group ${g.id}: ${l.value} is not a price`);
      }
    }
  }
  const isAction = (path: string, skip = 0): boolean => ctx.actions.some((a) => a.name === path.split('.')[skip]);
  for (const [id, info] of Object.entries(spec.info ?? {})) {
    if (kindOf(id) !== 'info' && kindOf(id) !== 'result') out.push(`info for ${id}: not an info or result step`);
    const reads = [
      ...info.blocks.flatMap((b) => [...Object.entries(b.params ?? {}), ...(b.text.startsWith('$') ? [['text', b.text] as const] : [])]),
      ...(info.details?.fields ?? []).map((f) => ['details', `$data.${pathOf(f)}`] as const),
    ];
    for (const [what, path] of reads) if (!isAction(path, 1)) out.push(`info for ${id}: ${what} reads ${path.split('.')[1]}, which is not an action`);
  }
  out.push(...lintTeachBack(spec, ctx, kindOf, isAction));
  // The proof that the file is enough: every step with a screen builds, with every key in the copy table.
  for (const s of ctx.graph.steps) {
    if (!screenIds.has(s.id)) continue;
    const stepCtx = { graph: ctx.graph, actions: ctx.actions, copy: spec, ...(ctx.hasCopy ? { hasCopy: ctx.hasCopy } : {}) };
    const built = buildStepSpec(s.id, stepCtx);
    if (!built.ok) out.push(...built.errors.map((e) => e.detail));
    // T-742: an empty choice's screen too, so a spec that offers alternatives it cannot show fails here.
    const empty = hasEmptyScreen(s, { copy: spec }) ? buildEmptySpec(s.id, stepCtx) : undefined;
    if (empty !== undefined && !empty.ok) out.push(...empty.errors.map((e) => e.detail));
  }
  return [...new Set(out)];
}

export function loadSiteSpec(input: unknown, ctx?: SiteSpecContext, validate: SpecValidator = generated): SiteSpecResult {
  const migrated = migrate(SITE_SPEC_CONTRACT, input);
  if (!migrated.ok) return { ok: false, errors: [{ ...migrated.error, at: 'flow.site-spec' }] };
  if (!validate(migrated.value)) {
    return { ok: false, errors: (validate.errors ?? []).map((e) => err(`${e.instancePath || '/'} ${e.message ?? 'invalid'}`)) };
  }
  // The schema mirrors SiteSpec, so a value that passed is one.
  const spec = migrated.value as SiteSpec;
  const faults = ctx ? lintSiteSpec(spec, ctx) : [];
  return faults.length > 0 ? { ok: false, errors: faults.map(err) } : { ok: true, spec };
}
