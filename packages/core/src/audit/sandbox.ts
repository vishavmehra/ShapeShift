// Sandbox audit (technical-doc §5.5 step "render to sandbox", I5): render a screen into an
// aria-hidden offscreen frame, run the analytic checks and axe, and fail closed on anything
// unexpected. All browser access is behind `SandboxPort` (dom-sandbox.ts), so this logic is unit
// tested with a fake port and the real port is proven in a browser (test/audit/sandbox.pw.ts).
import { AUDIT_BUDGET_MS, MAX_LIVE_REGIONS_PER_SCREEN } from '../config/thresholds';
import type { AuditChecks, AuditResult } from '../types';
import { analyticFailures, analyticResult } from './analytic';
import type { AnalyticFacts, AnalyticRule } from './analytic';
import { summariseAxe } from './axe-runner';
import type { AxeResultsLike } from './axe-runner';
import { checksPass } from './checks';

export interface Viewport {
  readonly width: number;
  readonly height: number;
}

export interface FrameSpec {
  /** BCP-47 of the plan's locale, set on the frame's `<html lang>`. */
  readonly lang: string;
  readonly dir: 'ltr' | 'rtl';
  readonly viewport: Viewport;
}

/** An open sandbox frame. `root` is the `<main>` the screen is rendered into. */
export interface AuditFrame {
  readonly document: Document;
  readonly root: HTMLElement;
  destroy(): void;
}

export interface SandboxPort {
  open(spec: FrameSpec): Promise<AuditFrame>;
  runAxe(frame: AuditFrame): Promise<AxeResultsLike>;
  facts(frame: AuditFrame): AnalyticFacts;
  now(): number;
}

export interface SandboxRequest extends FrameSpec {
  /**
   * Puts the visitor's presentation tokens (mode, theme, text scale, target size) on the frame's
   * root before the screen is drawn. Required: the target-size floor (I5) comes from the mode, so
   * a frame without them would judge a screen the visitor never sees (see `copyTokens`).
   */
  readonly tokens: (root: HTMLElement) => void;
  /** Renders the screen into `frame.root` (the catalog must be defined in the frame's realm). */
  readonly populate: (frame: AuditFrame) => void | Promise<void>;
  /** Hard stop for populate + axe. Required: a hung audit must fail, not wait. */
  readonly timeoutMs: number;
  /** The mode's `tokens.targetPx`. */
  readonly minTargetPx: number;
}

export interface SandboxOutcome {
  readonly checks: AuditChecks;
  readonly result: AuditResult;
  /** Failed axe rule ids and analytic rule names, or `error` / `timeout`. Never page content. */
  readonly rules: readonly string[];
  readonly elapsedMs: number;
  /** Over `AUDIT_BUDGET_MS` (performance, not a failure). */
  readonly overBudget: boolean;
}

const CRASH: AuditChecks = {
  axe: { violations: 0, incomplete: 1, rulesVersion: 'unknown' },
  analytic: 'fail',
};

class AuditTimeout extends Error {}

function within<T>(work: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const stop = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new AuditTimeout()), ms);
  });
  return Promise.race([work, stop]).finally(() => clearTimeout(timer));
}

export async function auditInSandbox(port: SandboxPort, req: SandboxRequest): Promise<SandboxOutcome> {
  const started = port.now();
  let frame: AuditFrame | undefined;
  let checks: AuditChecks = CRASH;
  let rules: string[] = ['error'];
  try {
    const opening = port.open(req);
    let late = false; // a frame that opens after the timeout would leak, so destroy it on arrival
    void opening.then((f) => { if (late) f.destroy(); }, () => undefined);
    const opened = await within(opening, req.timeoutMs).catch((e: unknown) => {
      late = true;
      throw e;
    });
    frame = opened;
    req.tokens(opened.root);
    await within(Promise.resolve(req.populate(opened)), req.timeoutMs);
    const analytic: AnalyticRule[] = analyticFailures(port.facts(opened), {
      minTargetPx: req.minTargetPx,
      maxLiveRegions: MAX_LIVE_REGIONS_PER_SCREEN,
    });
    const axe = summariseAxe(await within(port.runAxe(opened), req.timeoutMs));
    checks = { axe: axe.check, analytic: analyticResult(analytic) };
    rules = [...axe.rules, ...analytic];
  } catch (e) {
    rules = [e instanceof AuditTimeout ? 'timeout' : 'error'];
  } finally {
    frame?.destroy();
  }
  const elapsedMs = port.now() - started;
  return {
    checks,
    result: checksPass(checks) ? 'pass' : 'fail',
    rules,
    elapsedMs,
    overBudget: elapsedMs > AUDIT_BUDGET_MS,
  };
}
