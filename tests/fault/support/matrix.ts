/**
 * The fault matrix: where each failure the docs name is tested (docs/bugs.md §4B, docs/flow.md §12 F-01 to F-10).
 * One row says which file holds the test and a phrase that file must contain (matrix.spec.ts reads the files, so a renamed or deleted
 * test turns the matrix red instead of leaving a row that points at nothing). A `gap` row names what is missing and why.
 *
 * Numbering: a test titled F-01 to F-10 is flow.md §12's failure of that number (F-01 engine throws, F-02 plan signature invalid, F-03 live audit
 * violation, F-07 hold expiring, F-10 proxy down), and /conformance counts those. The other fault specs are titled FX-01 to FX-10 (action timeout, 5xx,
 * network drop, duplicate tap, rejected key, offline, bad model answers, the ?ss_fault switch itself): they test bugs.md §4B names that flow.md's table does not list.
 */
export type Kind = 'e2e' | 'unit' | 'gap';
export interface Evidence {
  /** The fault's name in bugs.md §4B (what `?ss_fault=` takes), or a short name for a flow.md row with no such switch. */
  readonly fault: string;
  /** flow.md §12 ID, when that table has the failure. */
  readonly flow?: string;
  readonly kind: Kind;
  /** Path from the repository root. */
  readonly file: string;
  /** A phrase the file must contain (a test title or describe name). */
  readonly mention: string;
  /** For a gap: what is missing. For a test that shows the fault only in part: what it leaves out. */
  readonly note?: string;
}

export const BUGS_4B_NAMES = [
  'proxy_down', 'proxy_429', 'provider_fail', 'provider_midstream', 'book_unknown', 'book_error', 'peer_hang', 'audit_fail',
  'audit_fail_peer', 'sig_bad', 'idb_down', 'confirm_throw', 'turn_late', 'turn_throw', 'engine_throw',
] as const;

const TURN = 'packages/core/test/ports/turn-port.test.ts';

export const MATRIX: readonly Evidence[] = [
  { fault: 'proxy_down', flow: 'F-10', kind: 'e2e', file: 'tests/fault/flow-f10-proxy-down.spec.ts', mention: 'F-10 ${mode}: with the proxy down' },
  { fault: 'proxy_429', flow: 'F-10', kind: 'e2e', file: 'tests/fault/fx09-chat-faults.spec.ts', mention: '[proxy_429]' },
  { fault: 'provider_fail', kind: 'unit', file: 'packages/proxy/test/handler-stream.test.ts', mention: 'primary 500 -> fallback serves' },
  { fault: 'provider_midstream', kind: 'e2e', file: 'tests/fault/fx09-chat-faults.spec.ts', mention: '[provider_midstream]' },
  { fault: 'provider_midstream', kind: 'unit', file: 'packages/proxy/test/handler-stream.test.ts', mention: 'NO failover after the first byte' },
  { fault: 'book_unknown', kind: 'e2e', file: 'tests/fault/fx01-action-timeout.spec.ts', mention: 'FX-01' },
  { fault: 'book_unknown', kind: 'e2e', file: 'tests/fault/fx03-network-drop.spec.ts', mention: 'FX-03' },
  { fault: 'book_error', kind: 'e2e', file: 'tests/fault/fx02-action-5xx.spec.ts', mention: 'FX-02' },
  { fault: 'peer_hang', kind: 'e2e', file: 'tests/e2e/partner-timeout.spec.ts', mention: 'a turn silent for 20 s is abandoned' },
  { fault: 'peer_hang', kind: 'unit', file: TURN, mention: 'abandoning a silent turn (S-30 peer_hang)' },
  { fault: 'audit_fail', flow: 'F-03', kind: 'e2e', file: 'tests/fault/flow-f01-f03-render.spec.ts', mention: '[audit_fail]' },
  { fault: 'audit_fail_peer', flow: 'F-03', kind: 'e2e', file: 'tests/fault/fx11-audit-fail-peer.spec.ts', mention: 'FX-11 [audit_fail_peer]', note: 'the real ?ss_fault flag on the Steward; needs a local build (D-201); written, run at the final pass' },
  { fault: 'audit_fail_peer', kind: 'e2e', file: 'tests/e2e/steward.spec.ts', mention: 'S-30 a peer screen that fails its live audit (audit_fail_peer)', note: 'the older proof: a failing axe file is served instead of the flag' },
  { fault: 'audit_fail_peer', kind: 'unit', file: 'packages/core/test/debug/shell-faults.test.ts', mention: 'audit_fail and audit_fail_peer: the live audit finds a violation' },
  { fault: 'audit_fail', kind: 'unit', file: 'packages/core/test/debug/shell-faults.test.ts', mention: 'audit_fail and audit_fail_peer: the live audit finds a violation' },
  { fault: 'idb_down', kind: 'unit', file: 'packages/core/test/debug/shell-faults.test.ts', mention: 'idb_down: the profile database is unusable' },
  { fault: 'confirm_throw', kind: 'unit', file: 'packages/core/test/debug/shell-faults.test.ts', mention: 'confirm_throw: the SHAPESHIFT presenter throws' },
  { fault: 'turn_throw', kind: 'unit', file: 'packages/core/test/debug/shell-faults.test.ts', mention: 'turn_throw: the port says failed' },
  { fault: 'turn_late', kind: 'unit', file: 'packages/core/test/debug/shell-faults.test.ts', mention: 'turn_late: nothing arrives until the turn is let go' },
  { fault: 'sig_bad', flow: 'F-02', kind: 'e2e', file: 'tests/fault/flow-f01-f03-render.spec.ts', mention: 'F-02 [sig_bad]' },
  { fault: 'sig_bad', kind: 'e2e', file: 'tests/redteam/rt-10-forged-record.spec.ts', mention: 'the record is not believed, the screen is audited live', note: 'RT-10: four forgeries' },
  { fault: 'idb_down', kind: 'unit', file: 'packages/core/test/profile/store.test.ts', mention: 'falls back to memory when a write or read fails' },
  { fault: 'confirm_throw', kind: 'unit', file: 'packages/core/test/ports/confirm-port.test.ts', mention: 'a presenter error shows the runtime dialog instead' },
  { fault: 'turn_late', kind: 'unit', file: TURN, mention: 'drops late events' },
  { fault: 'turn_throw', kind: 'unit', file: TURN, mention: 'a streamTurn that throws' },
  { fault: 'engine_throw', flow: 'F-01', kind: 'e2e', file: 'tests/fault/flow-f01-f03-render.spec.ts', mention: '[engine_throw]' },
  { fault: 'engine_throw', flow: 'F-01', kind: 'e2e', file: 'tests/fault/fx10-ss-fault-flag.spec.ts', mention: 'FX-10 [engine_throw]', note: 'the same result from the real ?ss_fault flag, no patched file' },
  { fault: 'proxy_down', kind: 'e2e', file: 'tests/fault/fx10-ss-fault-flag.spec.ts', mention: 'FX-10 [proxy_down]', note: 'the fetch-layer fault from the real flag: 503 inside the page, nothing leaves it' },
  // flow.md §12 rows that have no §4B name
  { fault: 'copy_key_missing', flow: 'F-04', kind: 'unit', file: 'packages/core/test/text/resolve.test.ts', mention: 'describe(' },
  { fault: 'model_hash_mismatch', flow: 'F-05', kind: 'unit', file: 'packages/core/test/input/voice/moonshine-model.test.ts', mention: 'with one flipped byte is "model-integrity"', note: 'the loader refuses a file whose hash is not the pinned one: no ORT load, no session' },
  { fault: 'model_hash_mismatch', flow: 'F-05', kind: 'unit', file: 'packages/core/test/input/voice/moonshine-model.test.ts', mention: 'a file of the wrong length is refused before it is hashed' },
  { fault: 'model_hash_mismatch', flow: 'F-05', kind: 'unit', file: 'packages/core/test/input/voice/moonshine-runtime.test.ts', mention: 'a runtime that fails its pin is an integrity failure' },
  { fault: 'model_hash_mismatch', flow: 'F-05', kind: 'unit', file: 'packages/core/test/input/voice/voice-controller.test.ts', mention: 'a file that does not match its hash) is said in words', note: 'the visitor is told in words and the same button tries again; voice stays off until then (no browser run of the real download yet)' },
  { fault: 'camera_denied', flow: 'F-06', kind: 'unit', file: 'packages/core/test/input/head/camera.test.ts', mention: 'denied' },
  { fault: 'hold_expiring', flow: 'F-07', kind: 'e2e', file: 'tests/fault/flow-f07-hold-expired.spec.ts', mention: 'F-07a' },
  { fault: 'hold_expiring', kind: 'e2e', file: 'tests/e2e/hold-watch.spec.ts', mention: 'More time opens one dialog' },
  { fault: 'tab_restored', flow: 'F-08', kind: 'unit', file: 'packages/core/test/flow/flow.test.ts', mention: 'restores from a persisted log, and refuses a damaged one (F-08)' },
  { fault: 'profile_future_version', flow: 'F-09', kind: 'unit', file: 'packages/core/test/migrate/migrate.test.ts', mention: 'a future version is refused' },
];
