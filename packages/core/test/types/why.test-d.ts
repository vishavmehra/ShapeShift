// Compile-time contract of LayoutWhy (types/why.ts): string-free, and no place for a raw ability
// value. `tsc -p packages/core --noEmit` is the runner; an unused `@ts-expect-error` is an error.
import type { LayoutWhy, WhyRejection } from '../../src/types';

export const okTarget: WhyRejection = { kind: 'target', px: 56, reason: 'floor' };
export const okPages: WhyRejection = { kind: 'pages', count: 1, reason: 'limit' };
export const okChoice: WhyRejection = { kind: 'choice', component: 'ss-choice-list', reason: 'catalog' };
// @ts-expect-error a target is never rejected on the chunk limit
export const badTarget: WhyRejection = { kind: 'target', px: 56, reason: 'limit' };
// @ts-expect-error a page count is never rejected on the floor
export const badPages: WhyRejection = { kind: 'pages', count: 1, reason: 'floor' };
// @ts-expect-error a component name is not a free string
export const badComponent: WhyRejection = { kind: 'choice', component: 'list', reason: 'invariant' };

type Keys = keyof LayoutWhy | keyof LayoutWhy['target'];
// @ts-expect-error the report has no field for a raw Fitts value
export const noFitts: Keys = 'fittsB';
// @ts-expect-error nor for the measured error rate
export const noError: Keys = 'errorRate';
