// The real copy tables the flow tests check keys against: the engine's and the hotel's.
import { readFileSync } from 'node:fs';
import type { CopyKey } from '../../src/types';

const read = (url: URL): Record<string, unknown> => JSON.parse(readFileSync(url, 'utf8')) as Record<string, unknown>;
export const hotelCopy = read(new URL('../../../../sites/hotel/copy/en.json', import.meta.url));
export const engineCopy = read(new URL('../../src/copy/en.json', import.meta.url));

export const hasCopy = (k: CopyKey): boolean => k in hotelCopy || k in engineCopy;
