// Shared by the concierge tests: the hotel's glossary and a way to build a vetting context from tool data.
import type { Glossary } from '../../src/types';
import { buildEvidence } from '../../src/concierge/evidence';
import type { VetContext } from '../../src/concierge/vet';

export const glossary: Glossary = {
  version: 1,
  names: {
    hotel: { en: 'Seabreeze Hotel', hi: 'Seabreeze Hotel' },
    garden: { en: 'Garden room', hi: 'Garden room' },
    harbour: { en: 'Harbour suite', hi: 'Harbour suite' },
  },
  locked: {
    'T.nonRefundable': { en: 'Non-refundable', hi: 'वापसी योग्य नहीं' },
    'T.freeCancel48': {
      en: 'Free cancellation until 48 hours before arrival',
      hi: 'आगमन से 48 घंटे पहले तक मुफ़्त रद्दीकरण',
    },
    'T.taxesIncluded': { en: 'Taxes included', hi: 'कर शामिल' },
  },
};

export function ctx(sources: readonly unknown[], currency?: string): VetContext {
  return {
    glossary,
    locale: 'en-IN',
    evidence: buildEvidence(sources, glossary, { maxNodes: 5_000, ...(currency === undefined ? {} : { currency }) }),
  };
}

/** What get_room_details might give back for the Garden room. */
export const GARDEN = {
  room: 'garden',
  nightlyRate: 4500,
  cleaningFee: 300,
  total: '₹9,300',
  checkIn: '2027-03-14',
  nights: 2,
  cancellation: 'T.freeCancel48',
  stepFree: true,
} as const;
