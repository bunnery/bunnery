// Negative control for bundle-safety.test.ts: a VALUE import from the package
// root drags the server (drivers, @bunnery/common, node:*) into a browser bundle.
export { JOBS_API_WS_SUBPROTOCOL } from "@bunnery/jobs";
