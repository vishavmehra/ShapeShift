/**
 * What the build-time audit promises it covered around a plan (F01 R2). The shell draws chrome the plan does not hold (the Help footer with
 * the trust button, "Step n of m", Undo, `shell/chrome.ts`), and `shapeshift audit` draws the largest chrome of that kind with every plan
 * (`packages/cli/src/audit-chrome.ts`). A signed record says "this plan passed"; with this string folded into `catalogHash`
 * (`audit/record-store.ts`) it also says "with chrome of this contract". The CLI imports the same constant; there is no second copy.
 *
 * Bump it, and regenerate the attestations (`shapeshift attest`), whenever the chrome the shell draws or the chrome the audit draws
 * changes in a way an audit could tell apart: a record signed under the old string then no longer matches, so those screens are audited live.
 */
export const CHROME_CONTRACT = 'ss-chrome/1';
