// PROPOSED for config/thresholds.ts (R9, D-78). engine-flow adds them there; then import from
// thresholds.ts and delete this file. Safe ranges and reasons for config-and-thresholds.md:
//   MODEL_TEXT_MAX_CHARS 300 (150..600): the longest copy sentence is far shorter; a rewording
//     over the cap is a different text, not a rewording, so the original copy is kept.
//   PEER_NAME_MAX_CHARS 64 (32..120): a hotel, site or person name; longer is padding or an attack.
export const MODEL_TEXT_MAX_CHARS = 300;
export const PEER_NAME_MAX_CHARS = 64;
