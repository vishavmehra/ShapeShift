// Sets the ss_sid cookie on page responses (docs/api-contracts.md §8.3).
// VERIFY IN CLOUDFLARE: Pages middleware file name and `onRequest` export.
import { sessionEntry } from '../src/entry';

export const onRequest = sessionEntry;
