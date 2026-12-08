// Negative control for bundle-safety.test.ts: a VALUE import of @bunnery/common's
// server side drags the router and `node:*` into a browser bundle.
export { BunRouter } from "@bunnery/common";
