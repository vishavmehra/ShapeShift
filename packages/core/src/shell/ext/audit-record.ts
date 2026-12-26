// `ShapeShift.debug.currentAuditRecord()` as a shell extension (api-contracts §9, security.md §9L; T-701). Always on, in production too: it exposes only what
// a signature check needs (two hashes, the result, the check counts, the time, the key id and the signature; debug/audit-record.ts), read only. It
// remembers the signed record the I5 gate carried for each committed screen (`screen.gate.record`) and puts the reader on the page as
// `ShapeShift.debug.currentAuditRecord`. A screen that passed by the live audit has no signed record: the answer is null. Nothing here reads storage,
// makes a request, keeps a label or moves focus (R4, R6, R7). The panel that shows it is separate and development-only (shell/ext/debug.ts).
import { installDebugApi, recordOfScreen, rememberRecord } from '../../debug/audit-record';
import type { ShellExtension } from '../extensions';

export const auditRecordExtension: ShellExtension = {
  onBoot() {
    const remove = installDebugApi();
    return () => {
      remove();
      rememberRecord(null); // a stopped shell has no screen on show
    };
  },
  onScreen(screen) {
    rememberRecord(recordOfScreen(screen));
  },
};
