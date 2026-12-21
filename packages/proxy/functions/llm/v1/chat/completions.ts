// POST/OPTIONS /llm/v1/chat/completions. All logic is in src/handler.ts.
// VERIFIED LOCALLY (wrangler 4.176.0, workerd, 2026-12-21): file-based routing and the onRequestPost/onRequestOptions exports.
import { chatEntry, preflightEntry } from '../../../../src/entry';

export const onRequestPost = chatEntry;
export const onRequestOptions = preflightEntry;
