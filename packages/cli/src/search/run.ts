// The build-time layout search for one viewport: for every screen a mode shows (core modeScreens: the plain steps and the merged runs, see
// screen-kit.ts), every motor-slope bin and every
// chunking (all, few, one), a MAP-Elites archive (archive.ts) seeded with the solver's layouts; then, for every
// class and bin, the best layout whose fullest page fits the class's chunk limit, assembled for that class
// (and for each hold variant of the step). Every page of every shipped plan went through core's `checkPlan`
// (I1 to I4 by reference, I6, I7, I8) in the very context the shell checks it in. The browser audit (I5) is the
// caller's: a plan it rejects is passed back as `rejected` and the next-best layout ships instead.
// Deterministic: the seed, the step, the viewport and the bin name the random stream, and nothing reads a clock.
import { checkPlan } from '../../../core/src/compile/check-plan';
import { planHash } from '../../../core/src/compile/plan-hash';
import { FITTS_B_DEFAULT_MS } from '../../../core/src/config/thresholds';
import { deriveFor } from '../../../core/src/shell/modes';
import type { Mode } from '../../../core/src/shell/modes';
import { originalFields } from '../../../core/src/flow/original-fields';
import type { ScreensDeps } from '../../../core/src/shell/screens';
import { planContextFor } from '../../../core/src/shell/plan-context';
import type { ClassId, CopyKey, Derived, ScreenPlan, SsError, StructClass } from '../../../core/src/types';
import type { HoldSpec } from '../../../core/src/layout/spec';
import { compare } from '../agents/compare';
import type { Compared } from '../agents/compare';
import { makeDraws } from '../agents/draws';
import type { Draws } from '../agents/draws';
import { SEARCH, LAYOUT_GROUPS } from './config';
import type { LayoutGroup } from './config';
import { candidatesFor, runSearch } from './archive';
import type { Archive, Verdict } from './archive';
import { assemble, costParams, seedMatches, solverGenome } from './genome';
import type { Genome, Kit } from './genome';
import { fitnessOf } from './fitness';
import { proposalsFor } from './proposer';
import { kitFor, searchedScreens } from './screen-kit';
import type { Searched } from './screen-kit';
import type { ProposalSource } from './proposer';
import { rngFor } from './rng';

export interface SearchOptions {
  readonly seed: number;
  readonly evalsPerStep: number;
  /** Plan hashes the browser audit rejected; a layout with one of them as a page is passed over. */
  readonly rejected: ReadonlySet<string>;
  /** Model-proposed layouts (opt-in, propose.ts): replayed from the recorded file, or asked for. None by default. */
  readonly proposals?: ProposalSource;
}

export interface HoldVariant {
  readonly label: string;
  readonly spec: HoldSpec;
}

/** One class's layout for one step, bin and hold variant, ready to be hashed and audited. */
export interface Shipped {
  readonly step: string;
  readonly classId: ClassId;
  readonly bBin: number;
  readonly mode: Mode;
  /** The steps the page answers for, in order: more than one when it is a merged run (one page, `plans.length === 1`). */
  readonly steps: readonly string[];
  /** `''` or `+hold(action)`. */
  readonly holdLabel: string;
  readonly plans: readonly ScreenPlan[];
}

export interface SearchStats {
  readonly archives: number;
  readonly evals: number;
  readonly accepted: number;
  readonly refused: number;
  readonly improved: number;
  /** Class and bin niches that got a layout, and those that did not (no layout passed, or the browser audit rejected all). */
  readonly niches: number;
  readonly unserved: number;
}

export interface ViewportResult {
  readonly shipped: readonly Shipped[];
  readonly stats: SearchStats;
  /** Niches whose own seed (the solver's layout) failed a check, named by step, class and bin. */
  readonly seedFailures: readonly string[];
  /** Each served layout family against the solver and the two baselines, for the regression-agent report. */
  readonly regression: readonly Compared[];
}

const MODE_OF: Readonly<Record<StructClass['chunking'], Mode>> = { all: 'lean', few: 'large-simple', one: 'one-step' };
const CHUNKINGS = ['all', 'few', 'one'] as const;

const errorsOf = (errs: readonly SsError[]): string => errs.map((e) => e.detail).join('; ');

/** The visitor of a group at a bin: the mode's own presentation with that group's class and that motor slope. */
export function visitorOf(group: LayoutGroup, bBin: number): Derived {
  const base = deriveFor(MODE_OF[group.structural.chunking]);
  return {
    ...base,
    structural: group.structural,
    classId: group.lead,
    ability: { ...base.ability, fittsB: bBin * FITTS_B_DEFAULT_MS, chunkLimit: group.limit },
  };
}

export async function searchViewport(
  deps: ScreensDeps,
  viewport: { width: number; height: number },
  holds: ReadonlyMap<string, readonly HoldVariant[]>,
  options: SearchOptions,
): Promise<ViewportResult> {
  const shipped: Shipped[] = [];
  const seedFailures: string[] = [];
  const regression: Compared[] = [];
  const totals = { archives: 0, evals: 0, accepted: 0, refused: 0, improved: 0, niches: 0, unserved: 0 };
  const archivesPerStep = SEARCH.bBins.length * CHUNKINGS.length;
  const evalsPerArchive = Math.max(1, Math.floor(options.evalsPerStep / archivesPerStep));
  const specContext = { graph: deps.graph, actions: deps.contracts, ...(deps.spec ? { copy: deps.spec } : {}), hasCopy: (k: CopyKey): boolean => deps.copy.entries.has(k) };

  // The screens each mode really shows (core's modeScreens, via screen-kit.ts): the search varies the plain ones and the merged runs.
  const screensOf = new Map<StructClass['chunking'], ReadonlyMap<string, Searched>>();
  for (const chunking of CHUNKINGS) {
    const lead = LAYOUT_GROUPS.find((g) => g.structural.chunking === chunking);
    const bin = SEARCH.bBins[0];
    if (lead === undefined || bin === undefined) continue;
    const got = searchedScreens(specContext, visitorOf(lead, bin));
    if (got.ok) screensOf.set(chunking, got.byStep);
    else seedFailures.push(`${MODE_OF[chunking]}: ${errorsOf(got.errors)}`);
  }

  for (const step of deps.graph.steps) {
    if (![...screensOf.values()].some((byStep) => byStep.has(step.id))) continue;
    const basis = step.kind === 'review' ? deps.review?.(step.for) : undefined;
    const drawsOf = new Map<number, Draws>();
    for (const chunking of CHUNKINGS) {
      const screen = screensOf.get(chunking)?.get(step.id);
      if (screen === undefined) continue;
      const groups = LAYOUT_GROUPS.filter((g) => g.structural.chunking === chunking);
      for (const bBin of SEARCH.bBins) {
        const lead = groups[0];
        if (lead === undefined) continue;
        const led = kitFor(screen, visitorOf(lead, bBin), deps.catalogView, viewport.height);
        if (!led.ok) {
          seedFailures.push(`${step.id} ${lead.lead} b${bBin}: ${led.detail}`);
          continue;
        }
        const held = led.kit;
        // Every field the screen's steps asked for must be on it (I6): a merged screen answers for each of its steps.
        const names: string[] = [];
        let broken: readonly SsError[] = [];
        for (const id of held.ids) {
          const original = originalFields(id, { graph: deps.graph, actions: deps.contracts, ...(basis ? { review: basis } : {}) });
          if (original.ok) names.push(...original.fields);
          else broken = original.errors;
        }
        if (broken.length > 0) {
          seedFailures.push(`${step.id}: ${errorsOf(broken)}`);
          continue;
        }
        const onePage = held.count > 1; // a merged screen is worth it only while it stays one page (merge-solve.ts)
        const kitOf = (hold?: HoldSpec): Kit => ({ spec: held.spec, catalog: deps.catalogView, ...(hold ? { hold } : {}) });
        /** Every page of the plans through checkPlan, as the shell does (screens.ts). */
        const faults = (plans: readonly ScreenPlan[]): readonly SsError[] => {
          const ctx = planContextFor(step, names, deps, plans, basis);
          return plans.flatMap((p) => {
            const r = checkPlan(p, deps.validatePlan, ctx);
            return r.ok ? [] : r.errors;
          });
        };
        const unusable = (plans: readonly ScreenPlan[]): boolean => (onePage && plans.length !== 1) || faults(plans).length > 0;

        const kit = kitOf();
        const params = costParams(kit, visitorOf(lead, bBin), viewport.height);
        // The seeds: what the solver itself gives each group of this chunking at this bin. A group whose solver would hold a different
        // number of the run's steps is a different screen, and is left to the solver.
        const seeds: Genome[] = [];
        const seedOf = new Map<LayoutGroup, Genome>();
        const apart = new Set<LayoutGroup>();
        for (const g of groups) {
          const derived = visitorOf(g, bBin);
          const own = kitFor(screen, derived, deps.catalogView, viewport.height);
          if (!own.ok || own.kit.count !== held.count) {
            apart.add(g);
            continue;
          }
          const seed = solverGenome(kit, derived, viewport.height);
          const name = `${step.id} ${g.lead} b${bBin}`;
          if (seed === undefined) seedFailures.push(`${name}: the solver gave no layout`);
          else if (!seedMatches(kit, derived, seed)) seedFailures.push(`${name}: the search's assembly differs from the solver's plans`);
          else if (faults(seed.solved).length > 0) seedFailures.push(`${name}: ${errorsOf(faults(seed.solved))}`);
          else {
            seeds.push(seed.genome);
            seedOf.set(g, seed.genome);
          }
        }
        // The agents' draws: one per step, viewport and bin, shared by the three chunkings, so every layout meets the same dice
        // (agents/draws.ts) and a page simulated for one chunking is not simulated again for the next.
        const draws = drawsOf.get(bBin) ?? makeDraws(rngFor(options.seed, `${step.id}|${viewport.width}x${viewport.height}|b${bBin}|agents`), { w: viewport.width, h: viewport.height });
        drawsOf.set(bBin, draws);
        // Model proposals (opt-in) are checked like any mutation, and a bad one is refused there.
        const parent = seeds[0];
        const shown = parent === undefined ? undefined : assemble(kit, parent, lead.structural, lead.lead);
        const proposed = parent !== undefined && shown !== undefined ? await proposalsFor(options.proposals, { step: step.id, viewport, chunking, bBin }, parent, shown.metrics, evalsPerArchive) : [];
        const check = (genome: Genome): Verdict => {
          const got = assemble(kit, genome, lead.structural, lead.lead);
          if (got === undefined || unusable(got.plans)) return { ok: false };
          return { ok: true, fitness: fitnessOf(got.metrics, genome, params, false, draws) };
        };
        const archive: Archive = runSearch(seeds, check, evalsPerArchive, rngFor(options.seed, `${step.id}|${viewport.width}x${viewport.height}|${chunking}|b${bBin}`), proposed);
        totals.archives += 1;
        totals.evals += archive.stats.evals;
        totals.accepted += archive.stats.accepted;
        totals.refused += archive.stats.refused;
        totals.improved += archive.stats.improved;

        for (const g of groups) {
          if (apart.has(g)) {
            totals.unserved += g.classes.length;
            continue;
          }
          // One niche per class of the group; the best layout whose audit has not been refused ships for it.
          for (const classId of g.classes) {
            let served = false;
            for (const elite of candidatesFor(archive, g.structural.choice, g.limit)) {
              const variants = [{ label: '', hold: undefined as HoldSpec | undefined }, ...(holds.get(step.id) ?? []).map((h) => ({ label: `+${h.label}`, hold: h.spec as HoldSpec | undefined }))];
              const assembled = variants.map((v) => ({ v, got: assemble(kitOf(v.hold), elite.genome, g.structural, classId) }));
              if (assembled.some((a) => a.got === undefined || unusable(a.got.plans))) continue;
              const hashes = await Promise.all(assembled.flatMap((a) => (a.got?.plans ?? []).map((p) => planHash(p))));
              if (hashes.some((h) => options.rejected.has(h))) continue;
              for (const a of assembled) {
                if (a.got) shipped.push({ step: step.id, classId, bBin, mode: MODE_OF[chunking], steps: held.ids, holdLabel: a.v.label, plans: a.got.plans });
              }
              const solverSeed = seedOf.get(g);
              const first = assembled[0]?.got;
              if (classId === g.lead && solverSeed !== undefined && first !== undefined) {
                regression.push(compare({ step: step.id, viewport: `${viewport.width}x${viewport.height}`, group: g.lead, bBin, metrics: first.metrics, shaped: elite.genome.sizes, solver: solverSeed.sizes, params, draws }));
              }
              served = true;
              break;
            }
            if (served) totals.niches += 1;
            else totals.unserved += 1;
          }
        }
      }
    }
  }
  return { shipped, stats: totals, seedFailures, regression };
}
