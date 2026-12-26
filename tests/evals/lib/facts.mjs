// The ground truth the eval cases are judged against: the demo sites' own data files. A case never holds a price;
// it holds a reference such as "quote:garden:3:total" and this module reads it from sites/<site>/data, so the
// expected values cannot drift from the data. Node only.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
export const siteDir = (site) => `${ROOT}sites/${site}/`;
const readJson = (site, path) => JSON.parse(readFileSync(`${siteDir(site)}${path}`, 'utf8'));

/** Hotel time the simulated backend runs on: 12:00 on 2026-12-21, so the bookable check-ins are fixed. */
export const HOTEL_CLOCK = '2026-12-21T06:30:00Z';

export function loadHotelData() {
  return {
    hotel: readJson('hotel', 'data/hotel.json'),
    rooms: readJson('hotel', 'data/rooms.json'),
    glossary: readJson('hotel', 'glossary.json'),
    copy: readJson('hotel', 'copy/en.json'),
  };
}

export function loadStewardData() {
  return {
    settings: readJson('steward', 'data/steward.json'),
    peers: readJson('steward', 'data/peers.json'),
    glossary: readJson('steward', 'glossary.json'),
    copy: readJson('steward', 'copy/en.json'),
  };
}

export const loadTaxiData = () => readJson('taxi', 'data/taxi.json');

/** Everything the taxi backend is built from: the data file, the glossary and the copy table. */
export const loadTaxiSite = () => ({ taxi: loadTaxiData(), glossary: readJson('taxi', 'glossary.json'), copy: readJson('taxi', 'copy/en.json') });

const room = (data, id) => {
  const found = data.rooms.rooms.find((r) => r.id === id);
  if (!found) throw new Error(`facts: no room "${id}"`);
  return found;
};

/**
 * Read one fact from the site data.
 *   room:<id>.<field>              room:garden.pricePerNight
 *   hotel:<field>                  hotel:checkInFrom
 *   quote:<id>:<nights>:<field>    quote:garden:3:total  (roomCost, cleaningFee, total: the hotel's own sums)
 *   term:<locked id>               term:T.nonRefundable (hotel) or term:T.freeCancel1h (taxi) -> { en, hi }
 *   name:<id>                      name:garden -> "Garden room"
 *   taxi:<field>                   taxi:baseFare
 *   taxifare:<from>:<to>:<field>   taxifare:airport:pier:total  (distanceFare, total)
 */
export function resolveRef(data, ref) {
  const [kind, rest = ''] = [ref.slice(0, ref.indexOf(':')), ref.slice(ref.indexOf(':') + 1)];
  if (kind === 'room') {
    const [id, field] = rest.split('.');
    return room(data.hotelData, id)[field];
  }
  if (kind === 'hotel') return data.hotelData.hotel[rest];
  if (kind === 'quote') {
    const [id, nights, field] = rest.split(':');
    const r = room(data.hotelData, id);
    const roomCost = Number(nights) * r.pricePerNight;
    return { roomCost, cleaningFee: r.cleaningFee, total: roomCost + r.cleaningFee }[field];
  }
  if (kind === 'term') {
    const term = data.hotelData.glossary.locked[rest] ?? data.taxiGlossary?.locked[rest];
    if (!term) throw new Error(`facts: no locked term "${rest}"`);
    return term;
  }
  if (kind === 'name') return data.hotelData.glossary.names[rest].en;
  if (kind === 'taxi') return data.taxiData[rest];
  if (kind === 'taxifare') {
    const [from, to, field] = rest.split(':');
    const km = data.taxiData.distanceKm[`${from}|${to}`] ?? data.taxiData.distanceKm[`${to}|${from}`];
    const distanceFare = km * data.taxiData.perKm;
    return { distanceFare, total: data.taxiData.baseFare + distanceFare }[field];
  }
  throw new Error(`facts: unknown reference "${ref}"`);
}

export function loadFacts() {
  return { hotelData: loadHotelData(), taxiData: loadTaxiData(), taxiGlossary: readJson('taxi', 'glossary.json') };
}
