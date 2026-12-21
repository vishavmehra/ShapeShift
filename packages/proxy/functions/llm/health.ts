// GET /llm/health. All logic is in src/health.ts.
import { healthEntry } from '../../src/entry';

export const onRequestGet = healthEntry;
