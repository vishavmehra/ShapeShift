// Shared fast-check generators for derive, layout and steward tests. Test-only.
import fc from 'fast-check';
import { PRESET_IDS, type IsoDate, type NeedsProfile } from '../../src/types';

const src = fc.constantFrom('user', 'measured', 'browser');
const need = <T>(value: fc.Arbitrary<T>) => fc.record({ value, src });
const num = (min: number, max: number) => fc.double({ min, max, noNaN: true });

/** A well-formed profile: any subset of needs, any preset or none, sharing on or off. */
export const profileArb: fc.Arbitrary<NeedsProfile> = fc
  .record(
    {
      needs: fc.record(
        {
          'perception.visual': need(fc.constantFrom('full', 'low-vision', 'none')),
          'motor.pointer': need(fc.record({ a: num(0, 2000), b: num(0, 2000), errorRate: num(0, 1) })),
          'cognition.chunking': need(fc.constantFrom('one', 'few', 'all')),
          'language.read': need(fc.stringMatching(/^[a-z]{2}(-[A-Z]{2})?$/)),
          'presentation.text_scale': need(num(1, 4)),
          'presentation.contrast': need(fc.constantFrom('normal', 'high')),
          'presentation.motion': need(fc.constantFrom('full', 'reduced')),
        },
        { requiredKeys: [] },
      ),
      preset: fc.constantFrom(...PRESET_IDS),
      share: fc.boolean(),
    },
    { requiredKeys: ['needs'] },
  )
  .map((r) => ({ v: 1 as const, updated: '2027-01-02' as IsoDate, ...r }));

/** Anything at all in the profile slots: derive and the tag builder must survive it. */
export const hostileProfileArb: fc.Arbitrary<NeedsProfile> = fc
  .record({ v: fc.anything(), preset: fc.anything(), needs: fc.anything(), share: fc.anything() })
  .map((r) => r as unknown as NeedsProfile);
