// Entry of the separate "ss-limiter" Worker that hosts the Durable Object class: Pages
// Functions cannot export a DO class themselves. Only the Pages Functions reach it, through the
// LIMITER binding; nothing calls this Worker over HTTP, so its fetch handler refuses everything.
// A Worker with only a DO class export does not start: workerd (wrangler 4.176.0) fails with "Cannot
// initialize ExportedHandler ... from an undefined or null value", hence the default export.
// VERIFY IN CLOUDFLARE: `wrangler deploy -c wrangler.limiter.toml` succeeds and the Worker has no public route
// (workers_dev = false in the config).
export { Limiter } from './limiter-do';

// eslint-disable-next-line no-restricted-exports -- Workers entrypoint requires a default export
export default {
  fetch: (): Response => new Response(null, { status: 404 }),
};
