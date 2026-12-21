// Sets the ss_sid cookie on page responses (docs/api-contracts.md §8.3).
// VERIFIED LOCALLY (wrangler 4.176.0, workerd, 2026-12-21): middleware file name and `onRequest` export.
import { sessionEntry } from '../src/entry';

export const onRequest = sessionEntry;
