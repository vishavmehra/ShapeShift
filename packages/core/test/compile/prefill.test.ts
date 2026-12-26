// Pre-fill (D-150): a field starts with the answer the FlowStore holds for it, so Back and a mode
// switch show what the visitor already said. The values come through the render env, never the plan.
// A personal answer is a `{ $vault }` pointer, opened with the env's vault reader at render time.
import { readFileSync } from "node:fs";
import fc from "fast-check";
import { afterEach, describe, expect, it, vi } from "vitest";
import { renderPlan } from "../../src/compile/render";
import type { RenderEnv, Tree } from "../../src/compile/render";
import { createDataStore } from "../../src/data/store";
import { previousStep } from "../../src/flow/guards";
import { loadSiteSpec } from "../../src/flow/site-spec";
import { buildStepSpec } from "../../src/flow/step-spec";
import { solve } from "../../src/layout/solver";
import { buildCopyTable } from "../../src/text/tables";
import type {
  CopyKey,
  CopyTableFile,
  JsonValue,
  ScreenPlan,
  VaultReader,
  VaultRef,
} from "../../src/types";
import { answer, enter, newStore, toGuestDetails } from "../flow/driver";
import { engineCopy, hotelCopy } from "../flow/copy-tables";
import { hotelActions, hotelGraph } from "../flow/hotel";
import { derivedFor } from "../layout/fixtures";
import { LIVE_CATALOG } from "../layout/screen-fixtures";
import { glossary } from "../text/glossary";
import { node, planOf } from "./fixtures";

const CANARY = "zq9-vault-canary";
const MODES = ["lean", "large-simple", "one-step"] as const;
/** The preset that stands for each family: lean is the keyboard-fast one. */
const PRESET = {
  lean: "keyboard-fast",
  "large-simple": "large-simple",
  "one-step": "one-step",
} as const;
const specJson: unknown = JSON.parse(
  readFileSync(
    new URL("../../../../sites/hotel/shapeshift-spec.json", import.meta.url),
    "utf8",
  ),
);
const effects = new Map(hotelActions.map((a) => [a.name, a.effect] as const));
const built = buildCopyTable(
  { ...engineCopy, ...hotelCopy } as unknown as CopyTableFile,
  { effects },
);
if (!built.ok) throw new Error("hotel copy must build");
const hasCopy = (k: CopyKey): boolean => built.table.entries.has(k);
const loaded = loadSiteSpec(specJson, {
  graph: hotelGraph(),
  actions: hotelActions,
  hasCopy,
});
if (!loaded.ok) throw new Error("hotel spec must load");

/** The real plans of one hotel step in one mode: spec, StepSpec, solver. */
function plansOf(
  stepId: string,
  mode: (typeof MODES)[number],
): readonly ScreenPlan[] {
  const step = buildStepSpec(stepId, {
    graph: hotelGraph(),
    actions: hotelActions,
    copy: loaded.ok ? loaded.spec : {},
    hasCopy,
  });
  if (!step.ok) throw new Error(step.errors.map((e) => e.detail).join("; "));
  const solved = solve({
    step: step.spec,
    derived: derivedFor(PRESET[mode], 200),
    catalog: LIVE_CATALOG,
    viewportHeightPx: 800,
  });
  if (!solved.ok) throw new Error(`solve: ${solved.reason}`);
  return solved.value.plans;
}

const all = (t: Tree): Tree[] => [t, ...(t.children ?? []).flatMap(all)];
const stubVault = (values: Record<string, string>): VaultReader => ({
  reveal: (k) => (Object.hasOwn(values, k) ? values[k] : undefined),
});

function draw(plan: ScreenPlan, env: Partial<RenderEnv> = {}): Tree {
  const r = renderPlan(plan, {
    copy: built.ok ? built.table : (undefined as never),
    glossary,
    locale: "en-IN",
    data: createDataStore(),
    currencyOf: () => undefined,
    ...env,
  });
  if (!r.ok) throw new Error(r.errors.map((e) => e.detail).join("; "));
  return r.value;
}
/** What each field of the drawn pages holds, by field name. */
function values(
  plans: readonly ScreenPlan[],
  env: Partial<RenderEnv>,
): Record<string, string | undefined> {
  const out: Record<string, string | undefined> = {};
  for (const p of plans)
    for (const t of all(draw(p, env)))
      if (t.attrs["data-ss-field"] !== undefined)
        out[t.attrs["data-ss-field"]] = t.attrs["value"];
  return out;
}

afterEach(() => vi.restoreAllMocks());

const fixtureCopy = buildCopyTable({
  meta: { locale: "en-IN", version: 1 },
  "step.name.title": { text: "Details" },
  "step.name.label": { text: "Your name" },
  "step.heading": { text: "Details" },
  "step.label": { text: "Label" },
  "step.n.label": { text: "Nights" },
  "step.d.label": { text: "Day" },
  "step.c.legend": { text: "Size" },
  "size.single": { text: "Single" },
} as unknown as CopyTableFile);
if (!fixtureCopy.ok) throw new Error("fixture copy");

describe("pre-fill: every kind of field, from a plan with no values in it", () => {
  const plan = planOf([
    node({ c: "ss-heading", level: 1, text: "step.name.title" }),
    node({ c: "ss-text", label: "step.name.label", bind: { field: "who" } }),
    node({
      c: "ss-stepper",
      label: "step.n.label",
      min: 1,
      max: 9,
      bind: { field: "n" },
    }),
    node({ c: "ss-date", label: "step.d.label", bind: { field: "when" } }),
    node({
      c: "ss-choice-list",
      legend: "step.c.legend",
      mode: "radio",
      bind: { field: "size" },
      options: [{ value: "single", label: "size.single" }],
    }),
  ]);
  const field = (t: Tree, name: string): Tree =>
    all(t).find((x) => x.attrs["data-ss-field"] === name) as Tree;
  const drawn = (
    answers?: Record<string, JsonValue | VaultRef>,
    vault?: VaultReader,
  ): Tree =>
    draw(plan, {
      copy: fixtureCopy.table,
      ...(answers === undefined ? {} : { answers }),
      ...(vault === undefined ? {} : { vault }),
    });

  it("text, stepper, date and radio each start with their answer", () => {
    const t = drawn({
      who: "Asha Rao",
      n: 3,
      when: "2027-03-14",
      size: "single",
    });
    expect(
      ["who", "n", "when", "size"].map((f) => field(t, f).attrs["value"]),
    ).toEqual(["Asha Rao", "3", "2027-03-14", "single"]);
  });

  it("no answers, no value: every field starts empty, as before", () => {
    expect(all(drawn()).filter((x) => "value" in x.attrs)).toEqual([]);
    expect(all(drawn({})).filter((x) => "value" in x.attrs)).toEqual([]);
  });

  it("a number shows as its digits, a boolean as true or false, a non-finite number not at all", () => {
    expect(field(drawn({ who: 42 }), "who").attrs["value"]).toBe("42");
    expect(field(drawn({ who: true }), "who").attrs["value"]).toBe("true");
    expect(field(drawn({ size: false }), "size").attrs["value"]).toBe("false");
    for (const bad of [
      Number.NaN,
      Number.POSITIVE_INFINITY,
      Number.NEGATIVE_INFINITY,
    ]) {
      expect(field(drawn({ who: bad }), "who").attrs["value"]).toBeUndefined();
    }
  });

  it("an answer only inherited from a prototype is not an answer", () => {
    const inherited = Object.create({
      who: "leaked",
      size: "single",
    }) as Record<string, JsonValue>;
    const t = drawn(inherited);
    expect(all(t).filter((x) => "value" in x.attrs)).toEqual([]);
  });

  it("an answer a control cannot show is left out, never guessed", () => {
    const t = drawn({ who: ["x"], n: "many", when: "next week", size: null });
    expect(all(t).filter((x) => "value" in x.attrs)).toEqual([]);
    expect(field(drawn({ n: 2.5 }), "n").attrs["value"]).toBeUndefined();
    expect(field(drawn({ n: Number.NaN }), "n").attrs["value"]).toBeUndefined();
  });

  it("keeps text exactly as typed: no marking of hidden characters, no formatting, no cut", () => {
    const typed = `  T.nonRefundable \u200d ${"x".repeat(5000)}`;
    expect(field(drawn({ who: typed }), "who").attrs["value"]).toBe(typed);
  });

  it("a field named like a prototype member takes nothing from the prototype", () => {
    const t = draw(
      planOf([
        node({ c: "ss-heading", level: 1, text: "step.name.title" }),
        node({
          c: "ss-text",
          label: "step.name.label",
          bind: { field: "toString" },
        }),
      ]),
      { copy: fixtureCopy.table, answers: {} },
    );
    expect(field(t, "toString").attrs["value"]).toBeUndefined();
  });

  it("for any answers: a field shows its own answer or nothing, and never another field's", () => {
    fc.assert(
      fc.property(
        fc.dictionary(
          fc.constantFrom("who", "n", "when", "size", "other"),
          fc.oneof(fc.string(), fc.integer(), fc.boolean(), fc.constant(null)),
        ),
        (answers) => {
          const t = drawn(answers as Record<string, JsonValue>);
          for (const f of ["who", "n", "when", "size"]) {
            const v = field(t, f).attrs["value"];
            if (v !== undefined) expect([String(answers[f])]).toContain(v);
          }
        },
      ),
      { numRuns: 200 },
    );
  });
});

describe("pre-fill: Back and a mode switch on the real hotel flow", () => {
  it.each(MODES)("Back shows the earlier answers, in %s mode", (mode) => {
    const store = newStore();
    answer(store, "checkIn");
    enter(store, "nights");
    answer(store, "nights");
    enter(store, "guests");
    answer(store, "guests");
    const env = (): Partial<RenderEnv> => ({ answers: store.state().answers });

    const nights = previousStep(store.graph, store.state());
    expect(nights).toBe("nights");
    enter(store, nights ?? "");
    expect(values(plansOf("nights", mode), env())).toEqual({ nights: "2" });
    const dates = previousStep(store.graph, store.state());
    expect(dates).toBe("dates");
    enter(store, dates ?? "");
    expect(values(plansOf("dates", mode), env())).toEqual({
      checkIn: "2027-03-14",
    });
    // Forward again: the guests are still there.
    enter(store, "guests");
    expect(values(plansOf("guests", mode), env())).toEqual({ guests: "2" });
  });

  it("the same step in each mode (a mode switch) shows the same answers", () => {
    const store = newStore();
    answer(store, "checkIn");
    enter(store, "nights");
    answer(store, "nights");
    for (const mode of MODES) {
      expect(
        values(plansOf("nights", mode), { answers: store.state().answers }),
      ).toEqual({ nights: "2" });
      expect(
        values(plansOf("dates", mode), { answers: store.state().answers }),
      ).toEqual({ checkIn: "2027-03-14" });
    }
  });

  it.each(MODES)(
    "personal answers come back through the vault reader only, in %s mode",
    (mode) => {
      const store = newStore();
      toGuestDetails(store);
      answer(store, "guestName");
      answer(store, "guestEmail");
      const answers = store.state().answers;
      // The store holds pointers, never the values.
      expect(JSON.stringify(answers)).not.toContain(CANARY);
      const vault = stubVault({
        guestName: `${CANARY}-name`,
        guestEmail: `${CANARY}@example.org`,
      });
      expect(
        values(plansOf("guest_details", mode), { answers, vault }),
      ).toEqual({
        guestName: `${CANARY}-name`,
        guestEmail: `${CANARY}@example.org`,
      });
      // No reader, or a reader that no longer holds the value: the field is empty, and the render still works.
      expect(values(plansOf("guest_details", mode), { answers })).toEqual({
        guestName: undefined,
        guestEmail: undefined,
      });
      expect(
        values(plansOf("guest_details", mode), {
          answers,
          vault: stubVault({}),
        }),
      ).toEqual({ guestName: undefined, guestEmail: undefined });
    },
  );
});

describe("pre-fill: a personal value goes into its field and nowhere else (R6)", () => {
  const store = newStore();
  toGuestDetails(store);
  answer(store, "guestName");
  const answers = store.state().answers;
  const vault = stubVault({ guestName: CANARY });

  it("is not in the plan, not in the DataStore, not in the console, and in exactly one element", () => {
    const logs = ["log", "info", "warn", "error", "debug"].map((m) =>
      vi.spyOn(console, m as "log").mockImplementation(() => undefined),
    );
    const data = createDataStore();
    const puts = vi.fn();
    data.subscribe(puts);
    for (const mode of MODES) {
      for (const plan of plansOf("guest_details", mode)) {
        expect(JSON.stringify(plan)).not.toContain(CANARY);
        const tree = draw(plan, { answers, vault, data });
        const holders = all(tree).filter(
          (t) =>
            JSON.stringify(t.attrs).includes(CANARY) ||
            JSON.stringify(t.props ?? {}).includes(CANARY),
        );
        expect(holders.map((t) => t.attrs["data-ss-field"])).toEqual(
          plan.nodes.some((n) => n.bind?.field === "guestName")
            ? ["guestName"]
            : [],
        );
      }
    }
    expect(puts).not.toHaveBeenCalled();
    expect(data.find("guestName")).toBeUndefined();
    expect(data.at("guestName")).toBeUndefined();
    expect(logs.every((l) => l.mock.calls.length === 0)).toBe(true);
  });

  it("is not in the words of a refused render", () => {
    const bad = planOf([
      node({ c: "ss-heading", level: 1, text: "no.such.key" }),
      node({
        c: "ss-text",
        label: "no.such.key",
        bind: { field: "guestName" },
      }),
    ]);
    const r = renderPlan(bad, {
      copy: built.ok ? built.table : (undefined as never),
      glossary,
      locale: "en-IN",
      data: createDataStore(),
      currencyOf: () => undefined,
      answers,
      vault,
    });
    expect(r.ok).toBe(false);
    expect(JSON.stringify(r)).not.toContain(CANARY);
  });

  it("is opened for a text field only: a pointer under a stepper, date or radio shows nothing", () => {
    const t = draw(
      planOf([
        node({ c: "ss-heading", level: 1, text: "step.heading" }),
        node({
          c: "ss-stepper",
          label: "step.label",
          min: 1,
          max: 9,
          bind: { field: "guestName" },
        }),
        node({
          c: "ss-date",
          label: "step.label",
          bind: { field: "guestName" },
        }),
        node({
          c: "ss-choice-list",
          legend: "step.label",
          mode: "radio",
          bind: { field: "guestName" },
          options: [{ value: "a", label: "step.label" }],
        }),
      ]),
      { copy: fixtureCopy.table, answers, vault },
    );
    expect(JSON.stringify(t)).not.toContain(CANARY);
  });
});
