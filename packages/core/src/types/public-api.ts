// Public JS API (api-contracts §9). Shapes only; `engine` and `trace` are the runtime's objects
// and are typed `unknown` here because only `ports/` may know their type (R1).
import type { AuditRecord, WhyReport } from './audit-record';

export interface Controller {
  /** Onboarding, or apply the stored profile. */
  open(): Promise<void>;
  pause(): void;
  resume(): void;
  /** Deletes the profile, the key and cached plans. */
  forget(): Promise<void>;
  explain(): WhyReport;
}

export interface AttachOptions {
  // Proven by tests/e2e/seams.spec.ts (a): boot() resolves { engine, trace, actions }.
  readonly engine: unknown;
  readonly trace: unknown;
}

export interface ShapeShiftApi {
  /** Once per page, after the runtime's `boot()`. */
  attach(options: AttachOptions): Controller;
  /** Wraps `registerActions` so action outputs reach the DataStore. */
  tee<T>(actions: T): T;
  readonly steward: { open(siteId: string): Promise<void> };
  readonly debug: { currentAuditRecord(): AuditRecord | null };
  /** Ed25519 public key, base64. */
  readonly publicKey: string;
}
