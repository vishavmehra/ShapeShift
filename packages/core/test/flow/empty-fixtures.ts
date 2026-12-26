// What the site half of T-742 adds to the hotel: an output field `nearestDates` on search_rooms (up to two records, each with the
// check-in day) and `choices.room.empty` in its spec. The hotel now ships both (B15, 2026-12-26). The same two are laid over its files
// here so the engine half does not depend on what the site writes, and taken away again for the cases where the site has not.
import type { SiteSpec } from '../../src/flow/site-spec';
import type { ActionContract, CopyKey } from '../../src/types';
import { hotelActions } from './hotel';
import { spec } from './real-hotel';

export const NEAREST_SCHEMA = {
  type: 'array',
  maxItems: 2,
  items: { type: 'object', additionalProperties: false, required: ['checkIn'], properties: { checkIn: { type: 'string', format: 'date' } } },
};

/** The hotel's contracts with `nearestDates` on search_rooms. */
export const actionsWith = (list: unknown = NEAREST_SCHEMA): readonly ActionContract[] =>
  hotelActions.map((a) => {
    if (a.name !== 'search_rooms') return a;
    const out = a.outputSchema as { properties: Record<string, unknown> };
    return { ...a, outputSchema: { ...out, properties: { ...out.properties, nearestDates: list } } } as ActionContract;
  });

/** The hotel's contracts without `nearestDates` (a site that has not added the field). */
export const actionsWithout = (): readonly ActionContract[] =>
  hotelActions.map((a) => {
    if (a.name !== 'search_rooms') return a;
    const out = structuredClone(a.outputSchema) as { properties: Record<string, unknown> };
    delete out.properties['nearestDates'];
    return { ...a, outputSchema: out } as ActionContract;
  });

/** `choices.room.empty` as the hotel would write it (the copy keys are the hotel's own, already in its tables). */
export const EMPTY = {
  title: 'rooms.none.title' as CopyKey,
  alt: { title: 'rooms.none.alt.title' as CopyKey, link: 'rooms.none.alt.link' as CopyKey, from: '$data.search_rooms.nearestDates' as never, field: 'checkIn' },
};

/** The hotel's spec file with that entry added (as the JSON a site would ship). */
export const specWithEmpty = (empty: unknown = EMPTY): SiteSpec & Record<string, unknown> =>
  ({ ...spec, choices: { ...spec.choices, room: { ...spec.choices?.['room'], empty } } }) as SiteSpec & Record<string, unknown>;

/** The hotel's spec file without that entry (a site that wrote no empty screen). */
export const specWithoutEmpty = (): SiteSpec & Record<string, unknown> => {
  const file = structuredClone(spec) as unknown as { choices: { room: Record<string, unknown> } };
  delete file.choices.room['empty'];
  return file as unknown as SiteSpec & Record<string, unknown>;
};
