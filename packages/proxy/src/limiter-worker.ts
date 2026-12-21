// Entry of the separate "ss-limiter" Worker that hosts the Durable Object class: Pages
// Functions cannot export a DO class themselves.
// VERIFY IN CLOUDFLARE: wrangler config for this Worker (new_sqlite_classes = ["Limiter"]) and
// that a Worker with only a DO class export (no default fetch handler) deploys.
export { Limiter } from './limiter-do';
