// Shared test glossary: the real hotel locked terms from content.md §10A.
import type { Glossary } from '../../src/types';

export const glossary: Glossary = {
  version: 1,
  names: {
    garden: { en: 'Garden room', hi: 'Garden room' },
    harbour: { en: 'Harbour suite', hi: 'Harbour suite' },
  },
  locked: {
    'T.nonRefundable': { en: 'Non-refundable', hi: 'वापसी योग्य नहीं' },
    'T.freeCancel48': {
      en: 'Free cancellation until 48 hours before arrival',
      hi: 'आगमन से 48 घंटे पहले तक मुफ़्त रद्दीकरण',
    },
  },
};
