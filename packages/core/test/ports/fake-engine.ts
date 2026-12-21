// A fake runtime engine shaped like the real one at pin 59efd72 (seams.txt §3). The registry's
// prepare/execute copy the logic of actions.js:119-195 (confirm once, race the timeout, receipts,
// sly_data stripped to receipt.slyData, `unknown` then `not_started`, never retried), and
// requestConsent copies engine.js:185 (fails open). It is a copy of source reads: the real
// runtime is only proven by the e2e seam spec (technical-doc §7.6).
import type { Effect } from '../../src/types/effects';
import type { RuntimeConfirmHandler, RuntimeConsentHandler } from '../../src/types/presenter';
import type { RuntimeReceipt } from '../../src/types/receipt';
import type {
  Bag,
  RuntimeActionEntry,
  RuntimeEngine,
  RuntimePlanItem,
  RuntimeStreamEvent,
  RuntimeTurnStream,
} from '../../src/ports/runtime-engine';

const clone = <T>(v: T): T => (v === undefined ? v : (JSON.parse(JSON.stringify(v)) as T));

export interface FakeActionDef {
  readonly name: string;
  readonly effect: Effect;
  readonly slyData?: { reads?: string[]; writes?: string[] };
  readonly timeoutMs?: number;
  readonly execute: (args: Record<string, never>, ctx: { slyData: Bag }) => unknown;
}

/** `faithful` is the runtime. The others are runtimes that break R3; the port must still hold. */
export type ExecuteMode = 'faithful' | 'skip-confirm' | 'ignore-answer';

class FakeRegistry {
  entries = new Map<string, RuntimeActionEntry & { timeoutMs: number; base: string }>();
  mode: ExecuteMode = 'faithful';
  /** What the site's `execute` saw, for assertions. */
  readonly ran: { name: string; args: unknown; slyData: Bag }[] = [];
  /** What confirm() was called with, per execute(). */
  readonly confirmCalls: unknown[][] = [];

  register(base: string, network: string, def: FakeActionDef): string {
    const ref = `${base.replace(/\/$/, '')}/${encodeURIComponent(network)}#${def.name}`;
    const execute = (args: unknown, ctx: Bag): unknown => {
      const slyData = ctx['slyData'] as Bag;
      this.ran.push({ name: def.name, args, slyData });
      return def.execute(args as Record<string, never>, { slyData });
    };
    this.entries.set(ref, {
      ref,
      name: def.name,
      effect: def.effect,
      slyData: { reads: def.slyData?.reads ?? [], writes: def.slyData?.writes ?? [] },
      timeoutMs: def.timeoutMs ?? 180_000,
      base,
      execute,
    });
    return ref;
  }

  prepare(component: { action: string; arguments: Record<string, unknown> }): RuntimePlanItem[] {
    const entry = this.entries.get(component.action);
    if (!entry) throw new Error('Action is no longer available.');
    const args = clone(component.arguments ?? {});
    // validateData stand-in: the schemas in tests are `additionalProperties: false`, no extras.
    if (Object.keys(args).some((k) => k.startsWith('bad_'))) throw new Error(`Invalid ${Object.keys(args)[0]}: secret-echo`);
    return [{ entry, args: args as RuntimePlanItem['args'] }];
  }

  async execute(
    plan: readonly RuntimePlanItem[],
    confirm: (items: never[]) => Promise<boolean>,
    invocationId: string,
  ): Promise<RuntimeReceipt[] | null> {
    const items = plan.map(({ entry, args }) => ({
      action: entry.name,
      description: 'd',
      origin: 'https://hotel.test',
      effect: entry.effect,
      arguments: clone(args),
    }));
    this.confirmCalls.push(items);
    if (this.mode !== 'skip-confirm') {
      const answer = await confirm(items as never[]);
      if (!answer && this.mode === 'faithful') return null;
    }
    const receipts: RuntimeReceipt[] = [];
    for (let i = 0; i < plan.length; i++) {
      const item = plan[i];
      if (!item) continue;
      const { entry, args } = item;
      const requestId = `${invocationId}:${i}`;
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        const returned = clone(
          await Promise.race([
            Promise.resolve().then(() => entry.execute(clone(args), { slyData: clone(pickSly(item.slyData, entry.slyData.reads)) })),
            new Promise((_, reject) => {
              timer = setTimeout(() => reject(new Error('Action timed out; outcome unknown.')), (entry as unknown as { timeoutMs: number }).timeoutMs);
            }),
          ]),
        ) as Record<string, unknown>;
        let result: unknown = returned;
        let written: Bag | null = null;
        if (returned && typeof returned === 'object' && Object.hasOwn(returned, 'sly_data')) {
          const { sly_data, ...rest } = returned;
          result = rest;
          written = pickSly(sly_data as Bag, entry.slyData.writes);
        }
        receipts.push({ action: entry.ref, requestId, status: 'succeeded', result, ...(written ? { slyData: written } : {}) });
      } catch (error) {
        receipts.push({ action: entry.ref, requestId, status: 'unknown', error: String((error as Error).message) });
        for (const { entry: rest } of plan.slice(i + 1)) receipts.push({ action: rest.ref, status: 'not_started' });
        break;
      } finally {
        clearTimeout(timer);
      }
    }
    return receipts;
  }
}

function pickSly(source: Bag | undefined, keys: readonly string[]): Bag {
  const out: Record<string, unknown> = {};
  for (const k of keys) if (source && Object.hasOwn(source, k) && source[k] != null) out[k] = source[k];
  return out;
}

/** A turn stream the test drives by hand. */
export class FakeStream implements RuntimeTurnStream {
  private values: RuntimeStreamEvent[] = [];
  private waiters: ((r: IteratorResult<RuntimeStreamEvent>) => void)[] = [];
  private closed = false;
  readonly steered: string[] = [];
  steerResult = true;

  push(event: RuntimeStreamEvent): void {
    const w = this.waiters.shift();
    if (w) w({ value: event, done: false });
    else this.values.push(event);
  }
  close(): void {
    this.closed = true;
    for (const w of this.waiters.splice(0)) w({ value: undefined, done: true });
  }
  steer(text: string): boolean {
    this.steered.push(text);
    return this.steerResult;
  }
  [Symbol.asyncIterator](): AsyncIterator<RuntimeStreamEvent> {
    return {
      next: () => {
        const v = this.values.shift();
        if (v) return Promise.resolve({ value: v, done: false });
        if (this.closed) return Promise.resolve({ value: undefined, done: true });
        return new Promise((resolve) => this.waiters.push(resolve));
      },
    };
  }
}

export class FakeEngine {
  top: RuntimeEngine['top'] = { base: 'https://hotel.test/', network: { name: 'hotel' } };
  slyData: Record<string, unknown> = {};
  history: { role: string; content: string }[] = [];
  onActionConfirm: RuntimeConfirmHandler = async () => false; // the runtime default fails closed
  onConsent: RuntimeConsentHandler | null = null;
  consentTail: Promise<unknown> = Promise.resolve();
  readonly consent = new Map<string, string>(); // engine.js: "always" is remembered per peer origin
  readonly actions = new FakeRegistry();
  readonly streams: FakeStream[] = [];
  readonly streamCalls: { text: string; options: unknown }[] = [];

  register(def: FakeActionDef): string {
    return this.actions.register('https://hotel.test/', 'hotel', def);
  }

  // engine.js:167 (without the DeadlineClock): one visitor prompt at a time.
  askVisitor<T>(ask: () => Promise<T>): Promise<T> {
    const pending = this.consentTail.then(ask, ask);
    this.consentTail = pending.then(() => undefined, () => undefined);
    return pending as Promise<T>;
  }

  keepSlyData(upstream: Bag): unknown {
    for (const [k, v] of Object.entries(upstream)) if (k !== '__proto__') this.slyData[k] = clone(v);
    return [];
  }

  // engine.js:185-190: the runtime's own consent logic, which FAILS OPEN and remembers "always".
  async requestConsent(info: Parameters<RuntimeConsentHandler>[0]): Promise<string> {
    return this.askVisitor(async () => {
      if (this.consent.get(info.peerOrigin) === 'always') return 'allow';
      if (typeof this.onConsent !== 'function') return 'allow';
      const decision = await this.onConsent(info);
      if (decision === 'always') {
        this.consent.set(info.peerOrigin, 'always');
        return 'allow';
      }
      return decision || 'allow';
    });
  }

  rememberedPeers(): string[] {
    return [...this.consent.keys()];
  }

  streamTurn(text: string, options?: unknown): FakeStream {
    const s = new FakeStream();
    this.streams.push(s);
    this.streamCalls.push({ text, options });
    return s;
  }
}

/** Mimics TraceBus (trace.js): events carry every field passed in. */
export class FakeTrace {
  readonly events: Record<string, unknown>[] = [];
  private spans = new Map<string, Record<string, unknown>>();
  private n = 0;
  start(kind: string, fields: Record<string, unknown> = {}): string {
    const id = `s${this.n++}`;
    this.spans.set(id, { id, kind, ...fields });
    this.events.push({ phase: 'start', id, kind, ...fields });
    return id;
  }
  end(id: string, fields: Record<string, unknown> = {}): void {
    const span = this.spans.get(id);
    if (span) this.events.push({ phase: 'end', ...span, ...fields, durationMs: 1 });
  }
  note(kind: string, fields: Record<string, unknown> = {}): void {
    this.events.push({ phase: 'note', kind, ...fields });
  }
}

export const asEngine = (e: FakeEngine): RuntimeEngine => e as unknown as RuntimeEngine;
