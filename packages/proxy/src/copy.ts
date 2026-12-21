// Every string the proxy sends (R12). The runtime shows a publisher-funded router's text/plain
// error body to the visitor as-is, up to 300 characters (runtime/llm.js:138-141), so these are
// written for the visitor and never include variable values.
export const COPY = {
  busy: 'Questions are busy', // docs/api-contracts.md §8.1 (429)
  unavailable: 'Questions are unavailable right now; you can still book', // architecture.md T-no-models
  badRequest: 'That question could not be sent.',
  session: 'Your session has expired. Reload the page and try again.',
  origin: 'Questions are not available from this page.',
  tooLarge: 'That question is too long.',
  streamError: 'The answer was cut short. Please ask again.',
  configPrefix: 'Proxy configuration needs attention: ', // non-production only, followed by variable NAMES
} as const;
