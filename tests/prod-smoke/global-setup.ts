/** Refuses to start against a deployed origin unless SS_SMOKE_REAL=1 (support/targets.ts). No browser, no network. */
import { refusal, resolveTargets } from './support/targets';

export default function globalSetup(): void {
  const why = refusal(resolveTargets(process.env), process.env);
  if (why !== '') throw new Error(why);
}
