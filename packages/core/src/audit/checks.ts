// What counts as an audit pass. Axe "incomplete" is a failure, not a maybe (accessibility.md §3,
// technical-doc §5.5). PURE: also read by compile/invariants/audited.ts.
import type { AuditChecks, AxeCheck } from '../types';

export const axePasses = (axe: AxeCheck): boolean => axe.violations === 0 && axe.incomplete === 0;

export const checksPass = (checks: AuditChecks): boolean =>
  axePasses(checks.axe) && checks.analytic === 'pass';
