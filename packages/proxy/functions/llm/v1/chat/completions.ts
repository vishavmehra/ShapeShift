// POST/OPTIONS /llm/v1/chat/completions. All logic is in src/handler.ts.
// VERIFY IN CLOUDFLARE: Pages Functions file-based routing and onRequestPost/onRequestOptions exports.
import { chatEntry, preflightEntry } from '../../../../src/entry';

export const onRequestPost = chatEntry;
export const onRequestOptions = preflightEntry;
