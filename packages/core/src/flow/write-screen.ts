// Which visitors have a write asked on a screen of its own: the ones who take one question at a time (one-step).
// Lean puts the hold on the room list, large-simple on the details screen (design-doc §28). Pure.
import { CHUNK_LIMIT_ONE } from '../config/thresholds';
import type { Derived } from '../types';

export const writesOwnScreen = (d: Derived): boolean => d.ability.chunkLimit === CHUNK_LIMIT_ONE;
