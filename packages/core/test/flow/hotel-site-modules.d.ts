// The hotel's plain JavaScript modules that two property tests (room-disclosure, review-cancellation) import from the site
// folder. They have no declaration file and allowJs is off, so the tests would fail the type check with TS7016. Loose types:
// the tests cast what they read.
declare module '*/sites/hotel/backend/hotel-backend.js' {
  export function createHotelBackend(options: Record<string, unknown>): unknown;
}
declare module '*/sites/hotel/backend/stores.js' {
  export function memoryStore(): unknown;
}
declare module '*/sites/hotel/test/load-site.js' {
  export function loadSite(): Record<string, unknown>;
}
